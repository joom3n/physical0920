"""과제 ①·② 통합 보드 코드 (MicroPython ESP32-S3).

기존 검증된 모듈을 하나의 파일에 묶은 제출본입니다.
아래 각 _install 블록 안이 실제 모듈 소스이며 로직은 원본과 같습니다.
/config.json 및 /certs/emqx-ca.crt는 별도 준비합니다. 비밀번호는 포함하지 않습니다.
main.py 외 사용자 .py 모듈 없이 실행되며, umqtt.simple 등 환경 라이브러리는 필요합니다.
부팅 후 BLE 대기 상태입니다. 기존 PC 도구로 Wi-Fi 연결·MQTT 시작을 요청합니다.
"""
import sys as _bundle_sys
import gc as _bundle_gc

# MicroPython은 module 타입의 직접 생성을 지원하지 않으므로 import 가능한
# 가벼운 namespace 객체에 exec의 전역값을 노출합니다. 함수의 전역 dict는 유지됩니다.
class _BundleNamespace:
    pass


def _install(name, source):
    namespace = {'__name__': name, '__file__': 'main.py:' + name}
    module = _BundleNamespace()
    exec(source, namespace)
    for key in namespace:
        setattr(module, key, namespace[key])
    _bundle_sys.modules[name] = module
    _bundle_gc.collect()

# ===== settings.py =====
_install('settings', '''
import json
import os


MAX_SETTINGS_BYTES = 8192


def _text(mapping, key, label):
    value = mapping.get(key)
    if not isinstance(value, str) or not value or '\\x00' in value:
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
        value = json.loads(text.lstrip('\\ufeff'))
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
''')

