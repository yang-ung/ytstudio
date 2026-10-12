import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'yts-auth-http-'));
Object.assign(process.env, { YTS_DATA_DIR: dir, YTS_LLM: 'mock', YTS_IMAGE: 'none', YTS_AUTH_FILE: join(dir, 'auth.json'), YTS_PUBLIC_ORIGIN: 'https://yt.example.test' });
const { setPassword, validSession } = await import('../lib/auth.mjs');
const { createApp } = await import('../server.mjs');
const { closeDb } = await import('../lib/db.mjs');

let server, base;
before(async () => {
  setPassword('correct horse battery');
  server = createApp();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); closeDb(); });

const origin = { Origin: 'https://yt.example.test', 'Content-Type': 'application/json' };
const login = password => fetch(`${base}/api/login`, { method: 'POST', headers: { ...origin, 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify({ password }) });

test('비밀번호 파일은 본인만 읽을 수 있다', () => {
  assert.equal(statSync(join(dir, 'auth.json')).mode & 0o777, 0o600);
});

test('로그인 전에는 API·미디어가 막히고 화면은 로그인 페이지로 보낸다', async () => {
  assert.equal((await fetch(`${base}/api/projects`)).status, 401);
  assert.equal((await fetch(`${base}/media/1/render/final.mp4`)).status, 401);
  const page = await fetch(`${base}/`, { redirect: 'manual' });
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), '/login.html');
  assert.equal((await fetch(`${base}/login.html`)).status, 200);
});

test('틀린 비밀번호는 거부, 맞으면 보안 쿠키로 들어간다', async () => {
  assert.equal((await login('wrong password!!')).status, 401);
  const ok = await login('correct horse battery');
  assert.equal(ok.status, 200);
  const cookie = ok.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Lax/);
  const token = cookie.split(';')[0];
  assert.ok(validSession(token.split('=')[1]));
  assert.equal((await fetch(`${base}/api/projects`, { headers: { Cookie: token } })).status, 200);
  assert.equal((await fetch(`${base}/api/projects`, { headers: { Cookie: `${token}x` } })).status, 401);
});

test('다른 사이트에서 온 쓰기 요청은 로그인했어도 막는다', async () => {
  const token = (await login('correct horse battery')).headers.get('set-cookie').split(';')[0];
  const res = await fetch(`${base}/api/projects`, { method: 'POST', headers: { Cookie: token, Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 403);
});

test('같은 IP의 로그인 시도는 15분에 10번까지', async () => {
  const ip = { ...origin, 'cf-connecting-ip': '198.51.100.7' };
  let last;
  for (let i = 0; i < 11; i++) last = await fetch(`${base}/api/login`, { method: 'POST', headers: ip, body: JSON.stringify({ password: 'nope nope nope' }) });
  assert.equal(last.status, 429);
});

test('개인 링크는 세션을 주고 첫 화면으로 보내며, 새로 만들면 이전 링크는 무효', async () => {
  const { createInviteToken } = await import('../lib/auth.mjs');
  const first = createInviteToken();
  const ok = await fetch(`${base}/enter/${first}`, { redirect: 'manual', headers: { 'cf-connecting-ip': '192.0.2.10' } });
  assert.equal(ok.status, 302);
  assert.equal(ok.headers.get('location'), '/');
  const token = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(`${base}/api/projects`, { headers: { Cookie: token } })).status, 200);
  createInviteToken();
  const old = await fetch(`${base}/enter/${first}`, { redirect: 'manual', headers: { 'cf-connecting-ip': '192.0.2.10' } });
  assert.equal(old.headers.get('location'), '/login.html');
  assert.equal(old.headers.get('set-cookie'), null);
  const junk = await fetch(`${base}/enter/..%2F..%2Fauth.json`, { redirect: 'manual' });
  assert.equal(junk.headers.get('location'), '/login.html');
});

test('샘플 비교: 목록과 영상은 로그인해야 보이고, 이상한 파일 이름은 거부한다', async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const sdir = join(dir, 'samples');
  mkdirSync(sdir, { recursive: true });
  writeFileSync(join(sdir, 'a.mp4'), Buffer.alloc(2048, 1));
  writeFileSync(join(sdir, 'samples.json'), JSON.stringify([{ id: 'g', title: '비교', items: [{ file: 'a.mp4', label: 'A' }, { file: '../auth.json', label: 'X' }, { file: 'missing.mp4', label: 'M' }] }]));
  assert.equal((await fetch(`${base}/api/samples`)).status, 401);
  assert.equal((await fetch(`${base}/samples-media/a.mp4`)).status, 401);
  const token = (await login('correct horse battery')).headers.get('set-cookie').split(';')[0];
  const list = await (await fetch(`${base}/api/samples`, { headers: { Cookie: token } })).json();
  assert.deepEqual(list[0].items.map(x => x.label), ['A'], '경로를 벗어나거나 없는 파일은 목록에서 뺀다');
  const part = await fetch(`${base}${list[0].items[0].url}`, { headers: { Cookie: token, Range: 'bytes=0-99' } });
  assert.equal(part.status, 206);
  assert.equal((await fetch(`${base}/samples-media/..%2Fauth.json`, { headers: { Cookie: token } })).status, 404);
});
