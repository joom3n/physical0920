# 내 방 창문 디지털 트윈

- 트윈 페이지: https://joom3n.github.io/physical0920/
- 폰 센서 페이지: https://joom3n.github.io/physical0920/phone-publish.html
- 제어판 페이지: https://joom3n.github.io/physical0920/twin-control.html
  (수업 제공 파일 그대로 사용 — 센서 없이 슬라이더로 MQTT 메시지를 보내 트윈 테스트)

## ESP32 ↔ Web3D 과제 ①·②

- [제출용 main.py](submission/main.py)
- [설정·실행 안내](submission/README.md)
- [토픽·발췌 코드·색 매핑·AI 사용 내역](submission/REPORT.md)
- ① 센서 따라가기: `khu/pcomp/5365/sensor`의 windowAngle로 창문 회전.
- ② 웹 조작 모드: 각도 슬라이더 → `khu/pcomp/5365/cmd` → GPIO48 RGB LED.
- 둘 다 본인의 EMQX Cloud Serverless 배포를 사용한다. 보드 TLS 8883 / 웹 WSS 8084이며 계정은 웹에서 입력한다. 실제 비밀번호·개인 설정은 저장소에 포함하지 않는다.
- 폰 센서 페이지와 별도 twin-control.html은 기존 공개 브로커 테스트용이므로 Cloud 연동에는 메인 트윈 페이지를 사용한다.
  
## 자산 출처
- 배경 `assets/room.spz`: 내 방을 직접 스캔 (Scaniverse → SuperSplat → SPZ). 본인 공간, 본인 촬영
- 창문 `assets/Window_Procedural.glb`: Claude + Blender MCP로 직접 생성 (Blender에서 GLB로 내보냄)
- 창 밖 풍경 `assets/outside.jpg`: 본인 촬영 사진
- 이전 창문 `assets/obj.glb`: Meshy AI로 생성 — CC BY 4.0, 출처: Meshy (https://www.meshy.ai)

## 사용한 라이브러리
- three.js 0.180.0, Spark 2.1.0 (Gaussian Splat), MQTT.js 5.15.2
