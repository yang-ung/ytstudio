// 조사 단계: 대본을 쓰기 전에 웹 검색으로 핵심 사실(숫자·연도)과 출처를 모은다.
// 모델이 기억으로 숫자를 지어내는 것을 줄이기 위한 단계다. 검색 도구가 안 되면 건너뛴다.
import { getLLM } from '../providers/llm.mjs';

const arr = v => (Array.isArray(v) ? v : []);
const str = (v, n) => String(v ?? '').trim().slice(0, n);

export const needsResearch = (t, project) => !['스토리', '키즈', '드라마'].includes(t.genre) && !project.source?.trim();

export async function research(t, project) {
  const raw = await getLLM().generateJSON({
    task: 'research', context: { topic: project.topic },
    tools: [{ type: 'web_search' }],
    instructions: [
      '너는 다큐멘터리 리서처다. 웹 검색으로 주제에 관한 확인된 사실을 모은다.',
      '숫자·연도·순위는 믿을 만한 출처(공공기관, 학술, 백과사전, 주요 언론)에서 확인한 값만 쓰고, 출처마다 값이 다르면 그 사실을 적는다.',
      '사실 8~12개. 각 사실은 한 문장, 출처 이름과 URL을 붙인다.',
      t.researchFocus || '',
      '이야기 설계도(story)도 만든다: 사람이 등장하고, 무언가가 걸려 있고(판돈), 결말이 확인된 실제 사건 하나. 주제가 설명형(지형·현상)이면 그 주제에 얽힌 실제 사건(발견한 사람, 사고, 실험, 오해가 풀린 순간) 중 가장 이야기다운 것을 고른다. 꾸며 내지 않는다.',
      'story.fit은 1~10: 사람·사건·판돈·확인된 결말·화면에 보일 행동이 모두 분명하면 높게, 결말이 "아직 수수께끼"이거나 사람이 없으면 낮게.',
      'protagonist.look과 setting.look은 AI 그림용 묘사다(시대 고증된 의상·소품·장소). 실존 인물이어도 실제 얼굴을 재현하라고 쓰지 말고 나이·체격·머리·옷차림 같은 특징만 쓴다.',
      '출력: {"facts":[{"fact":"한 문장","source":"출처 이름","url":"https://..."}],"caveats":["값이 갈리거나 주의할 점"],"story":{"fit":1~10,"title":"사건 이름","protagonist":{"name":"이름(없으면 역할)","role":"누구인가","look":"외모·의상 묘사"},"setting":{"place":"장소","era":"시기","look":"장소·분위기 묘사"},"timeline":[{"event":"눈에 보이는 행동 한 문장","stakes":"이때 걸린 것"}],"turn":"예상을 뒤집는 사실","outcome":"확인된 결말"}}',
    ].join('\n'),
    prompt: `주제: ${project.topic}\n장르: ${t.name}${project.notes ? `\n요청 사항: ${project.notes}` : ''}`,
  });
  const facts = arr(raw.facts).map(f => ({ fact: str(f.fact, 300), source: str(f.source, 80), url: /^https?:\/\//.test(String(f.url)) ? str(f.url, 300) : '' })).filter(f => f.fact).slice(0, 14);
  if (!facts.length) throw new Error('조사 결과가 비었습니다.');
  return { facts, caveats: arr(raw.caveats).map(c => str(c, 200)).filter(Boolean).slice(0, 5), story: normalizeStory(raw.story), at: new Date().toISOString() };
}

/** 이야기 설계도: 주인공·배경·사건 순서·반전·결말. 그림 일관성(인물 기준 그림)과 장면 배치에 쓴다. */
export function normalizeStory(st) {
  if (!st || typeof st !== 'object') return null;
  const timeline = arr(st.timeline).map(e => ({ event: str(e?.event, 200), stakes: str(e?.stakes, 150) })).filter(e => e.event).slice(0, 8);
  if (!timeline.length) return null;
  return {
    fit: Math.max(1, Math.min(10, Math.round(Number(st.fit)) || 5)), title: str(st.title, 80),
    protagonist: { name: str(st.protagonist?.name, 60), role: str(st.protagonist?.role, 100), look: str(st.protagonist?.look, 300) },
    setting: { place: str(st.setting?.place, 80), era: str(st.setting?.era, 60), look: str(st.setting?.look, 300) },
    timeline, turn: str(st.turn, 300), outcome: str(st.outcome, 300),
  };
}

export function storyText(st) {
  if (!st) return '';
  return [`이야기 설계도(이야기 적합도 ${st.fit}/10): ${st.title}`,
    `- 주인공: ${st.protagonist.name} (${st.protagonist.role})`, `- 배경: ${st.setting.place}, ${st.setting.era}`,
    '- 사건 순서(장면은 이 행동들을 보여 준다):', ...st.timeline.map((e, i) => `  ${i + 1}. ${e.event}${e.stakes ? ` — 걸린 것: ${e.stakes}` : ''}`),
    `- 반전: ${st.turn}`, `- 확인된 결말: ${st.outcome}`].join('\n');
}

export function researchText(r) {
  if (!r?.facts?.length) return '';
  return ['조사 자료(웹 검색으로 확인한 사실, 숫자는 이 값을 우선 쓴다):',
    ...r.facts.map(f => `- ${f.fact} (${f.source || '출처'})`),
    ...(r.caveats?.length ? ['주의:', ...r.caveats.map(c => `- ${c}`)] : []),
    ...(r.story ? [storyText(r.story)] : [])].join('\n');
}
