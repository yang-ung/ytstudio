# ytStudio

주제를 넣으면 장르 템플릿에 맞춰 유튜브 숏폼(9:16)·롱폼(16:9)을 만들어 주는 개인용 스튜디오.
대본 → 음성 → 장면 그림 → 렌더(자막·BGM) → 제목·설명·썸네일까지, 단계마다 직접 고칠 수 있습니다.

## 실행
```bash
npm install
npm start            # http://127.0.0.1:5310 (내 컴퓨터에서만 열림)
npm test
```
필요한 것: macOS, Node 24 이상. ffmpeg는 npm 패키지(ffmpeg-static)로 함께 설치됩니다.

## 연결
| 기능 | 기본값 | 바꾸기 |
| --- | --- | --- |
| 대본·제목 | ChatGPT 로그인(Codex의 `~/.codex/auth.json`)으로 OpenAI 호출, 로그인이 없으면 오프라인 예시 | `YTS_LLM=codex\|mock`, `YTS_CODEX_MODEL`(기본 gpt-5.5) |
| 장면 그림 | ChatGPT 로그인으로 이미지 생성, 실패하면 단색 카드 | `YTS_IMAGE=codex\|none` |
| 음성 | MeloTTS(설치돼 있으면, `~/.local/share/ytstudio/melotts-venv`), 없으면 macOS 음성 | `YTS_TTS=melo\|say`, `YTS_MELO_PYTHON` |
| BGM | `assets/music/<분위기>.mp3`가 있으면 깔고 나레이션 아래로 자동으로 줄임 | `YTS_MUSIC_DIR` |
| 저장 위치 | `data/`(SQLite + 프로젝트별 파일) | `YTS_DATA_DIR` |

## 구조
- `templates/*.json`: 장르 템플릿. 새 장르는 파일 하나 추가로 끝납니다(형식은 `docs/design.md`).
- `lib/`: 템플릿 로더, 대본, 음성·자막 타이밍, 그림, ASS 자막 레이어, ffmpeg 렌더, 패키징, 파이프라인, DB
- `providers/`: LLM·이미지·TTS 어댑터. 업체를 바꿔도 템플릿은 그대로입니다.
- `server.mjs` + `web/`: 로컬 웹 화면과 API
