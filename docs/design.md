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

## 대본 엔진 (v0.2)
한 번에 쓰지 않고 네 단계로 나눈다. 코드: `lib/script.mjs`, 규칙: `lib/retention.mjs`, 예시: `prompts/examples.mjs`.

| 단계 | 하는 일 | 저장 |
| --- | --- | --- |
| ① 각도 | 같은 주제를 팔 질문·약속 후보 5개, 자동 선택 + 이유 | `data.plan.angles`, `chosen` |
| ② 장면 설계 | 장면마다 목적·유지 장치·시청자 질문·열고 닫는 고리(L1…)·장 제목 | `data.plan.beats`, `loops`, `promise` |
| ③ 대본·샷 | 설계표를 따라 나레이션과 샷 목록. 롱폼은 장 단위로 나눠 씀(앞 장면을 이어받음) | `data.scenes[].narration`, `shots[]` |
| ④ 검수 | 코드 검사(인사로 시작, 긴 문장, 안 닫힌 고리, 화면 전환 간격, 루프 엔딩, 중간의 끝 신호, 장 시작 리훅, 미리보기 시점, 길이) + 편집자 점수 7개 → 지적 장면만 고쳐 쓰기(기본 1회, `YTS_REWRITE_ROUNDS`) | `data.review` |

- 각도를 바꾸면(화면의 "이 각도로") 후보는 그대로 두고 ②③④만 다시 한다.
- 템플릿 `retention.short|long`으로 기본 규칙을 바꿀 수 있다: `hookMaxSec`, `shotEverySec`, `minOpenLoops`, `loopEnding`, `maxSentenceChars`, `previewWithinSec`, `rehookEachChapter`. `retention.hookTypes`는 각도 단계에 힌트로 준다.
- 기본값: 숏폼 훅 3초·화면 3초마다·고리 1개 이상·루프 엔딩 / 롱폼 훅 15초·미리보기 40초 안·화면 7초마다·고리 3개 이상·장마다 리훅.

## 롱폼(약 10분)
- 템플릿 구조에 `{"group":"chapter","count":N,"rule":"…","scenes":[…]}`로 장을 정의한다. 6종 모두 롱폼이 545~604초로 설계돼 있다.
- 패키징에서 유튜브 챕터(0:00 시작, 3개 이상, 각 10초 이상)를 설명란에 자동으로 붙인다.

## 샷
- 장면마다 `shots[{kind: image|card, prompt, camera, text}]`. 음성을 만든 뒤 샷 경계를 자막 조각 시작점에 맞춰 정한다(샷 최소 0.8초, 프레임 합 = 음성 길이).
- 영상 공급자 후보: HTML 모션그래픽(`motion`, 정보·리스트·뉴스·퀴즈), ComfyUI(`video`/`image`, 스토리 장면). 샷 종류를 공급자에 연결하는 방식으로 붙인다.

## 진행 상태
- 완료(v0.2): 대본 엔진 4단계, 롱폼 장 구조·챕터, 샷 단위 렌더, 기획·검수 화면, 테스트 19개.
- 완료(v0.1): 템플릿 6종, 대본·음성·그림·렌더·패키징 파이프라인, 장면 편집·부분 재생성·그림 올리기 웹 화면, 테스트 13개(오프라인 예시로 영상 한 편 전체 생성 포함).
- **미검증:** ChatGPT 로그인으로 실제 OpenAI 대본·이미지 호출(`providers/codex*.mjs`). PlotForge와 같은 방식이지만 이 저장소에서 실제 호출은 아직 해 보지 않았다. 모델 이름은 PlotForge 기본값 gpt-5.5를 쓴다.
- 음성 품질: macOS 기본 음성은 무료지만 품질에 한계가 있다. 시스템 설정 > 손쉬운 사용 > 읽어 주기에서 고품질 한국어 음성을 받으면 좋아진다. 상용 TTS 어댑터는 `providers/tts.mjs`에 같은 모양으로 추가한다.

## 다음 단계
1. 실제 ChatGPT 로그인으로 대본·이미지 생성 확인, 장르별 기준 주제로 프롬프트 다듬기
1-1. 영상 공급자 결정: HTML 모션그래픽 / ComfyUI
2. YouTube 업로드: Google Cloud에서 OAuth 클라이언트 생성 → 채널 연결 → 비공개/예약 업로드, AI 합성 표시
3. 단어 단위 자막 강조, 장면 전환 효과, BGM 기본 세트
4. 성과 수집(조회·유지율) → 템플릿별 비교
