import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
process.env.YTS_DATA_DIR = mkdtempSync(join(tmpdir(), 'reference-trial-api-'));
process.env.YTS_LLM = 'mock';
const { ReferenceTrials, trialOptions, TRIAL_TOOLS } = await import('../lib/reference-trials.mjs');

const sha = value => createHash('sha256').update(value).digest('hex');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=', 'base64');
function fixture({ badDownload = false, silent = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'reference-trials-')), seen = [];
  const execute = async (cmd, args) => {
    if (cmd === 'mock-ffmpeg') {
      if (args[0] === '-version') return 'ffmpeg fixture';
      if (silent && args.at(-1).endsWith('audio.wav')) throw new Error('no audio stream');
      writeFileSync(args.at(-1), 'actual fixture bytes'); return '';
    }
    const tool = args[1], request = JSON.parse(readFileSync(args[2], 'utf8')); seen.push(tool);
    if (tool === 'yt_dlp') {
      if (badDownload) return JSON.stringify({ status: 'failed', error: 'HTTP403; source access unavailable', version: 'fixture' });
      const bytes = Buffer.from('source bytes'); writeFileSync(join(request.directory, 'source.mp4'), bytes);
      return JSON.stringify({ status: 'passed', version: 'fixture', output: { source_file: 'source.mp4', source_sha256: sha(bytes), duration_seconds: 30 } });
    }
    if (tool === 'sheet') {
      writeFileSync(join(request.directory, 'sheet.png'), png);
      return JSON.stringify({ status: 'passed', output: { filename: 'sheet.png', sha256: sha(png), width: 1, height: 1 } });
    }
    return JSON.stringify({ status: tool === 'google_api_python_client' ? 'unavailable' : 'passed', version: 'fixture', output: { observed: true } });
  };
  return { trials: new ReferenceTrials({ directory, execute, ffmpeg: 'mock-ffmpeg', python: 'fixture-python', whisperPython: 'fixture-whisper', vlmPython: 'fixture-vlm' }), seen, directory };
}

test('fixed IDs/ranges reject URLs, paths, booleans, nonfinite and unknown options', () => {
  const { trials } = fixture();
  for (const id of ['../secret', 'https://youtube.com/shorts/abcdefghijk', 'short']) assert.throws(() => trials.start(id));
  for (const body of [{ duration_seconds: 0 }, { start_seconds: -1 }, { start_seconds: true }, { duration_seconds: Infinity }, { start_seconds: 170, duration_seconds: 20 }, { command: 'anything' }]) assert.throws(() => trialOptions(body));
  assert.deepEqual(trialOptions({}), { start_seconds: 0, duration_seconds: 20 });
});

test('normal job records six actual provider receipts, preserves failures and exact PNG; same request never replays', async () => {
  const { trials, seen } = fixture();
  assert.equal(trials.start('abcdefghijk').status, 'running'); trials.start('abcdefghijk');
  await trials.queue;
  const result = trials.read('abcdefghijk');
  assert.equal(result.status, 'completed'); assert.deepEqual(Object.keys(result.results).sort(), [...TRIAL_TOOLS].sort());
  assert.equal(result.results.google_api_python_client.status, 'unavailable'); assert.equal(result.results.qwen3_vl.status, 'passed');
  assert.match(result.input.source_sha256, /^[a-f0-9]{64}$/); assert.deepEqual(readFileSync(trials.sheetFile('abcdefghijk')), png);
  const count = seen.length; assert.equal(trials.start('abcdefghijk').content_hash, result.content_hash); assert.equal(seen.length, count);
  const file = trials.sheetFile('abcdefghijk'); writeFileSync(file, 'changed'); assert.throws(() => trials.sheetFile('abcdefghijk'), /PNG/);
});

test('download failure does not block independent API/caption trials or invent quality', async () => {
  const { trials, seen } = fixture({ badDownload: true }); trials.start('abcdefghijk'); await trials.queue;
  const result = trials.read('abcdefghijk');
  assert.equal(result.status, 'completed'); assert.deepEqual(seen, ['yt_dlp', 'google_api_python_client', 'youtube_transcript_api']);
  assert.equal(result.results.pyscenedetect.status, 'unavailable'); assert.equal(result.results.youtube_transcript_api.status, 'passed');
  assert.equal(result.sheet, undefined); assert.equal(result.results.pyscenedetect.quality, undefined);
});

test('a fully written sheet stays observable while optional providers are still running', async () => {
  const { trials } = fixture(); const execute = trials.execute;
  let release, entered;
  const blocked = new Promise(resolve => { release = resolve; });
  const ready = new Promise(resolve => { entered = resolve; });
  trials.execute = async (cmd, args) => { if (args[1] === 'google_api_python_client') { entered(); await blocked; } return execute(cmd, args); };
  trials.start('abcdefghijk'); await ready;
  assert.equal(trials.read('abcdefghijk').status, 'running');
  assert.deepEqual(readFileSync(trials.sheetFile('abcdefghijk')), png);
  release(); await trials.queue;
});

test('silent video still runs visual packages; raw media is removed and changed range preserves old observations', async () => {
  const { trials, seen, directory } = fixture({ silent: true }); trials.start('abcdefghijk'); await trials.queue;
  const first = trials.read('abcdefghijk');
  assert.equal(first.results.whisperx.status, 'unavailable'); assert.equal(first.results.qwen3_vl.status, 'passed'); assert.ok(!seen.includes('whisperx'));
  assert.ok(!existsSync(join(directory, 'abcdefghijk', first.job_id, 'source.mp4')));
  assert.ok(!existsSync(join(directory, 'abcdefghijk', first.job_id, 'clip.mp4')));
  trials.start('abcdefghijk', { duration_seconds: 5 }); await trials.queue;
  assert.notEqual(trials.read('abcdefghijk').job_id, first.job_id); assert.ok(existsSync(join(directory, 'abcdefghijk', first.job_id, 'result.json')));
});

