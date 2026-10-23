import { moneyText } from './blocks.mjs';
// 대본 엔진: ① 각도 → ② 장면 설계(비트 시트) → ③ 대본·샷 → ④ 검수·고쳐 쓰기
import { expandStructure } from './templates.mjs';
import { CHARS_PER_SEC, DEVICES, SCORE_KEYS, checkScript, craftPrinciples, retentionRules, shotCountFor } from './retention.mjs';
import { getLLM } from '../providers/llm.mjs';
import { SHORT_EXAMPLE, LONG_CHAPTER_EXAMPLE } from '../prompts/examples.mjs';
import { LAYOUTS, normalizeMotion } from './motion.mjs';
import { researchText } from './research.mjs';
import { BACKGROUNDS, CAMERAS, OVERLAYS, normalizeDocShot } from './blocks.mjs';

const SHOT_KINDS = { motion: '모션그래픽(숫자·목록·비교·그래프를 움직이는 화면)', image: '장면 그림', card: '글자 카드(핵심어 한 줄)' };
const shotKindsFor = t => (t.style === 'doc' ? ['doc'] : (t.shotKinds || ['image', 'card']).filter(k => SHOT_KINDS[k]));
const fmtLabel = format => (format === 'short' ? '숏폼(세로, 1분 이내)' : '롱폼(가로, 약 10분)');
const arr = v => (Array.isArray(v) ? v : []);
const str = (v, max = 2000) => String(v ?? '').trim().slice(0, max);

function slotLine(s, i, extra = '') {
  const where = s.chapter ? `[${s.chapter}장/${s.chapterCount}] ` : '';
  const n = s.count > 1 ? ` (${s.index}/${s.count})` : '';
  const chapterRule = s.chapter && s.index === 1 && s.chapterRule ? ` · 장 규칙: ${s.chapterRule}` : '';
  return `${i}. ${where}role=${s.role}${n} · 약 ${s.sec}초(${Math.round(s.sec * CHARS_PER_SEC)}자 안팎) · ${s.rule}${chapterRule}${extra}`;
}

function context(t, project, rules) {
  return [
    `장르: ${t.name} — ${t.description}`,
    `형식: ${fmtLabel(project.format)}, 목표 ${t.variants[project.format].targetSec.join('~')}초`,
    `말투와 원칙: ${t.tone}`,
    `주제: ${project.topic}`,
    project.notes ? `요청 사항: ${project.notes}` : '',
    project.source ? `자료(이 안의 사실을 우선 사용):\n"""\n${project.source.slice(0, 12000)}\n"""` : '',
    t.requiresSource ? '자료에 없는 사실은 쓰지 않는다.' : '',
    researchText(project.data?.research),
    Array.isArray(t.cast) ? ['고정 캐릭터(모든 화에 같은 모습·성격·말투로 나온다):', ...t.cast.map(c => `- ${c.name}: ${c.role}. 성격·말투: ${c.personality || ''}`), '대사는 "이름: 대사", 해설은 "내레이션: 해설"처럼 문장마다 말하는 사람을 앞에 붙인다. 샷의 image.cast에는 그 화면에 나오는 캐릭터 이름 배열을 넣는다(예: ["치즈","콩이"]). 캐릭터 외모는 image.prompt에 반복하지 않는다.'].join('\n')
      : t.cast ? `고정 캐릭터(모든 영상에 같은 모습으로 나옴): ${t.cast.role} — 이 캐릭터가 나오는 샷은 image.cast=true` : '',
    project.data?.prevEpisode ? `지난 화(${project.data.prevEpisode.episode}화 "${project.data.prevEpisode.title}") 내용: ${project.data.prevEpisode.summary}\n이번 화는 ${project.data.prevEpisode.episode + 1}화다. 지난 화가 끊긴 장면에서 이어 시작하고, 지난 화의 사건을 기억하는 대사를 하나 넣는다.` : '',
    t.reference ? [`따라 할 레퍼런스 구조(잘 된 쇼츠 "${t.reference.meta?.title || ''}"): ${t.reference.format} — ${t.reference.summary}`, `- 첫 문장 유형: ${t.reference.hookType}`, `- 잘 되는 이유: ${t.reference.whyItWorks.join(' / ')}`, `- 화면 방식: ${t.reference.visualStyle}`, '- 구조(박자·컷 수)만 따른다. 레퍼런스의 문장·표현·고유한 내용은 쓰지 않는다.'].join('\n') : '',
    '작가 원칙:',
    ...craftPrinciples(project.format, rules).map(p => `- ${p}`),
  ].filter(Boolean).join('\n');
}

