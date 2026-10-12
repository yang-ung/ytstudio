import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'yts-studio-'));
Object.assign(process.env, { YTS_DATA_DIR: dir, YTS_LLM: 'mock', YTS_IMAGE: 'none', YTS_RENDER_SCALE: '0.25', YTS_MUSIC_DIR: join(dir, 'no-music') });
const { createApp } = await import('../server.mjs');
const { probe } = await import('../lib/proc.mjs');
const { closeDb } = await import('../lib/db.mjs');

let server, base;
before(async () => {
  server = createApp();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); closeDb(); });

const call = async (path, opts = {}) => {
  const res = await fetch(base + path, { ...opts, headers: { 'Content-Type': 'application/json', ...opts.headers }, body: opts.body && typeof opts.body !== 'string' && !(opts.body instanceof Uint8Array) ? JSON.stringify(opts.body) : opts.body });
  return { status: res.status, body: await res.json().catch(() => null) };
};
async function waitIdle(id) {
  for (let i = 0; i < 600; i++) {
    const { body } = await call(`/api/projects/${id}`);
    if (!body.running) return body;
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('작업이 끝나지 않았습니다');
}

test('상태와 템플릿 목록을 돌려준다', async () => {
  const s = await call('/api/status');
  assert.equal(s.body.llm, 'mock(오프라인 예시)');
  assert.deepEqual(s.body.steps, ['plan', 'script', 'voice', 'visuals', 'render', 'package']);
  const t = await call('/api/templates');
  assert.ok(t.body.find(x => x.id === 'quiz').formats.short.scenes === 8);
});

test('입력 검증: 주제, 형식, 자료 필수 템플릿', async () => {
  assert.equal((await call('/api/projects', { method: 'POST', body: { templateId: 'quiz', format: 'short', topic: ' ' } })).status, 400);
  assert.equal((await call('/api/projects', { method: 'POST', body: { templateId: 'quiz', format: 'square', topic: 'x' } })).status, 400);
  const news = await call('/api/projects', { method: 'POST', body: { templateId: 'news-brief', format: 'short', topic: '금리' } });
  const done = await waitIdle(news.body.id);
  assert.equal(done.status, 'error');
  assert.match(done.error, /자료/);
});

test('숏폼 한 편을 대본부터 패키징까지 만들고, 장면 수정이 음성·렌더를 무효화한다', async () => {
  const created = await call('/api/projects', { method: 'POST', body: { templateId: 'quiz', format: 'short', topic: '우주 상식' } });
  assert.equal(created.status, 201);
  const p = await waitIdle(created.body.id);
  assert.equal(p.status, 'done', p.error);
  assert.equal(p.data.scenes.length, 8);
  assert.ok(p.data.scenes.every(s => s.voice.durationSec > 0 && s.voice.url && s.shots.some(sh => sh.visual?.url)));
  assert.equal(p.data.plan.angles.length, 5);
  assert.ok(p.data.review.scores.hook);
  assert.ok(p.data.scenes.some(s => s.shots.some(sh => sh.visual?.warnings.length)), '이미지 생성이 없으면 카드로 대체했다는 안내가 남는다');
  const total = p.data.scenes.reduce((a, s) => a + s.voice.durationSec, 0);
  const video = await probe(join(dir, 'projects', String(p.id), 'render', 'final.mp4'));
  assert.deepEqual([video.video.width, video.video.height], [270, 480]);
  assert.equal(video.audio.codec, 'aac');
  assert.ok(Math.abs(video.durationSec - total) < 0.2, `${video.durationSec} vs ${total}`);
  assert.equal(p.data.package.titles.length, 5);
  assert.ok(p.data.package.thumbnailUrl);
  const media = await fetch(base + p.data.render.url, { headers: { Range: 'bytes=0-99' } });
  assert.equal(media.status, 206);

  const edited = await call(`/api/projects/${p.id}`, { method: 'PATCH', body: { scenes: [{ id: 's2', narration: '새 문제입니다. 정답은?' }] } });
  assert.equal(edited.body.data.scenes[1].voice, null);
  assert.equal(edited.body.data.render, undefined);
  const rerun = await call(`/api/projects/${p.id}/run`, { method: 'POST', body: { from: 'voice' } });
  assert.equal(rerun.status, 202);
  const again = await waitIdle(p.id);
  assert.equal(again.status, 'done', again.error);
  assert.equal(again.data.scenes[1].voice.cues[0].text, '새 문제입니다');
  assert.equal(again.data.scenes[1].shots.filter(sh => sh.frames > 0).reduce((a, sh) => a + sh.frames, 0), Math.round(again.data.scenes[1].voice.durationSec * 30));
});

test('그림 올리기는 장면을 잠그고, 다른 프로젝트 파일 경로로는 나갈 수 없다', async () => {
  const created = await call('/api/projects', { method: 'POST', body: { templateId: 'product-review', format: 'long', topic: '무선 이어폰', through: 'script' } });
  const p = await waitIdle(created.body.id);
  assert.equal(p.data.scenes.length, 27);
  assert.equal(p.data.scenes.at(-1).role, 'cta');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const up = await call(`/api/projects/${p.id}/scenes/s2/upload`, { method: 'POST', body: new Uint8Array(png), headers: { 'Content-Type': 'image/png' } });
  assert.equal(up.status, 200);
  assert.equal(up.body.data.scenes[1].visual.kind, 'upload');
  assert.equal(up.body.data.scenes[1].visual.locked, true);
  assert.ok(up.body.data.scenes[1].shots.filter(sh => sh.kind !== 'card').every(sh => sh.visual.kind === 'upload'));
  assert.equal((await call(`/api/projects/${p.id}/scenes/s2/upload`, { method: 'POST', body: 'x', headers: { 'Content-Type': 'text/plain' } })).status, 415);
  const escape = await fetch(`${base}/media/${p.id}/..%2F..%2Fytstudio.db`);
  assert.equal(escape.status, 403);
});

test('다른 각도를 고르면 설계·대본만 다시 하고 각도 후보는 유지한다', async () => {
  const created = await call('/api/projects', { method: 'POST', body: { templateId: 'story', format: 'short', topic: '이상한 이웃', through: 'script' } });
  const p = await waitIdle(created.body.id);
  const before = p.data.plan.angles.map(a => a.hook);
  assert.equal((await call(`/api/projects/${p.id}/angle`, { method: 'POST', body: { index: 3 } })).status, 202);
  const after = await waitIdle(p.id);
  assert.equal(after.status, 'done', after.error);
  assert.equal(after.data.plan.chosen, 3);
  assert.deepEqual(after.data.plan.angles.map(a => a.hook), before);
  assert.equal(after.data.title, after.data.plan.angles[3].titleIdea);
  assert.equal((await call(`/api/projects/${p.id}/angle`, { method: 'POST', body: { index: 9 } })).status, 400);
});

test('롱폼 한 편: 장 구조, 샷 단위 렌더, 설명란 챕터', async () => {
  const created = await call('/api/projects', { method: 'POST', body: { templateId: 'info-explainer', format: 'long', topic: '꿀이 썩지 않는 이유' } });
  const p = await waitIdle(created.body.id);
  assert.equal(p.status, 'done', p.error);
  assert.equal(p.data.scenes.length, 29);
  const video = await probe(join(dir, 'projects', String(p.id), 'render', 'final.mp4'));
  assert.deepEqual([video.video.width, video.video.height], [480, 270]);
  const total = p.data.scenes.reduce((a, s) => a + s.voice.durationSec, 0);
  assert.ok(Math.abs(video.durationSec - total) < 0.3, `${video.durationSec} vs ${total}`);
  assert.ok(p.data.package.chapters.length >= 4, p.data.package.chapters.join('|'));
  assert.match(p.data.package.description, /^0:00 시작$/m);
});
