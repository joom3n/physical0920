# 내 방 창문 디지털 트윈

- 트윈 페이지: https://joom3n.github.io/physical0920/
- 폰 센서 페이지: https://joom3n.github.io/physical0920/phone-publish.html
- 제어판 페이지: https://joom3n.github.io/physical0920/twin-control.html
  (EMQX Cloud 서버·인증 입력 지원 — 센서 없이 windowAngle 슬라이더로 트윈 테스트)

## ESP32 ↔ Web3D 과제 ①·②

- [제출용 main.py](submission/main.py)
- [설정·실행 안내](submission/README.md)
- [토픽·발췌 코드·색 매핑·AI 사용 내역](submission/REPORT.md)
- ① 센서 따라가기: `khu/pcomp/5365/sensor`의 windowAngle로 창문 회전.
- ② 웹 조작 모드: 각도 슬라이더 → `khu/pcomp/5365/cmd` → GPIO48 RGB LED.
- 둘 다 본인의 EMQX Cloud Serverless 배포를 사용한다. 보드 TLS 8883 / 웹 WSS 8084이며 계정은 웹에서 입력한다. 실제 비밀번호·개인 설정은 저장소에 포함하지 않는다.
- 폰 센서와 제어판도 메인과 같은 Cloud WSS 서버를 기본 사용한다. 각 페이지에 같은 서버·계정·ID(기본 5365)를 입력한다. 비밀번호는 저장하지 않는다.

## 공개 URL 체험 방법

1. 메인 트윈에서 장면 로딩을 기다린 뒤 `폰 없이 테스트`를 누르면 보드·계정·연결 없이 창문 움직임을 볼 수 있다.
2. 제어판 테스트: 메인과 제어판에서 같은 WSS 서버·MQTT 계정·ID로 연결한다. 메인은 `① 센서 따라가기`로 두고 제어판에서 창문 각도 슬라이더나 열기/닫기를 조작한다. 계정에는 `khu/pcomp/5365/sensor` 발행·구독 권한이 필요하다(ID를 바꾸면 권한도 맞춘다).
3. 폰 센서 테스트: HTTPS 폰 센서 페이지에 같은 연결 설정을 입력하고 센서 시작을 누른다. 동작/방향 권한을 허용하고 폰을 세워 닫힌 방향으로 2초 유지한 뒤 수직축으로 돌린다.
4. 제어판·폰·보드가 동시에 발행하면 값이 섞인다. 테스트할 입력 하나만 켜고, 메인 로컬 시뮬레이션도 끈다. 설정을 바꾸면 재연결한다. MQTT 비밀번호를 저장소나 LMS에 공개하지 않는다.
5. 배포 후 다른 사람 폰에서 장면 표시·권한 요청·창문 반응을 직접 확인한다. 예전 화면이 보이면 새로고침한다.
  
## 자산 출처
- 배경 `assets/room.spz`: 내 방을 직접 스캔 (Scaniverse → SuperSplat → SPZ). 본인 공간, 본인 촬영
- 창문 `assets/Window_Procedural.glb`: Claude + Blender MCP로 직접 생성 (Blender에서 GLB로 내보냄)
- 창 밖 풍경 `assets/outside.jpg`: 본인 촬영 사진
- 이전 창문 `assets/obj.glb`: Meshy AI로 생성 — CC BY 4.0, 출처: Meshy (https://www.meshy.ai)

## 사용한 라이브러리
- three.js 0.180.0, Spark 2.1.0 (Gaussian Splat), MQTT.js 5.15.2