const SYSTEM = '너는 한국어 유튜브 채널의 수석 작가다. 시청자가 끝까지 보게 만드는 구성과 입말 대본을 쓴다. 과장·낚시·거짓 약속은 쓰지 않는다.';

/* ① 각도 */
const HOOK_RULES = [
  '훅 점수(hookScore, 1~10) 기준: 3초 안에 "진짜?"가 나오는가. 사람이 등장하고 무언가가 벌어지는 장면(사건·행동·순간)이면 가장 높게, 구체적 숫자·기간이 있으면 높게, 교과서식 사실 진술("~는 세계에서 가장 깊어요")이나 인사·예고는 낮게.',
  '이야기 설계도가 있으면 첫 문장은 그 사건 순서 중 판돈이 가장 크게 보이는 순간을 현재형으로 묘사한다.',
  '각도는 같은 주제라도 사람·사건 이야기로 풀 수 있는 쪽(발견한 사람, 사고, 실험, 오해가 풀린 순간)을 최소 3개 만든다.',
  '각도마다 첫 장면에 보여 줄 가장 강한 장면(hookVisual)을 한 문장으로 쓴다. 숫자를 크게 띄울 수 있으면 함께 쓴다.',
  '숏폼 상단에 영상 내내 고정할 자극적인 두 줄 제목(pinned)을 만든다. 줄마다 12자 이내, 궁금증을 남기되 거짓 약속·과장은 금지. highlight는 노랗게 강조할 핵심어(제목 안의 글자 그대로).',
].join('\n');

// 고정 제목의 금액을 읽기 쉽게: "701300원" → "70만 1,300원"
const prettyMoney = l => String(l).replace(/(\d{5,})\s*원/g, (m, d) => moneyText(Number(d), '원'));

function normalizePinned(p) {
  const lines = arr(p?.lines).map(l => str(prettyMoney(l), 16)).filter(Boolean).slice(0, 2);
  if (!lines.length) return null;
  const hl = str(prettyMoney(p?.highlight || ''), 12);
  return { lines, highlight: lines.some(l => l.includes(hl)) ? hl : '' };
}

export async function planAngles(t, project) {
  if (t.requiresSource && !project.source?.trim()) throw new Error(`${t.name} 템플릿은 자료(기사 본문 등)가 필요합니다.`);
  const rules = retentionRules(t, project.format);
  const raw = await getLLM().generateJSON({
    task: 'angles', context: { topic: project.topic, format: project.format },
    instructions: `${SYSTEM}\n같은 주제를 어떤 질문과 약속으로 팔지 각도 5개를 만든다. 서로 확실히 달라야 한다.\n${HOOK_RULES}\n${t.hookRule ? `이 장르의 첫 문장 규칙(가장 우선): ${t.hookRule}\n` : ''}${t.pinnedRule ? `이 장르의 고정 제목 규칙(가장 우선): ${t.pinnedRule}\n` : ''}` +
      '출력: {"angles":[{"hook":"영상 첫 문장(소리 내어 읽을 문장)","hookScore":1~10,"hookVisual":"첫 장면에 보여 줄 가장 강한 장면","pinned":{"lines":["첫 줄","둘째 줄"],"highlight":"핵심어"},"promise":"끝까지 보면 얻는 것","titleIdea":"제목 40자 이내","thumbnailIdea":"썸네일 글자 8자 이내와 그림","why":"이 각도가 붙잡는 이유"}], "pick":번호(0부터), "pickReason":"고른 이유"}',
    prompt: `${context(t, project, rules)}\n${rules.hookTypes.length ? `이 장르에서 잘 먹히는 훅 유형: ${rules.hookTypes.join(', ')}` : ''}`,
  });
  const angles = arr(raw.angles).slice(0, 5).map(a => ({
    hook: str(a.hook, 200), hookScore: Math.max(1, Math.min(10, Math.round(Number(a.hookScore)) || 5)), hookVisual: str(a.hookVisual, 200),
    pinned: normalizePinned(a.pinned),
    promise: str(a.promise, 200), titleIdea: str(a.titleIdea, 60), thumbnailIdea: str(a.thumbnailIdea, 80), why: str(a.why, 200),
  })).filter(a => a.hook);
  if (!angles.length) throw new Error('각도 후보를 만들지 못했습니다. 다시 시도하세요.');
  // 훅 점수가 가장 높은 각도를 고른다. 같으면 모델이 고른 것.
  const modelPick = Number.isInteger(raw.pick) && raw.pick >= 0 && raw.pick < angles.length ? raw.pick : 0;
  const best = angles.reduce((b, a, i) => (a.hookScore > angles[b].hookScore ? i : b), modelPick);
  return { angles, chosen: best, pickReason: best === modelPick ? str(raw.pickReason, 300) : `훅 점수가 가장 높음(${angles[best].hookScore}/10)` };
}

