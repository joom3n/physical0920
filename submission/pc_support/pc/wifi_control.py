import argparse
import asyncio
import sys

from bleak import BleakClient

from .client import discover_devices
from .provisioning import ProtocolError, ProvisioningClient
from .settings import DEFAULT_SETTINGS, load_wifi_settings


class WiFiControlError(ConnectionError):
    """Only static messages and validated protocol error codes, never payloads."""


async def run_control(config=DEFAULT_SETTINGS, *, action='check', address=None,
                      redact=False, discover=discover_devices,
                      client_factory=BleakClient, output=print):
    if action not in ('scan', 'connect', 'status', 'check'):
        raise ValueError('지원하지 않는 Wi-Fi 작업입니다')
    wifi = load_wifi_settings(config) if action in ('connect', 'check') else None
    devices = await discover()
    if address is not None:
        devices = [device for device in devices if device.address.lower() == address.lower()]
    if not devices:
        raise ConnectionError('ESP32를 찾지 못했습니다. 광고 상태를 확인하세요')
    if len(devices) != 1:
        raise ConnectionError('ESP32 후보가 여러 개입니다. --address로 장치를 지정하세요')
    client = client_factory(devices[0], winrt={'use_cached_services': False})
    summary = {}
    try:
        await asyncio.wait_for(client.connect(), 20)
        output('[BLE] 설정 연결 완료')
        protocol = ProvisioningClient(client, timeout=45, frame_timeout=5)
        if action in ('scan', 'check'):
            output('[Wi-Fi] 스캔 시작: 측정은 잠시 정지됩니다')
            result = await protocol.request('wifi_scan')
            if not result['ok']:
                raise WiFiControlError('Wi-Fi 스캔 실패: ' + result['error'])
            summary['scan_count'] = len(result['aps'])
            output('[Wi-Fi] AP %d개 검색 완료' % summary['scan_count'])
            if not redact:
                for index, ap in enumerate(result['aps'], 1):
                    output('%d: %r | RSSI %d | 보안 %d' %
                           (index, ap['ssid'], ap['rssi'], ap['security']))
            if wifi is not None:
                summary['target_seen'] = any(ap['ssid'] == wifi['ssid'] for ap in result['aps'])
                output('[Wi-Fi] 설정된 AP 검색: ' +
                       ('확인' if summary['target_seen'] else '목록에 없음; 직접 연결 시도'))
        if action in ('connect', 'check'):
            output('[Wi-Fi] 설정 파일의 자격 증명으로 연결 요청 (비밀번호 미출력)')
            result = await protocol.request('wifi_connect', ssid=wifi['ssid'],
                                            password=wifi['password'])
            if not result['ok']:
                raise WiFiControlError('Wi-Fi 연결 실패: ' + result['error'])
            if not result['connected']:
                raise WiFiControlError('Wi-Fi 연결 완료를 확인하지 못했습니다')
        if action in ('connect', 'check', 'status'):
            result = await protocol.request('wifi_status')
            if not result['ok']:
                raise WiFiControlError('Wi-Fi 상태 확인 실패: ' + result['error'])
            summary.update(connected=result['connected'], ip=result['ip'])
            output('[Wi-Fi] 연결 상태: ' + ('연결됨' if result['connected'] else '연결 안 됨'))
            if result['connected']:
                output('[Wi-Fi] DHCP IP 획득 확인' if redact else '[Wi-Fi] IP: ' + result['ip'])
            if action in ('connect', 'check') and not result['connected']:
                raise WiFiControlError('Wi-Fi 연결 상태가 유지되지 않았습니다')
        return summary
    finally:
        wifi = None
        try:
            await asyncio.wait_for(client.disconnect(), 10)
            output('[BLE] 연결 해제 완료')
        except Exception:
            raise ConnectionError('BLE 연결 해제 실패') from None


def main(argv=None):
    parser = argparse.ArgumentParser(description='BLE로 ESP32 Wi-Fi 검색·연결·상태 확인')
    parser.add_argument('--config', default=str(DEFAULT_SETTINGS))
    parser.add_argument('--action', choices=('scan', 'connect', 'status', 'check'), default='check')
    parser.add_argument('--address', help='후보가 여러 개일 때 사용할 BLE 주소')
    parser.add_argument('--redact', action='store_true', help='SSID·IP 값을 출력하지 않음')
    args = parser.parse_args(argv)
    try:
        asyncio.run(run_control(args.config, action=args.action, address=args.address,
                                redact=args.redact))
        return 0
    except KeyboardInterrupt:
        return 130
    except WiFiControlError as error:
        print('[오류] ' + str(error), file=sys.stderr, flush=True)
        return 1
    except ProtocolError as error:
        print('[오류] BLE 설정 통신 오류: ' + error.code, file=sys.stderr, flush=True)
        return 1
    except Exception:
        # Never print arbitrary transport exceptions: they may contain write payloads.
        print('[오류] Wi-Fi 제어에 실패했습니다. 설정·보드 상태를 확인하세요.',
              file=sys.stderr, flush=True)
        return 1


if __name__ == '__main__':
    sys.exit(main())