# ===== provisioning.py =====
_install('provisioning', '''
import hashlib
import json
import struct
import time


CONTROL_UUID = '7a620005-4f7c-4a6b-9d31-2ebca945f010'
RESPONSE_UUID = '7a620006-4f7c-4a6b-9d31-2ebca945f010'
VERSION = 1
REQUEST, ACK, POLL, RESPONSE, PENDING, ERROR = range(1, 7)
HEADER_FORMAT = '<BHHH'
HEADER_SIZE = struct.calcsize(HEADER_FORMAT)
FRAME_SIZE = 20
CHUNK_SIZE = FRAME_SIZE - HEADER_SIZE
MAX_REQUEST = 512
MAX_RESPONSE = 4096
MAX_APS = 20
TRANSFER_TIMEOUT_MS = 10000
RESULT_TIMEOUT_MS = 30000
OPERATIONS = ('wifi_scan', 'wifi_connect', 'wifi_status', 'measurement')
ERROR_CODES = ('FRAME', 'LIMIT', 'ORDER', 'ID', 'BUSY', 'TIMEOUT', 'REQUEST', 'SESSION')
RESULT_ERRORS = ('SCAN', 'AUTH', 'NO_AP', 'NETWORK', 'TIMEOUT', 'BUSY', 'NOT_SUPPORTED', 'INTERNAL')


class ProtocolError(ValueError):
    def __init__(self, code):
        self.code = code if code in ERROR_CODES else 'FRAME'
        ValueError.__init__(self, self.code)


def decode_frame(frame):
    if not isinstance(frame, (bytes, bytearray, memoryview)) or not HEADER_SIZE <= len(frame) <= FRAME_SIZE:
        raise ProtocolError('FRAME')
    tag, request_id, index, total = struct.unpack(HEADER_FORMAT, bytes(frame[:HEADER_SIZE]))
    kind = tag & 15
    payload = bytes(frame[HEADER_SIZE:])
    if tag >> 4 != VERSION or kind not in (REQUEST, ACK, POLL, RESPONSE, PENDING, ERROR):
        raise ProtocolError('FRAME')
    if request_id == 0:
        raise ProtocolError('ID')
    if kind in (REQUEST, RESPONSE, ACK):
        limit = MAX_RESPONSE if kind == RESPONSE else MAX_REQUEST
        if not 1 <= total <= limit:
            raise ProtocolError('LIMIT')
        if index * CHUNK_SIZE >= total:
            raise ProtocolError('ORDER')
        expected = 0 if kind == ACK else min(CHUNK_SIZE, total - index * CHUNK_SIZE)
        if len(payload) != expected:
            raise ProtocolError('FRAME')
    else:
        if total != 0 or (kind != ERROR and index >= (MAX_RESPONSE + CHUNK_SIZE - 1) // CHUNK_SIZE):
            raise ProtocolError('FRAME')
        if kind == ERROR:
            if payload not in tuple(code.encode() for code in ERROR_CODES):
                raise ProtocolError('FRAME')
        elif payload:
            raise ProtocolError('FRAME')
    return kind, request_id, index, total, payload


def make_frame(kind, request_id, index=0, total=0, payload=b''):
    if (type(request_id) is not int or not 1 <= request_id <= 65535
            or type(index) is not int or not 0 <= index <= 65535
            or type(total) is not int or not 0 <= total <= 65535):
        raise ProtocolError('FRAME')
    frame = struct.pack(HEADER_FORMAT, (VERSION << 4) | kind, request_id, index, total) + payload
    decode_frame(frame)
    return frame


def fragments(kind, request_id, payload):
    limit = MAX_REQUEST if kind == REQUEST else MAX_RESPONSE
    if kind not in (REQUEST, RESPONSE) or not 1 <= len(payload) <= limit:
        raise ProtocolError('LIMIT')
    for offset in range(0, len(payload), CHUNK_SIZE):
        yield make_frame(kind, request_id, offset // CHUNK_SIZE, len(payload),
                         payload[offset:offset + CHUNK_SIZE])


def _json_dump(value):
    failed = False
    try:
        payload = json.dumps(value).encode('utf-8')
    except (TypeError, ValueError, RuntimeError):
        failed = True
    if failed:
        raise ProtocolError('REQUEST')
    return payload


def _utf8_size(value):
    try:
        return len(value.encode('utf-8'))
    except ValueError:
        return -1

def _json_load(payload, limit):
    if not isinstance(payload, (bytes, bytearray)):
        raise ProtocolError('REQUEST')
    if not 1 <= len(payload) <= limit:
        raise ProtocolError('LIMIT')
    failed = False
    try:
        value = json.loads(payload.decode('utf-8'))
    except (ValueError, RuntimeError):
        failed = True
    if failed or not isinstance(value, dict):
        raise ProtocolError('REQUEST')
    return value


def _ssid(value, allow_empty=False):
    return (isinstance(value, str) and '\\x00' not in value
            and (0 if allow_empty else 1) <= _utf8_size(value) <= 32)


def decode_request(payload):
    value = _json_load(payload, MAX_REQUEST)
    op = value.get('op')
    if op not in OPERATIONS:
        raise ProtocolError('REQUEST')
    if op == 'wifi_connect':
        if (set(value) != {'op', 'ssid', 'password'} or not _ssid(value['ssid'])
                or not isinstance(value['password'], str) or '\\x00' in value['password']
                or not 0 <= _utf8_size(value['password']) <= 128):
            raise ProtocolError('REQUEST')
    elif op == 'measurement':
        if set(value) != {'op', 'action'} or value['action'] not in ('mqtt', 'ble', 'start', 'stop', 'status'):
            raise ProtocolError('REQUEST')
    elif set(value) != {'op'}:
        raise ProtocolError('REQUEST')
    return value


def encode_request(op, ssid=None, password=None, action=None):
    value = {'op': op}
    if op == 'wifi_connect':
        value.update(ssid=ssid, password=password)
    elif op == 'measurement':
        value['action'] = action
    elif ssid is not None or password is not None:
        raise ProtocolError('REQUEST')
    payload = _json_dump(value)
    decode_request(payload)
    return payload


def decode_response(payload):
    value = _json_load(payload, MAX_RESPONSE)
    op = value.get('op')
    if op not in OPERATIONS or type(value.get('ok')) is not bool:
        raise ProtocolError('REQUEST')
    if not value['ok']:
        if set(value) != {'op', 'ok', 'error'} or value.get('error') not in RESULT_ERRORS:
            raise ProtocolError('REQUEST')
    elif op == 'wifi_scan':
        aps = value.get('aps')
        if set(value) != {'op', 'ok', 'aps'} or not isinstance(aps, list) or len(aps) > MAX_APS:
            raise ProtocolError('REQUEST')
        for ap in aps:
            if (not isinstance(ap, dict) or set(ap) != {'ssid', 'rssi', 'security'}
                    or not _ssid(ap.get('ssid'), True)
                    or type(ap.get('rssi')) is not int or not -128 <= ap['rssi'] <= 0
                    or type(ap.get('security')) is not int or not 0 <= ap['security'] <= 255):
                raise ProtocolError('REQUEST')
    elif op == 'measurement':
        if (set(value) != {'op', 'ok', 'mode', 'running', 'mqtt', 'session_id', 'sequence', 'dropped'}
                or value['mode'] not in ('ble', 'mqtt') or type(value['running']) is not bool
                or value['mqtt'] not in ('IDLE', 'TIME_SYNC', 'CONNECTED', 'PUBLISHED', 'PING',
                    'CONNECT_FAILED', 'BACKOFF', 'EXHAUSTED', 'NETWORK_FAILED', 'STALLED', 'WORKER_FAILED')
                or not isinstance(value['session_id'], str) or len(value['session_id']) > 32
                or type(value['sequence']) is not int or not 0 <= value['sequence'] <= 65535
                or type(value['dropped']) is not int or value['dropped'] < 0):
            raise ProtocolError('REQUEST')
    else:
        if set(value) != {'op', 'ok', 'connected', 'ip'} or type(value.get('connected')) is not bool:
            raise ProtocolError('REQUEST')
        ip = value['ip']
        if value['connected']:
            parts = ip.split('.') if isinstance(ip, str) else []
            if len(parts) != 4 or any(not part or not all('0' <= c <= '9' for c in part)
                                      or len(part) > 3 or int(part) > 255 for part in parts):
                raise ProtocolError('REQUEST')
        elif ip is not None:
            raise ProtocolError('REQUEST')
    return value


def encode_response(value):
    # Validate exact keys before returning a response; never echo a request/password.
    payload = _json_dump(value)
    decode_response(payload)
    return payload


class Reassembler:
    def __init__(self, kind, timeout_ms=TRANSFER_TIMEOUT_MS, ticks_diff=None):
        if kind not in (REQUEST, RESPONSE) or type(timeout_ms) is not int or timeout_ms < 1:
            raise ValueError('재조립 설정이 올바르지 않습니다')
        self.kind = kind
        self.timeout_ms = timeout_ms
        self._diff = ticks_diff or getattr(time, 'ticks_diff', lambda a, b: a - b)
        self.reset()

    @property
    def active(self):
        return self._id is not None

    def reset(self):
        self._id = None
        self._total = 0
        self._buffer = bytearray()
        self._started = 0

    def expire(self, now_ms):
        if self.active and self._diff(now_ms, self._started) >= self.timeout_ms:
            self.reset()
            return True
        return False

    def feed(self, frame, now_ms):
        try:
            if self.expire(now_ms):
                raise ProtocolError('TIMEOUT')
            kind, request_id, index, total, payload = decode_frame(frame)
            if kind != self.kind:
                raise ProtocolError('FRAME')
            if not self.active:
                if index != 0:
                    raise ProtocolError('ORDER')
                self._id, self._total, self._started = request_id, total, now_ms
            if request_id != self._id or total != self._total:
                raise ProtocolError('ID')
            offset = index * CHUNK_SIZE
            if offset < len(self._buffer):
                if self._buffer[offset:offset + len(payload)] != payload:
                    raise ProtocolError('ORDER')
                return None
            if offset != len(self._buffer):
                raise ProtocolError('ORDER')
            self._buffer.extend(payload)
            if len(self._buffer) == self._total:
                result = bytes(self._buffer)
                self.reset()
                return result
            return None
        except ProtocolError:
            self.reset()
            raise


class ProvisioningChannel:
    """Main-loop transport endpoint; no WLAN calls and no BLE IRQ work here."""

    def __init__(self, ticks_diff=None):
        self._diff = ticks_diff or getattr(time, 'ticks_diff', lambda a, b: a - b)
        self._assembler = Reassembler(REQUEST, ticks_diff=self._diff)
        self.reset()

    def reset(self):
        self._assembler.reset()
        self._id = 0
        self._request = None
        self._response = None
        self._awaiting = False
        self._op = None
        self._accepted_at = 0
        self._final_signature = None

    def expire(self, now_ms):
        self._assembler.expire(now_ms)
        if self._awaiting and self._diff(now_ms, self._accepted_at) >= RESULT_TIMEOUT_MS:
            self._request = None
            self._awaiting = False
            self._response = encode_response({'op': self._op, 'ok': False, 'error': 'TIMEOUT'})

    def next_request(self):
        if self._request is None:
            return None
        request = self._request
        self._request = None
        return self._id, request

    def set_result(self, request_id, value):
        if request_id != self._id or not self._awaiting:
            raise ProtocolError('ID')
        payload = encode_response(value)
        if value['op'] != self._op:
            raise ProtocolError('ID')
        self._response = payload
        self._awaiting = False
        self._request = None

    def receive(self, frame, now_ms):
        """Return one <=20-byte ACK/result fragment for the readable response char."""
        request_id, index = self._id or 1, 0
        try:
            self.expire(now_ms)
            kind, request_id, index, total, payload = decode_frame(frame)
            if kind == POLL:
                if request_id != self._id:
                    raise ProtocolError('ID')
                if self._response is None:
                    if not self._awaiting:
                        raise ProtocolError('ID')
                    return make_frame(PENDING, request_id, index)
                offset = index * CHUNK_SIZE
                return make_frame(RESPONSE, request_id, index, len(self._response),
                                  self._response[offset:offset + CHUNK_SIZE])
            if kind != REQUEST:
                raise ProtocolError('FRAME')
            signature = hashlib.sha256(frame).digest()
            if (request_id, index, total, signature) == self._final_signature:
                return make_frame(ACK, request_id, index, total)
            if request_id != self._id:
                if request_id != self._id + 1:
                    raise ProtocolError('ID')
                if self._assembler.active or self._awaiting:
                    raise ProtocolError('BUSY')
                if index != 0:
                    raise ProtocolError('ORDER')
                self._id = request_id
                self._request = self._response = self._final_signature = None
            elif not self._assembler.active:
                raise ProtocolError('ID')
            complete = self._assembler.feed(frame, now_ms)
            if complete is not None:
                self._request = decode_request(complete)
                self._op = self._request['op']
                self._awaiting = True
                self._accepted_at = now_ms
                self._final_signature = (request_id, index, total, signature)
            return make_frame(ACK, request_id, index, total)
        except ProtocolError as error:
            self._assembler.reset()
            return make_frame(ERROR, request_id, index, payload=error.code.encode())
''')