/* ② 장면 설계 */
export async function planBeats(t, project, angle) {
  const rules = retentionRules(t, project.format);
  const slots = expandStructure(t, project.format);
  const devices = Object.entries(DEVICES).map(([k, v]) => `${k}(${v})`).join(', ');
  const ask = () => getLLM().generateJSON({
    task: 'beats', context: { slots, format: project.format, rules },
    instructions: `${SYSTEM}\n대본을 쓰기 전에 장면마다 목적과 유지 장치를 설계한다. 나레이션은 아직 쓰지 않는다.\n` +
      `장치 목록: ${devices}\n` +
      '열린 고리는 L1, L2처럼 id를 붙이고, 그 질문에 답하는 장면의 closes에 같은 id를 넣는다.\n' +
      (project.format === 'long' ? '장마다 chapterTitle(유튜브 챕터 이름, 15자 이내)을 그 장 첫 장면에 넣는다.\n' : '') +
      '출력: {"promise":"시청자 약속","loops":[{"id":"L1","question":"시청자가 품을 질문"}],"beats":[{"i":번호,"purpose":"이 장면이 하는 일","device":["장치"],"viewerQuestion":"이 순간 시청자 머릿속 질문","opens":["L1"],"closes":[],"chapterTitle":""}]}\n' +
      `beats는 아래 장면 목록과 같은 개수(${slots.length}개), 같은 순서로 쓴다.`,
    prompt: `${context(t, project, rules)}\n\n고른 각도:\n- 첫 문장: ${angle.hook}\n- 약속: ${angle.promise}\n\n장면 목록:\n${slots.map((s, i) => slotLine(s, i)).join('\n')}`,
  });
  // 모델이 가끔 빈 목록이나 개수가 틀린 답을 준다: 한 번 더 묻는다
  let raw = await ask().catch(() => ({}));
  if (arr(raw.beats).length !== slots.length) raw = await ask();
  const beats = arr(raw.beats);
  if (beats.length !== slots.length) throw new Error(`장면 설계 수가 맞지 않습니다(${beats.length}/${slots.length}). 다시 시도하세요.`);
  return {
    promise: str(raw.promise, 300),
    loops: arr(raw.loops).map(l => ({ id: str(l.id, 10), question: str(l.question, 200) })).filter(l => l.id),
    beats: beats.map(b => ({
      purpose: str(b.purpose, 200),
      device: arr(b.device).map(d => str(d, 30)).filter(d => DEVICES[d]),
      viewerQuestion: str(b.viewerQuestion, 200),
      opens: arr(b.opens).map(x => str(x, 10)).filter(Boolean),
      closes: arr(b.closes).map(x => str(x, 10)).filter(Boolean),
      chapterTitle: str(b.chapterTitle, 30),
    })),
  };
}

/** 롱폼은 장 단위로 나눠 쓴다. 장 앞(훅·미리보기)은 첫 장에, 장 뒤(정리·마무리)는 마지막 장에 붙인다. */
export function chunkSlots(slots) {
  const groups = [];
  slots.forEach((s, i) => {
    const key = s.chapter ?? 'none';
    if (!groups.length || groups.at(-1).key !== key) groups.push({ key, items: [] });
    groups.at(-1).items.push(i);
  });
  if (groups.length > 1 && groups[0].key === 'none') groups[1].items.unshift(...groups.shift().items);
  if (groups.length > 1 && groups.at(-1).key === 'none') groups.at(-2).items.push(...groups.pop().items);
  return groups.map(g => g.items);
}

