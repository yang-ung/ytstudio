import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { codexCredentials, CODEX_BASE_URL } from './codex-auth.mjs';

// ChatGPT 계정이 쓸 수 있는 모델은 바뀔 수 있다. 거부되면 다음 후보로 넘어가고, 된 모델을 기억한다.
// Codex 앱·CLI 설정(~/.codex/config.toml)의 model을 먼저 쓴다. 계정에 새 모델이 열리면 그쪽이 먼저 바뀐다.
function codexConfiguredModel() {
  try {
    const text = readFileSync(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml'), 'utf8');
    return text.match(/^\s*model\s*=\s*"([^"]+)"/m)?.[1] || null;
  } catch { return null; }
}
const CANDIDATES = () => [...new Set([process.env.YTS_CODEX_MODEL, codexConfiguredModel(), 'gpt-5.5', 'gpt-5.4', 'gpt-5.3-codex', 'gpt-5.2', 'gpt-5.1', 'gpt-5', 'gpt-5-codex'].filter(Boolean))];
let workingModel = null;
export const CODEX_MODEL = () => workingModel || CANDIDATES()[0];

// 응답 스트림 안에서 오는 일시 오류(서버 과부하·속도 제한·내부 오류)도 다시 시도한다. HTTP 단계 재시도만으로는 못 잡는다.
const TRANSIENT = /overloaded|server_is_overloaded|rate.?limit|server_error|temporarily|try again|timed? ?out|fetch failed|ECONNRESET|socket hang up/i;
export const isTransient = e => TRANSIENT.test(String(e?.message || e));

/** Responses API(스트리밍)를 호출하고 이벤트 목록을 돌려준다. 일시 오류는 6·15·30·60초 쉬고 다시 시도한다. */
export async function codexResponses(body, opts = {}) {
  const waits = (process.env.YTS_RETRY_WAITS || '6,15,30,60').split(',').map(Number);
  for (let attempt = 0; ; attempt++) {
    try { return await callOnce(body, opts); }
    catch (e) {
      if (!isTransient(e) || attempt >= waits.length || opts.signal?.aborted) throw e;
      await new Promise(r => setTimeout(r, waits[attempt] * 1000));
    }
  }
}

async function callOnce(body, { signal } = {}) {
  const { accessToken, accountId } = await codexCredentials();
  const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };
  if (accountId) headers['chatgpt-account-id'] = accountId;
  const order = workingModel ? [workingModel, ...CANDIDATES().filter(m => m !== workingModel)] : CANDIDATES();
  let res, lastError = '';
  for (const model of order) {
    for (let attempt = 0; attempt < 3; attempt++) { // 서버 일시 오류(5xx·429)는 잠깐 쉬고 다시 시도한다
      res = await fetch(`${CODEX_BASE_URL}/responses`, {
        method: 'POST', headers, signal,
        body: JSON.stringify({ model, store: false, stream: true, ...body }),
      });
      if (!(res.status >= 500 || res.status === 429) || attempt === 2) break;
      await res.text().catch(() => {});
      await new Promise(r => setTimeout(r, 3000 * (attempt + 1) ** 2));
    }
    if (res.ok) { workingModel = model; break; }
    lastError = (await res.text()).slice(0, 300);
    if (!(res.status === 400 && /model.*not supported|unsupported model|does not exist/i.test(lastError))) break;
  }
  if (!res.ok) throw new Error(`OpenAI 호출 실패(${res.status}): ${lastError}`);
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

export const userMessage = (text, images = []) => [{ type: 'message', role: 'user', content: [{ type: 'input_text', text }, ...images.map(url => ({ type: 'input_image', image_url: url }))] }];

export function outputText(events) {
  const deltas = events.filter(e => e.type === 'response.output_text.delta').map(e => e.delta).join('');
  if (deltas) return deltas.trim();
  const done = events.find(e => e.type === 'response.output_text.done');
  return (done?.text || '').trim();
}
