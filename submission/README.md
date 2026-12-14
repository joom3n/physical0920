# ENS160과 AHT21 환경 센서 발행기

[ESP32 발행기 소스 열기](main.py) · [실시간 트윈](https://joom3n.github.io/physical0920/) · [장비 없이 체험](https://joom3n.github.io/physical0920/#demo)

ESP32-S3는 ENS160으로 공기질을, AHT21로 온도와 상대습도를 측정한다. 창문 각도는 별도의 공기계가 보낸다. 보드의 BLE 이름과 상태 토픽에 남아 있는 MPU6050 표기는 이전 과제의 식별자다.

## 코드 읽는 순서

1. [air_sensor.py 블록](main.py#L461-L571)의 `AirSensor.poll()`에서 두 센서의 값을 읽는다. AHT21 프레임의 CRC를 확인하고 온습도 보정값을 ENS160에 전달한다.
2. [app.py 블록의 측정 및 발행 처리](main.py#L1643-L1667)에서 측정값에 출처와 순번, 세션 ID, 시각을 붙여 JSON으로 변환한다. MQTT 작업자가 발행 대기열에서 이 메시지를 꺼내 전송한다.
3. [트윈의 환경 데이터 처리](../twin-environment.mjs)에서 센서 상태와 수신 후 경과 시간을 검증한다. 웹에서 시뮬레이션을 켜도 이미 구독 중인 실측 그래프는 계속 기록된다.

## 파일과 환경

- `main.py`: 모듈 9개를 한 파일로 묶은 MicroPython 실행 코드. 각 `_install('모듈명', ...)` 블록에 실제 소스가 들어 있다. 사용자 모듈을 별도 복사하지 않아도 된다.
- `config.example.json`: 자격 증명을 제외한 보드 설정 예시. 실제 값은 본인 EMQX Cloud MQTT 계정으로 채우고 보드의 `/config.json`으로 저장한다. 비밀번호를 저장소에 올리지 않는다.
- `certs/emqx-ca.crt`: TLS 검증에 쓰는 공개 CA 인증서이며 비밀 키가 아니다.
- `pc_support/`: BLE로 Wi-Fi 연결·측정 시작/정지를 요청하는 PC 도구. 실제 Wi-Fi/MQTT 설정 파일은 포함하지 않는다.
- `SOURCE_SHA256.txt`: 통합한 원본 소스의 해시.

보드 환경은 ESP32-S3 SuperMini, MicroPython 1.29.0, `umqtt.simple` 1.8.0 및 설치된 MicroPython ssl 라이브러리다. ENS160과 AHT21의 I2C는 SDA=GPIO8/SCL=GPIO9, 내장 RGB NeoPixel은 실제 색 테스트로 확인한 GPIO48이다. PC 도구는 Windows와 Python 3.11 이상, Bleak 3.0.2를 사용한다.

ESP32를 재시작한 뒤 PC에서 별도 시작 명령 없이 MQTT 측정값이 연속으로 들어오는 것을 확인했다. BLE로 수동 시작과 정지도 가능하다.

## 보드 준비와 실행

새 보드라면 MicroPython 및 필요한 라이브러리를 먼저 준비한다. 기존 실습 보드에는 라이브러리가 설치돼 있다. `python -m mpremote mip install umqtt.simple`로 필요한 패키지를 설치할 수 있다. 사용 중인 펌웨어에 맞는 ssl 지원도 필요하며 인증서 검증을 끄지 않는다.

1. `config.example.json`을 복사해 MQTT username/password를 본인 배포의 계정으로 채우고 `/config.json`으로 업로드한다. host는 본인의 Serverless 배포 주소이며 보드는 8883을 사용한다. 다른 보드와 client_id가 충돌하지 않게 한다.
2. `certs/emqx-ca.crt`를 보드의 같은 절대 경로에 복사한다.
3. 자동 시작을 쓰려면 보드 루트에 `/wifi.local.json`을 저장한다. 아래 두 항목을 집에서 사용하는 2.4GHz Wi-Fi 정보로 채운다. 이 파일과 `/config.json`은 보드에 평문으로 저장되므로 공유하거나 Git에 올리지 않는다.

   ```json
   {"ssid": "YOUR_WIFI_NAME", "password": "YOUR_WIFI_PASSWORD"}
   ```

4. 기존 보드 코드를 백업하고 제출본 `main.py`를 보드 루트에 저장한 뒤 재시작한다. [자동 시작 코드](main.py#L1445-L1488)는 전원이 들어오면 센서 측정과 Wi-Fi 연결을 시작한다. 연결 실패 시 10초 후 재시도한다. 서버와 연결된 뒤부터 새 측정값을 MQTT로 전송한다. 연결 전에 측정한 값은 소급 전송하지 않는다.
5. 트윈의 실시간 화면에 접속해 온습도와 마지막 수신 시간이 갱신되는지 확인한다. 공기질은 `ens_status=normal`이고 `air_valid=true`인 경우에만 판단에 쓴다. PC 없이도 보드는 전원과 Wi-Fi가 있으면 발행한다. 웹 그래프 기록은 해당 탭이 수신하는 동안에만 쌓인다.

`/wifi.local.json`이 없으면 아래 PC 도구를 사용한다. 수동으로 정지한 뒤에도 자동 시작 설정 파일이 있으면 다음 부팅 시 다시 측정한다.

## PC에서 Wi-Fi·측정 제어

터미널의 작업 폴더를 `submission/pc_support`로 둔다. `python -m pip install -r requirements.txt`로 PC 의존성을 준비한다. `config/pc.example.json`을 `config/pc.local.json`으로 복사하고 집에서 사용할 2.4GHz Wi-Fi의 SSID와 비밀번호를 로컬 설정 파일에만 입력한다. 해당 파일은 Git 제외 대상이다.

```text
python -m pc.wifi_control --action check --redact
python -m pc.mqtt_control start
python -m pc.mqtt_control status
python -m pc.mqtt_control stop
```

시작 후 초기 안정화 중에는 공기질을 환기 판단에 사용하지 않는다. 자동 시작 설정 파일 없이 BLE로만 연결했다면 재부팅 후 Wi-Fi 정보를 다시 전달해야 한다. MQTT 모드는 BLE 연결이 끊겨도 유지되고, stop은 센서 측정만 정지하며 LED 명령 구독은 유지한다. 포트·보드 선택은 실제 장치에 맞춰 확인하고 여러 보드를 동시에 실행하지 않는다.

## 웹과 토픽

트윈 URL: https://joom3n.github.io/physical0920/

웹은 같은 EMQX Cloud 배포에 `wss://호스트:8084/mqtt`로 연결한다. 보드와 동일 배포의 MQTT 계정 또는 해당 토픽 권한을 가진 계정을 입력하고 ID `5365`를 사용한다. 개인 계정은 공개 웹 코드에 저장하지 않는다. 현재 트윈 웹 계정은 sensor 토픽 구독 권한만 있으면 된다. 보드에는 센서 및 상태 토픽 발행 권한이 필요하다. 설정에 cmd 토픽을 둔 경우 해당 토픽 구독 권한도 필요하다.

- 환경 측정값은 `khu/pcomp/5365/sensor`로 전송한다. `kind=environment` 메시지에 온도 temperature(°C), 습도 humidity(%), aqi(1~5), tvoc(ppb), eco2(추정값, ppm)가 담긴다. ENS160은 새 데이터가 나올 때 약 1초 간격으로 발행한다. AHT21은 약 2초마다 갱신하며 climate_age_ms가 온습도 값의 경과 시간이다.
- ens_status와 aht_status로 센서 상태를 구분한다. air_valid가 false이거나 메시지 수신이 끊기면 환기 판단을 보류한다. seq는 발행 순서이고 session_id는 측정 시작 때마다 바뀐다.
- 보드 상태는 설정 예시의 `device/esp32-01/status/mpu6050`으로 발행한다. 과제용 LED 명령 토픽 `khu/pcomp/5365/cmd`는 기존 펌웨어 호환용이다. 현재 트윈의 수동 시뮬레이션은 MQTT 명령을 보내지 않으며 실제 환기 장치도 조작하지 않는다.

## 구현 참고 및 AI 사용 내역

센서 통신 방식은 [ScioSense ENS160 드라이버](https://github.com/sciosense/ENS160_driver), [Thinary AHT 센서 라이브러리](https://github.com/Thinary/AHT_Sensor), [ENS160 데이터시트](https://www.sciosense.com/wp-content/uploads/2023/12/ENS160-Datasheet.pdf)를 참고했다. 제출본은 MicroPython에서 I2C를 직접 사용한다.

OpenAI Codex로 센서 측정, 부팅 시 Wi-Fi 자동 연결과 재시도, MQTT 발행 코드를 작성하고, 통합 파일과 원본 모듈의 일치 여부를 검사했다. [이전 과제 보고서](REPORT.md)는 기존 각도·LED 실습의 기록이다. 현재 프로젝트 실행은 이 안내와 [저장소 README](../README.md)를 기준으로 한다.