# ===== mpu6050.py =====
_install('mpu6050', '''
import struct
import time


class MPU6050:
    ADDRESS = 0x68
    ACCEL_LSB_PER_G = 16384
    GYRO_LSB_PER_DPS = 131

    def __init__(self, i2c, address=ADDRESS):
        self.i2c = i2c
        self.address = address
        self._buffer = bytearray(14)
        self.initialize()

    def _read_register(self, register):
        return self.i2c.readfrom_mem(self.address, register, 1)[0]

    def _write_register(self, register, value):
        self.i2c.writeto_mem(self.address, register, bytes((value,)))

    def identity(self):
        return self._read_register(0x75)

    def initialize(self):
        if self.identity() != 0x68:
            raise OSError('Unexpected MPU6050 WHO_AM_I')
        self._write_register(0x6B, 0x80)
        time.sleep_ms(200)
        self._write_register(0x6B, 0x01)
        self._write_register(0x6C, 0x00)
        self._write_register(0x1A, 0x03)
        self._write_register(0x19, 49)
        self._write_register(0x1B, 0x00)
        self._write_register(0x1C, 0x00)
        time.sleep_ms(100)
        expected = ((0x6B, 0x01), (0x6C, 0x00), (0x1A, 0x03),
                    (0x19, 49), (0x1B, 0x00), (0x1C, 0x00))
        for register, value in expected:
            if self._read_register(register) != value:
                raise OSError('MPU6050 configuration mismatch: 0x%02X' % register)

    def read_raw(self):
        self.i2c.readfrom_mem_into(self.address, 0x3B, self._buffer)
        ax, ay, az, temperature, gx, gy, gz = struct.unpack('>7h', self._buffer)
        return ax, ay, az, gx, gy, gz
''')

# ===== ble_peripheral.py =====
_install('ble_peripheral', '''
import bluetooth
import time

from provisioning import (CONTROL_UUID as PROVISION_CONTROL_UUID,
                          RESPONSE_UUID as PROVISION_RESPONSE_UUID,
                          FRAME_SIZE, ProvisioningChannel)


SERVICE_UUID = bluetooth.UUID('7a620001-4f7c-4a6b-9d31-2ebca945f010')
CONTROL_UUID = bluetooth.UUID('7a620002-4f7c-4a6b-9d31-2ebca945f010')
DATA_UUID = bluetooth.UUID('7a620003-4f7c-4a6b-9d31-2ebca945f010')
STATUS_UUID = bluetooth.UUID('7a620004-4f7c-4a6b-9d31-2ebca945f010')


class BLEPeripheral:
    def __init__(self):
        self._ble = bluetooth.BLE()
        self._connection = None
        self.session = 0
        self._commands = []
        self._overflow = False
        self._advertise_pending = False
        self._closed = False
        self._status = b'IDLE'
        self.provisioning = ProvisioningChannel(ticks_diff=time.ticks_diff)
        self._provision_session = self.session
        self._provision_frames = []
        self._provision_overflow = False
        self._provision_failed = False
        self._ble.active(True)
        service = (SERVICE_UUID, (
            (CONTROL_UUID, bluetooth.FLAG_WRITE),
            (DATA_UUID, bluetooth.FLAG_NOTIFY),
            (STATUS_UUID, bluetooth.FLAG_READ | bluetooth.FLAG_NOTIFY),
            (bluetooth.UUID(PROVISION_CONTROL_UUID), bluetooth.FLAG_WRITE),
            (bluetooth.UUID(PROVISION_RESPONSE_UUID), bluetooth.FLAG_READ),
        ))
        ((self._control_handle, self._data_handle,
          self._status_handle, self._provision_control_handle,
          self._provision_response_handle),) = self._ble.gatts_register_services((service,))
        self._ble.gatts_set_buffer(self._control_handle, 32)
        self._ble.gatts_write(self._status_handle, self._status)
        self._ble.gatts_set_buffer(self._provision_control_handle, FRAME_SIZE + 1)
        self._ble.gatts_set_buffer(self._provision_response_handle, FRAME_SIZE)
        self._ble.gatts_write(self._provision_response_handle, b'')
        self._ble.irq(self._irq)
        self._advertise()

    @property
    def connected(self):
        return self._connection is not None

    def _advertise(self):
        advertisement = b'\\x02\\x01\\x06' + b'\\x11\\x07' + bytes(SERVICE_UUID)
        name = b'MPU6050-BLE'
        response = bytes((len(name) + 1, 0x09)) + name
        self._ble.gap_advertise(100000, adv_data=advertisement, resp_data=response)

    def _irq(self, event, data):
        if event == 1:
            connection, _, _ = data
            if self._connection is not None:
                self._ble.gap_disconnect(connection)
                return
            self._connection = connection
            self.session += 1
            self._commands.clear()
            self._overflow = False
            self._provision_frames.clear()
            self._provision_overflow = self._provision_failed = False
            self._ble.gatts_write(self._provision_response_handle, b'')
            self._advertise_pending = False
            self._status = b'IDLE'
            self._ble.gatts_write(self._status_handle, self._status)
        elif event == 2:
            connection, _, _ = data
            if connection == self._connection:
                self._connection = None
                self.session += 1
                self._commands.clear()
                self._overflow = False
                self._provision_frames.clear()
                self._provision_overflow = self._provision_failed = False
                self._ble.gatts_write(self._provision_response_handle, b'')
                self._status = b'IDLE'
                self._advertise_pending = True
        elif event == 3:
            connection, handle = data
            if connection == self._connection and handle == self._control_handle:
                command = bytes(self._ble.gatts_read(handle))
                if len(self._commands) < 8:
                    self._commands.append(command)
                else:
                    self._overflow = True
            elif (connection == self._connection
                  and handle == self._provision_control_handle
                  and not self._provision_failed):
                if len(self._provision_frames) < 8:
                    self._provision_frames.append((self.session,
                        bytes(self._ble.gatts_read(handle))))
                else:
                    self._provision_overflow = True

    def poll(self):
        if self._closed:
            return
        if self._advertise_pending:
            self._advertise_pending = False
            self._ble.gatts_write(self._status_handle, b'IDLE')
            self._advertise()
        if self._overflow:
            self._overflow = False
            self.set_status(b'ERROR:COMMAND')
        if self._provision_session != self.session:
            self.provisioning.reset()
            self._provision_session = self.session
        if self._provision_overflow:
            self._provision_overflow = False
            self._provision_failed = True
            self._provision_frames.clear()
            self.provisioning.reset()
            self._ble.gatts_write(self._provision_response_handle, b'')
            if self.connected:
                self._ble.gap_disconnect(self._connection)
        if self._provision_failed:
            return
        self.provisioning.expire(time.ticks_ms())
        while self._provision_frames:
            session, frame = self._provision_frames.pop(0)
            if session == self.session and self.connected:
                response = self.provisioning.receive(frame, time.ticks_ms())
                if session == self.session and self.connected:
                    self._ble.gatts_write(self._provision_response_handle, response)

    def next_command(self):
        if self._commands:
            return self._commands.pop(0)
        return None

    def set_status(self, status):
        if status not in (b'IDLE', b'RUNNING', b'ERROR:SENSOR', b'ERROR:COMMAND'):
            raise ValueError('Invalid BLE status')
        self._status = status
        self._ble.gatts_write(self._status_handle, status)
        if self.connected:
            self._notify(self._status_handle, status)

    def _notify(self, handle, data):
        connection = self._connection
        if connection is None:
            return False
        try:
            self._ble.gatts_notify(connection, handle, data)
            return True
        except OSError:
            return False

    def notify_data(self, packet):
        if len(packet) != 18:
            raise ValueError('Expected an 18-byte sensor packet')
        return self._notify(self._data_handle, packet)

    def close(self):
        self._closed = True
        self._ble.irq(None)
        if self.connected:
            self._ble.gap_disconnect(self._connection)
        self._ble.gap_advertise(None)
        self._ble.active(False)
        self._connection = None
        self._commands.clear()
        self._provision_frames.clear()
        self.provisioning.reset()
''')