function sceneFromRaw(raw, slot, i, beat, kinds) {
  if (kinds[0] === 'doc') {
    const narration = str(raw.narration, 3000);
    const shots = arr(raw.shots).slice(0, 12).map((sh, k) => normalizeDocShot(sh, narration, `s${i + 1}-${k + 1}`));
    if (!shots.length) shots.push(normalizeDocShot({ image: { query: str(raw.visualPrompt, 80) } }, narration, `s${i + 1}-1`));
    return {
      id: `s${i + 1}`,
      role: slot.role, index: slot.index, count: slot.count, targetSec: slot.sec,
      ...(slot.chapter ? { chapter: slot.chapter, chapterCount: slot.chapterCount } : {}),
      beat, narration,
      overlayText: str(raw.overlayText, 24),
      highlight: arr(raw.highlight).map(h => str(h, 16)).filter(h => h && narration.includes(h)).slice(0, 3),
      shots, visualPrompt: shots[0].image.prompt || shots[0].image.query,
      voice: null, visual: null,
    };
  }
  const fallbackKind = kinds.find(k => k !== 'motion') || 'card';
  const shots = arr(raw.shots).slice(0, 12).map((sh, k) => {
    let kind = kinds.includes(sh.kind) ? sh.kind : fallbackKind;
    const motion = kind === 'motion' ? normalizeMotion(str(sh.layout, 20), sh.data) : null;
    if (kind === 'motion' && !motion) kind = fallbackKind; // 데이터가 부족한 모션은 다른 샷으로 대체
    return {
      id: `s${i + 1}-${k + 1}`, kind,
      prompt: str(sh.prompt, 400), camera: str(sh.camera, 80), text: str(sh.text, 16),
      ...(motion ? { layout: str(sh.layout, 20), data: motion } : {}),
    };
  }).filter(sh => sh.prompt || sh.text || sh.layout);
  if (!shots.length) shots.push({ id: `s${i + 1}-1`, kind: fallbackKind, prompt: str(raw.visualPrompt || raw.narration, 400), camera: '', text: '' });
  return {
    id: `s${i + 1}`,
    role: slot.role, index: slot.index, count: slot.count, targetSec: slot.sec,
    ...(slot.chapter ? { chapter: slot.chapter, chapterCount: slot.chapterCount } : {}),
    beat,
    narration: str(raw.narration, 3000),
    overlayText: str(raw.overlayText, 24),
    shots,
    visualPrompt: shots[0].prompt,
    voice: null, visual: null,
  };
}

