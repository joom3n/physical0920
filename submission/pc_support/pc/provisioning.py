import asyncio
import math
import time

from firmware.provisioning import (
    ACK, CONTROL_UUID, ERROR, PENDING, POLL, REQUEST, RESPONSE, RESPONSE_UUID,
    ProtocolError, Reassembler, decode_frame, decode_response, encode_request,
    fragments, make_frame,
)


class ProvisioningClient:
    """Use an already-connected Bleak-compatible client, one request at a time.

    The control characteristic is WRITE; the response characteristic is READ.
    Writes confirm ATT delivery only. Matching ACKs confirm complete fragment
    acceptance; POLL/RESPONSE separately confirms application processing.
    After any failed/cancelled exchange reconnect and create a new instance.
    """

    def __init__(self, client, *, timeout=30.0, frame_timeout=1.0,
                 retries=2, poll_interval=0.02):
        for value in (timeout, frame_timeout, poll_interval):
            if not math.isfinite(value) or value <= 0:
                raise ValueError('전송 제한 시간·간격은 유한한 양수여야 합니다')
        if type(retries) is not int or not 0 <= retries <= 5:
            raise ValueError('프레임 재시도는 0~5회여야 합니다')
        self._client = client
        self._timeout = timeout
        self._frame_timeout = frame_timeout
        self._retries = retries
        self._poll_interval = poll_interval
        self._lock = asyncio.Lock()
        self._next_id = 1
        self._broken = False

    async def _exchange(self, frame, kinds):
        _, request_id, index, total, _ = decode_frame(frame)
        for _ in range(self._retries + 1):
            if not self._client.is_connected:
                raise ConnectionError('BLE 설정 연결이 끊겼습니다')
            deadline = time.monotonic() + self._frame_timeout
            try:
                await asyncio.wait_for(self._client.write_gatt_char(
                    CONTROL_UUID, frame, response=True), self._frame_timeout)
                while time.monotonic() < deadline:
                    remaining = max(0.001, deadline - time.monotonic())
                    response = await asyncio.wait_for(
                        self._client.read_gatt_char(RESPONSE_UUID), remaining)
                    if response:
                        result = decode_frame(response)
                        kind, received_id, received_index, received_total, payload = result
                        if received_id == request_id and received_index == index:
                            if kind == ERROR:
                                raise ProtocolError(payload.decode('ascii'))
                            if kind in kinds and (kind != ACK or received_total == total):
                                return result
                    await asyncio.sleep(self._poll_interval)
            except TimeoutError:
                continue
        raise TimeoutError('BLE 설정 프레임 확인 시간 초과')

    async def _perform(self, request_id, payload, operation):
        for frame in fragments(REQUEST, request_id, payload):
            await self._exchange(frame, (ACK,))
        receiver = Reassembler(RESPONSE)
        index = 0
        while True:
            frame = make_frame(POLL, request_id, index)
            kind, _, _, total, chunk = await self._exchange(frame, (RESPONSE, PENDING))
            if kind == PENDING:
                await asyncio.sleep(self._poll_interval)
                continue
            complete = receiver.feed(make_frame(RESPONSE, request_id, index, total, chunk),
                                     int(time.monotonic() * 1000))
            if complete is not None:
                result = decode_response(complete)
                if result['op'] != operation:
                    raise ProtocolError('ID')
                return result
            index += 1

    async def request(self, operation, *, ssid=None, password=None, action=None):
        # Local validation errors do not consume an ID or send any bytes.
        payload = encode_request(operation, ssid, password, action)
        async with self._lock:
            if self._broken or self._next_id > 65535:
                raise ConnectionError('BLE 설정 연결을 새로 맺어야 합니다')
            request_id = self._next_id
            self._next_id += 1
            try:
                return await asyncio.wait_for(
                    self._perform(request_id, payload, operation), self._timeout)
            except asyncio.CancelledError:
                self._broken = True
                raise
            except TimeoutError:
                self._broken = True
                raise TimeoutError('BLE 설정 요청 시간 초과') from None
            except ProtocolError:
                self._broken = True
                raise
            except Exception:
                self._broken = True
                raise ConnectionError('BLE 설정 전송 실패') from None
