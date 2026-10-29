# 레퍼런스 도구 실사용 시험

무닌은 팀 구성·업무·검수를 맡고, 기존 ytStudio가 고정 분석 작업을 실행한다. 새 제작 UI나 임의 shell API는 추가하지 않는다. 기존 영상·프로젝트와 TTS 환경을 바꾸지 않는다.

`scripts/install-reference-tools.sh`는 Python3.12/uv로 기본 수집·컷 분석, WhisperX, MLX-VLM을 각각 분리 설치한다. 기본 위치는 `~/.local/share/ytstudio/{research-venv,research-whisperx-venv,research-vlm-venv}`다. 모델은 첫 실제 호출에서 내려받을 수 있다. MLX-VLM 경로는 Apple Silicon용이며 다른 플랫폼에서는 해당 후보를 unavailable로 기록한다. 실행 파일은 `YTS_RESEARCH_PYTHON`, `YTS_RESEARCH_WHISPERX_PYTHON`, `YTS_RESEARCH_VLM_PYTHON`으로 지정할 수 있다. 운영 TTS venv에 실험 의존성을 설치하지 않는다.

기존 인증/Origin 정책 아래:

- `POST /api/reference-trials/<11자 video_id>`: `{start_seconds?: number, duration_seconds?: number, retry?: boolean}`. 기본 0~20초, 요청 범위0~180초. 공개 단편만 내려받는다. URL·경로·명령·임의 모델 인자는 받지 않는다.
- `GET /api/reference-trials/<video_id>`: 실제 관측 입력·버전·각 후보 상태·결과·오류·content_hash. `completed`는 여섯 후보 상태 기록 완료이며 전부 성공이나 내용 품질 통과를 뜻하지 않는다.
- `GET /reference-trial-media/<video_id>/sheet.png`: 실제 프레임 표본, 인증·정확한 SHA 확인. 다른 파일은 제공하지 않는다.

동일 활성 구간은 중복 실행하지 않고 다른 활성 구간은409로 거부한다. 같은 recipe/환경/구간의 종결 관측은 재사용한다. `retry:true`만 별도 attempt를 만들며 예전 결과를 보존한다. 서버 재시작 시 중단 작업을 failed/interrupted로 영속화하고 원본/클립/오디오/요청 임시 파일을 제거한다. 자동 재실행하지 않는다. 정상 종료에서도 같은 파일을 제거한다. 결과와 관측 PNG는 보존한다. 모델 작업은 직렬 큐에서 실행하며 개별 호출 timeout을 갖는다.

yt-dlp, Transcript API, PySceneDetect, Google API Python Client, WhisperX, Qwen3-VL을 실제로 호출한다. 수집 실패 시에도 독립 API/자막은 계속 시험한다. WhisperX는 언어 자동 감지, CPU int8, 정렬 별도 상태를 기록한다. 음성 타임스탬프는 clip 기준이며 `source_offset_seconds`를 더해 source 기준으로 비교한다. 컷/자막/PNG는 source 기준이다. 소스·클립·오디오·PNG SHA와 ffmpeg/후보 버전을 기록한다.

Google API는 명시된 `YTS_YOUTUBE_API_KEY`만 사용한다. 키가 없으면 실제 익명 API 요청의 인증 실패를 unavailable로 기록한다. 기존 로그인/cookies/기본 인증 자격을 탐색하거나 전달하지 않는다. 키나 개인 경로를 결과에 출력하지 않는다. 타인 영상의 한국 시청량/공식 Shorts 전체100위/성장률을 단일 조회로 주장하지 않는다.

Qwen은 고정된 MLX4bit 모델 revision과 최대16개 표본프레임을 사용한다. 실제 영상 입력이나 음성 없는 시각 관측이며 빠른 동작/정확한 인과·신원·사실 검증을 대신하지 않는다. 결과를 실제 프레임/음성·독립 검토와 비교한 뒤 유용한 절차만 스킬로 채택한다. 원본 레퍼런스는 새 제작물로 업로드할 수 있는 승인 이미지가 아니다.

테스트는 fake subprocess/네트워크/모델을 사용한다. 실제 공급자 시험은 별도 운영 검증이다. mock 모드의 기본 실행기는 실제 공급자 dispatch를 거부한다.
