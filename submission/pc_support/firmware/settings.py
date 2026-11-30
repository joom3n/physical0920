import json
import os


MAX_SETTINGS_BYTES = 8192


def _text(mapping, key, label):
    value = mapping.get(key)
    if not isinstance(value, str) or not value or '\x00' in value:
        raise ValueError(label + ': 비어 있지 않은 문자열이 필요합니다')
    return value


def read_settings(path):
    failed = False
    try:
        with open(path, 'r') as source:
            text = source.read(MAX_SETTINGS_BYTES + 1)
    except (OSError, ValueError):
        failed = True
    if failed:
        raise ValueError('설정 파일을 읽을 수 없습니다')
    if len(text.encode('utf-8')) > MAX_SETTINGS_BYTES:
        raise ValueError('설정 파일 크기 제한 초과')
    failed = False
    try:
        value = json.loads(text.lstrip('\ufeff'))
    except ValueError:
        failed = True
    # Raise outside except so a decoder error containing credentials is not chained.
    if failed:
        raise ValueError('설정 JSON 형식이 올바르지 않습니다')
    if not isinstance(value, dict):
        raise ValueError('설정은 JSON 객체여야 합니다')
    if type(value.get('schema_version')) is not int or value['schema_version'] != 1:
        raise ValueError('schema_version: 1이 필요합니다')
    return value


def validate_mqtt(value):
    if not isinstance(value, dict):
        raise ValueError('mqtt: JSON 객체가 필요합니다')
    for key in ('host', 'client_id', 'username', 'password', 'ca_file'):
        _text(value, key, 'mqtt.' + key)
    host = value['host']
    if '://' in host or '/' in host or '.' not in host or any(c.isspace() for c in host):
        raise ValueError('mqtt.host: 브로커 도메인이 필요합니다')
    for key, expected in (('port', 8883), ('qos', 0)):
        if type(value.get(key)) is not int or value[key] != expected:
            raise ValueError('mqtt.' + key + ': 지원하지 않는 값입니다')
    keepalive = value.get('keepalive')
    if type(keepalive) is not int or not 1 <= keepalive <= 65535:
        raise ValueError('mqtt.keepalive: 1~65535 범위의 정수가 필요합니다')
    topics = value.get('topics')
    if not isinstance(topics, dict):
        raise ValueError('mqtt.topics: JSON 객체가 필요합니다')
    for key in ('data', 'status'):
        topic = _text(topics, key, 'mqtt.topics.' + key)
        if '+' in topic or '#' in topic:
            raise ValueError('mqtt.topics.' + key + ': 와일드카드는 허용하지 않습니다')
    if topics['data'] == topics['status']:
        raise ValueError('mqtt.topics: 데이터·상태 토픽은 달라야 합니다')
    return value


def load_settings(path='/config.json'):
    settings = read_settings(path)
    device_id = _text(settings, 'device_id', 'device_id')
    # Keep four worst-case samples inside the shared 1024-byte wire limit.
    if (len(device_id) > 64 or any(c not in
            'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.'
            for c in device_id)):
        raise ValueError('device_id: 영문·숫자·하이픈·밑줄·점 1~64자가 필요합니다')
    mqtt = validate_mqtt(settings.get('mqtt'))
    if not mqtt['ca_file'].startswith('/'):
        raise ValueError('mqtt.ca_file: 보드의 절대 경로가 필요합니다')
    failed = False
    try:
        if os.stat(mqtt['ca_file'])[0] & 0xF000 != 0x8000:
            failed = True
        else:
            with open(mqtt['ca_file'], 'rb') as source:
                if not source.read(1):
                    failed = True
    except OSError:
        failed = True
    if failed:
        raise ValueError('mqtt.ca_file: 읽을 수 있는 CA 파일이 필요합니다')
    return settings
