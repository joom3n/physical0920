# 룸에어 · 내 방 디지털 트윈

[**프로젝트 소개**](https://joom3n.github.io/physical0920/project.html) · [**실시간 트윈**](https://joom3n.github.io/physical0920/) · [**▶ 시연 영상 1분 58초**](https://joom3n.github.io/physical0920/demo.html) · [**시뮬레이션**](https://joom3n.github.io/physical0920/#demo) · [**ESP32 소스**](submission/main.py)

## 1. 무엇을 만들었나

직접 스캔한 내 방에 창문의 움직임과 실내 공기질을 표시하는 디지털 트윈을 만들었다.<br>
창문에 붙인 공기계가 열림 각도를 보내고 ESP32가 공기질과 온습도를 보낸다.<br>
트윈에서 SmartThings로 실제 환기 장치를 제어하고 환기 전후의 변화를 확인할 수 있다.

[![실제 창문이 44.6° 열린 상태를 보여 주는 3D 트윈과 실내 환경 그래프](assets/roomair.jpg)](https://joom3n.github.io/physical0920/demo.html)

## 2. 실생활 유용 기능

**집 밖에서도 방의 공기 상태를 확인하고 환기 장치를 켤 수 있다.**

실내 공기질과 실외 미세먼지를 함께 보고 창문을 열지, 장치를 켤지 안내한다. 환기 전후의 AQI·추정 CO₂·TVOC를 비교하고 오늘과 어제의 기록을 CSV로 저장할 수 있다.

## 3. 사용법

**장비 없이** [시뮬레이션](https://joom3n.github.io/physical0920/#demo)에서 가상 환기 장치를 켜고 약 15초 후 끈 뒤 전후 비교를 확인한다. 초기화 후 창문 각도도 바꿔 볼 수 있다.

**실제 장비로**

1. [실행 안내](submission/README.md)에 따라 ESP32에 [submission/main.py](submission/main.py)와 개인 설정을 준비하고 전원을 연결한다.
2. 창문에 고정한 [공기계](https://joom3n.github.io/physical0920/phone-publish.html)에서 MQTT에 연결하고 **센서 시작**을 누른다. 창을 닫고 2초간 기준 방향을 잡는다.
3. [디지털 트윈](https://joom3n.github.io/physical0920/)의 **센서 연결**에서 같은 프로젝트 ID와 MQTT 구독 계정으로 연결한다.
4. 실제 제어가 필요하면 **환기 장치 → 연결 설정**에 본인의 [SmartThings 토큰](https://account.smartthings.com/tokens)을 입력한다. 페이지를 닫아도 장치는 계속 작동할 수 있다.

### 실물 부착 사진과 연결 조건

| 창문 각도 측정 | 공기질과 온습도 측정 |
| :---: | :---: |
| <img src="assets/window-phone.jpg" alt="창문 손잡이 아래 고정한 공기계에 표시된 닫힘 기준 0도" width="295"> | <img src="assets/esp32-air.jpg" alt="점퍼선으로 연결한 ENS160과 AHT21 통합 모듈 및 ESP32 보드" width="525"> |
| 창짝에 공기계를 고정하고 닫힌 위치를 0°로 보정한다. | ESP32와 ENS160+AHT21을 연결하고 USB로 전원을 공급한다. |

SmartThings는 기기 목록·조회·제어 권한이 필요하다. 이름이 ‘환기’이고 전원과 풍량을 지원하는 장치가 한 대일 때만 연결된다. 켤 때는 풍량 3을 요청한다. 상태가 미확인이면 앱에서 확인한다.

## 4. 구조

두 기기는 `khu/pcomp/5365/sensor`에 발행한다. 트윈은 `source`로 공기계와 ESP32를 구분하고 SmartThings API로 환기 장치를 제어한다.

| 항목 | 판정 기준 |
| --- | --- |
| 창문 | 30° 이상 열림, 25° 이하 닫힘. 그 사이는 직전 상태를 유지한다. |
| 환기 | AQI 3이 5분 연속이면 가볍게 제안하고 4~5는 즉시 권한다. 가동 중 1~2가 2분 이어지면 종료를 제안한다. |
| 실외 먼지 | [Open-Meteo](https://open-meteo.com/en/docs/air-quality-api)의 PM2.5가 35 또는 PM10이 80 μg/m³를 넘으면 필터가 있는 환기 장치를 제안한다. |
| 수신 중단 | 각 입력이 5초간 없으면 해당 상태를 무효화한다. 예열 중이거나 환경값이 만료되면 환기 판단을 보류한다. |

### 파일 목록과 역할

| 파일 | 역할 |
| --- | --- |
| [index.html](index.html) · [twin-ui.css](twin-ui.css) | 3D 창문 회전, MQTT 수신, 시뮬레이션 및 화면 구성 |
| [phone-publish.html](phone-publish.html) | 닫힌 방향을 기준으로 창문 각도를 계산해 발행 |
| [submission/main.py](submission/main.py) | ESP32에서 ENS160과 AHT21을 읽고 환경 데이터 발행 |
| [twin-environment.mjs](twin-environment.mjs) | 측정값 유효성 확인, 환기 추천 및 전후 비교 |
| [twin-outdoor.mjs](twin-outdoor.mjs) | 도시별 실외 미세먼지 조회 및 환기 방법 안내 |
| [twin-fan.mjs](twin-fan.mjs) · [smartthings.mjs](smartthings.mjs) | 가상 장치와 실물 제어 분리, 전원 및 풍량 조회와 명령 전송 |
| [twin-journal.mjs](twin-journal.mjs) · [twin-report.mjs](twin-report.mjs) | 실측 기록 저장, 날짜별 집계 및 CSV 내보내기 |
| [project.html](project.html) | 프로젝트 소개와 실물 시연 |
| `demo.html` | [시연 영상 재생 및 장면 이동](https://joom3n.github.io/physical0920/demo.html) |

### 자산 출처

- 설치 사진 2장과 시연 영상은 본인이 직접 촬영했다. 대표 이미지는 시연 영상에서 트윈 화면을 추출한 것이다.
- 배경 `assets/room.spz`: 내 방을 직접 스캔 (Scaniverse → SuperSplat → SPZ). 본인 공간, 본인 촬영
- 창문 `assets/Window_Procedural.glb`: Claude + Blender MCP로 직접 생성 (Blender에서 GLB로 내보냄)
- 창 밖 풍경 `assets/outside.jpg`: 본인 촬영 사진
- 이전 창문 `assets/obj.glb`: Meshy AI로 생성 — CC BY 4.0, 출처: Meshy (https://www.meshy.ai)

### 사용한 라이브러리

- 웹 페이지에서 three.js 0.180.0, Spark 2.1.0, MQTT.js 5.15.2를 불러온다.
- ESP32는 MicroPython 1.29.0과 `umqtt.simple` 1.8.0을 사용한다. 선택 사항인 PC 설정 도구는 [requirements.txt](submission/pc_support/requirements.txt)에 Bleak 3.0.2를 지정했다.

<details>
<summary>재배포 방법 펼치기</summary>

저장소 전체를 폴더 구조와 파일명 대소문자를 유지해 정적 웹 서버에 배포한다. 소개는 `project.html`, 트윈은 `index.html`, 체험은 `index.html#demo`로 연다. CDN 연결이 필요하다. `secrets.py`, `config.json`과 인증 정보는 공개하지 않는다.

</details>

## 5. 알려진 한계

- eCO₂는 가스 반응으로 추정한 값이다. 실제 CO₂ 농도와 다를 수 있으며 환기 효과를 단독으로 입증하지 못한다.
- 장치가 이미 켜져 있으면 시작값이 없어 전후 비교가 제한된다. 실측 기록은 같은 브라우저에 저장되며 구독이 끊긴 동안은 비어 있다. 향후 상시 수집 서버로 보완할 계획이다.

### 짝 피드백 반영 결과

- **1차 반영** — 입력별 수신 시각을 따로 검사하고, 공기계의 방향 신호가 멈추면 이전 각도 전송을 중단했다. 2차 검토에서 짝이 두 동작을 확인했다.
- **1차 부분 반영** — 센서별 유효시간을 두되, 예시로 제시된 30초는 적용하지 않았다. ENS160과 AHT21의 갱신 주기가 각각 약 1초와 2초여서 유효시간을 5초로 정했다.
- **2차 미반영 및 이유** — ENS160 발열 영향을 확인하기 위해 온습도를 비교했으나 눈에 띄는 차이가 없어 고정 오프셋을 적용하지 않았다. AHT21 측정값을 그대로 [ENS160 보정 입력](https://www.sciosense.com/wp-content/uploads/2023/12/ENS160-Datasheet.pdf)에 사용한다.

## 6. 생성형 AI 사용 내역

- Claude와 Blender MCP로 실제 창문에 맞춰 창틀과 창짝이 분리된 GLB 모델을 만들었다.
- OpenAI Codex로 센서 발행과 MQTT 수신, 3D 연동, 환기 추천과 제어, 기록 및 시뮬레이션 코드를 작성하고 테스트했다.
- Codex로 README와 프로젝트 소개 페이지의 창문 일러스트 및 영상 재생 기능을 만들고 FFmpeg를 이용해 직접 촬영한 시연 영상의 방향과 속도를 조정하고 자막을 넣었다.

<details>
<summary>작업별 AI 사용 내역과 확인 방법 펼치기</summary>

**방 스캔과 창문 모델**<br>
내 방은 직접 Scaniverse로 스캔해 SuperSplat에서 정리하고 SPZ로 저장했다. Claude와 Blender MCP로 창문 모델을 제작했다.<br>
Codex로 창틀은 고정하고 창짝만 경첩을 중심으로 회전하도록 구현했다. 실제 창문과 트윈에 같은 각도가 표시되는지 확인했다.

**ESP32 센서 발행기**<br>
Codex로 [main.py](submission/main.py)에 AHT21의 온습도를 읽고 ENS160에 보정값을 전달하는 코드를 작성했다.<br>
센서가 보내는 AQI·TVOC·추정 CO₂와 예열 상태를 구분하고, 온습도와 함께 MQTT로 전송하도록 했다.

**공기계 각도와 통신 중단 처리**<br>
Codex로 닫힌 창문의 방향을 기준으로 각도를 계산하고, 방향 신호가 멈추면 이전 각도를 반복 전송하지 않도록 했다.<br>
짝 피드백을 반영해 두 입력의 수신 시간을 별도로 검사했다. 모의 메시지로 한쪽만 끊겼을 때와 다시 수신했을 때를 확인했다.

**환기 추천과 실외 먼지**<br>
환기 권유 시점은 직접 정하고 Codex로 AQI가 보통인 시간을 누적하는 코드를 작성했다. 등급이 바뀌거나 데이터가 만료되면 시간을 다시 잰다.<br>
실외 미세먼지 추정치와 창문 상태에 따라 자연 환기 또는 필터가 있는 환기 장치를 제안하도록 했다.

**SmartThings 제어와 전후 비교**<br>
Codex로 전원 명령 후 실제 상태를 다시 조회하고, 켤 때 풍량 3까지 확인하도록 구현했다. 장치가 켜지고 꺼지는 것은 직접 확인했다.<br>
전원 변화가 확인된 시점의 측정값을 비교하고, 이미 작동 중이라 시작값을 모르는 경우에는 변화량을 비워 두도록 했다.

**시뮬레이션과 기록**<br>
Codex로 가상 창문 각도와 환기 장치 작동에 따라 예시 공기질이 서서히 변하도록 구현했다.<br>
실측 데이터는 IndexedDB에, 가상 데이터는 별도 메모리에 기록하도록 분리했다. 모의 입력으로 기록과 집계 동작을 점검했다.

**제출 문서와 영상**<br>
Codex로 최종 코드와 짝 피드백을 바탕으로 README를 정리했다. 설치 사진과 시연 영상은 직접 촬영했다.<br>
Codex로 FFmpeg 명령을 작성해 시연 영상을 1분 58초로 편집했다. 대표 이미지는 실제 시연 영상에서 추출했다.

</details>
