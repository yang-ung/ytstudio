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

test('레퍼런스 API: 차트를 읽고, 분석 결과로 구조를 따르는 프로젝트를 만든다', async () => {
  const { readFileSync, mkdirSync } = await import('node:fs');
  const html = readFileSync(new URL('./fixtures/playboard-chart.html', import.meta.url), 'utf8');
  const chart = createServer((req, res) => { res.writeHead(req.url.includes('most-viewed-all-videos-in-south-korea-weekly') ? 200 : 404); res.end(html); });
  await new Promise(r => chart.listen(0, '127.0.0.1', r));
  process.env.YTS_CHART_BASE = `http://127.0.0.1:${chart.address().port}`;
  try {
    const c = await call('/api/references/chart?category=all&period=weekly');
    assert.equal(c.status, 200);
    assert.equal(c.body.items[0].id, 'Fi1E25whE_M');
    assert.equal((await call('/api/references/zzzzzzzzzzz')).status, 404);
    // 분석이 끝난 레퍼런스(분석 단계는 외부 도구가 필요해 여기서는 결과 파일로 대신한다)
    mkdirSync(join(dir, 'references', 'Fi1E25whE_M'), { recursive: true });
    writeFileSync(join(dir, 'references', 'Fi1E25whE_M', 'analysis.json'), JSON.stringify({ id: 'Fi1E25whE_M', status: 'done', meta: { title: '워터볼' }, format: '실험형', summary: 's', hookType: 'h', whyItWorks: ['w'], visualStyle: 'v', voice: 'x', topicIdeas: [], transcript: '알록달록', beats: [{ role: 'hook', start: 0, sec: 3, shots: 2, technique: 't', visual: 'v', chars: 10 }, { role: 'payoff', start: 3, sec: 5, shots: 2, technique: 't2', visual: '', chars: 20 }] }));
    assert.equal((await call('/api/references')).body[0].format, '실험형');
    assert.equal((await call('/api/projects', { method: 'POST', body: { templateId: 'world-doc', format: 'long', topic: 'x', referenceId: 'Fi1E25whE_M', autoRun: false } })).status, 400, '롱폼은 안 된다');
    const p = await call('/api/projects', { method: 'POST', body: { templateId: 'world-doc', format: 'short', topic: '물풍선 실험', referenceId: 'Fi1E25whE_M', autoRun: false } });
    assert.equal(p.status, 201);
    assert.deepEqual(p.body.data.reference.structure.map(s => [s.role, s.shots]), [['hook', 2], ['payoff', 2]]);
    // 기획·대본을 돌려도 레퍼런스 구조가 남아 장면 수가 박자표와 같다
    await call(`/api/projects/${p.body.id}/run`, { method: 'POST', body: { steps: ['plan', 'script'] } });
    let done;
    for (let i = 0; i < 200 && (done = (await call(`/api/projects/${p.body.id}`)).body).running; i++) await new Promise(r => setTimeout(r, 50));
    assert.equal(done.status, 'done', done.error);
    assert.ok(done.data.reference);
    assert.deepEqual(done.data.scenes.map(s => s.role), ['hook', 'payoff']);
  } finally { chart.close(); }
});

test('연속극: 다음 화는 지난 화 내용(대사 표시 뺀 요약)과 화 번호를 이어받는다', async () => {
  const p = createProject({ templateId: 'animal-drama', format: 'short', topic: '사라진 간식' });
  p.data.title = '사라진 간식'; p.data.scenes = [{ id: 's1', role: 'hook', narration: '치즈: 내 간식 어디 갔어?', shots: [] }];
  saveProject(p);
  const n = await call(`/api/projects/${p.id}/next`, { method: 'POST', body: { autoRun: false } });
  assert.equal(n.status, 201);
  assert.equal(n.body.data.episode, 2);
  assert.equal(n.body.data.prevEpisode.summary, '내 간식 어디 갔어?');
  assert.match(n.body.topic, /2화/);
  const notSeries = createProject({ templateId: 'world-doc', format: 'short', topic: 'x' });
  assert.equal((await call(`/api/projects/${notSeries.id}/next`, { method: 'POST', body: {} })).status, 400);
});

test('ComfyUI(윈도우 PC): 그림을 올리고 워크플로를 채워 넣고, 끝나면 영상을 받아 온다', async () => {
  const { comfyGenerate, comfyCheck, fillWorkflow } = await import('../lib/comfy.mjs');
  const seen = {};
  let polls = 0;
  const comfy = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const json = j => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (u.pathname === '/system_stats') return json({ system: { comfyui_version: '0.9' }, devices: [{ name: 'NVIDIA GeForce RTX 4080', vram_total: 16 * 2 ** 30 }] });
    if (u.pathname === '/upload/image') { await body(req); return json({ name: 'up.png', subfolder: '', type: 'input' }); }
    if (u.pathname === '/prompt') { seen.workflow = JSON.parse((await body(req)).toString()).prompt; return json({ prompt_id: 'p1' }); }
    if (u.pathname === '/history/p1') return json(++polls < 2 ? {} : { p1: { status: { completed: true }, outputs: { 12: { images: [{ filename: 'clip.mp4', subfolder: 'ytstudio', type: 'output' }] } } } });
    if (u.pathname === '/view') { seen.view = u.search; res.writeHead(200); return res.end(Buffer.alloc(1234, 7)); }
    res.writeHead(404); res.end();
  });
  await new Promise(r => comfy.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${comfy.address().port}`;
  try {
    assert.match((await comfyCheck(url)).gpu, /RTX 4080 \(VRAM 16GB\)/);
    const img = join(dir, 'frame.png'); writeFileSync(img, Buffer.from([0x89, 0x50]));
    const out = join(dir, 'clip.mp4');
    await comfyGenerate({ url, imagePath: img, prompt: '고양이가 "항의"한다', format: 'short', out });
    assert.equal(statSync(out).size, 1234);
    assert.equal(seen.workflow['7'].inputs.image, 'up.png');
    assert.equal(seen.workflow['8'].inputs.width, 704);
    assert.equal(seen.workflow['5'].inputs.text, '고양이가 "항의"한다');
    assert.match(seen.view, /filename=clip\.mp4/);
    assert.equal(fillWorkflow('{"a":"{{N}}"}', { N: 3 }).a, 3);
  } finally { comfy.close(); }
});