# ===== wifi_manager.py =====
_install('wifi_manager', '''
import time

from provisioning import MAX_APS, ProtocolError, encode_response


class WiFiManager:
    def __init__(self, wlan=None, *, timeout_ms=20000, clock=None, ticks_diff=None):
        if type(timeout_ms) is not int or not 1 <= timeout_ms <= 25000:
            raise ValueError('Wi-Fi 연결 제한 시간은 1~25000ms여야 합니다')
        self._failures = {-3: 'AUTH', -2: 'NO_AP', -1: 'NETWORK'}
        if wlan is None:
            import network
            wlan = network.WLAN(network.WLAN.IF_STA)
            for name, fallback, code in (('STAT_WRONG_PASSWORD', -3, 'AUTH'),
                                         ('STAT_NO_AP_FOUND', -2, 'NO_AP'),
                                         ('STAT_CONNECT_FAIL', -1, 'NETWORK')):
                self._failures[getattr(network, name, fallback)] = code
        self.wlan = wlan
        self._clock = clock or time.ticks_ms
        self._diff = ticks_diff or time.ticks_diff
        self._timeout_ms = timeout_ms
        self._connecting = False
        self._started = 0
        self._initial_status = None
        self._status_changed = False

    @staticmethod
    def _error(op, code):
        return {'op': op, 'ok': False, 'error': code}

    def scan(self):
        if self._connecting:
            return self._error('wifi_scan', 'BUSY')
        try:
            self.wlan.active(True)
            rows = self.wlan.scan()
            rows.sort(key=lambda row: row[3], reverse=True)
            aps = []
            seen = set()
            for row in rows:
                try:
                    ssid = row[0].decode('utf-8')
                except ValueError:
                    continue
                if '\\x00' in ssid or len(row[0]) > 32:
                    continue
                security = int(row[4])
                key = (ssid, security)
                if key in seen or not 0 <= security <= 255:
                    continue
                seen.add(key)
                aps.append({'ssid': ssid, 'rssi': max(-128, min(0, int(row[3]))),
                            'security': security})
                if len(aps) >= MAX_APS:
                    break
            result = {'op': 'wifi_scan', 'ok': True, 'aps': aps}
            # Bound both AP count and encoded size, including non-ASCII names.
            while True:
                try:
                    encode_response(result)
                    return result
                except ProtocolError as error:
                    if error.code != 'LIMIT' or not aps:
                        return self._error('wifi_scan', 'SCAN')
                    aps.pop()
        except (OSError, ValueError, TypeError, IndexError):
            return self._error('wifi_scan', 'SCAN')

    def status(self, op='wifi_status'):
        try:
            connected = bool(self.wlan.isconnected())
            ip = self.wlan.ifconfig()[0] if connected else None
            if ip == '0.0.0.0':
                connected, ip = False, None
            return {'op': op, 'ok': True, 'connected': connected, 'ip': ip}
        except OSError:
            return self._error(op, 'NETWORK')

    def begin_connect(self, ssid, password):
        if self._connecting:
            return self._error('wifi_connect', 'BUSY')
        try:
            self.wlan.active(True)
            self.wlan.disconnect()
            try:
                self.wlan.config(reconnects=0)
            except (OSError, ValueError, TypeError):
                # Firmware-specific retry configuration is optional; our deadline is not.
                pass
            self._initial_status = self.wlan.status()
            self._status_changed = False
            self._started = self._clock()
            self._connecting = True
            self.wlan.connect(ssid, password)
            return None
        except (OSError, ValueError, TypeError):
            self.cancel_connect()
            return self._error('wifi_connect', 'NETWORK')

    def cancel_connect(self):
        if self._connecting:
            self._connecting = False
            try:
                self.wlan.disconnect()
            except OSError:
                pass

    def poll(self):
        if not self._connecting:
            return None
        if self._diff(self._clock(), self._started) >= self._timeout_ms:
            self.cancel_connect()
            return self._error('wifi_connect', 'TIMEOUT')
        status = self.status('wifi_connect')
        if status['ok'] and status['connected']:
            self._connecting = False
            return status
        try:
            code = self.wlan.status()
        except OSError:
            self.cancel_connect()
            return self._error('wifi_connect', 'NETWORK')
        if code != self._initial_status:
            self._status_changed = True
        # ESP32 may retain the previous failure until the new attempt finishes.
        # An unchanged failure cannot be attributed to this attempt; the deadline
        # bounds that ambiguity even if intermediate transitions were missed.
        failure = self._failures.get(code) if self._status_changed else None
        if not status['ok']:
            failure = 'NETWORK'
        if failure is not None:
            self.cancel_connect()
            return self._error('wifi_connect', failure)
        return None
''')

