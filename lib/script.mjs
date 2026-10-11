import { expandStructure } from './templates.mjs';
import { getLLM } from '../providers/llm.mjs';

const CHARS_PER_SEC = 7; // 한국어 나레이션, 보통 속도 기준 대략값

export function buildScriptRequest(t, format, { topic, source = '', notes = '' }) {
  const slots = expandStructure(t, format);
  const [minSec, maxSec] = t.variants[format].targetSec;
  const lines = slots.map((s, i) =>
    `${i + 1}. role=${s.role}${s.count > 1 ? ` (${s.index}/${s.count})` : ''} · 약 ${s.sec}초(${Math.round(s.sec * CHARS_PER_SEC)}자 안팎) · ${s.rule}`);
  const instructions = [
    `너는 유튜브 ${format === 'short' ? '숏폼(세로)' : '롱폼(가로)'} 영상의 한국어 대본 작가다.`,
    `장르: ${t.name}. 말투와 원칙: ${t.tone}`,
    '나레이션은 소리 내어 읽을 문장만 쓴다. 괄호 지시문, 이모지, 해시태그, 특수기호를 넣지 않는다.',
    '숫자는 읽는 그대로 자연스럽게 쓴다. 확인되지 않은 사실을 단정하지 않는다.',
    t.requiresSource ? '반드시 제공된 자료에 있는 사실만 사용한다. 자료에 없으면 쓰지 않는다.' : '',
    '출력 형식: {"title": string, "scenes": [{"role": string, "narration": string, "overlayText": string(화면에 띄울 12자 이내 핵심어), "visualPrompt": string(장면 이미지 묘사, 글자 없는 장면)}]}',
    `scenes는 아래 순서와 개수를 정확히 지킨다(총 ${slots.length}개).`,
  ].filter(Boolean).join('\n');
  const prompt = [
    `주제: ${topic}`,
    notes ? `요청 사항: ${notes}` : '',
    source ? `자료:\n"""\n${source.slice(0, 12000)}\n"""` : '',
    `목표 길이: ${minSec}~${maxSec}초`,
    '장면 구성:',
    ...lines,
  ].filter(Boolean).join('\n');
  return { instructions, prompt, slots };
}

export function normalizeScript(raw, slots) {
  const scenes = Array.isArray(raw?.scenes) ? raw.scenes : [];
  if (scenes.length !== slots.length) throw new Error(`대본 장면 수가 맞지 않습니다(${scenes.length}/${slots.length}). 다시 생성하세요.`);
  return {
    title: String(raw.title || '').trim() || '제목 없음',
    scenes: slots.map((slot, i) => {
      const s = scenes[i] || {};
      return {
        id: `s${i + 1}`,
        role: slot.role, index: slot.index, count: slot.count, targetSec: slot.sec,
        narration: String(s.narration || '').trim(),
        overlayText: String(s.overlayText || '').trim().slice(0, 24),
        visualPrompt: String(s.visualPrompt || '').trim(),
        visual: null, voice: null,
      };
    }),
  };
}

export async function generateScript(t, project) {
  if (t.requiresSource && !project.source?.trim()) throw new Error(`${t.name} 템플릿은 자료(기사 본문 등)가 필요합니다.`);
  const req = buildScriptRequest(t, project.format, project);
  const raw = await getLLM().generateJSON({ ...req, task: 'script', context: { topic: project.topic, slots: req.slots } });
  return normalizeScript(raw, req.slots);
}
