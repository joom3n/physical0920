# 과제 ①·② 제출용 보드 코드

## 파일과 환경

- `main.py`: 기존 검증된 사용자 모듈 10개를 한 파일로 묶은 MicroPython 실행 코드. 각 `_install('모듈명', ...)` 블록에 실제 소스가 들어 있다. 사용자 모듈을 별도 복사하지 않아도 된다.
- `config.example.json`: 자격 증명을 제외한 보드 설정 예시. 실제 값은 본인 EMQX Cloud MQTT 계정으로 채우고 보드의 `/config.json`으로 저장한다. 비밀번호를 저장소에 올리지 않는다.
- `certs/emqx-ca.crt`: TLS 검증에 쓰는 공개 CA 인증서이며 비밀 키가 아니다.
- `pc_support/`: BLE로 Wi-Fi 연결·측정 시작/정지를 요청하는 PC 도구. 실제 Wi-Fi/MQTT 설정 파일은 포함하지 않는다.
- `SOURCE_SHA256.txt`: 통합한 원본 소스의 해시.

보드 환경은 ESP32-S3 SuperMini, MicroPython 1.29.0, `umqtt.simple` 1.8.0 및 설치된 MicroPython ssl 라이브러리다. MPU6050 I2C는 SDA=GPIO8/SCL=GPIO9, 내장 RGB NeoPixel은 실제 색 테스트로 확인한 GPIO48이다. PC 도구는 Windows와 Python 3.11 이상, Bleak 3.x를 사용한다.

통합본은 호스트에서 원본 소스와 일치하는지 검사했고 실제 보드에서 로드·각도/색 계산·유한 BLE 앱 실행을 확인했다. 원본과 동일한 로직의 양방향 MQTT 경로는 WSS 명령 0/45/90도에 대한 LED 출력 상태 응답과 센서 발행 유지로 검증했다.

## 보드 준비와 실행

새 보드라면 MicroPython 및 필요한 라이브러리를 먼저 준비한다. 기존 실습 보드에는 라이브러리가 설치돼 있다. `python -m mpremote mip install umqtt.simple`로 필요한 패키지를 설치할 수 있다. 사용 중인 펌웨어에 맞는 ssl 지원도 필요하며 인증서 검증을 끄지 않는다.

1. `config.example.json`을 복사해 MQTT username/password를 본인 배포의 계정으로 채우고 `/config.json`으로 업로드한다. host는 본인의 Serverless 배포 주소이며 보드는 8883을 사용한다. 다른 보드와 client_id가 충돌하지 않게 한다.
2. `certs/emqx-ca.crt`를 보드의 같은 절대 경로에 복사한다.
3. 제출본 `main.py`를 보드 루트에 저장하고 정상 리셋한다. 기존 main.py는 먼저 백업한다.
4. 정상 부팅 후에는 BLE 대기·센서 측정 정지 상태다. Wi-Fi 연결과 MQTT 시작 요청은 아래 PC 도구로 수행한다. USB 연결 자체가 센서 데이터를 웹으로 보내는 것은 아니다.

## PC에서 Wi-Fi·측정 제어

터미널의 작업 폴더를 `submission/pc_support`로 둔다. `python -m pip install -r requirements.txt`로 PC 의존성을 준비한다. `config/pc.example.json`을 `config/pc.local.json`으로 복사하고 2.4GHz 핫스팟 SSID와 비밀번호를 채운다. 해당 파일은 Git 제외 대상이다.

```text
python -m pc.wifi_control --action check --redact
python -m pc.mqtt_control start
python -m pc.mqtt_control status
python -m pc.mqtt_control stop
```

start 후 약 2초간 센서를 움직이지 않는다. 센서 Y축이 수직인 닫힌 기준 방향을 사용한다. 재부팅하면 Wi-Fi 정보는 다시 전달해야 한다. MQTT 모드는 BLE 연결이 끊겨도 유지되고, stop은 센서 측정만 정지하며 LED 명령 구독은 유지한다. 포트·보드 선택은 실제 장치에 맞춰 확인하고 여러 보드를 동시에 실행하지 않는다.

## 웹과 토픽

트윈 URL: https://joom3n.github.io/physical0920/

웹은 같은 EMQX Cloud 배포에 `wss://호스트:8084/mqtt`로 연결한다. 보드와 동일 배포의 MQTT 계정 또는 해당 토픽 권한을 가진 계정을 입력하고 ID `5365`를 사용한다. 개인 계정은 공개 웹 코드에 저장하지 않는다. 웹 계정에는 sensor 구독 및 cmd 발행 권한, 보드에는 sensor 발행 및 cmd 구독 권한이 필요하다.

- 과제 ①: `khu/pcomp/5365/sensor`, JSON `ax/ay/az/alpha/beta/gamma/t/windowAngle`. Y축 자이로의 보정된 상대 회전을 사용하며 200ms 이상 간격으로 발행한다.
- 과제 ②: `khu/pcomp/5365/cmd`, JSON `{"angle":45}`. 웹 조작 모드의 슬라이더가 3D 창문을 움직이고 같은 각도를 최대 5Hz로 발행한다. QoS0, retain=False이며 끊긴 동안의 명령은 재생하지 않는다.
- 상태 확인: `device/esp32-01/status/mpu6050`의 led 항목에는 적용 각도·RGB·명령 횟수가 들어 있다.

센서 모드는 보드 자세를 따라가고, 웹 조작 모드는 센서 수신이 창문을 덮어쓰지 않는다. ②는 실제 창문 모터 제어가 아니라 LED 색 표현이다.

색 매핑: k=angle/90(0~1 제한), RGB=(int(40*k), 0, int(40*(1-k))). 0도 파랑 → 45도 보라 → 90도 빨강.

## 제출 참고

영상은 별도로 제출한다. 비밀번호·실제 config.json·pc.local.json은 포함하지 않는다. 설명과 AI 사용 내역은 `REPORT.md`에 있다. 문서는 모듈 관계·설계·환경을 중심으로 작성하며, 정확한 구현은 main.py와 웹 소스를 읽는다.