const DOC_FORMAT = `{"i":번호,"narration":"소리 내어 읽을 문장","highlight":["자막에서 강조할 낱말(나레이션 그대로) 1~2개"],"shots":[{"block":"photo|map","camera":"${CAMERAS.join('|')}","image":{"url":"공식 기관 페이지 주소(실제 화면을 보여 줄 때만, 아니면 빈 문자열)","query":"위키미디어 공용 사진 검색용 영어 2~4단어","prompt":"AI 이미지용 묘사(행동·표정·구도, 실존 인물 얼굴·로고·글자 없음)","reuse":false,"cast":"주인공이 화면에 나오면 true"},"map":{"lat":위도,"lon":경도,"label":"지명 12자 이내","sub":"보조 설명","refs":[{"name":"주변 기준 지명(나라·섬·도시)","lat":위도,"lon":경도}]},"tag":"장면 첫 샷의 시간·장소 꼬리표(없으면 빈 문자열)","overlay":{"type":"${Object.keys(OVERLAYS).join('|')}", ...},"at":"연출이 튀어나올 나레이션 속 낱말(그대로 복사)","motion":"움직이면 좋은 샷만: 사진 속에서 일어날 움직임(영어 한 문장), 아니면 빈 문자열"}]}`;
const DOC_GUIDE = [
  `배경: ${Object.entries(BACKGROUNDS).map(([k, v]) => `${k}=${v}`).join(' / ')}`,
  `얹는 연출: ${Object.entries(OVERLAYS).map(([k, v]) => `${k}=${v}`).join(' / ')}`,
  '연출 원칙: 화면은 다큐멘터리처럼 실사 사진 위에서 천천히 움직이고, 핵심 순간에만 연출을 얹는다.',
  '- 숫자가 나오면 count, 이유·종류가 여럿이면 icons나 list, 반전·경고는 stamp, 대비는 compare, 순위는 rank, 장소가 처음 나오면 map.',
  '- 연출은 샷마다 최대 하나, 같은 연출을 연달아 쓰지 않는다. 아무것도 얹지 않는 샷(overlay none)도 섞어 숨 쉴 틈을 준다.',
  '- stamp는 결론·경고 순간에만, 영상 전체에서 2개 이하. 설명 대상을 가리는 장면(번개 갈래·지도 위치 등)에는 쓰지 않는다.',
  '- 설명 대상이 사진 속 특정 부분이면(번개 끝, 꿀병 뚜껑, 산 정상) point로 가리킨다. target은 사진에 실제로 보이게 될 부분을 구체적으로 쓰고, image.prompt에도 그 부분이 잘 보이게 묘사한다.',
  '- title은 핵심 용어가 처음 나올 때만, 영상 전체에서 2개 이하.',
  '- image.url: 신청 방법·공식 안내처럼 실제 공식 페이지를 보여 줄 장면이면, 조사 자료에 나온 공식 기관(go.kr·or.kr·korea.kr) 페이지 주소를 넣는다. 그 샷은 실제 화면을 찍어 쓴다(그림 묘사는 비워도 됨). 공식 주소가 없으면 쓰지 않는다.',
  '- 이야기 설계도가 있으면 사건 순서의 행동 하나하나를 그 행동이 보이는 샷으로 보여 준다. 나레이션이 "A하는데, B합니다"면 A 샷과 B 샷을 따로 두고, 각 샷의 at은 그 행동을 말하는 낱말로 한다.',
  '- 주인공이 화면에 나오는 샷은 image.cast=true로 한다(기준 그림으로 같은 얼굴·의상을 유지한다). 이때 image.prompt에는 행동·표정·구도·주변 상황만 쓰고 외모는 반복하지 않는다.',
  '- 첫 샷은 주인공과 판돈(위험·사건)이 한 화면에 함께 보이게 한다(예: 기울어진 갑판에서 술잔을 든 제빵사, 뒤로 바닷물이 차오름). 사람만 덩그러니 있거나 배경만 있는 첫 샷은 금지.',
  '- 세로 화면 맨 위 15%는 고정 제목이 가린다. 인물 얼굴과 핵심 피사체는 화면 높이 30~60% 사이에 오게 묘사하고, 사람을 그리면 얼굴이 잘리지 않게 한다(목 아래만 나오는 샷은 손·물건 클로즈업일 때만).',
  '- 샷 구도를 섞는다: 넓은 상황 → 인물 중간 → 손·물건 클로즈업 → 표정 클로즈업. 화면은 밝고 색이 살아 있게(갈색·검정 일색 금지).',
  '- motion: 사람이나 물체가 움직이는 샷에는 모두 영어로 쓴다(영상 전체 6~8개, 첫 장면 첫 샷은 반드시 포함). 사진을 살짝 흔드는 수준이 아니라 눈에 띄는 영상이어야 한다: ① 피사체의 행동(walks, falls, crashes, erupts, splashes) ② 주변의 움직임(wind, waves, clouds racing, light flickering) ③ 카메라 이동(dolly forward, orbit, crane up, tracking shot)을 한 문장에 함께 쓴다. 예: "Waves crash against the black cliffs and spray flies up as the camera cranes up over the edge, clouds racing overhead." "subtle", "gentle", "slowly" 같은 약한 말은 쓰지 않는다.',
  '- motion을 쓴 샷의 image.prompt에는 움직일 요소(사람·동물·물·바람·날씨·불·차량)가 화면에 보이도록 묘사한다. 정지된 바닥·벽·문서 같은 장면은 영상으로 만들지 않는다.',
  '- 무엇이 뻗어 내려오거나(번개·뿌리·폭포) 위로 퍼지는(빛·불꽃·연기) 진행을 말할 때는 camera를 reveal-down / reveal-up으로 해서 사진이 차츰 드러나게 한다. 영상 전체에서 2번 이하, 가장 중요한 순간에만.',
  '- point 대상은 사진 가운데쯤에 오도록 image.prompt에서 구도를 정한다(맨 위·맨 아래 가장자리 금지).',
  '- 한 과정을 이어서 설명하는 연속 샷(같은 장면 안)은 image.reuse=true로 앞 샷의 같은 그림을 다른 구도로 이어 쓴다. 그림이 끊기지 않게 하는 용도이며 연속 3샷까지만.',
  '- map의 위도·경도는 확실할 때만 쓰고, 모르면 photo로 대신한다. 남반구는 음수 위도, 서경은 음수 경도다.',
  '- image.query는 실제로 존재할 법한 사진을 찾는 구체적 영어 검색어(사물·장소·동물), image.prompt는 같은 장면의 한국어 묘사.',
  '- at, highlight, revealAt은 나레이션에 있는 낱말을 글자 그대로 복사한다.',
  '- 첫 장면 첫 샷은 가장 강한 사진 + 가장 큰 숫자나 질문으로 시작한다. 첫 샷 사진은 밝고 대비가 강해야 한다(칠흑 같은 어둠·밤 장면 금지).',
  '- 사진 묘사는 피사체가 또렷하게 보이는 밝기로 쓴다. 해구·해협 같은 바다 지형의 map 좌표는 육지가 아니라 바다 위여야 한다.',
  '- 이어지는 사진 샷은 피사체·거리·구도를 바꾼다(전경 → 클로즈업 → 사람 손·도구 → 다른 장소·현미경·도해). 같은 물건(예: 같은 병)을 두 번 넘게 연달아 쓰지 않는다.',
  '- 연출 글자는 짧게: count의 unit 6자, label 12자, title 14자, title.sub 20자 이내. 나레이션 문장을 그대로 옮겨 적지 않는다.',
  '- 화면에 띄우는 숫자는 나레이션에서 말한 숫자와 같아야 한다(말은 1만 900인데 화면은 10,935처럼 다르면 안 됨).',
  '- map 샷에는 overlay를 쓰지 않는다(지명 카드가 대신한다). 순위는 map.label에 "3위 · 지명"처럼 넣는다.',
  '- map.refs에는 핀 주변에서 시청자가 아는 기준 지명 2~3개(가까운 나라·섬·도시)를 정확한 좌표로 넣는다. 바다 한가운데 핀은 특히 필수.',
  '- 크기·높이·깊이·양을 비교하는 장면은 사진으로 비율을 그리지 말고 bars로 보여 준다(배경 사진은 분위기만).',
  '- tag는 시간·장소 꼬리표(예: "고대 이집트", "태평양 서쪽")다. 영상 시간·샷 길이 같은 메모를 쓰지 않는다.',
].join('\n') + '\n';

