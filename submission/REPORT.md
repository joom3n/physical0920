# ESP32 ↔ Web3D 디지털 트윈 제출 설명

트윈 페이지: https://joom3n.github.io/physical0920/

보드 통합 코드: [main.py](main.py) / 환경·설정 안내: [README.md](README.md)

## MQTT + EMQX Cloud 구성

①과 ② 모두 본인의 EMQX Cloud Serverless 배포 `lc0cc95d.ala.asia-southeast1.emqxsl.com`을 사용한다. ESP32는 TLS 8883으로 연결하고 Web3D는 같은 배포의 WSS 8084 `/mqtt`로 연결한다. 공개 브로커나 보드↔웹 직접 USB/BLE 데이터 전송으로 대신하지 않았다. BLE는 Wi-Fi 설정과 측정 시작·정지 요청에만 사용한다.

## 과제 ① ESP32 발행 → 트윈 구독

제출 영상: `실감피지컬컴퓨팅 과제 1번 영상.mp4` (약 45초, 별도 제출).

### 토픽·페이로드 설명 — 3줄

1. ESP32는 본인 EMQX Cloud Serverless 배포에 `khu/pcomp/5365/sensor`로 발행하고 Web3D 트윈은 같은 배포·토픽을 구독한다.
2. JSON은 `ax, ay, az`(가속도 g), `alpha, beta, gamma`(각도 °), `windowAngle`(창문 열림 각도 °), `t`(Unix 밀리초)를 포함하며 200ms 이상 간격으로 전송한다.
3. Y축 자이로를 보정·적분한 상대 회전의 최단 각도 차이의 절댓값을 `windowAngle`로 사용하므로 좌우 어느 방향으로도 열림 각도가 증가하며, 30° 이상 열림·25° 이하 닫힘으로 표시한다.

### AI 사용 내역 — 3줄

1. Pi 코딩 에이전트(OpenAI 모델)를 활용해 기존 ESP32→PC MQTT 프로그램과 Web3D 코드를 분석하고, 같은 EMQX Cloud 배포·토픽으로 연결하도록 수정했다.
2. 창문 부착 방향을 고려해 Y축 자이로로 상대 회전각을 계산하고, 좌우 방향에 관계없이 그 절댓값을 windowAngle로 전송하도록 AI에 구현을 요청했다.
3. 나는 창문 열림 판단 기준과 센서 사용 방향을 검토하고, 실제 센서 움직임에 따라 웹 창문 각도와 열림·닫힘 표시가 바뀌는지 직접 확인했다.

실제 창문 부착 후 장시간 정밀도를 확인한 것은 아니다. MPU6050의 상대 회전각에는 시간이 지나며 드리프트가 생길 수 있다. alpha는 절대 나침반 방향이 아니며 beta/gamma는 중력 기반 기울기다.

## 과제 ② 트윈 발행 → ESP32 내장 RGB LED 구독

제출 영상: `실감피지컬컴퓨팅 과제 2번 영상.mp4` (약 32초, 별도 제출).

토픽은 `khu/pcomp/5365/cmd`, 페이로드 예시는 `{"angle":45}`다. 웹 조작 모드에서 슬라이더가 3D 창문 자세를 바꾸고 그 각도를 발행한다. ESP32-S3 SuperMini의 GPIO48 내장 NeoPixel이 이를 구독해 색을 바꾼다. MQTT 발행은 값이 바뀔 때 최대 초당 5회(최소 200ms 간격), QoS0·retain=False이며 연결 해제 시 대기 명령을 폐기한다.

### 트윈 페이지의 실제 발행 코드 부분

`index.html`의 발행 함수:

```javascript
const 토픽명령 = id => `khu/pcomp/${id}/cmd`;

const 명령발행기 = createAnglePublisher({
  isConnected: () => !!client?.connected && 연결준비 && $('sourceMode').value === 'web',
  publish: (payload, done) => client.publish(토픽명령(연결ID), payload,
    { qos: 0, retain: false }, done),
  onState: text => { $('cmdState').textContent = text; },
});
```

`twin-led-control.mjs`가 변경값·200ms 간격을 제한한 뒤 다음과 같이 JSON을 만든다:

```javascript
publish(JSON.stringify({ angle }), err => {
  if (err) { lastAngle = null; onState('발행 실패: 연결·권한 확인'); }
  else onState(`발행 요청: ${angle}° (보드 LED를 확인하세요)`);
});
```

### main.py의 실제 구독·LED 부분

main.py는 검증된 원본 모듈을 단일 파일에 묶었으므로 각 모듈 이름의 `_install` 블록에서 아래 코드를 찾을 수 있다.

`mqtt_publisher` 블록: 연결할 때 콜백을 등록하고 cmd를 구독하며, 네트워크 작업자에서 메시지를 계속 확인한다.

```python
command_topic = self.config['topics'].get('cmd')
if command_topic:
    c.set_callback(self.settings['on_command'])
    c.subscribe(command_topic.encode(), qos=0)

# poll_commands() 내부
self.client.check_msg()
```

`mqtt_worker` 블록: 등록된 콜백 `_receive_command()`가 토픽·JSON의 유한 숫자 angle을 확인하고 최신 명령만 메일박스에 보관한다. 오래된 연결에서 온 명령과 잘못된 값은 무시한다. `app` 블록의 메인 루프가 이를 소비한다:

```python
angle = self.mqtt.take_command()
if angle is not None:
    self._led.apply(angle)
```

`rgb_led` 블록의 실제 색 변환 및 출력:

```python
def angle_to_rgb(angle):
    k = max(0, min(1, angle / 90))
    return (int(40 * k), 0, int(40 * (1 - k)))

# RGBLed 초기화 내부
self.pixel = NeoPixel(Pin(pin, Pin.OUT), 1)  # 설정 pin=48

# RGBLed.apply() 내부
self.angle = angle
self.rgb = angle_to_rgb(angle)
self.pixel[0] = self.rgb
self.pixel.write()
self.commands += 1
```

각 블록은 코드 발췌이므로 단독 실행용이 아니다. 전체 실행 코드는 main.py를 사용하며 별도 설정과 CA 인증서·환경 라이브러리는 README를 따른다.

### 색 매핑 규칙 — 1줄

문 각도 0~90°를 k=angle/90으로 바꾸고 RGB=(int(40*k), 0, int(40*(1-k)))로 설정하여 0° 파랑 → 45° 보라 → 90° 빨강으로 표현한다.

### AI 사용 내역 — 3줄

1. Pi 코딩 에이전트(OpenAI 모델)를 사용해 Web3D의 각도 슬라이더·MQTT 명령 발행과 ESP32의 명령 구독·내장 NeoPixel 제어 코드를 작성·수정했다.
2. 나는 수업 예제의 cmd 토픽과 angle 키를 사용하는 역방향 연동을 요청하고, 실제 보드 사진을 제공하여 내장 RGB LED의 색 변화 테스트를 직접 확인했다.
3. 코드 편집·자동 검사는 AI가 수행했으며, 나는 웹에서 창문 각도를 조작해 보드 LED 색이 바뀌는 동작을 확인하고 30초 이상의 시연 영상을 직접 촬영했다.
