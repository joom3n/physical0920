from pathlib import Path

from firmware.settings import read_settings, validate_mqtt


DEFAULT_SETTINGS = Path(__file__).resolve().parents[1] / 'config' / 'pc.local.json'


def load_wifi_settings(path=DEFAULT_SETTINGS):
    settings = read_settings(path)
    wifi = settings.get('wifi')
    if not isinstance(wifi, dict):
        raise ValueError('wifi: JSON 객체가 필요합니다')
    ssid = wifi.get('ssid')
    if not isinstance(ssid, str) or '\x00' in ssid or not 1 <= len(ssid.encode('utf-8')) <= 32:
        raise ValueError('wifi.ssid: UTF-8 1~32바이트의 SSID가 필요합니다')
    password = wifi.get('password')
    if not isinstance(password, str) or '\x00' in password:
        raise ValueError('wifi.password: 문자열이 필요합니다')
    # Empty is valid only when intentionally using an open AP.
    return dict(wifi)


def load_mqtt_settings(path=DEFAULT_SETTINGS):
    settings = read_settings(path)
    mqtt = dict(validate_mqtt(settings.get('mqtt')))
    ca_file = Path(mqtt['ca_file'])
    if not ca_file.is_absolute():
        ca_file = Path(path).resolve().parent / ca_file
    failed = False
    try:
        if not ca_file.is_file():
            failed = True
        else:
            with ca_file.open('rb') as source:
                if not source.read(1):
                    failed = True
    except (OSError, ValueError):
        failed = True
    if failed:
        raise ValueError('mqtt.ca_file: 읽을 수 있는 CA 파일이 필요합니다')
    mqtt['ca_file'] = str(ca_file.resolve())
    return mqtt