test('normal API and sheet routes retain authentication and reject invalid recipe inputs before dispatch', async () => {
  const { createApp } = await import('../server.mjs');
  const { setPassword, issueSession, COOKIE } = await import('../lib/auth.mjs');
  const { closeDb } = await import('../lib/db.mjs');
  setPassword('isolated-reference-trial-password');
  const server = createApp(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(base + '/api/reference-trials/abcdefghijk')).status, 401);
    assert.equal((await fetch(base + '/reference-trial-media/abcdefghijk/sheet.png')).status, 401);
    const headers = { Cookie: `${COOKIE}=${issueSession().token}`, 'Content-Type': 'application/json' };
    assert.equal((await fetch(base + '/api/reference-trials/abcdefghijk', { headers })).status, 404);
    assert.equal((await fetch(base + '/api/reference-trials/abcdefghijk', { method: 'POST', headers, body: JSON.stringify({ command: 'no shell' }) })).status, 400);
    assert.equal((await fetch(base + '/api/reference-trials/bad', { method: 'POST', headers, body: '{}' })).status, 400);
    assert.equal((await fetch(base + '/api/reference-trials/abcdefghijk', { method: 'POST', headers, body: '{}' })).status, 400, 'mock mode cannot dispatch live providers');
    assert.equal((await fetch(base + '/reference-trial-media/abcdefghijk/secret.json', { headers })).status, 404);
  } finally { server.close(); closeDb(); }
});


test('restart durably closes interrupted jobs, removes raw files and only explicit retry creates a new attempt', async () => {
  const { trials, directory } = fixture(); trials.start('abcdefghijk'); await trials.queue;
  const before = trials.read('abcdefghijk'), folder = join(directory, 'abcdefghijk', before.job_id);
  const interrupted = { ...before, status: 'running', phase: 'qwen3_vl' };
  writeFileSync(join(folder, 'result.json'), JSON.stringify(interrupted));
  for (const name of ['source.mp4', 'clip.mp4', 'audio.wav', 'request.json']) writeFileSync(join(folder, name), 'temporary');
  const restarted = new ReferenceTrials({ directory, execute: trials.execute, ffmpeg: 'mock-ffmpeg', python: 'fixture-python', whisperPython: 'fixture-whisper', vlmPython: 'fixture-vlm' });
  const recovered = restarted.read('abcdefghijk');
  assert.equal(recovered.status, 'failed'); assert.equal(recovered.phase, 'interrupted'); assert.ok(recovered.finished_at);
  assert.equal(JSON.parse(readFileSync(join(folder, 'result.json'))).content_hash, recovered.content_hash);
  for (const name of ['source.mp4', 'clip.mp4', 'audio.wav', 'request.json']) assert.ok(!existsSync(join(folder, name)));
  assert.ok(existsSync(join(folder, 'sheet.png'))); assert.equal(restarted.start('abcdefghijk').status, 'failed');
  const retry = restarted.start('abcdefghijk', { retry: true }); assert.equal(retry.status, 'running'); assert.notEqual(retry.job_id, before.job_id);
  await restarted.queue; assert.equal(restarted.read('abcdefghijk').status, 'completed');
  assert.equal(JSON.parse(readFileSync(join(folder, 'result.json'))).status, 'failed');
});

test('active matching range deduplicates, another requested range conflicts instead of silently changing scope', async () => {
  const { trials } = fixture();
  const first = trials.start('abcdefghijk', { duration_seconds: 5 });
  assert.equal(trials.start('abcdefghijk', { duration_seconds: 5, retry: true }).job_id, first.job_id);
  assert.throws(() => trials.start('abcdefghijk', { start_seconds: 20, duration_seconds: 5 }), error => error.status === 409);
  await trials.queue; const result = trials.read('abcdefghijk');
  assert.match(result.input.clip_sha256, /^[a-f0-9]{64}$/); assert.match(result.input.audio_sha256, /^[a-f0-9]{64}$/); assert.equal(result.versions.ffmpeg, 'ffmpeg fixture');
});


test('missing ffmpeg still permits independent metadata/caption trials', async () => {
  const { trials, seen } = fixture(); const execute = trials.execute;
  trials.execute = async (cmd, args) => { if (cmd === 'mock-ffmpeg') throw new Error('ENOENT'); return execute(cmd, args); };
  trials.start('abcdefghijk'); await trials.queue;
  const result = trials.read('abcdefghijk');
  assert.equal(result.status, 'completed'); assert.equal(result.versions.ffmpeg, null);
  assert.equal(result.results.youtube_transcript_api.status, 'passed'); assert.ok(seen.includes('google_api_python_client'));
  assert.equal(result.results.qwen3_vl.status, 'unavailable'); assert.match(result.media_error, /ENOENT/);
});


test('returning to a previous scope reuses its immutable report without a hidden replay', async () => {
  const { trials, seen } = fixture(); trials.start('abcdefghijk', { duration_seconds: 5 }); await trials.queue;
  const first = trials.read('abcdefghijk');
  trials.start('abcdefghijk', { duration_seconds: 6 }); await trials.queue;
  const calls = seen.length, cached = trials.start('abcdefghijk', { duration_seconds: 5 });
  assert.equal(cached.content_hash, first.content_hash); assert.equal(cached.job_id, first.job_id);
  await trials.queue; assert.equal(seen.length, calls); assert.equal(trials.read('abcdefghijk').content_hash, first.content_hash);
});