/** 장면당 샷 수 상한(호흡): 모델이 지시보다 샷을 많이 주면 첫 샷 → 연출·움직임 있는 샷 순으로 남기고 나머지를 뺀다. */
export function capShots(scene, max) {
  if (scene.shots.length <= max) return scene;
  const rank = (sh, k) => (k === 0 ? 100 : 0) + (sh.motion ? 10 : 0) + (sh.overlay ? 5 : 0) + (sh.block === 'map' ? 5 : 0);
  const keep = new Set(scene.shots.map((sh, k) => [rank(sh, k), k]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, max).map(x => x[1]));
  return { ...scene, shots: scene.shots.filter((_, k) => keep.has(k)) };
}

const SCENE_FORMAT = kinds => `{"i":번호,"narration":"소리 내어 읽을 문장","overlayText":"화면 글자 12자 이내","shots":[{"kind":"${kinds.join('|')}","prompt":"image일 때 화면 묘사(글자 없는 장면, 피사체·동작·조명)","camera":"카메라(클로즈업, 천천히 다가감 등)","text":"card일 때 화면에 크게 띄울 8자 이내"${kinds.includes('motion') ? ',"layout":"motion일 때 레이아웃","data":{motion일 때 레이아웃 데이터}' : ''}}]}`;
const motionGuide = kinds => (kinds[0] === 'doc' ? DOC_GUIDE : kinds.includes('motion')
  ? `모션그래픽 레이아웃: ${Object.entries(LAYOUTS).map(([k, v]) => `${k}=${v}`).join(' / ')}\n숫자·목록·비교·순위·연도가 나오는 순간은 motion으로, 분위기·장소·사물은 image로 보여 준다. 나레이션에 나온 내용만 화면에 쓴다.\n`
  : '');