# ===== mqtt_publisher.py =====
_install('mqtt_publisher', '''
import json
import time


class PublishError(Exception):
    pass


class MQTTPublisher:
    """Bounded, synchronous stage-4 transport; not the main application loop."""

    def __init__(self, settings, *, client_factory=None, tls_module=None,
                 clock=None, ticks_diff=None, timeout=5, max_attempts=3):
        if not 1 <= timeout <= 10 or not 1 <= max_attempts <= 5:
            raise ValueError('Invalid transport limits')
        self.settings = settings
        self.config = settings['mqtt']
        if client_factory is None:
            from umqtt.simple import MQTTClient
            client_factory = MQTTClient
        if tls_module is None:
            import ssl
            tls_module = ssl
        self._factory = client_factory
        self._ssl = tls_module
        self._clock = clock or time.ticks_ms
        self._diff = ticks_diff or time.ticks_diff
        self.timeout = timeout
        self.max_attempts = max_attempts
        self.client = None
        self.pending = None
        self.dropped = 0
        self.attempts = 0
        self._failed_at = None
        self._last_io = 0

    def close(self):
        client, self.client = self.client, None
        if client is not None:
            try:
                client.sock.close()
            except Exception:
                pass

    def connect(self):
        self.close()
        failed = False
        try:
            # Never disable CA validation. server_hostname is supplied by umqtt.
            context = self._ssl.SSLContext(self._ssl.PROTOCOL_TLS_CLIENT)
            context.verify_mode = self._ssl.CERT_REQUIRED
            context.load_verify_locations(cafile=self.config['ca_file'])
            c = self._factory(self.config['client_id'].encode(), self.config['host'],
                              port=self.config['port'],
                              user=self.config['username'].encode(),
                              password=self.config['password'].encode(),
                              keepalive=self.config['keepalive'], ssl=context)
            self.client = c
            if self.settings.get('mqtt_will') is not None:
                c.set_last_will(self.config['topics']['status'].encode(),
                                self.settings['mqtt_will'], retain=True, qos=0)
            c.connect(timeout=self.timeout)
            command_topic = self.config['topics'].get('cmd')
            if command_topic:
                c.set_callback(self.settings['on_command'])
                c.subscribe(command_topic.encode(), qos=0)
            # umqtt sets timeout on the TCP socket before TLS wrapping;
            # MicroPython SSLSocket has no settimeout method.
            self._last_io = self._clock()
        except Exception:
            failed = True
        if failed:
            self.close()
            raise PublishError('MQTT_TLS_CONNECT_FAILED')

    def enqueue(self, payload):
        if not isinstance(payload, bytes) or not 1 <= len(payload) <= 1024:
            raise ValueError('Invalid payload size/type')
        if self.pending is not None:
            self.dropped += 1
        self.pending = payload

    def service(self):
        """At most one connect/publish/ping per call; retry budget is finite."""
        now = self._clock()
        if self.client is None:
            if self.attempts >= self.max_attempts:
                return 'EXHAUSTED'
            if self._failed_at is not None:
                delay = min(1000 * (2 ** max(0, self.attempts - 1)), 8000)
                if self._diff(now, self._failed_at) < delay:
                    return 'BACKOFF'
            self.attempts += 1
            try:
                self.connect()
                # Budget consecutive connection failures, not the device lifetime.
                self.attempts = 0
                self._failed_at = None
                return 'CONNECTED'
            except PublishError:
                self._failed_at = self._clock()
                return 'CONNECT_FAILED'
        failed = False
        try:
            if self.pending is not None:
                payload, self.pending = self.pending, None
                # QoS 0: a successful write is not proof of broker delivery.
                self.client.publish(self.config['topics']['data'].encode(),
                                    payload, retain=False, qos=0)
                self._last_io = self._clock()
                return 'PUBLISHED'
            if self._diff(now, self._last_io) >= self.config['keepalive'] * 500:
                self.client.ping()
                self.client.wait_msg()  # PINGRESP, bounded by socket timeout
                self._last_io = self._clock()
                return 'PING'
            return 'IDLE'
        except Exception:
            failed = True
        if failed:
            self.close()
            self._failed_at = self._clock()
            return 'NETWORK_FAILED'

    def poll_commands(self):
        """Called by the sole network worker even during continuous publishing."""
        if self.client is None or not self.config['topics'].get('cmd'):
            return True
        failed = False
        try:
            self.client.check_msg()
        except Exception:
            failed = True
        if failed:
            self.close()
            self._failed_at = self._clock()
            return False
        return True

    def publish_status(self, payload):
        failed = False
        try:
            self.client.publish(self.config['topics']['status'].encode(),
                                payload, retain=True, qos=0)
            self._last_io = self._clock()
        except Exception:
            failed = True
        if failed:
            self.close()
            raise PublishError('MQTT_STATUS_FAILED')


def sensor_payload(device_id, session_id, sequence, elapsed_ms, raw):
    return json.dumps({
        'schema_version': 1, 'device_id': device_id, 'session_id': session_id,
        'sequence': sequence, 'elapsed_ms': elapsed_ms,
        'acceleration_g': [value / 16384 for value in raw[:3]],
        'angular_rate_dps': [value / 131 for value in raw[3:]],
    }).encode('utf-8')


def batch_payload(device_id, session_id, samples):
    if len(samples) != 4:
        raise ValueError('Invalid batch size')
    payload = json.dumps({
        'schema_version': 2, 'device_id': device_id,
        'session_id': session_id, 'samples': samples,
    }).encode('utf-8')
    if len(payload) > 1024:
        raise ValueError('Invalid batch size')
    return payload


def sensor_sample(sequence, elapsed_ms, raw):
    return {
        'sequence': sequence, 'elapsed_ms': elapsed_ms,
        'acceleration_g': [value / 16384 for value in raw[:3]],
        'angular_rate_dps': [value / 131 for value in raw[3:]],
    }
''')

# ===== rgb_led.py =====
_install('rgb_led', '''
"""Validated window-angle command and GPIO48 NeoPixel output."""
import json
import math


def decode_angle(payload):
    if not isinstance(payload, bytes) or not 1 <= len(payload) <= 128:
        return None
    try:
        value = json.loads(payload)
        angle = value.get('angle') if isinstance(value, dict) else None
        if type(angle) not in (int, float) or not math.isfinite(angle):
            return None
        return max(0, min(90, angle))
    except (ValueError, TypeError, UnicodeError, OverflowError):
        return None


def angle_to_rgb(angle):
    k = max(0, min(1, angle / 90))
    return (int(40 * k), 0, int(40 * (1 - k)))


class RGBLed:
    def __init__(self, pin):
        # This board's GPIO48 RGB LED was physically verified with R/G/B tests.
        if type(pin) is not int or pin != 48:
            raise ValueError('RGB_PIN_NOT_VERIFIED')
        from machine import Pin
        from neopixel import NeoPixel
        self.pixel = NeoPixel(Pin(pin, Pin.OUT), 1)
        self.angle = None
        self.rgb = (0, 0, 0)
        self.commands = 0
        self.off()

    def apply(self, angle):
        self.angle = angle
        self.rgb = angle_to_rgb(angle)
        self.pixel[0] = self.rgb
        self.pixel.write()
        self.commands += 1

    def off(self):
        self.pixel[0] = (0, 0, 0)
        self.pixel.write()
        self.rgb = (0, 0, 0)
''')

