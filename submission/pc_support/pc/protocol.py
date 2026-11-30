from dataclasses import dataclass
import struct


SERVICE_UUID = '7a620001-4f7c-4a6b-9d31-2ebca945f010'
CONTROL_UUID = '7a620002-4f7c-4a6b-9d31-2ebca945f010'
DATA_UUID = '7a620003-4f7c-4a6b-9d31-2ebca945f010'
STATUS_UUID = '7a620004-4f7c-4a6b-9d31-2ebca945f010'
PACKET = struct.Struct('<HI6h')
STATUSES = {'IDLE', 'RUNNING', 'ERROR:SENSOR', 'ERROR:COMMAND'}


@dataclass(frozen=True)
class Sample:
    sequence: int
    elapsed_ms: int
    acceleration_g: tuple[float, float, float]
    angular_rate_dps: tuple[float, float, float]


def decode_packet(data):
    if len(data) != PACKET.size:
        raise ValueError('센서 패킷은 18바이트여야 합니다')
    sequence, elapsed_ms, *axes = PACKET.unpack(data)
    return Sample(sequence, elapsed_ms,
                  tuple(value / 16384 for value in axes[:3]),
                  tuple(value / 131 for value in axes[3:]))


def decode_status(data):
    try:
        status = bytes(data).decode('ascii')
    except UnicodeDecodeError as error:
        raise ValueError('상태가 ASCII 형식이 아닙니다') from error
    if status not in STATUSES:
        raise ValueError('알 수 없는 상태: ' + status)
    return status


class SequenceTracker:
    def __init__(self):
        self.previous = None

    def reset(self):
        self.previous = None

    def observe(self, sequence):
        if self.previous is None:
            self.previous = sequence
            return 0
        delta = (sequence - self.previous) & 0xFFFF
        if delta == 0:
            raise ValueError('중복 패킷 번호')
        if delta >= 0x8000:
            raise ValueError('역순 패킷 또는 번호 간격이 너무 큽니다')
        self.previous = sequence
        return delta - 1


def format_sample(sample):
    acceleration = ', '.join('%+.3f' % value for value in sample.acceleration_g)
    angular_rate = ', '.join('%+.3f' % value for value in sample.angular_rate_dps)
    return ('#%d t=%dms | 가속도 XYZ [%s] g | 자이로 XYZ [%s] °/s'
            % (sample.sequence, sample.elapsed_ms, acceleration, angular_rate))
