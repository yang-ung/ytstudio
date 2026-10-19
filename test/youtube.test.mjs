import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'yts-youtube-'));
Object.assign(process.env, { YTS_DATA_DIR: dir, YTS_LLM: 'mock' });

// 가짜 Google: 토큰 발급, 채널 조회, 이어 올리기, 썸네일
const seen = { uploads: [], tokens: [] };
let google, gbase;
async function body(req) { const c = []; for await (const x of req) c.push(x); return Buffer.concat(c); }
before(async () => {
  google = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const json = (s, j, h = {}) => { res.writeHead(s, { 'Content-Type': 'application/json', ...h }); res.end(JSON.stringify(j)); };
    if (u.pathname === '/token') {
      const p = new URLSearchParams((await body(req)).toString());
      seen.tokens.push(p.get('grant_type'));
      if (p.get('grant_type') === 'authorization_code') return p.get('code') === 'good' ? json(200, { access_token: 'at1', refresh_token: 'rt1', expires_in: 1 }) : json(400, { error: 'invalid_grant' });
      return json(200, { access_token: 'at2', expires_in: 3600 });
    }
    if (u.pathname === '/revoke') return json(200, {});
    if (u.pathname === '/youtube/v3/channels') return json(200, { items: [{ id: 'UC1', snippet: { title: '내 채널' } }] });
    if (u.pathname === '/upload/youtube/v3/videos' && req.method === 'POST') {
      seen.meta = JSON.parse((await body(req)).toString());
      seen.size = req.headers['x-upload-content-length'];
      return json(200, {}, { Location: `${gbase}/session/1` });
    }
    if (u.pathname === '/session/1' && req.method === 'PUT') {
      const b = await body(req);
      seen.uploads.push({ bytes: b.length, auth: req.headers.authorization });
      return json(200, { id: 'vid123', status: { privacyStatus: seen.meta.status.privacyStatus } });
    }
    if (u.pathname === '/upload/youtube/v3/thumbnails/set') { await body(req); return json(403, { error: { message: 'The authenticated user doesnt have permissions to upload and set custom video thumbnails.' } }); }
    json(404, {});
  });
  await new Promise(r => google.listen(0, '127.0.0.1', r));
  gbase = `http://127.0.0.1:${google.address().port}`;
  Object.assign(process.env, { YTS_GOOGLE_AUTH_BASE: gbase, YTS_GOOGLE_TOKEN_BASE: gbase, YTS_YOUTUBE_BASE: gbase });
});

let server, base;
const { createApp } = await import('../server.mjs');
const { createProject, getProject, saveProject, closeDb } = await import('../lib/db.mjs');
const { cleanMeta } = await import('../lib/youtube.mjs');
before(async () => {
  server = createApp();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); google.close(); closeDb(); });

const call = async (path, opts = {}) => {
  const res = await fetch(base + path, { redirect: 'manual', ...opts, headers: { 'Content-Type': 'application/json' }, body: opts.body && JSON.stringify(opts.body) });
  return { status: res.status, location: res.headers.get('location'), body: await res.json().catch(() => null) };
};

test('메타데이터 정리: 꺾쇠 제거, 제목 100자, 태그 합계 500자, 공개 범위 기본은 비공개', () => {
  const m = cleanMeta({ title: '<b>' + 'x'.repeat(200), description: 'a<b>c', tags: Array.from({ length: 80 }, (_, i) => `태그${i}`), privacy: 'everyone' });
  assert.equal(m.title.length, 100);
  assert.ok(!m.title.includes('<'));
  assert.equal(m.description, 'abc');
  assert.ok(m.tags.reduce((a, t) => a + t.length + 1, 0) <= 500);
  assert.equal(m.privacy, 'private');
});