# ===== twin_orientation.py =====
_install('twin_orientation', '''
"""Window-mounted IMU: body +Y upward, front facing the room.

alpha: signed relative heading about body Y (gyro integration, not compass).
beta/gamma: gravity-based tilt angles, not a general 3D attitude solution.
windowAngle: absolute relative heading, limited to 0..180 degrees.
"""
import math

INTERVAL_MS = 200
CALIBRATION_MS = 2000
MAX_GAP_MS = 250


class WindowOrientation:
    def __init__(self):
        self.reset()

    def reset(self):
        self.last_ms = None
        self.calibration_start = None
        self.bias_sum = 0.0
        self.bias_count = 0
        self.bias = 0.0
        self.angle = 0.0
        self.ready = False
        self.previous_rate = 0.0
        self.calibration_rates = None

    def update(self, raw, elapsed_ms):
        ax, ay, az = [v / 16384 for v in raw[:3]]
        gx, gy, gz = [v / 131 for v in raw[3:]]
        dt = None if self.last_ms is None else elapsed_ms - self.last_ms
        if dt is not None and (dt <= 0 or dt > MAX_GAP_MS):
            # Never integrate an unobserved scan/network pause as real rotation.
            self.reset()
        self.last_ms = elapsed_ms
        if not self.ready:
            gravity = ax * ax + ay * ay + az * az
            # Some stationary MPU6050 units have several deg/s of zero bias.
            # Detect changing rates, rather than rejecting that bias as motion.
            rates = (gx, gy, gz)
            stable = (self.calibration_rates is None or
                      max(abs(a - b) for a, b in zip(rates, self.calibration_rates)) <= 1.5)
            still = 0.81 <= gravity <= 1.21 and max(abs(v) for v in rates) <= 15 and stable
            if not still:
                self.calibration_start = None
                self.bias_sum = 0.0
                self.bias_count = 0
                self.calibration_rates = rates if max(abs(v) for v in rates) <= 15 else None
                return None
            if self.calibration_start is None:
                self.calibration_start = elapsed_ms
                self.calibration_rates = rates
            self.bias_sum += gy
            self.bias_count += 1
            if elapsed_ms - self.calibration_start < CALIBRATION_MS:
                return None
            self.bias = self.bias_sum / self.bias_count
            self.ready = True
            self.previous_rate = gy - self.bias
        else:
            rate = gy - self.bias
            self.angle += (self.previous_rate + rate) * 0.5 * dt / 1000
            self.previous_rate = rate
        # Relative shortest heading, matching the phone's 0..180 angle contract.
        heading = (self.angle + 180) % 360 - 180
        scale = 180 / math.pi
        return {
            'ax': round(ax, 4), 'ay': round(ay, 4), 'az': round(az, 4),
            'alpha': round(heading, 2),
            'beta': round(math.atan2(-az, ay) * scale, 2),
            'gamma': round(math.atan2(ax, math.sqrt(ay * ay + az * az)) * scale, 2),
            'windowAngle': round(abs(heading), 2),
        }
''')

# ===== mqtt_worker.py =====
_install('mqtt_worker', '''
"""Single network worker: DNS/TLS never run on the sensor/BLE loop.

A watchdog invalidates output after a stalled operation. A stuck native DNS
call cannot be killed safely; no replacement thread is spawned in that case.
"""
import _thread
import time
import json

from mqtt_publisher import MQTTPublisher


def sync_clock():
    import machine
    import socket
    import struct
    import os
    # Numeric NTP address avoids a second, unbounded DNS lookup.
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.settimeout(3)
        packet = bytearray(48)
        packet[0] = 0x23
        nonce = os.urandom(8)
        packet[40:48] = nonce
        # Connected UDP filters other endpoints; the nonce binds this response.
        sock.connect(('162.159.200.1', 123))
        sock.send(packet)
        response = sock.recv(49)
        if (len(response) != 48 or response[0] & 7 != 4
                or ((response[0] >> 3) & 7) not in (3, 4)
                or response[0] >> 6 == 3 or not 1 <= response[1] <= 15
                or response[24:32] != nonce):
            raise ValueError('NTP_INVALID')
        seconds = struct.unpack('!I', response[40:44])[0]
        epoch = 3155673600 if time.gmtime(0)[0] == 2000 else 2208988800
        utc = time.gmtime(seconds - epoch)
        if not 2024 <= utc[0] <= 2099:
            raise ValueError('NTP_INVALID')
        machine.RTC().datetime((utc[0], utc[1], utc[2], utc[6], utc[3], utc[4], utc[5], 0))
    finally:
        sock.close()


class MQTTWorker:
    def __init__(self, settings, *, publisher_factory=MQTTPublisher,
                 synchronizer=sync_clock, clock=None, ticks_diff=None,
                 lock=None, launch=None):
        self._settings = settings
        self._factory = publisher_factory
        self._sync = synchronizer
        self._clock = clock or time.ticks_ms
        self._diff = ticks_diff or time.ticks_diff
        self._lock = lock or _thread.allocate_lock()
        self._launch = launch or _thread.start_new_thread
        self._started = False
        self._closed = False
        self._enabled = False
        self._online = False
        self._paused = False
        self._generation = 0
        self._pending = None
        self._status = None
        self._busy_since = None
        self._stalled = False
        self.state = 'IDLE'
        self.dropped = 0
        self._publisher = None
        self._publisher_generation = -1
        self._clock_synced = False
        self._command = None

    def _receive_command(self, generation, topic, payload):
        expected = self._settings['mqtt']['topics'].get('cmd')
        if not expected or topic != expected.encode():
            return
        from rgb_led import decode_angle
        angle = decode_angle(payload)
        if angle is None:
            return
        with self._lock:
            if (generation == self._generation and self._enabled and self._online
                    and not self._paused and not self._closed and not self._stalled):
                self._command = (generation, angle)

    def take_command(self):
        with self._lock:
            command, self._command = self._command, None
            if (command is not None and command[0] == self._generation
                    and self._enabled and self._online and not self._paused
                    and not self._closed and not self._stalled):
                return command[1]
        return None

    def configure(self, enabled, online, paused=False):
        with self._lock:
            changed = (enabled, online, paused) != (self._enabled, self._online, self._paused)
            if changed:
                self._generation += 1
                self._pending = None
                self._command = None
                self._enabled, self._online, self._paused = enabled, online, paused
            if self._busy_since is not None and self._diff(self._clock(), self._busy_since) >= 15000:
                self._stalled = True
                self._pending = None
                self.state = 'STALLED'
        if enabled and not self._started and not self._closed:
            self._started = True
            try:
                self._launch(self._run, ())
            except Exception:
                self.state = 'WORKER_FAILED'
                self._closed = True

    def enqueue(self, payload):
        if not isinstance(payload, bytes) or not 1 <= len(payload) <= 1024:
            raise ValueError('Invalid payload')
        with self._lock:
            if self._closed or self._stalled or not self._enabled or not self._online or self._paused:
                self.dropped += 1
                return
            if self._pending is not None:
                self.dropped += 1
            self._pending = payload

    def status(self, payload):
        with self._lock:
            self._status = payload

    def discard(self):
        with self._lock:
            self._generation += 1
            self._pending = None
            self._command = None

    def close(self):
        with self._lock:
            self._closed = True
            self._generation += 1
            self._pending = None
            self._command = None

    def _cycle(self):
        with self._lock:
            generation = self._generation
            active = self._enabled and self._online and not self._paused and not self._closed
            stalled = self._stalled
            payload, self._pending = self._pending, None
            status = self._status
            self._busy_since = self._clock()
        try:
            if self._publisher is not None and (not active or generation != self._publisher_generation or stalled):
                self._publisher.close()
                self._publisher = None
            if not active or stalled:
                if not stalled:
                    self.state = 'IDLE'
                return
            if self._publisher is None:
                if not self._clock_synced:
                    self.state = 'TIME_SYNC'
                    self._sync()
                    self._clock_synced = True
                settings = dict(self._settings)
                if settings['mqtt'].get('topics', {}).get('cmd'):
                    settings['on_command'] = lambda topic, message: self._receive_command(
                        generation, topic, message)
                if status is not None:
                    will = json.loads(status)
                    will['mqtt'] = 'OFFLINE'
                    will['running'] = False
                    settings['mqtt_will'] = json.dumps(will).encode()
                self._publisher = self._factory(settings)
                self._publisher_generation = generation
            # Recheck after potentially slow time sync / factory creation.
            with self._lock:
                if generation != self._generation or self._stalled or self._closed:
                    return
            if payload is not None and self._publisher.client is not None:
                self._publisher.enqueue(payload)
            elif payload is not None:
                with self._lock:
                    self.dropped += 1
            self.state = self._publisher.service()
            with self._lock:
                valid = generation == self._generation and not self._stalled and not self._closed
            if valid and self._settings['mqtt'].get('topics', {}).get('cmd'):
                if not self._publisher.poll_commands():
                    self.state = 'NETWORK_FAILED'
                    return
            if self.state == 'CONNECTED' and valid:
                # Status/LWT share a session identity, separate from sensor data.
                if status is not None:
                    self._publisher.publish_status(status)
            elif self._publisher.client is not None and status is not None and valid:
                with self._lock:
                    changed = self._status != getattr(self, '_sent_status', None)
                if changed:
                    self._publisher.publish_status(status)
            if valid:
                self._sent_status = status
                if self.state not in ('NETWORK_FAILED', 'CONNECT_FAILED', 'BACKOFF', 'EXHAUSTED'):
                    self._sync_failures = 0
        except Exception:
            if self._publisher is not None:
                self._publisher.close()
            self._publisher = None
            self.state = 'NETWORK_FAILED'
            # Consecutive operation exceptions have a finite budget; no hot retry loop.
            self._sync_failures = getattr(self, '_sync_failures', 0) + 1
            if self._sync_failures >= 3:
                self._stalled = True
                self.state = 'EXHAUSTED'
        finally:
            with self._lock:
                self._busy_since = None
                if self._stalled:
                    self._pending = None
                    if self.state != 'EXHAUSTED':
                        self.state = 'STALLED'

    def _run(self):
        try:
            while not self._closed:
                self._cycle()
                time.sleep_ms(1000 if self.state in ('NETWORK_FAILED', 'EXHAUSTED', 'STALLED') else 20)
        finally:
            if self._publisher is not None:
                self._publisher.close()
''')