/* ③ 대본·샷 */
export async function writeScenes(t, project, plan) {
  const rules = retentionRules(t, project.format);
  const slots = expandStructure(t, project.format);
  const angle = plan.angles[plan.chosen];
  const kinds = shotKindsFor(t);
  const chunks = project.format === 'long' ? chunkSlots(slots) : [slots.map((_, i) => i)];
  const scenes = new Array(slots.length);
  const beatLine = (b, i) => `${i}. ${slots[i].role}${slots[i].chapter ? `[${slots[i].chapter}장]` : ''} · 목적: ${b.purpose} · 장치: ${b.device.join(',')} · 질문: ${b.viewerQuestion}` +
    `${b.opens.length ? ` · 연다: ${b.opens}` : ''}${b.closes.length ? ` · 닫는다: ${b.closes}` : ''}${b.chapterTitle ? ` · 장 제목: ${b.chapterTitle}` : ''}`;
  const outline = plan.beats.map(beatLine).join('\n');
  for (const chunk of chunks) {
    const prev = chunk[0] > 0 ? scenes[chunk[0] - 1] : null;
    const raw = await getLLM().generateJSON({
      task: 'script', context: { topic: project.topic, slots, indices: chunk, beats: plan.beats, rules, kinds },
      instructions: `${SYSTEM}\n설계표를 따라 지정된 장면의 나레이션과 샷 목록을 쓴다.\n` +
        `샷: 화면은 약 ${rules.shotEverySec}초마다 바뀐다. 장면 길이에 맞춰 샷 수를 정한다.${kinds[0] === 'doc' ? '' : ` 샷 종류: ${kinds.map(k => `${k}(${SHOT_KINDS[k]})`).join(', ')}.`}\n` +
        '같은 인물·장소가 반복되면 샷 묘사에 같은 특징을 반복해 일관성을 지킨다.\n' + motionGuide(kinds) +
        `출력: {"scenes":[${kinds[0] === 'doc' ? DOC_FORMAT : SCENE_FORMAT(kinds)}]} — i는 아래 '쓸 장면'의 번호 그대로.`,
      prompt: `${context(t, project, rules)}\n\n각도: ${angle.hook} / 약속: ${plan.promise || angle.promise}\n` +
        (chunk[0] === 0 ? `첫 장면 규칙: 나레이션 첫 문장은 위 각도의 첫 문장을 살린다. 첫 샷은 2~3초 안에 끝나고, 화면은 "${angle.hookVisual || angle.hook}"를 가장 강한 사진으로 보여 준다. 숫자가 있으면 count를 얹고, 숫자가 없으면 연출 없이 사진만 둔다(상단 고정 제목과 자막이 이미 같은 말을 하므로 큰 제목을 겹치지 않는다).\n` : '') +
        `열린 고리: ${plan.loops.map(l => `${l.id}=${l.question}`).join(' / ') || '없음'}\n\n전체 설계표:\n${outline}\n\n` +
        `${project.format === 'short' ? SHORT_EXAMPLE : LONG_CHAPTER_EXAMPLE}\n\n` +
        (prev ? `바로 앞 장면 나레이션(이어지게 쓸 것): ${prev.narration}\n\n` : '') +
        `쓸 장면:\n${chunk.map(i => slotLine(slots[i], i, ` · 샷 약 ${slots[i].shots || shotCountFor(slots[i].sec, rules)}개`)).join('\n')}`,
    });
    const byIndex = new Map(arr(raw.scenes).map((s, k) => [Number.isInteger(s.i) ? s.i : chunk[k], s]));
    for (const i of chunk) {
      const r = byIndex.get(i);
      if (!r || !str(r.narration)) throw new Error(`${i + 1}번 장면 대본이 비었습니다. 다시 시도하세요.`);
      scenes[i] = capShots(sceneFromRaw(r, slots[i], i, plan.beats[i], kinds), (slots[i].shots || Math.max(1, Math.floor(slots[i].sec / rules.shotEverySec)))); // 내림: 올림이면 짧은 장면마다 샷이 하나씩 늘어 호흡이 빨라진다
    }
  }
  return scenes;
}

/* ④ 검수 */
export async function critique(t, project, scenes) {
  const rules = retentionRules(t, project.format);
  const checks = checkScript(scenes, t, project.format);
  const raw = await getLLM().generateJSON({
    task: 'critique', context: { scenes, checks },
    instructions: `${SYSTEM}\n너는 이제 냉정한 편집자다. 시청자가 어디서 이탈할지 찾는다.\n` +
      `점수(1~5): ${Object.entries(SCORE_KEYS).map(([k, v]) => `${k}(${v})`).join(', ')}\n` +
      '고칠 장면은 문제와 구체적 수정 지시를 쓴다. 잘 된 장면은 건드리지 않는다. 최대 8개.\n' +
      '출력: {"scores":{"hook":1~5,...},"issues":[{"sceneId":"s3","problem":"무엇이 약한가","fix":"어떻게 고칠까"}],"summary":"한 줄 총평"}',
    prompt: `${context(t, project, rules)}\n\n자동 검사 결과:\n${checks.map(c => `- [${c.level}] ${c.sceneId || '전체'} ${c.message}`).join('\n') || '- 문제 없음'}\n\n대본:\n` +
      scenes.map(s => `${s.id} (${s.role}${s.chapter ? `, ${s.chapter}장` : ''}, 장치 ${s.beat?.device?.join(',') || '-'}): ${s.narration}`).join('\n'),
  });
  const scores = Object.fromEntries(Object.keys(SCORE_KEYS).map(k => [k, Math.min(5, Math.max(1, Number(raw.scores?.[k]) || 3))]));
  const ids = new Set(scenes.map(s => s.id));
  const issues = arr(raw.issues).map(x => ({ sceneId: str(x.sceneId, 10), problem: str(x.problem, 300), fix: str(x.fix, 300) })).filter(x => ids.has(x.sceneId)).slice(0, 8);
  return { checks, scores, issues, summary: str(raw.summary, 300) };
}

