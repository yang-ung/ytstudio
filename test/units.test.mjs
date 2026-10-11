import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadTemplates, expandStructure, visualFor, validateTemplate } from '../lib/templates.mjs';
import { splitSentences, splitCaptionChunks, timeChunks } from '../lib/captions.mjs';
import { buildScriptRequest, normalizeScript, generateScript } from '../lib/script.mjs';
import { buildAss, escapeAss } from '../lib/ass.mjs';
import { extractJson } from '../providers/llm.mjs';

test('모든 템플릿이 검증을 통과하고 숏·롱 구조가 펼쳐진다', () => {
  const all = loadTemplates();
  assert.ok(all.size >= 6);
  for (const t of all.values()) {
    for (const f of Object.keys(t.variants)) assert.ok(expandStructure(t, f).length >= 3, `${t.id}/${f}`);
  }
  assert.equal(expandStructure(all.get('list-topn'), 'short').length, 7);
});

test('퀴즈는 문제와 정답이 번갈아 나온다', () => {
  const slots = expandStructure(loadTemplates().get('quiz'), 'short');
  assert.deepEqual(slots.map(s => `${s.role}${s.index}`), ['hook1', 'question1', 'answer1', 'question2', 'answer2', 'question3', 'answer3', 'cta1']);
});

test('역할별 비주얼은 기본값 위에 덮어쓴다', () => {
  const t = loadTemplates().get('product-review');
  assert.equal(visualFor(t, 'pro').kind, 'upload');
  assert.equal(visualFor(t, 'pro').fallback, 'ai-image');
  assert.equal(visualFor(t, 'cta').kind, 'text-card');
});

test('잘못된 템플릿은 이유와 함께 거부된다', () => {
  const errors = validateTemplate({ id: 'Bad Id', name: 'x', tone: 'x', variants: { square: { targetSec: [5, 1], structure: [] } }, visual: { default: { kind: 'video' } } });
  assert.ok(errors.some(e => e.includes('id')));
  assert.ok(errors.some(e => e.includes('square')));
  assert.ok(errors.some(e => e.includes('visual.kind')));
});

test('문장과 자막 조각을 나누고 시간을 글자 비율로 배분한다', () => {
  assert.deepEqual(splitSentences('첫 문장이에요. 두 번째인가요? 세 번째!'), ['첫 문장이에요.', '두 번째인가요?', '세 번째!']);
  const chunks = splitCaptionChunks('잠들기 한 시간 전에는, 휴대폰 화면을 멀리 두는 게 좋아요.', 14);
  assert.ok(chunks.every(c => c.length <= 14), chunks.join('|'));
  assert.equal(chunks[0], '잠들기 한 시간 전에는');
  assert.ok(!chunks.at(-1).endsWith('.'));
  const cues = timeChunks(chunks, 1, 3);
  assert.equal(cues[0].start, 1);
  assert.ok(Math.abs(cues.at(-1).end - 4) < 0.01);
});

test('대본 요청은 템플릿 구조를 그대로 지시하고, 결과 수가 다르면 거부한다', async () => {
  const t = loadTemplates().get('list-topn');
  const req = buildScriptRequest(t, 'short', { topic: '여행지' });
  assert.match(req.prompt, /role=item \(5\/5\)/);
  assert.match(req.instructions, /총 7개/);
  assert.throws(() => normalizeScript({ scenes: [{}] }, req.slots), /장면 수/);
  const ok = normalizeScript({ title: 'T', scenes: req.slots.map(() => ({ role: 'wrong', narration: ' 안녕 ' })) }, req.slots);
  assert.equal(ok.scenes[1].role, 'item');
  assert.equal(ok.scenes[1].narration, '안녕');
  await assert.rejects(generateScript(loadTemplates().get('news-brief'), { format: 'short', topic: 'x', source: '' }), /자료/);
});

test('자막 레이어: 카운트다운은 5부터 1, 퀴즈 라벨은 Q1, 특수문자는 무력화', () => {
  const t = loadTemplates().get('list-topn');
  const scenes = expandStructure(t, 'short').map((s, i) => ({ id: `s${i}`, ...s, overlayText: '제목', visual: { kind: 'ai-image' }, voice: { durationSec: 1, cues: [{ text: '자막', start: 0, end: 1 }] } }));
  const ass = buildAss({ format: 'short', data: { scenes } }, t);
  const counts = [...ass.matchAll(/,Count,,0,0,0,,\{[^}]*\}(\d+)/g)].map(m => m[1]);
  assert.deepEqual(counts, ['5', '4', '3', '2', '1']);
  const quiz = loadTemplates().get('quiz');
  const qs = expandStructure(quiz, 'short').map((s, i) => ({ id: `s${i}`, ...s, overlayText: '', visual: { kind: 'text-card' }, voice: { durationSec: 1, cues: [] } }));
  assert.match(buildAss({ format: 'short', data: { scenes: qs } }, quiz), /,Label,,0,0,0,,Q1/);
  assert.equal(escapeAss('a{\\b}\nc'), 'a（＼b）\\Nc');
});

test('모델 응답에서 JSON을 꺼낸다', () => {
  assert.deepEqual(extractJson('설명\n```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('앞 {"b":2} 뒤'), { b: 2 });
  assert.throws(() => extractJson('없음'), /JSON/);
});

test('ChatGPT 로그인 토큰이 유효하면 네트워크 없이 그대로 쓴다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yts-auth-'));
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
  const token = `x.${payload}.y`;
  writeFileSync(join(dir, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: token, refresh_token: 'r', account_id: 'acc' } }));
  process.env.YTS_CODEX_AUTH_PATH = join(dir, 'auth.json');
  const { codexCredentials } = await import('../providers/codex-auth.mjs');
  assert.deepEqual(await codexCredentials(), { accessToken: token, accountId: 'acc' });
  delete process.env.YTS_CODEX_AUTH_PATH;
});
