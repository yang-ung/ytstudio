# 다른 자동 생성 도구들은 어떻게 만드나 (2026-10-22 조사)

사용자 요청: "다른 유튜브 자동 생성하는 애들은 어떤 식으로 하는지 조사해봐."

## 1. 세 갈래

| 갈래 | 대표 | 화면 | 특징 |
|---|---|---|---|
| 대량 생산형 | MoneyPrinterTurbo(깃허브 10만+ 별), MoneyPrinter, ShortGPT | **무료 스톡 영상**(Pexels·Pixabay·Coverr)을 키워드로 찾아 이어 붙임 | 주제 → 대본 → TTS → 스톡 영상 → 자막·BGM. 빠르고 공짜지만 내용과 화면이 느슨하게 맞음 |
| 이야기·드라마형 | ViMax(HKUDS), AI-Story-To-Movie, Micro-Drama Generator, ArcReel, OpenStory | **장면마다 키프레임 그림 → 이미지→영상** | 각본 → 샷 목록 → 인물·장소 기준 그림 → 키프레임 → 영상 클립 → 편집 목록대로 합치기 |
| 상용 서비스 | AutoShorts.ai, Revid.ai, Faceless.video, StoryShort | 스톡 + AI 그림 + 일부 AI 영상 | 매일 자동 게시, 시리즈 캐릭터 고정(StoryShort) |

## 2. 이야기형 도구들이 하는데 우리는 안 하는 것

1. **키프레임 후보를 2장 만들고 비전 모델이 고른다**(ViMax). 우리는 1장 만들고 렌더 뒤에야 검수한다 → 안 맞는 그림이 영상화까지 간다.
2. **인물뿐 아니라 장소·소품 기준 그림도 고정한다**(ViMax, OpenStory). 우리는 인물만.
3. **시작·끝 프레임 쌍**(AI-Story-To-Movie "Dual-Grid"): 한 장에 동작 전·후를 위아래로 그려 조명·배경을 같게 하고, 영상 모델은 그 사이 움직임만 만든다 → 배경 헛것이 줄어듦.
4. **"동작 직전"을 그린다**: "주먹을 날린다"가 아니라 "주먹을 치켜든 순간"을 키프레임으로 → 영상 모델이 움직일 여지가 생김.
5. **뒤돌아 있거나 멀리 있는 인물에는 얼굴 기준 그림을 안 보낸다.**
6. **편집 목록(EDL)으로 합치기**, 끊긴 단계부터 다시 하기, 사람이 중간에 그림을 바꿔 끼울 수 있게.

## 3. 업계 공통 순서

- 음성을 먼저 만들고 그 길이에 맞춰 화면을 자른다(우리도 이렇게 함).
- 45~60초 쇼츠 = 대본 90~130단어(영어 기준), 샷 8~10개, 장면당 5~10초 클립.
- 돈을 쓸 순서: **목소리 품질 → 훅·썸네일 → 영상 모델**(awesome-faceless).

## 4. 잘 되는 형식

- 역사 POV(평범한 한 사람의 그 순간, 2인칭, 8~10샷), 미스터리 구조(질문 → 틀린 답 → 진짜 답), 문제→해결→결과, "몰랐던 사실" 반전, 비포/애프터.
- 한 니치를 고정하고 같은 제목 틀·같은 캐릭터·같은 색으로 시리즈화.

## 5. 유튜브 정책(중요)

- 2025-07-15 "반복 콘텐츠"가 **"진정성 없는 콘텐츠(inauthentic content)"**로 바뀌었고 2026년 1월부터 대규모 단속. 같은 틀로 찍어 낸 슬라이드쇼, 창의적 개입 없는 AI 영상, 일반적인 AI 목소리·화면·대본의 대량 생산은 **수익 창출 불가**.
- AI를 써도 독자적인 조사·설명·각본·연출이 있으면 허용. 얼굴 없는 채널 자체는 문제 아님.
- 사실적인 합성 장면은 AI 표시 필수(우리는 업로드 시 켬).
- → 우리 방향(조사 기반 이야기, 장면별 연출)은 맞지만, **모든 영상이 같은 틀로 보이면 위험**하다. 주제·구도·연출의 다양성과 사람의 선택(주제·각도·최종 승인)을 남겨야 한다.

## 6. 성과 기준(2026 쇼츠)

- 첫 3초 유지 80% 이상, 넘김률 10~30%(40% 넘으면 위험), 30~60초 쇼츠는 완주율 30% 이상이면 강함.
- 우리 평가 점수(LLM 채점)는 대리 지표일 뿐이고, 실제 판단은 채널 연결 뒤 이 지표로 해야 한다.

## 7. 우리에게 적용할 것(우선순위)

1. 키프레임 2장 후보 + 비전 모델 선택 + 영상화 전 검사(얼굴 잘림·불일치·어두움).
2. 스톡 영상 혼합: 배경·분위기 샷(바다, 군중, 불, 도시)은 Pexels·Pixabay 무료 영상(상업 이용 가능, 무료 키 필요), 주인공이 나오는 이야기 순간만 AI 키프레임 → 영상화. 실제 움직임 + 생성 시간 단축.
3. 영상화 프롬프트를 "동작 직전" 키프레임 + 동작 묘사로, 장소 기준 그림 추가, 먼 샷엔 얼굴 기준 생략.
4. 밤사이 대기열(여러 주제를 차례로).
5. 채널 연결 후 실제 유지율로 판단, 형식·주제 다양성 유지(정책 대응).

## 출처

- MoneyPrinterTurbo: https://github.com/harry0703/MoneyPrinterTurbo
- awesome-faceless: https://github.com/maysunyoung/awesome-faceless
- ViMax: https://github.com/hkuds/vimax
- AI-Story-To-Movie: https://github.com/SDSmirnov/AI-Story-To-Movie
- 역사 POV 제작법: https://fluxnote.io/guides/how-to-make-history-shorts-for-youtube-with-ai-guide-2026
- 상용 도구 비교: https://passiveshorts.com/blog/autoshorts-ai-vs-faceless-video/ , https://flowshorts.app/alternatives/storyshort-ai
- 바이럴 형식: https://miraflow.ai/blog/ai-shorts-formats-that-go-viral-2026
- 큰 채널에서 배우는 것: https://starbelo.com/guides/faceless-ai-creators-youtube-giants/
- 유튜브 정책: https://air.io/en/monetization/youtube-monetization-policy-changes-2026-a-complete-dated-timeline , https://www.plagiarismtoday.com/2025/07/08/youtube-targets-inauthentic-content/
- 쇼츠 지표: https://www.gofaceless.ai/en/blog/youtube-shorts-retention-rate-benchmarks , https://humbleandbrag.com/blog/youtube-shorts-benchmarks