/** 지적된 장면만 다시 쓴다. 앞뒤 장면을 보여 줘서 흐름이 끊기지 않게 한다. */
export async function rewrite(t, project, scenes, targets) {
  const rules = retentionRules(t, project.format);
  const kinds = shotKindsFor(t);
  const idx = new Map(scenes.map((s, i) => [s.id, i]));
  const raw = await getLLM().generateJSON({
    task: 'rewrite', context: { scenes, targets },
    instructions: `${SYSTEM}\n편집자 지적을 반영해 지정한 장면만 다시 쓴다. 설계표의 목적·장치·고리는 유지한다.\n${motionGuide(kinds)}출력: {"scenes":[${kinds[0] === 'doc' ? DOC_FORMAT : SCENE_FORMAT(kinds)}]} — i는 장면 번호(0부터).`,
    prompt: `${context(t, project, rules)}\n\n고칠 장면:\n` + targets.map(x => {
      const i = idx.get(x.sceneId), s = scenes[i];
      return `${i}. ${s.id} (${s.role}, 장치 ${s.beat?.device?.join(',')}, 목적 ${s.beat?.purpose})\n  앞: ${scenes[i - 1]?.narration || '(없음)'}\n  지금: ${s.narration}\n  뒤: ${scenes[i + 1]?.narration || '(없음)'}\n  지적: ${x.problem} → ${x.fix}`;
    }).join('\n'),
  });
  const next = [...scenes];
  const slots = expandStructure(t, project.format);
  let changed = 0;
  for (const r of arr(raw.scenes)) {
    const i = Number.isInteger(r.i) ? r.i : idx.get(r.id);
    if (!Number.isInteger(i) || !next[i] || !targets.some(x => x.sceneId === next[i].id) || !str(r.narration)) continue;
    next[i] = capShots(sceneFromRaw(r, slots[i], i, next[i].beat, kinds), (slots[i].shots || Math.max(1, Math.floor(slots[i].sec / rules.shotEverySec)))); // 고쳐 쓴 장면도 같은 샷 상한
    changed++;
  }
  return { scenes: next, changed };
}

export async function writeAndReview(t, project, plan, { rounds = Number(process.env.YTS_REWRITE_ROUNDS ?? 2) } = {}) {
  let scenes = await writeScenes(t, project, plan);
  let review = await critique(t, project, scenes);
  const history = [];
  for (let round = 1; round <= rounds; round++) {
    // 두 번째부터는 핵심 점수(훅·궁금증·보상)가 4점 아래일 때만 더 고친다
    // 단, 실패 등급 검사나 길이 초과가 남아 있으면 계속 고친다
    const mustFix = review.checks.some(c => c.level === 'fail' || c.code === 'scene-long');
    if (round > 1 && !mustFix && Math.min(review.scores.hook, review.scores.curiosity, review.scores.payoff) >= 4) break;
    const fromChecks = review.checks.filter(c => c.sceneId).map(c => ({ sceneId: c.sceneId, problem: c.message, fix: '자동 검사 지적을 해결한다.' }));
    // 같은 장면의 편집자 지적과 자동 검사 지적은 하나로 합친다(앞에 온 것만 남기면 길이 초과 같은 검사가 사라진다)
    const merged = new Map();
    for (const x of [...review.issues, ...fromChecks]) {
      const m = merged.get(x.sceneId);
      merged.set(x.sceneId, m ? { ...m, problem: `${m.problem} / ${x.problem}`, fix: `${m.fix} / ${x.fix}` } : { ...x });
    }
    const targets = [...merged.values()].slice(0, 8);
    if (!targets.length) break;
    const result = await rewrite(t, project, scenes, targets);
    history.push({ round, targets: targets.map(x => x.sceneId), changed: result.changed, scoresBefore: review.scores });
    if (!result.changed) break;
    scenes = result.scenes;
    review = await critique(t, project, scenes);
  }
  return { scenes, review: { ...review, rounds: history } };
}