test('유튜브: 클라이언트 저장 → 연결(state 확인) → 백그라운드 업로드 → 결과가 프로젝트에 남는다', async () => {
  assert.equal((await call('/api/youtube/connect', { method: 'POST' })).status, 400, '클라이언트 없이는 연결할 수 없다');
  const saved = await call('/api/settings', { method: 'PUT', body: { youtubeClientId: '1234567890-abc.apps.googleusercontent.com', youtubeClientSecret: 'GOCSPX-secretvalue' } });
  assert.equal(saved.body.hasYoutubeClient, true);
  assert.ok(!JSON.stringify(saved.body).includes('secretvalue'), '보안 비밀은 가려서 보여 준다');

  const { url } = (await call('/api/youtube/connect', { method: 'POST' })).body;
  const q = new URL(url).searchParams;
  assert.equal(q.get('access_type'), 'offline');
  assert.match(q.get('scope'), /youtube\.upload/);
  assert.equal(q.get('redirect_uri'), `${base}/api/youtube/callback`);

  const bad = await call(`/api/youtube/callback?code=good&state=forged`);
  assert.match(decodeURIComponent(bad.location), /error:/, '모르는 state는 거절');
  const ok = await call(`/api/youtube/callback?code=good&state=${q.get('state')}`);
  assert.equal(ok.location, '/?youtube=connected');
  const st = (await call('/api/youtube')).body;
  assert.equal(st.connected, true);
  assert.deepEqual(st.channel, { id: 'UC1', title: '내 채널' });
  assert.equal(statSync(join(dir, 'youtube.json')).mode & 0o777, 0o600);
  assert.equal((await call(`/api/youtube/callback?code=good&state=${q.get('state')}`)).location.includes('error'), true, 'state는 한 번만 쓴다');

  const video = join(dir, 'final.mp4');
  writeFileSync(video, Buffer.alloc(300_000, 1));
  const thumb = join(dir, 'thumb.png');
  writeFileSync(thumb, Buffer.from([0x89, 0x50]));
  const p = createProject({ templateId: 'world-doc', format: 'short', topic: '바이칼호' });
  p.data.render = { path: video, durationSec: 30, width: 1080, height: 1920 };
  p.data.package = { titles: ['바이칼호 바닥 아래 7km'], description: '설명 <태그>', tags: ['바이칼', '지리'], thumbnailPath: thumb };
  saveProject(p);

  assert.equal((await call(`/api/projects/${p.id}/youtube`, { method: 'POST', body: { privacy: 'world' } })).status, 400);
  const started = await call(`/api/projects/${p.id}/youtube`, { method: 'POST', body: { privacy: 'unlisted' } });
  assert.equal(started.status, 202);
  assert.equal(started.body.data.youtube.status, 'uploading');
  let y;
  for (let i = 0; i < 100 && (y = (await call(`/api/projects/${p.id}`)).body.data.youtube)?.status === 'uploading'; i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(y.status, 'done', y.error);
  assert.equal(y.url, 'https://youtu.be/vid123');
  assert.equal(y.privacy, 'unlisted');
  assert.match(y.thumbnailError, /permissions/, '썸네일 실패는 업로드를 막지 않는다');
  assert.equal(seen.uploads[0].bytes, 300_000);
  assert.equal(seen.uploads[0].auth, 'Bearer at2', '만료된 토큰은 갱신해서 쓴다');
  assert.equal(seen.meta.snippet.title, '바이칼호 바닥 아래 7km');
  assert.equal(seen.meta.snippet.description, '설명 태그');
  assert.equal(seen.meta.status.containsSyntheticMedia, true);
  assert.equal(seen.meta.status.selfDeclaredMadeForKids, false);
  assert.equal(getProject(p.id).data.youtube.history.length, 1);

  assert.equal((await call('/api/youtube/disconnect', { method: 'POST' })).body.connected, false);
  assert.equal((await call(`/api/projects/${p.id}/youtube`, { method: 'POST', body: { privacy: 'private' } })).status, 400, '연결 해제 뒤에는 올릴 수 없다');
});

test('음성 설정: 허용된 모델만 저장하고 설명은 300자로 자른다', async () => {
  const { updateSettings } = await import('../lib/settings.mjs');
  assert.equal(updateSettings({ tts: { provider: 'qwen-design', instruct: 'x'.repeat(400) } }).tts.instruct.length, 300);
  assert.equal(updateSettings({ tts: { provider: 'rm -rf', voice: '../x' } }).tts.provider, 'qwen-design');
  assert.equal(updateSettings({ tts: { provider: 'supertonic', voice: 'M2' } }).tts.voice, 'M2');
});
