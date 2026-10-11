# ytStudio 설계

작성 2026-10-12. 개인 전용, 주제를 넣으면 영상을 만들어 주는 방식, 모든 장르를 템플릿으로 확장, AI 음성.

## 핵심 원칙
모든 장르는 같은 **장면 목록**을 만들고, 템플릿은 "어떻게 채우고 어떻게 그릴지"만 정한다. 엔진(음성·그림·렌더)은 장르를 모른다.

```
입력(주제·자료·숏/롱) → 대본(장면 목록) → 음성 → 그림 → 렌더 → 패키징 → (업로드: 다음 단계)
```

## 장면(Scene)
`{ id, role, index, count, targetSec, narration, overlayText, visualPrompt, voice:{audioPath, durationSec, cues[]}, visual:{kind, assetPath, locked, warnings[]} }`
- 음성은 문장 단위로 합성(억양 유지)하고, 자막 조각(숏 14자·롱 24자)에 글자 비율로 시간을 나눈다.
- 장면 길이는 음성 길이를 30fps 프레임 단위로 올림해 영상·음성이 어긋나지 않는다.

## 템플릿 형식 (`templates/<id>.json`)
| 필드 | 뜻 |
| --- | --- |
| `id`, `name`, `genre`, `description` | 식별·표시 |
| `tone` | 대본 말투·원칙(LLM 지시) |
| `requiresSource` | true면 자료 없이는 대본을 쓰지 않음(뉴스) |
| `variants.short\|long` | `targetSec:[min,max]`, `structure:[{role, count?, sec, rule, pairWith?}]` (`pairWith`는 문제-정답처럼 번갈아 배치) |
| `visual.default`, `visual.byRole` | `kind: ai-image\|text-card\|upload`, `style`, `fallback` |
| `overlays.<role>` | `title`(화면 글자), `label`(역할 라벨, `labels`로 이름), `countdown`(5→1), `number`(1→N) |
| `captions.short\|long` | `bold-center`(숏) / `bottom`(롱) |
| `palette` | `bg`, `fg`, `accent` |
| `voice` | `voice`(macOS 음성 이름), `rate` |
| `music` | `mood`(=`assets/music/<mood>.mp3`), `volume` |
| `package` | `titleCount`, `thumbnailText` 규칙 |

현재 템플릿: 정보 설명, TOP N 리스트, 썰·스토리, 뉴스 요약, 제품 리뷰, 퀴즈 (각각 숏·롱).

## 렌더
장면마다 그림을 천천히 움직이는 클립(켄 번스) → 이어 붙이기 → ASS 자막 레이어(자막·화면 글자·라벨·카운트다운) → 나레이션 + BGM(사이드체인으로 자동 감쇄) → H.264/AAC MP4. 썸네일은 첫 장면 그림 + 큰 글자(1280×720).

## 진행 상태
- 완료(v0.1): 템플릿 6종, 대본·음성·그림·렌더·패키징 파이프라인, 장면 편집·부분 재생성·그림 올리기 웹 화면, 테스트 13개(오프라인 예시로 영상 한 편 전체 생성 포함).
- **미검증:** ChatGPT 로그인으로 실제 OpenAI 대본·이미지 호출(`providers/codex*.mjs`). PlotForge와 같은 방식이지만 이 저장소에서 실제 호출은 아직 해 보지 않았다. 모델 이름은 PlotForge 기본값 gpt-5.5를 쓴다.
- 음성 품질: macOS 기본 음성은 무료지만 품질에 한계가 있다. 시스템 설정 > 손쉬운 사용 > 읽어 주기에서 고품질 한국어 음성을 받으면 좋아진다. 상용 TTS 어댑터는 `providers/tts.mjs`에 같은 모양으로 추가한다.

## 다음 단계
1. 실제 ChatGPT 로그인으로 대본·이미지 생성 확인, 프롬프트 다듬기
2. YouTube 업로드: Google Cloud에서 OAuth 클라이언트 생성 → 채널 연결 → 비공개/예약 업로드, AI 합성 표시
3. 단어 단위 자막 강조, 장면 전환 효과, BGM 기본 세트
4. 성과 수집(조회·유지율) → 템플릿별 비교
