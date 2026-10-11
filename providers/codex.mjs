import { codexCredentials, CODEX_BASE_URL } from './codex-auth.mjs';

export const CODEX_MODEL = () => process.env.YTS_CODEX_MODEL || 'gpt-5.5';

/** Responses API(스트리밍)를 호출하고 이벤트 목록을 돌려준다. */
export async function codexResponses(body, { signal } = {}) {
  const { accessToken, accountId } = await codexCredentials();
  const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };
  if (accountId) headers['chatgpt-account-id'] = accountId;
  const res = await fetch(`${CODEX_BASE_URL}/responses`, {
    method: 'POST', headers, signal,
    body: JSON.stringify({ model: CODEX_MODEL(), store: false, stream: true, ...body }),
  });
  if (!res.ok) throw new Error(`OpenAI 호출 실패(${res.status}): ${(await res.text()).slice(0, 300)}`);
  const events = [];
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith('data: ')) continue;
      try { events.push(JSON.parse(line.slice(6))); } catch {}
    }
  }
  const failed = events.find(e => e.type === 'response.failed' || e.type === 'error');
  if (failed) throw new Error(`OpenAI 응답 실패: ${JSON.stringify(failed.response?.error || failed.error || failed).slice(0, 300)}`);
  return events;
}

export const userMessage = text => [{ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }];

export function outputText(events) {
  const deltas = events.filter(e => e.type === 'response.output_text.delta').map(e => e.delta).join('');
  if (deltas) return deltas.trim();
  const done = events.find(e => e.type === 'response.output_text.done');
  return (done?.text || '').trim();
}
