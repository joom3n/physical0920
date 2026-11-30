import asyncio

from bleak import BleakClient, BleakScanner

from .protocol import (CONTROL_UUID, DATA_UUID, SERVICE_UUID, STATUS_UUID,
                       SequenceTracker, decode_packet, decode_status)


async def discover_devices(timeout=5):
    results = await BleakScanner.discover(timeout=timeout, return_adv=True)
    return [device for device, advertisement in results.values()
            if SERVICE_UUID in [uuid.lower() for uuid in advertisement.service_uuids]]


class SensorClient:
    START_BUFFER_LIMIT = 32
    def __init__(self, on_sample, on_status=print, on_warning=print,
                 client_factory=BleakClient):
        self.on_sample = on_sample
        self.on_status = on_status
        self.on_warning = on_warning
        self._factory = client_factory
        self._client = None
        self._ready = False
        self.running = False
        self.status = None
        self._sequence = SequenceTracker()
        self._lock = asyncio.Lock()
        self._pending = None
        self._starting = False
        self._start_buffer = []

    @property
    def connected(self):
        return self._ready and self._client is not None and self._client.is_connected

    async def connect(self, device):
        if self._client is not None:
            await self.disconnect()
        self.running = False
        self._sequence.reset()
        client = self._factory(device, disconnected_callback=self._disconnected)
        self._client = client
        try:
            await client.connect()
            await client.start_notify(STATUS_UUID, self._status_notification)
            await client.start_notify(DATA_UUID, self._data_notification)
            self._accept_status(await client.read_gatt_char(STATUS_UUID))
            if not client.is_connected:
                raise ConnectionError('연결 초기화 중 연결이 끊겼습니다')
            self._ready = True
        except BaseException:
            await self.disconnect()
            raise

    def _disconnected(self, client):
        if client is not self._client:
            return
        self._ready = False
        self.running = False
        self._sequence.reset()
        self._clear_start()
        if self._pending is not None and not self._pending.done():
            self._pending.set_exception(ConnectionError('BLE 연결이 끊겼습니다'))
        self.on_status('DISCONNECTED')

    def _clear_start(self):
        self._starting = False
        self._start_buffer.clear()

    def _accept_status(self, data):
        status = decode_status(data)
        buffered = []
        if status == 'RUNNING':
            if not self.running and not self._starting:
                self._sequence.reset()
            self.running = True
            buffered = self._start_buffer[:]
            self._clear_start()
        elif status in ('IDLE', 'ERROR:SENSOR'):
            self.running = False
            self._clear_start()
        elif status == 'ERROR:COMMAND' and self._starting:
            self._clear_start()
        self.status = status
        self.on_status(status)
        for packet in buffered:
            self._deliver_packet(packet)
        if self._pending is not None and not self._pending.done():
            self._pending.set_result(status)
        return status

    def _status_notification(self, _, data):
        try:
            self._accept_status(data)
        except ValueError as error:
            self.on_warning(str(error))

    def _data_notification(self, _, data):
        if self._starting:
            if len(data) != 18:
                self.on_warning('센서 패킷은 18바이트여야 합니다')
            elif len(self._start_buffer) < self.START_BUFFER_LIMIT:
                self._start_buffer.append(bytes(data))
            else:
                self.on_warning('start 확인 대기 버퍼 초과: 패킷을 버렸습니다')
            return
        if self.running:
            self._deliver_packet(data)

    def _deliver_packet(self, data):
        try:
            sample = decode_packet(data)
            missing = self._sequence.observe(sample.sequence)
        except ValueError as error:
            self.on_warning(str(error))
            return
        if missing:
            self.on_warning('패킷 %d개 누락' % missing)
        self.on_sample(sample)

    async def command(self, command, timeout=3):
        if command not in ('start', 'stop'):
            raise ValueError('명령은 start 또는 stop이어야 합니다')
        async with self._lock:
            if not self.connected:
                raise ConnectionError('먼저 BLE에 연결하세요')
            pending = asyncio.get_running_loop().create_future()
            self._pending = pending
            new_start = command == 'start' and not self.running
            if new_start:
                self._sequence.reset()
                self._clear_start()
                self._starting = True
            try:
                await asyncio.wait_for(self._client.write_gatt_char(
                    CONTROL_UUID, command.encode('ascii'), response=True), timeout)
                try:
                    status = await asyncio.wait_for(asyncio.shield(pending), timeout)
                except TimeoutError:
                    status = self._accept_status(await asyncio.wait_for(
                        self._client.read_gatt_char(STATUS_UUID), timeout))
                expected = 'RUNNING' if command == 'start' else 'IDLE'
                if status != expected:
                    raise RuntimeError('명령 처리 실패: ' + status)
                return status
            finally:
                self._pending = None
                if new_start:
                    self._clear_start()
                if not pending.done():
                    pending.cancel()
                elif not pending.cancelled():
                    pending.exception()

    async def disconnect(self):
        self._ready = False
        self.running = False
        self._clear_start()
        client = self._client
        try:
            if client is not None and client.is_connected:
                await asyncio.wait_for(client.disconnect(), 10)
        finally:
            self._client = None
            self._sequence.reset()
