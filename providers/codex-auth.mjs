// ChatGPT 계정 로그인(Codex CLI의 ~/.codex/auth.json)으로 OpenAI를 호출한다.
// PlotForge(plotforge/codex.py)의 방식을 옮겨 왔다: 매 호출마다 파일을 다시 읽고,
// 만료 5분 전이면 잠금 아래에서 한 번만 갱신하며, CLI가 먼저 갱신했으면 그 결과를 쓴다.
import { closeSync, existsSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const TOKEN_URL = 'https://auth.openai.com/oauth/token';
const CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
export const CODEX_BASE_URL = process.env.YTS_CODEX_BASE_URL || 'https://chatgpt.com/backend-api/codex';

export function authPath() {
  if (process.env.YTS_CODEX_AUTH_PATH) return process.env.YTS_CODEX_AUTH_PATH;
  return join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'auth.json');
}

export const hasCodexLogin = () => existsSync(authPath());

const readAuth = path => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return {}; } };

function jwtExpiry(token) {
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).exp; } catch { return null; }
}
const expiring = token => { const exp = jwtExpiry(token); return exp !== null && exp * 1000 - Date.now() < 300_000; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function withLock(path, fn) {
  const lock = path + '.ytstudio.lock';
  const deadline = Date.now() + 15_000;
  let fd;
  while (fd === undefined) {
    try { fd = openSync(lock, 'wx'); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (Date.now() > deadline) { try { unlinkSync(lock); } catch {} continue; }
      await sleep(200);
    }
  }
  try { return await fn(); } finally { closeSync(fd); try { unlinkSync(lock); } catch {} }
}

async function refresh(path) {
  return withLock(path, async () => {
    const data = readAuth(path);
    const tokens = data.tokens || {};
    if (!expiring(String(tokens.access_token || ''))) return data; // 기다리는 동안 누가 갱신했다
    const used = tokens.refresh_token;
    const res = await fetch(TOKEN_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: CLIENT_ID, grant_type: 'refresh_token', refresh_token: used, scope: 'openid profile email' }),
    });
    if (!res.ok) {
      // Codex CLI가 같은 갱신 토큰을 먼저 썼을 수 있다. 저장될 때까지 잠깐 기다린다.
      const until = Date.now() + 5000;
      while (Date.now() < until) {
        const latest = readAuth(path);
        const lt = latest.tokens || {};
        if (lt.refresh_token !== used && !expiring(String(lt.access_token || ''))) return latest;
        await sleep(500);
      }
      throw new Error(`ChatGPT 로그인 갱신 실패(${res.status}). Codex에서 다시 로그인하세요.`);
    }
    const fresh = await res.json();
    const latest = readAuth(path);
    const next = { ...(latest.tokens || {}) };
    for (const k of ['id_token', 'access_token', 'refresh_token']) if (fresh[k]) next[k] = fresh[k];
    if ((latest.tokens || {}).refresh_token !== used) return { ...data, tokens: { ...tokens, ...next } };
    const merged = { ...latest, tokens: next, last_refresh: new Date().toISOString().replace(/\.\d+Z$/, 'Z') };
    const tmp = join(dirname(path), `.auth.${process.pid}.${Date.now()}.json`);
    writeFileSync(tmp, JSON.stringify(merged, null, 2));
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
    return merged;
  });
}

export async function codexCredentials() {
  const path = authPath();
  if (!existsSync(path)) throw new Error('ChatGPT 로그인 정보가 없습니다. Codex 앱이나 CLI로 먼저 로그인하세요.');
  let data = readAuth(path);
  let tokens = data.tokens || {};
  if (!tokens.access_token) throw new Error('Codex 로그인 파일에 ChatGPT 토큰이 없습니다. ChatGPT 계정으로 로그인하세요.');
  if (expiring(tokens.access_token) && tokens.refresh_token) {
    data = await refresh(path);
    tokens = data.tokens;
  }
  return { accessToken: tokens.access_token, accountId: tokens.account_id };
}
