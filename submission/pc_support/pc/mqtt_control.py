"""BLE measurement control for the independent MQTT transport mode."""
import argparse
import asyncio
import sys

from bleak import BleakClient
from pc.client import discover_devices
from pc.provisioning import ProvisioningClient


async def control(action, address=None, *, discover=discover_devices,
                  client_factory=BleakClient):
    devices = await discover()
    if address is not None:
        devices = [device for device in devices if device.address.lower() == address.lower()]
    if len(devices) != 1:
        raise ConnectionError('DEVICE_SELECTION_REQUIRED')
    client = client_factory(devices[0], winrt={'use_cached_services': False})
    applied = False
    try:
        await asyncio.wait_for(client.connect(), 20)
        protocol = ProvisioningClient(client, timeout=30, frame_timeout=5)
        if action == 'start':
            result = await protocol.request('measurement', action='mqtt')
            if not result['ok'] or result.get('mode') != 'mqtt':
                raise RuntimeError('MODE_NOT_CHANGED')
        result = await protocol.request('measurement', action=action)
        if not result['ok'] or (action == 'start' and not result['running']):
            raise RuntimeError('COMMAND_NOT_APPLIED')
        if action == 'stop' and result['running']:
            raise RuntimeError('STOP_NOT_APPLIED')
        if action == 'ble' and result.get('mode') != 'ble':
            raise RuntimeError('MODE_NOT_CHANGED')
        applied = True
        return result
    finally:
        try:
            await asyncio.wait_for(client.disconnect(), 10)
        except Exception:
            if not applied:
                raise ConnectionError('BLE_DISCONNECT_FAILED') from None
            # A confirmed stop/start is not undone by a cleanup transport error.
            print('[경고] 명령 적용 완료, BLE 연결 해제 확인 실패. 다음 연결 전 상태를 확인하세요.',
                  file=sys.stderr)


def main(argv=None):
    parser = argparse.ArgumentParser(description='BLE MQTT 측정 시작·정지·상태 확인')
    parser.add_argument('action', choices=('start', 'stop', 'status', 'ble'))
    parser.add_argument('--address')
    args = parser.parse_args(argv)
    try:
        result = asyncio.run(control(args.action, args.address))
        print('[측정] mode=%s running=%s mqtt=%s sequence=%d dropped=%d' % (
            result['mode'], result['running'], result['mqtt'], result['sequence'], result['dropped']))
        return 0
    except KeyboardInterrupt:
        return 130
    except Exception:
        print('[오류] 측정 제어 실패 (상세 비출력)', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
