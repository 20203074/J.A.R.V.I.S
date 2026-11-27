# J.A.R.V.I.S. — Iron Man Holographic AI HUD

아이언맨의 인공지능 비서 **J.A.R.V.I.S.**를 모티브로 만든 **실시간 음성·비전 AI + Windows 로컬 PC 제어 HUD 대시보드**입니다.

## 주요 기능

- **Gemini 3.8 Live 실시간 양방향 음성 대화 (`gemini-3.8-live` / `gemini-3.8-live-extended-thinking`)**
  - 브라우저 `AudioWorklet` 기반 16kHz PCM 마이크 스트리밍 & 24kHz 무끊김 음성 출력
  - 말 끊기(Barge-in) 즉시 중단, 실시간 입출력 자막, 세션 자동 재연결 & 컨텍스트 압축
  - 60fps 반응형 **아크 리액터(Arc Reactor)** 홀로그램 오디오 스펙트럼 코어
- **비전 인식 (웹캠 / PC 화면 공유)**
  - 웹캠 또는 내 PC 화면을 1 FPS로 Gemini Live에 실시간 전송해 화면 속 내용을 보며 질문 가능
- **로컬 Windows PC 제어 및 실시간 텔레메트리**
  - 실시간 CPU/코어별 부하, RAM, 디스크, 배터리, 네트워크 속도, GPU, 가동 시간 모니터링
  - 음성 또는 원클릭으로 실행 가능한 PC 제어 도구:
    - 시스템 정밀 진단 보고 (`get_system_diagnostics`)
    - Windows 앱 실행 (`chrome`, `edge`, `notepad`, `calculator`, `explorer`, `vscode`, `taskmgr`, `settings`, `paint`, `terminal`, `spotify`, `discord`)
    - 웹사이트 열기 및 Google / YouTube / Naver 검색 (`open_website`)
    - 실시간 날씨 조회 (`get_weather`)
    - 할 일 / 메모 임무 목록 관리 (`manage_tasks`)
    - 실시간 카운트다운 타이머 (`set_timer`)
    - Windows 마스터 볼륨 / 음소거 / 미디어 재생 제어 (`control_volume`)
    - HUD 프로토콜 테마 전환 (`표준 ARC` / `전투 COMBAT` / `스텔스 STEALTH`)
- **API 키 없이도 즉시 체험 가능한 로컬 폴백 모드**
  - Gemini API 키를 입력하기 전에도 브라우저 음성 인식 + 로컬 PC 명령 엔진으로 바로 테스트 가능
  - `"자비스"` 음성 호출어 대기 모드 지원

## 사전 요구사항

- Windows 10 / 11 (64-bit)
- **Node.js 별도 설치 불필요** (`start-jarvis.bat` 실행 시 Node.js가 없거나 구버전이면 공식 포터블 런타임을 이 폴더 안의 `.runtime/`에 자동으로 준비합니다. 시스템 설정이나 환경 변수는 건드리지 않습니다.)

## 실행 방법

1. **원클릭 실행 (권장)**: 폴더 안의 `start-jarvis.bat`을 더블클릭합니다.
   - 최초 실행 시 포터블 Node.js 런타임(미설치 시)과 필요한 패키지를 자동으로 준비한 뒤 서버와 브라우저를 실행합니다.
   - 이미 Node.js v22 이상이 설치되어 있어 터미널에서 직접 실행하고 싶다면 아래 명령을 사용할 수도 있습니다.
     ```powershell
     npm install
     npm start
     ```
     *(PowerShell 스크립트 실행 정책 제한이 있는 경우 `npm.cmd install`, `npm.cmd start`를 사용하세요.)*
2. 브라우저에서 **`http://localhost:3085`** 에 접속합니다.
3. 우측 상단 **`⚙ 설정`** 버튼을 눌러 [Google AI Studio](https://aistudio.google.com/apikey)에서 발급받은 `GEMINI_API_KEY`를 입력하면 **Gemini 3.8 Live 초저지연 실시간 음성 대화**가 활성화됩니다. (키는 로컬 `.env` 파일에만 저장됩니다.)

## 음성 명령 예시

- *"자비스, 지금 컴퓨터 시스템 상태 보고해줘"*
- *"서울 오늘 날씨 어때?"*
- *"계산기 열어줘"* / *"유튜브에서 아이언맨 OST 검색해줘"*
- *"3분 타이머 맞춰줘"*
- *"오늘 저녁 8시 운동 할 일에 추가해줘"*
- *"볼륨 좀 낮춰줘"*
- *"전투 프로토콜로 전환해"* / *"스텔스 모드"* / *"기본 모드"*
