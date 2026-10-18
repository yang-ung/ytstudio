import { codexResponses, outputText, userMessage, CODEX_MODEL } from './codex.mjs';
import { hasCodexLogin } from './codex-auth.mjs';
import { mockGenerate } from './llm-mock.mjs';

export function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1], text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)].filter(Boolean);
  for (const c of candidates) { try { const v = JSON.parse(c); if (v && typeof v === 'object') return v; } catch {} }
  throw new Error('모델 응답에서 JSON을 찾지 못했습니다.');
}

const codexLLM = {
  name: 'openai(ChatGPT 로그인)',
  get model() { return CODEX_MODEL(); },
  async generateJSON({ instructions, prompt, images = [], tools }) {
    const once = async () => extractJson(outputText(await codexResponses({ instructions: `${instructions}\n반드시 JSON 객체 하나만 출력한다.`, input: userMessage(prompt, images), ...(tools ? { tools } : {}) })));
    try { return await once(); } catch (e) { if (!/JSON/.test(e.message)) throw e; return once(); } // JSON이 깨지면 한 번 더
  },
};

const mockLLM = {
  name: 'mock(오프라인 예시)',
  model: 'mock',
  async generateJSON(request) { return mockGenerate(request); },
};

export function getLLM() {
  const choice = process.env.YTS_LLM || (hasCodexLogin() ? 'codex' : 'mock');
  return choice === 'mock' ? mockLLM : codexLLM;
}
