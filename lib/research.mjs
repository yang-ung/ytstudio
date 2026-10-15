// 조사 단계: 대본을 쓰기 전에 웹 검색으로 핵심 사실(숫자·연도)과 출처를 모은다.
// 모델이 기억으로 숫자를 지어내는 것을 줄이기 위한 단계다. 검색 도구가 안 되면 건너뛴다.
import { getLLM } from '../providers/llm.mjs';

const arr = v => (Array.isArray(v) ? v : []);
const str = (v, n) => String(v ?? '').trim().slice(0, n);

export const needsResearch = (t, project) => t.genre !== '스토리' && !project.source?.trim();

export async function research(t, project) {
  const raw = await getLLM().generateJSON({
    task: 'research', context: { topic: project.topic },
    tools: [{ type: 'web_search' }],
    instructions: [
      '너는 다큐멘터리 리서처다. 웹 검색으로 주제에 관한 확인된 사실을 모은다.',
      '숫자·연도·순위는 믿을 만한 출처(공공기관, 학술, 백과사전, 주요 언론)에서 확인한 값만 쓰고, 출처마다 값이 다르면 그 사실을 적는다.',
      '사실 8~12개. 각 사실은 한 문장, 출처 이름과 URL을 붙인다.',
      '출력: {"facts":[{"fact":"한 문장","source":"출처 이름","url":"https://..."}],"caveats":["값이 갈리거나 주의할 점"]}',
    ].join('\n'),
    prompt: `주제: ${project.topic}\n장르: ${t.name}${project.notes ? `\n요청 사항: ${project.notes}` : ''}`,
  });
  const facts = arr(raw.facts).map(f => ({ fact: str(f.fact, 300), source: str(f.source, 80), url: /^https?:\/\//.test(String(f.url)) ? str(f.url, 300) : '' })).filter(f => f.fact).slice(0, 14);
  if (!facts.length) throw new Error('조사 결과가 비었습니다.');
  return { facts, caveats: arr(raw.caveats).map(c => str(c, 200)).filter(Boolean).slice(0, 5), at: new Date().toISOString() };
}

export function researchText(r) {
  if (!r?.facts?.length) return '';
  return ['조사 자료(웹 검색으로 확인한 사실, 숫자는 이 값을 우선 쓴다):',
    ...r.facts.map(f => `- ${f.fact} (${f.source || '출처'})`),
    ...(r.caveats?.length ? ['주의:', ...r.caveats.map(c => `- ${c}`)] : [])].join('\n');
}
