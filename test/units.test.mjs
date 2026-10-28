import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadTemplates, expandStructure, visualFor, validateTemplate } from '../lib/templates.mjs';
import { splitSentences, splitCaptionChunks, timeChunks } from '../lib/captions.mjs';
import { planAngles, planBeats, writeAndReview, chunkSlots } from '../lib/script.mjs';
import { checkScript, retentionRules } from '../lib/retention.mjs';
import { timeShots, FPS } from '../lib/voice.mjs';
import { chapterList, generatePackage, makeThumbnail } from '../lib/package.mjs';
import { buildAss, escapeAss } from '../lib/ass.mjs';
import { extractJson, getLLM } from '../providers/llm.mjs';

test('썸네일의 퍼센트 문자를 글자로 표시한다', async () => {
  const {execFileSync}=await import('node:child_process');const {FFMPEG}=await import('../lib/paths.mjs');const {ffmpeg}=await import('../lib/proc.mjs');
  const dir=mkdtempSync(join(tmpdir(),'yts-thumb-')),image=join(dir,'blue.png');
  await ffmpeg(['-f','lavfi','-i','color=blue:s=32x32','-frames:v','1',image]);
  const file=await makeThumbnail({data:{scenes:[{shots:[{photo:{source:'plain',path:image}}]}]}},{palette:{accent:'#ffd23f'}},dir,'두 번이면 40%?');
  const rgb=execFileSync(FFMPEG,['-v','error','-i',file,'-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{maxBuffer:4*1024*1024});
  let yellow=0;for(let i=0;i<rgb.length;i+=3)if(rgb[i]>100&&rgb[i+1]>100)yellow++;
  assert.ok(yellow>1000,'순수 파란 배경 위에 노란 제목이 실제로 렌더되어야 한다');
});

test('패키징에도 검증된 자료와 요청 조건을 전달한다', async () => {
  const old=process.env.YTS_LLM; process.env.YTS_LLM='mock';
  const llm=getLLM(), generate=llm.generateJSON; let request;
  llm.generateJSON=async r => {request=r;return {titles:[],description:''};};
  try {
    await generatePackage({format:'short',topic:'할인',source:'다른 세금·배송비가 없는 가상 예제',notes:'현재 가격 기준 순차 적용을 명시',data:{scenes:[]}}, {name:'설명'});
    assert.ok(request.prompt.includes('다른 세금·배송비가 없는 가상 예제'));
    assert.ok(request.prompt.includes('현재 가격 기준 순차 적용을 명시'));
  } finally {llm.generateJSON=generate;if(old===undefined)delete process.env.YTS_LLM;else process.env.YTS_LLM=old;}
});

test('모든 템플릿이 검증을 통과하고 숏·롱 구조가 펼쳐진다', () => {
  const all = loadTemplates();
  assert.ok(all.size >= 6);
  for (const t of all.values()) {
    for (const f of Object.keys(t.variants)) assert.ok(expandStructure(t, f).length >= 3, `${t.id}/${f}`);
  }
  assert.equal(expandStructure(all.get('list-topn'), 'short').length, 7);
});

test('정보 설명은 정확한 숫자·도식 보존을 위해 확산 영상화 대신 기존 합성을 쓴다', () => {
  assert.equal(loadTemplates().get('info-explainer').motion,false);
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

test('롱폼은 장 단위로 펼쳐지고 약 10분 분량이다', () => {
  const all = loadTemplates();
  for (const t of [...all.values()].filter(t => t.variants.long)) { // 키즈처럼 숏폼만 있는 템플릿은 빼고
    const slots = expandStructure(t, 'long');
    const sec = slots.reduce((a, s) => a + s.sec, 0);
    assert.ok(sec >= 480 && sec <= 720, `${t.id} ${sec}s`);
    assert.ok(slots.some(s => s.chapter), t.id);
  }
  const quiz = expandStructure(all.get('quiz'), 'long');
  assert.deepEqual(quiz.slice(1, 5).map(s => `${s.chapter}:${s.role}${s.index}`), ['1:rehook1', '1:question1', '1:answer1', '1:question2']);
  const chunks = chunkSlots(expandStructure(all.get('info-explainer'), 'long'));
  assert.equal(chunks.length, 5);
  assert.deepEqual(chunks[0].slice(0, 2), [0, 1]); // 훅·미리보기는 첫 장과 함께 쓴다
  assert.equal(chunks.at(-1).at(-1), 28); // 정리·마무리는 마지막 장과 함께
});

test('자동 검사: 인사로 시작, 안 닫힌 고리, 중간의 끝 신호, 루프 엔딩 누락', () => {
  const t = loadTemplates().get('info-explainer');
  const scene = (id, role, narration, beat = {}, extra = {}) => ({ id, role, narration, shots: [{}, {}], beat: { device: [], opens: [], closes: [], ...beat }, ...extra });
  const short = [scene('s1', 'hook', '안녕하세요, 오늘은 꿀 이야기예요.', { opens: ['L1'] }), scene('s2', 'point', '꿀은 물이 적어요.'), scene('s3', 'cta', '저장해 두세요.')];
  const codes = checkScript(short, t, 'short').map(c => c.code);
  assert.ok(codes.includes('hook-greeting'));
  assert.ok(codes.includes('loop-unclosed'));
  assert.ok(codes.includes('no-loop-ending'));
  assert.ok(codes.includes('no-early-question'));
  const doc = [scene('s1', 'hook', '물 밑 퇴적층만 7km예요.'), scene('s2', 'question', '바이칼호예요. 세계에서 가장 깊은 호수죠.'), scene('s3', 'payoff', '그리고 물 아래에는—')];
  const docCodes = checkScript(doc, t, 'short').map(c => c.code);
  assert.ok(docCodes.includes('filler-intro'));
  assert.ok(docCodes.includes('dangling-end'));
  assert.ok(!checkScript([scene('s1', 'hook', '사하라에 악어가 살았어요.'), scene('s2', 'question', '그럼 물은 어디서 왔을까요?')], t, 'short').some(c => c.code === 'no-early-question'));
  const long = [scene('s1', 'hook', '3천 년 된 꿀을 먹을 수 있어요.', { device: ['hook'] }), scene('s2', 'body', '정리하자면 꿀은 물이 적어요.', {}, { chapter: 1 })];
  const longCodes = checkScript(long, t, 'long').map(c => c.code);
  assert.ok(longCodes.includes('early-end-signal'));
  assert.ok(longCodes.includes('weak-rehook'));
  assert.ok(longCodes.includes('no-preview'));
  assert.equal(retentionRules(t, 'long').shotEverySec, 7);
});

test('샷 경계는 자막 시작에 맞추고 프레임 합이 음성 길이와 같다', () => {
  const scene = { shots: [{}, {}, {}, {}], voice: { durationSec: 6, cues: [{ start: 0, end: 1.9 }, { start: 1.9, end: 4.1 }, { start: 4.1, end: 6 }] } };
  timeShots(scene);
  const frames = scene.shots.map(s => s.frames);
  assert.equal(frames.reduce((a, b) => a + b, 0), 6 * FPS);
  assert.ok(frames.filter(f => f > 0).every(f => f >= FPS * 0.8));
  assert.equal(scene.shots[1].startSec, 1.9); // 1.5초 대신 가까운 자막 시작(1.9초)에 맞춤
  const tiny = { shots: [{}, {}, {}], voice: { durationSec: 1, cues: [] } };
  timeShots(tiny);
  assert.deepEqual(tiny.shots.map(s => s.frames), [30, 0, 0]); // 너무 짧으면 샷 하나만 쓴다
});

test('유튜브 챕터는 0:00부터, 3개 이상, 10초 이상일 때만', () => {
  const sc = (chapter, sec, title) => ({ chapter, voice: { durationSec: sec }, beat: { chapterTitle: title } });
  assert.deepEqual(chapterList([sc(undefined, 30), sc(1, 40, '왜 안 썩나'), sc(1, 30), sc(2, 70, '언제 상하나')]), ['0:00 시작', '0:30 왜 안 썩나', '1:40 언제 상하나']);
  assert.deepEqual(chapterList([sc(1, 5, 'a'), sc(2, 5, 'b'), sc(3, 5, 'c')]), []);
});

test('대본 엔진: 각도 → 설계 → 대본 → 검수·고쳐 쓰기 (오프라인 예시)', async () => {
  process.env.YTS_LLM = 'mock';
  const t = loadTemplates().get('info-explainer');
  const project = { format: 'long', topic: '꿀', source: '', notes: '' };
  const angles = await planAngles(t, project);
  assert.equal(angles.angles.length, 5);
  const beats = await planBeats(t, project, angles.angles[angles.chosen]);
  assert.equal(beats.beats.length, 29);
  const { scenes, review } = await writeAndReview(t, project, { ...angles, ...beats });
  assert.equal(scenes.length, 29);
  assert.ok(scenes.every(s => s.shots.length >= 1 && s.beat));
  assert.equal(scenes[3].chapter, 1);
  assert.match(scenes[0].narration, /3배/, '편집자 지적을 받은 첫 장면을 고쳐 썼다');
  assert.equal(review.rounds.length, 2, '궁금증 3점이라 한 번 더 고쳐 쓴다');
  assert.ok(Object.keys(review.scores).length === 7);
  await assert.rejects(planAngles(loadTemplates().get('news-brief'), { format: 'short', topic: 'x', source: '' }), /자료/);
});

test('자막 레이어: 카운트다운은 5부터 1, 퀴즈 라벨은 Q1, 특수문자는 무력화', () => {
  const t = loadTemplates().get('list-topn');
  const scenes = expandStructure(t, 'short').map((s, i) => ({ id: `s${i}`, ...s, overlayText: '제목', visual: { kind: 'ai-image' }, voice: { durationSec: 1, cues: [{ text: '자막', start: 0, end: 1 }] } }));
  const ass = buildAss({ format: 'short', data: { scenes } }, t);
  const counts = [...ass.matchAll(/,Count,,0,0,0,,\{[^}]*\}(\d+)/g)].map(m => m[1]);
  assert.deepEqual(counts, ['5', '4', '3', '2', '1']);
  const longScenes = expandStructure(t, 'long').map((s, i) => ({ id: `s${i}`, ...s, overlayText: '', visual: { kind: 'ai-image' }, voice: { durationSec: 1, cues: [] } }));
  const longCounts = [...buildAss({ format: 'long', data: { scenes: longScenes } }, t).matchAll(/,Count,,0,0,0,,\{[^}]*\}(\d+)/g)].map(m => m[1]);
  assert.deepEqual(longCounts, ['10', '9', '8', '7', '6', '5', '4', '3', '2', '1']);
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

test('모션그래픽: 레이아웃 데이터 검증과 HTML 생성(텍스트는 이스케이프)', async () => {
  const { normalizeMotion, motionHtml } = await import('../lib/motion.mjs');
  assert.equal(normalizeMotion('nope', {}), null);
  assert.equal(normalizeMotion('bar', { items: [{ label: 'a', value: 1 }] }), null, '막대는 2개 이상');
  assert.deepEqual(normalizeMotion('bar', { items: [{ label: '꿀', value: '17%' }, { label: '우유', value: 87 }] }).items.map(x => x.value), [17, 87]);
  assert.equal(normalizeMotion('list', { items: ['a', 'b', 'c', 'd', 'e', 'f'] }).items.length, 5);
  const html = motionHtml({ layout: 'title', data: normalizeMotion('title', { text: '<script>x</script> 안녕' }) }, { width: 540, height: 960, durationSec: 3 });
  assert.ok(!html.includes('<script>x'));
  assert.match(html, /&lt;script&gt;/);
  const num = motionHtml({ layout: 'number', data: normalizeMotion('number', { value: '1,200', unit: '원' }) }, { width: 540, height: 960, durationSec: 3 });
  assert.match(num, /--n:1200/);
});

test('음성용 숫자 읽기: 한자어·고유어 단위, 쉼표, 단위 기호, 범위, 만 단위', async () => {
  const { readNumbers, sino } = await import('../lib/numread.mjs');
  assert.equal(sino(10000), '만');
  assert.equal(sino(12345678), '천이백삼십사만 오천육백칠십팔');
  assert.equal(readNumbers('최대 수심은 1,642미터예요.'), '최대 수심은 천육백사십이 미터예요.');
  assert.equal(readNumbers('약 520km'), '약 오백이십 킬로미터');
  assert.equal(readNumbers('3명이 20개를'), '세 명이 스무 개를');
  assert.equal(readNumbers('약 1만 1700년 전부터 5천 년 전'), '약 만 천칠백 년 전부터 오천 년 전');
  assert.equal(readNumbers('99.9%'), '구십구 점 구 퍼센트');
  assert.equal(readNumbers('20대 여성'), '이십 대 여성');
  assert.equal(readNumbers('숫자 없음'), '숫자 없음');
});

test('이야기 설계도: 정리하고, 주인공 샷에만 인물 묘사와 기준 그림을 붙인다', async () => {
  const { normalizeStory, storyText } = await import('../lib/research.mjs');
  const { lookFor } = await import('../lib/photos.mjs');
  assert.equal(normalizeStory({ timeline: [] }), null);
  const st = normalizeStory({ fit: 42, protagonist: { role: '제빵사', look: '40대, 흰 앞치마' }, setting: { place: '타이타닉', era: '1912', look: '기울어진 갑판' }, timeline: [{ event: '술을 마신다' }], outcome: '생존' });
  assert.equal(st.fit, 10);
  assert.match(storyText(st), /술을 마신다/);
  const project = { data: { research: { story: st }, castRef: '/tmp/cast.png' } };
  const cast = lookFor(project, { image: { cast: true } }), scenery = lookFor(project, { image: {} });
  assert.match(cast.text, /흰 앞치마/);
  assert.deepEqual(cast.refs, ['/tmp/cast.png']);
  assert.ok(!/앞치마/.test(scenery.text) && /기울어진 갑판/.test(scenery.text));
  assert.deepEqual(scenery.refs, []);
});

test('레퍼런스: 차트 파싱, 박자표, 구조 변환, 베낀 구절 검사', async () => {
  const { readFileSync } = await import('node:fs');
  const { parseChart, buildBeats, referenceStructure, longestOverlap } = await import('../lib/references.mjs');
  const items = parseChart(readFileSync(new URL('./fixtures/playboard-chart.html', import.meta.url), 'utf8'));
  assert.equal(items.length, 2);
  assert.equal(items[0].id, 'Fi1E25whE_M');
  assert.equal(items[0].views, 44943726);
  assert.match(items[0].channel, /리아차차/);
  const segments = [{ start: 0, end: 2, text: '가' }, { start: 2, end: 5, text: '나다' }, { start: 5, end: 9, text: '라마바' }, { start: 9, end: 12, text: '사' }];
  const beats = buildBeats([{ from: 0, to: 0, role: 'hook', technique: '장면' }, { from: 2, to: 3, role: 'twist' }, { from: 1, to: 1, role: 'weird' }], segments, [1, 3, 6, 10], 12.5);
  assert.deepEqual(beats.map(b => [b.role, b.start, b.sec]), [['hook', 0, 2], ['reveal', 2, 3], ['twist', 5, 7.5]]);
  assert.equal(beats[0].shots, 2, '첫 구간은 첫 샷 + 그 안의 컷');
  const st = referenceStructure({ beats });
  assert.equal(st.length, 3);
  assert.match(st[0].rule, /레퍼런스의 같은 구간/);
  assert.equal(longestOverlap('태국의 한 장인이 불상을 쪼개는 순간', '어느 날 한 장인이 불상을 쪼개는 순간이 왔다'), '한장인이불상을쪼개는순간');
});

test('레퍼런스 구조를 가진 프로젝트는 박자표대로 장면을 펼치고, 베낀 구절을 실패로 잡는다', async () => {
  const { loadTemplates, expandStructure, templateFor } = await import('../lib/templates.mjs');
  const { checkScript } = await import('../lib/retention.mjs');
  const structure = [{ role: 'hook', sec: 3, shots: 2, rule: 'r1' }, { role: 'twist', sec: 6, shots: 3, rule: 'r2' }];
  const p = { templateId: 'world-doc', format: 'short', data: { reference: { structure, transcript: '태국의 한 장인이 불상을 쪼개는 순간 오열합니다' } } };
  const t = templateFor(p);
  assert.deepEqual(expandStructure(t, 'short').map(s => [s.role, s.sec, s.shots]), [['hook', 3, 2], ['twist', 6, 3]]);
  assert.equal(loadTemplates().get('world-doc').variants.short.structure.length > 2, true, '원본 템플릿은 그대로');
  const scenes = [{ id: 's1', role: 'hook', narration: '한 장인이 불상을 쪼개는 순간입니다.', shots: [{}] }, { id: 's2', role: 'twist', narration: '그런데요?', shots: [{}] }];
  const codes = checkScript(scenes, t, 'short').map(c => c.code);
  assert.ok(codes.includes('copied-phrase'));
});

test('키즈 템플릿: 조사 없이, 템플릿 캐릭터로 그림을 고정하고, 템플릿 목소리를 쓴다', async () => {
  const { loadTemplates } = await import('../lib/templates.mjs');
  const { needsResearch } = await import('../lib/research.mjs');
  const { lookFor } = await import('../lib/photos.mjs');
  const t = loadTemplates().get('kids-play');
  assert.equal(needsResearch(t, { source: '' }), false);
  assert.equal(t.madeForKids, true);
  const look = lookFor({ data: { castRef: '/tmp/c.png' } }, { image: { cast: true } }, t);
  assert.match(look.text, /노란 멜빵바지/);
  assert.deepEqual(look.refs, ['/tmp/c.png']);
  assert.equal(t.voice.tts.provider, 'qwen-design');
});

test('연도 숫자는 세지 않고 바로 보여 준다', async () => {
  const { overlayHtml } = await import('../lib/blocks.mjs');
  const year = overlayHtml({ type: 'count', value: 1991, unit: '년', label: '' }, { t0: 0, end: 3 });
  assert.ok(!/class="ov big count"/.test(year.html) && year.html.includes('1991년'));
  assert.match(overlayHtml({ type: 'count', value: 520, unit: 'km', label: '' }, { t0: 0, end: 3 }).html, /class="ov big count"/);
});

test('아주 짧은 문장은 앞(첫 문장이면 뒤) 문장에 붙여 읽는다', async () => {
  const { mergeTiny } = await import('../lib/voice.mjs');
  const j = g => g.map(x => x.join(' '));
  assert.deepEqual(j(mergeTiny(['빨간 차, 톡!', '출발해요!', '하나!'])), ['빨간 차, 톡! 출발해요! 하나!']);
  assert.deepEqual(j(mergeTiny(['하나!', '노란 차가 출발해요.'])), ['하나! 노란 차가 출발해요.']);
  assert.deepEqual(j(mergeTiny(['바이칼호는 깊어요.', '왜 그럴까요?'])), ['바이칼호는 깊어요.', '왜 그럴까요?']);
});

test('배경음악: 분위기별 곡을 영상마다 돌려 쓰고, CC BY 곡은 저작자 표시를 읽는다', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'yts-music-'));
  for (const f of ['happy-monkeys-spinning-monkeys.mp3', 'happy-carefree.mp3', 'tense-investigations.mp3']) writeFileSync(join(dir, f), '');
  writeFileSync(join(dir, 'happy-carefree.json'), JSON.stringify({ credit: '"Carefree" Kevin MacLeod (incompetech.com)' }));
  process.env.YTS_MUSIC_DIR = dir;
  const { musicFor, musicCredit } = await import('../lib/render.mjs');
  const t = { music: { mood: 'happy' } };
  assert.equal(musicFor(t, 0), join(dir, 'happy-carefree.mp3'));
  assert.equal(musicFor(t, 1), join(dir, 'happy-monkeys-spinning-monkeys.mp3'));
  assert.equal(musicFor({ music: { mood: 'sad' } }), null);
  assert.match(musicCredit(join(dir, 'happy-carefree.mp3')), /Kevin MacLeod/);
  assert.equal(musicCredit(join(dir, 'tense-investigations.mp3')), '');
  delete process.env.YTS_MUSIC_DIR;
});

test('그림 검사: 틀린 그림을 고칠 묘사와 함께 잡아낸다', async () => {
  process.env.YTS_LLM = 'mock';
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { ffmpeg } = await import('../lib/proc.mjs');
  const { checkImages } = await import('../lib/imagecheck.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'yts-check-'));
  const png = join(dir, 'a.png');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=gray:s=64x96', '-frames:v', '1', png]);
  const items = [0, 1].map(i => ({ scene: { narration: '제빵사가 술을 마십니다.' }, shot: { id: `s1-${i}`, image: { prompt: '술잔을 든 제빵사', cast: true }, photo: { path: png } } }));
  const r = await checkImages({ data: {} }, { cast: null }, items, dir);
  assert.equal(r[0].ok, false);
  assert.equal(r[0].problem, 'face_cut');
  assert.match(r[0].fixPrompt, /얼굴/);
  assert.equal(r[1].ok, true);
});

test('OpenAI 일시 오류(과부하 등)는 다시 시도할 오류로 본다', async () => {
  const { isTransient } = await import('../providers/codex.mjs');
  assert.ok(isTransient(new Error('OpenAI 응답 실패: {"message":"Our servers are currently overloaded. Please try again later.","code":"server_is_overloaded"}')));
  assert.ok(isTransient(new Error('fetch failed')));
  assert.ok(!isTransient(new Error('OpenAI 호출 실패(400): invalid request')));
});

test('연속극 대사: 말하는 사람을 나누고, 캐릭터별 묘사·기준 그림을 샷에 붙인다', async () => {
  const { speakerLines, stripSpeakers } = await import('../lib/dialogue.mjs');
  const { groupBySpeaker } = await import('../lib/voice.mjs');
  const { lookFor } = await import('../lib/photos.mjs');
  const { loadTemplates } = await import('../lib/templates.mjs');
  const t = loadTemplates().get('animal-drama');
  const lines = speakerLines('내레이션: 몇 시간 전. 치즈: 내 간식 어디 갔어? 진짜! 콩이: 나 아니야. 수상한데.', t.cast);
  assert.deepEqual(lines.map(l => l.speaker), [null, '치즈', '치즈', '콩이', '콩이']);
  assert.equal(stripSpeakers('치즈: 헉!', t.cast), '헉!');
  assert.deepEqual(groupBySpeaker(lines).map(g => [g.speaker, g.lines.join(' ')]), [[null, '몇 시간 전.'], ['치즈', '내 간식 어디 갔어? 진짜!'], ['콩이', '나 아니야. 수상한데.']]);
  const look = lookFor({ data: { castRefs: { 치즈: '/c.png', 콩이: '/k.png' } } }, { image: { cast: ['콩이'] } }, t);
  assert.match(look.text, /몰티즈/);
  assert.ok(!/줄무늬/.test(look.text));
  assert.deepEqual(look.refs, ['/k.png']);
});

test('혜택 템플릿: 주제 찾기는 웹 검색 결과(마감·공식 주소)를 돌려주고, 공식 기관 주소만 화면을 찍는다', async () => {
  process.env.YTS_LLM = 'mock';
  const { suggestTopics } = await import('../lib/trends.mjs');
  const { allowedScreenUrl } = await import('../lib/screens.mjs');
  const [x] = await suggestTopics({ templateId: 'benefits', format: 'short' });
  assert.equal(x.templateId, 'benefits');
  assert.match(x.notes, /마감: 11월 30일/);
  assert.match(x.notes, /공식 안내: https:\/\/www\.bokjiro\.go\.kr/);
  assert.ok(allowedScreenUrl('https://www.korea.kr/briefing/x'));
  assert.ok(!allowedScreenUrl('http://www.bokjiro.go.kr/'));
  assert.ok(!allowedScreenUrl('https://blog.naver.com/x'));
});

test('정보 카드 글자: 긴 항목은 자르지 않고 빼고, 금액은 읽기 쉬운 형태로 바로 띄운다', async () => {
  const { normalizeDocShot, overlayHtml, moneyText } = await import('../lib/blocks.mjs');
  const sh = normalizeDocShot({ block: 'photo', overlay: { type: 'list', title: '신청 안내', items: ['방문: 행정복지센터', '신청 마감: 2026년 12월 31일까지 꼭 신청', '온라인: www.bokjiro.go.kr', '복지로 앱'] } }, 's1', 0);
  assert.deepEqual(sh.overlay.items, ['방문: 행정복지센터', '복지로 앱']);
  assert.equal(moneyText(295200, '원'), '29만 5,200원');
  assert.equal(moneyText(330, '만 원'), '330만 원');
  const html = overlayHtml({ type: 'count', value: 295200, unit: '원', label: '1인 세대' }, { t0: 0, end: 3 }).html;
  assert.match(html, /29만 5,200원</);
  assert.ok(!/class="ov big count"/.test(html));
});
