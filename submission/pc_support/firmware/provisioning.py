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
    return (isinstance(value, str) and '\x00' not in value
            and (0 if allow_empty else 1) <= _utf8_size(value) <= 32)


def decode_request(payload):
    value = _json_load(payload, MAX_REQUEST)
    op = value.get('op')
    if op not in OPERATIONS:
        raise ProtocolError('REQUEST')
    if op == 'wifi_connect':
        if (set(value) != {'op', 'ssid', 'password'} or not _ssid(value['ssid'])
                or not isinstance(value['password'], str) or '\x00' in value['password']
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