# ===== app.py =====
_install('app', '''
import asyncio
import struct
import time

from machine import I2C, Pin
from ble_peripheral import BLEPeripheral
from mpu6050 import MPU6050
from provisioning import ProtocolError


class SensorApp:
    PERIOD_MS = 50

    def __init__(self, wifi=None, mqtt=None, settings=None):
        self.i2c = I2C(0, sda=Pin(8), scl=Pin(9), freq=100000)
        self.ble = BLEPeripheral()
        self.sensor = None
        self.running = False
        self._session = self.ble.session
        self._sequence = 0
        self._elapsed = 0
        self._last_tick = time.ticks_ms()
        self._next_sample = 0
        self.wifi = wifi
        self._pending_wifi = None
        self._scan_paused = False
        self.mqtt = mqtt
        self._mqtt_settings = settings
        self.mode = 'ble'
        self._mqtt_session = ''
        self._mqtt_status_cache = None
        self._mqtt_batch = []
        self._mqtt_batch_context = None
        self._twin = None
        self._twin_next_publish = 0
        self._led = None

    def _mqtt_step(self):
        if self.mqtt is None:
            return
        online = (self._pending_wifi is None and self.wifi is not None
                  and self.wifi.status().get('connected', False))
        context = (self.mode, online, self._scan_paused)
        if context != self._mqtt_batch_context:
            self._mqtt_batch = []
            self._mqtt_batch_context = context
        if self._led is not None and self.mode == 'mqtt' and online and not self._scan_paused:
            angle = self.mqtt.take_command()
            if angle is not None:
                self._led.apply(angle)
        status = (self.running, self._scan_paused, online, self._mqtt_session,
                  self._led.commands if self._led is not None else 0)
        if status != self._mqtt_status_cache:
            import json
            message = {
                'schema_version': 1, 'device_id': self._mqtt_settings['device_id'],
                'session_id': self._mqtt_session, 'running': self.running,
                'paused': self._scan_paused, 'wifi': online, 'mqtt': 'ONLINE',
            }
            if self._led is not None:
                message['led'] = {'angle': self._led.angle, 'rgb': self._led.rgb,
                                  'commands': self._led.commands}
            self.mqtt.status(json.dumps(message).encode())
            self._mqtt_status_cache = status
        self.mqtt.configure(self.mode == 'mqtt', online, self._scan_paused)

    def _set_mode(self, mode):
        if mode == self.mode:
            return
        if self.running:
            self.ble.set_status(b'ERROR:COMMAND')
            return
        if mode == 'mqtt' and self.mqtt is None:
            try:
                from settings import load_settings
                from mqtt_worker import MQTTWorker
                self._mqtt_settings = load_settings()
                if 'rgb_pin' in self._mqtt_settings:
                    from rgb_led import RGBLed
                    self._led = RGBLed(self._mqtt_settings['rgb_pin'])
                self.mqtt = MQTTWorker(self._mqtt_settings)
            except Exception:
                self.ble.set_status(b'ERROR:COMMAND')
                return
        self.mode = mode
        if self.mqtt is not None:
            self.mqtt.discard()
        self._mqtt_step()
        self.ble.set_status(b'IDLE')

    def _command(self, command):
        if command == b'stop':
            self.running = False
            self._mqtt_batch = []
            if self.mqtt is not None:
                self.mqtt.discard()
            self.ble.set_status(b'IDLE')
        elif command == b'start':
            if self.mode == 'mqtt' and self._scan_paused:
                return
            if not self.running:
                session = self.ble.session
                try:
                    if self.sensor is None:
                        self.sensor = MPU6050(self.i2c)
                    else:
                        self.sensor.initialize()
                except OSError as error:
                    print('Sensor initialization error:', error)
                    self.running = False
                    if self.ble.connected and session == self.ble.session:
                        self.ble.set_status(b'ERROR:SENSOR')
                    return
                if not self.ble.connected or session != self.ble.session:
                    return
                self._sequence = 0
                self._mqtt_batch = []
                self._elapsed = 0
                self._last_tick = time.ticks_ms()
                self._next_sample = 0
                if self.mode == 'mqtt':
                    import os
                    self._mqtt_session = ''.join('%02x' % byte for byte in os.urandom(8))
                    self.mqtt.discard()
                    self._twin = None
                    if self._mqtt_settings.get('twin', False):
                        from twin_orientation import WindowOrientation
                        self._twin = WindowOrientation()
                    self._twin_next_publish = 0
                self.running = True
            self.ble.set_status(b'RUNNING')
        elif command in (b'mqtt', b'ble'):
            self._set_mode(command.decode())
        else:
            self.ble.set_status(b'ERROR:COMMAND')

    def _check_session(self):
        if self._session != self.ble.session or not self.ble.connected:
            if self.mode == 'ble':
                self.running = False
            self._session = self.ble.session
            if self._pending_wifi is not None and self.wifi is not None:
                self.wifi.cancel_connect()
            self._pending_wifi = None

    def _finish_wifi(self, session, request_id, result):
        if session != self.ble.session or not self.ble.connected:
            return
        try:
            self.ble.provisioning.set_result(request_id, result)
        except ProtocolError as error:
            if error.code != 'ID':
                try:
                    self.ble.provisioning.set_result(request_id,
                        {'op': result['op'], 'ok': False, 'error': 'INTERNAL'})
                except ProtocolError:
                    pass

    def _scan_wifi(self):
        was_running = self.running
        self._scan_paused = True
        self._mqtt_step()
        try:
            result = self.wifi.scan()
        finally:
            # Process commands received during the synchronous scan before resume.
            self.ble.poll()
            self._check_session()
            commands = []
            while True:
                command = self.ble.next_command()
                if command is None:
                    break
                commands.append(command)
            if b'stop' in commands:
                commands = [command for command in commands if command != b'start']
            for command in commands:
                if self.ble.connected:
                    self._command(command)
            self._scan_paused = False
            self._mqtt_step()
        if not result['ok'] and was_running:
            self.running = False
            if self.ble.connected:
                self.ble.set_status(b'IDLE')
        return result

    def _wifi_step(self):
        if self._pending_wifi is not None:
            session, request_id = self._pending_wifi
            result = self.wifi.poll()
            if result is not None:
                self._pending_wifi = None
                self._finish_wifi(session, request_id, result)
        accepted = self.ble.provisioning.next_request()
        if accepted is None:
            return
        request_id, request = accepted
        session = self.ble.session
        op = request['op']
        if op == 'measurement':
            action = request['action']
            if action != 'status':
                self._command(action.encode())
            applied = (action == 'status'
                or (action in ('mqtt', 'ble') and self.mode == action)
                or (action == 'start' and self.running)
                or (action == 'stop' and not self.running))
            if not applied:
                self._finish_wifi(session, request_id, {
                    'op': op, 'ok': False, 'error': 'BUSY' if self.running else 'INTERNAL'})
                return
            result = {'op': op, 'ok': True, 'mode': self.mode, 'running': self.running,
                      'mqtt': self.mqtt.state if self.mqtt is not None else 'IDLE',
                      'session_id': self._mqtt_session, 'sequence': self._sequence,
                      'dropped': self.mqtt.dropped if self.mqtt is not None else 0}
            self._finish_wifi(session, request_id, result)
            return
        try:
            if self.wifi is None:
                from wifi_manager import WiFiManager
                self.wifi = WiFiManager()
            if op == 'wifi_scan':
                result = self._scan_wifi()
            elif op == 'wifi_connect':
                self._mqtt_batch = []
                if self.mqtt is not None:
                    self.mqtt.discard()
                result = self.wifi.begin_connect(request['ssid'], request['password'])
                if result is None:
                    self._pending_wifi = (session, request_id)
                    return
            else:
                result = self.wifi.status()
        except (OSError, ValueError, TypeError):
            result = {'op': op, 'ok': False, 'error': 'NETWORK'}
            if op == 'wifi_scan':
                self.running = False
                if self.ble.connected:
                    self.ble.set_status(b'IDLE')
        self._finish_wifi(session, request_id, result)

    def step(self):
        self.ble.poll()
        self._check_session()
        command = self.ble.next_command()
        if command is not None and self.ble.connected:
            self._command(command)
        self._wifi_step()
        self._mqtt_step()
        if not self.running or self._scan_paused:
            return
        now = time.ticks_ms()
        self._elapsed += time.ticks_diff(now, self._last_tick)
        self._last_tick = now
        if self._elapsed < self._next_sample:
            return
        session = self.ble.session
        try:
            axes = self.sensor.read_raw()
        except OSError as error:
            print('Sensor read error:', error)
            self.running = False
            self._mqtt_batch = []
            if self.mqtt is not None:
                self.mqtt.discard()
            if self.ble.connected and session == self.ble.session:
                self.ble.set_status(b'ERROR:SENSOR')
            return
        if self.mode == 'ble' and (session != self.ble.session or not self.ble.connected):
            self.running = False
            return
        if self.mode == 'mqtt' and self._twin is not None:
            import json
            from twin_orientation import INTERVAL_MS
            pose = self._twin.update(axes, self._elapsed)
            if pose is not None and self._elapsed >= self._twin_next_publish:
                # MicroPython's epoch varies by port. Publish explicit Unix ms.
                epoch_offset = 946684800 if time.gmtime(0)[0] == 2000 else 0
                pose['t'] = int((time.time() + epoch_offset) * 1000)
                self.mqtt.enqueue(json.dumps(pose).encode())
                self._twin_next_publish = self._elapsed + INTERVAL_MS
        elif self.mode == 'mqtt':
            from mqtt_publisher import sensor_sample, batch_payload
            self._mqtt_batch.append(sensor_sample(
                self._sequence, self._elapsed & 0xFFFFFFFF, axes))
            if len(self._mqtt_batch) == 4:
                samples, self._mqtt_batch = self._mqtt_batch, []
                try:
                    self.mqtt.enqueue(batch_payload(self._mqtt_settings['device_id'],
                        self._mqtt_session, samples))
                except (ValueError, TypeError):
                    # A bad/oversized payload must not terminate BLE control.
                    self.running = False
                    self.mqtt.discard()
                    self.ble.set_status(b'ERROR:COMMAND')
                    return
        else:
            packet = struct.pack('<HI6h', self._sequence, self._elapsed & 0xFFFFFFFF, *axes)
            self.ble.notify_data(packet)
        self._sequence = (self._sequence + 1) & 0xFFFF
        self._next_sample += self.PERIOD_MS
        if self._next_sample <= self._elapsed:
            self._next_sample = self._elapsed + self.PERIOD_MS

    async def run(self, duration_ms=None):
        started = time.ticks_ms()
        try:
            while duration_ms is None or time.ticks_diff(time.ticks_ms(), started) < duration_ms:
                self.step()
                await asyncio.sleep_ms(2)
        finally:
            self.running = False
            self._mqtt_batch = []
            if self.mqtt is not None:
                self.mqtt.close()
            if self._led is not None:
                self._led.off()
            if self.wifi is not None:
                self.wifi.cancel_connect()
            self.ble.close()
            print('Sensor app finished; BLE off')


def run(duration_ms=None):
    asyncio.run(SensorApp().run(duration_ms))
''')


# 정상 부팅 시 실행. import로 불러오면 main(duration_ms=...)로 유한 검사 가능.
def main(duration_ms=None):
    from app import run
    run(duration_ms=duration_ms)


if __name__ == '__main__':
    main()
