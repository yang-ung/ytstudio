import { test } from 'node:test';
import assert from 'node:assert/strict';

test('화면 배치 검수 수정은 지정된 샷의 안전한 연출만 바꾸고 음성·원고를 보존한다', async () => {
  const { applyLayoutEdits } = await import('../lib/qa.mjs');
  const p={id:999,format:'short',data:{scenes:[{id:'s1',narration:'가상 가격은 만 원입니다',voice:{durationSec:3},shots:[{id:'s1-1',block:'photo',overlay:null,frames:90,photo:{path:'/preserved.png'}}]}]}};
  const issue={sceneId:'s1',shotId:'s1-1',problem:'overlap',note:'가격 표시 누락'};
  const saved=structuredClone(p.data.scenes[0].voice);
  assert.equal(await applyLayoutEdits(p,{},[issue],[{sceneId:'s1',shotId:'other',overlay:{type:'title',text:'잘못된 대상'}}]),0);
  assert.equal(await applyLayoutEdits(p,{},[issue],[{sceneId:'s1',shotId:'s1-1',overlay:{type:'javascript',text:'unsafe'}}]),0);
  assert.equal(await applyLayoutEdits(p,{},[issue],[{sceneId:'s1',shotId:'s1-1',at:'만 원',overlay:{type:'count',value:10000,unit:'원',label:'시작 가격'}}]),1);
  assert.deepEqual(p.data.scenes[0].voice,saved);
  assert.equal(p.data.scenes[0].shots[0].photo.path,'/preserved.png');
  assert.equal(p.data.scenes[0].shots[0].overlay.value,10000);
  assert.equal(p.data.scenes[0].shots[0].at,'만 원');
  assert.equal(await applyLayoutEdits(p,{},[{...issue,problem:'mismatch'}],[{sceneId:'s1',shotId:'s1-1',overlay:{type:'title',text:'8,000 × 20%',sub:'두 번째 할인액 1,600원'}}]),1);
});

test('검수 응답 누락·중복·비불리언 통과는 승인으로 취급하지 않는다', async () => {
  const { frameIssues }=await import('../lib/qa.mjs');
  const moments=[{sceneId:'s1',shot:{id:'s1-1'}}];
  for (const raw of [[],[{n:0,ok:'true'}],[{n:0,ok:true},{n:0,ok:false}]]) assert.equal(frameIssues(moments,raw)[0].problem,'unreviewed');
  assert.deepEqual(frameIssues(moments,[{n:0,ok:true}]),[]);
});

test('숫자 배치를 고친 단순 카드를 같은 회차의 그림 재생성으로 되돌리지 않는다', async () => {
  const { mkdtempSync,rmSync }=await import('node:fs');const { tmpdir }=await import('node:os');const { join }=await import('node:path');
  const old=process.env.YTS_DATA_DIR,dir=mkdtempSync(join(tmpdir(),'yts-layout-'));process.env.YTS_DATA_DIR=dir;
  try {
    const {fixPhotos}=await import('../lib/qa.mjs');
    const p={id:1,format:'short',data:{scenes:[{id:'s1',shots:[{id:'a',block:'photo',photo:{source:'layout_card',path:'/preserved.png'}}]}]}};
    assert.equal(await fixPhotos(p,{},[{sceneId:'s1',shotId:'a',problem:'mismatch',fixPrompt:'빈 카드'}]),0);
    assert.equal(p.data.scenes[0].shots[0].photo.path,'/preserved.png');
  }finally{if(old===undefined)delete process.env.YTS_DATA_DIR;else process.env.YTS_DATA_DIR=old;rmSync(dir,{recursive:true});}
});

test('일부 대표 프레임을 뽑지 못하면 나머지가 통과해도 미검수 문제를 남긴다', async () => {
  process.env.YTS_LLM='mock';
  const { reviewFrames }=await import('../lib/qa.mjs');
  const p={data:{render:{path:'/missing.mp4',durationSec:6},scenes:[{id:'s1',narration:'검수 예시',voice:{durationSec:6},shots:[{id:'a',frames:90,startSec:0,durationSec:3,photo:{qaFix:'fixture'}},{id:'b',frames:90,startSec:3,durationSec:3}]}]}};
  const result=await reviewFrames(p,'/tmp',{grabFrame:async(_v,_at,path)=>{if(path.endsWith('qa-1.jpg'))throw new Error('decode failed');return 'data:image/jpeg;base64,fixture';}});
  assert.equal(result.checked,1);
  assert.equal(result.issues[0].problem,'unreviewed');
  assert.equal(result.issues[0].shotId,'b');
});
import { createServer } from 'node:http';
import { normalizeDocShot, overlayHtml } from '../lib/blocks.mjs';
import { wordTime, sceneHtml } from '../lib/compose.mjs';
import { mapSvg } from '../lib/mapsvg.mjs';
import { creditLines } from '../lib/package.mjs';

test('퍼센트 계산은 카운트 중간의 다른 비율을 보여 주지 않는다', () => {
  const result=overlayHtml({type:'count',value:36,unit:'%',label:'총 할인율'},{t0:0.2,end:3});
  assert.ok(result.html.includes('36%'));assert.ok(!result.html.includes('count"'));
});

test('다큐 샷 정규화: 잘못된 블록·좌표·낱말은 안전한 값으로', () => {
  const narration = '이집트 왕들의 계곡에서 3천 년 된 꿀이 나왔어요.';
  const map = normalizeDocShot({ block: 'map', map: { lat: 25.74, lon: 32.6, label: '왕들의 계곡' }, overlay: { type: 'none' }, at: '왕들의 계곡' }, narration, 's1-1');
  assert.equal(map.block, 'map');
  assert.equal(map.overlay, null);
  assert.equal(map.at, '왕들의 계곡');
  const badMap = normalizeDocShot({ block: 'map', map: { lat: 'x', lon: 999 } }, narration, 's1-2');
  assert.equal(badMap.block, 'photo', '좌표가 틀리면 사진으로 대신');
  const count = normalizeDocShot({ overlay: { type: 'count', value: '3,000', unit: '년' }, at: '없는 낱말', camera: 'spin' }, narration, 's1-3');
  assert.equal(count.overlay.value, 3000);
  assert.equal(count.at, '', '나레이션에 없는 낱말은 버린다');
  assert.equal(count.camera, 'push-in');
  assert.equal(normalizeDocShot({ overlay: { type: 'icons', items: [{ emoji: '💧' }] } }, narration, 'x').overlay, null, '아이콘은 2개 이상');
  assert.equal(normalizeDocShot({ overlay: { type: 'stamp', text: '<b>딱</b>' } }, narration, 'x').overlay.text, '<b>딱</b>');
  assert.ok(!overlayHtml({ type: 'stamp', text: '<b>딱</b>' }, { t0: 1, end: 3 }).html.includes('<b>딱'), 'HTML은 이스케이프');
});

test('낱말이 들리는 시각은 자막 조각의 실제 시간 안에서 찾는다', () => {
  const scene = { narration: '비결은 딱 세 가지. 마지막 건, 벌이 직접 넣어요.', voice: { durationSec: 4, cues: [{ text: '비결은 딱 세 가지', start: 0, end: 1.5 }, { text: '마지막 건', start: 1.7, end: 2.4 }, { text: '벌이 직접 넣어요', start: 2.5, end: 4 }] } };
  assert.equal(wordTime(scene, '비결은'), 0);
  assert.equal(wordTime(scene, '벌이'), 2.5);
  assert.ok(wordTime(scene, '세 가지') > 0.5 && wordTime(scene, '세 가지') < 1.5);
  assert.equal(wordTime(scene, '없음'), null);
});

test('지도: 핀은 화면 고정 위치, 나라를 찾아 확대 배율을 정한다', () => {
  const m = mapSvg({ lat: 25.74, lon: 32.6, width: 1080, height: 1920 });
  assert.equal(m.country, 'Egypt');
  assert.deepEqual(m.pin, { x: 540, y: Math.round(1920 * 0.42) });
  assert.ok(m.zoom >= 1.6 && m.zoom <= 6);
  assert.match(m.svg, /class="hl"/);
  const sea = mapSvg({ lat: 0, lon: -140, width: 1920, height: 1080 });
  assert.equal(sea.country, null, '바다 한가운데면 강조할 나라 없음');
});

test('장면 HTML: 사진·지도·연출·자막과 효과음 시점을 만든다', () => {
  const scene = {
    narration: '이집트 왕들의 계곡, 3천 년 된 꿀이에요.', highlight: ['3천 년'],
    voice: { durationSec: 4, cues: [{ text: '이집트 왕들의 계곡', start: 0, end: 1.8 }, { text: '3천 년 된 꿀이에요', start: 1.9, end: 4 }] },
    shots: [
      { id: 'a', block: 'map', map: { lat: 25.74, lon: 32.6, label: '왕들의 계곡' }, overlay: null, at: '왕들의', frames: 57, startSec: 0, durationSec: 1.9 },
      { id: 'b', block: 'photo', camera: 'push-in', photo: { path: '/tmp/x.jpg' }, overlay: { type: 'count', value: 3000, unit: '년', label: '' }, at: '3천 년', frames: 63, startSec: 1.9, durationSec: 2.1 },
    ],
  };
  const { page, sfx } = sceneHtml(scene, 1, { W: 1080, H: 1920, t: { palette: {} }, offset: 10, total: 30, grain: '/tmp/g.png' });
  assert.match(page, /class="mapwrap"/);
  assert.match(page, /<em>3천 년<\/em>/);
  assert.match(page, /--target:3000/);
  assert.match(page, /class="flash"|class="whip"/);
  const names = sfx.map(x => x[0]);
  assert.ok(names.includes('whoosh') && names.includes('thud') && names.includes('tick'));
});

test('위키미디어: 자유 라이선스 사진만 고르고 출처를 설명란에 남긴다', async () => {
  const pages = {
    1: { title: 'File:Honey jar.jpg', index: 1, imageinfo: [{ thumburl: 'https://x/1.jpg', width: 2000, height: 1500, mime: 'image/jpeg', descriptionurl: 'https://commons/1', extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, Artist: { value: '<a href="#">Kim</a>' }, ImageDescription: { value: '<p>Honey</p>' } } }] },
    2: { title: 'File:Honey logo.png', index: 2, imageinfo: [{ thumburl: 'https://x/2.png', width: 2000, height: 1500, mime: 'image/png', extmetadata: { LicenseShortName: { value: 'CC0' } } }] },
    3: { title: 'File:Honey shop.jpg', index: 3, imageinfo: [{ thumburl: 'https://x/3.jpg', width: 2000, height: 1500, mime: 'image/jpeg', extmetadata: { LicenseShortName: { value: 'All rights reserved' } } }] },
    4: { title: 'File:Tiny honey.jpg', index: 4, imageinfo: [{ thumburl: 'https://x/4.jpg', width: 300, height: 200, mime: 'image/jpeg', extmetadata: { LicenseShortName: { value: 'Public domain' } } }] },
  };
  const srv = createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ query: { pages } })); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  process.env.YTS_COMMONS_API = `http://127.0.0.1:${srv.address().port}/w/api.php`;
  try {
    const { searchCommons } = await import('../lib/commons.mjs');
    const found = await searchCommons('honey');
    assert.deepEqual(found.map(c => c.title), ['Honey jar.jpg'], '로고, 비자유 라이선스, 너무 작은 사진은 뺀다');
    assert.equal(found[0].artist, 'Kim');
  } finally { srv.close(); delete process.env.YTS_COMMONS_API; }
  const lines = creditLines([{ shots: [{ photo: { credit: { title: 'Honey jar.jpg', artist: 'Kim', license: 'CC BY-SA 4.0', page: 'https://commons/1' } } }, { photo: { credit: { title: 'Honey jar.jpg', page: 'https://commons/1', license: 'x' } } }] }]);
  assert.equal(lines.split('\n').length, 2, '같은 사진은 한 번만 표기');
  assert.match(lines, /Kim \(CC BY-SA 4\.0\) https:\/\/commons\/1/);
});

test('상단 고정 제목: 두 줄, 강조어 노란색, 첫 장면에서만 등장 연출', async () => {
  const { pinnedHtml } = await import('../lib/compose.mjs');
  const pinned = { lines: ['<젖은> 숟가락 하나에', '꿀이 상한다?'], highlight: '숟가락' };
  const first = pinnedHtml(pinned, { first: true, portrait: true, accent: '#ffd23f' });
  assert.match(first, /pindrop/);
  assert.match(first, /<em style="color:#ffd23f[^"]*">숟가락<\/em>/);
  assert.ok(!first.includes('<젖은>'), '이스케이프');
  assert.ok(!pinnedHtml(pinned, { first: false, portrait: true, accent: '#fff' }).includes('pindrop'));
  assert.equal(pinnedHtml(null, { first: true, portrait: true }), '');
});

test('각도는 훅 점수가 가장 높은 것을 고르고, 너무 긴 장면은 검사에서 잡는다', async () => {
  process.env.YTS_LLM = 'mock';
  const { planAngles } = await import('../lib/script.mjs');
  const { loadTemplates } = await import('../lib/templates.mjs');
  const { checkScript } = await import('../lib/retention.mjs');
  const t = loadTemplates().get('info-explainer');
  const a = await planAngles(t, { format: 'short', topic: '꿀', source: '', notes: '' });
  assert.equal(a.chosen, 2, '예시 각도 중 훅 점수 8이 가장 높다');
  assert.match(a.pickReason, /8\/10/);
  assert.deepEqual(a.angles[2].pinned.lines, ['꿀', '모르면 손해']);
  const long = [{ id: 's1', role: 'hook', narration: '가'.repeat(140), targetSec: 3, shots: [{}], beat: {} }];
  assert.ok(checkScript(long, t, 'short').some(c => c.code === 'scene-long'));
});

test('큰 숫자: 소수·범위는 그대로 띄우고, 긴 글자는 화면 폭에 맞춰 줄인다', async () => {
  const { normalizeDocShot, overlayHtml, fitSize } = await import('../lib/blocks.mjs');
  const split = normalizeDocShot({ overlay: { type: 'count', value: 3, unit: '.2~4.5', label: 'pH' } }, 'x', 'a').overlay;
  assert.deepEqual([split.value, split.text], [null, '3.2~4.5'], '모델이 3과 .2~4.5로 나눠 보내도 합친다');
  assert.ok(!overlayHtml(split, { t0: 1, end: 4 }).html.includes('--target'), '소수는 세지 않는다');
  assert.ok(fitSize('12개월 미만', 1080, 230) < 230, '긴 글자는 줄인다');
  assert.equal(fitSize('3000년', 1080, 230), 230);
  assert.match(overlayHtml(normalizeDocShot({ overlay: { type: 'count', value: 12, unit: '개월 미만' } }, 'x', 'a').overlay, { t0: 1, end: 4 }).html, /font-size:1\d\dpx/);
});

test('지도 샷은 연출 대신 지명 카드(순위 포함), 시간 메모 꼬리표는 버린다', async () => {
  const { normalizeDocShot } = await import('../lib/blocks.mjs');
  const m = normalizeDocShot({ block: 'map', map: { lat: 11.35, lon: 142.2, label: '마리아나 해구' }, overlay: { type: 'rank', rank: '1', name: '마리아나 해구' }, tag: '00:39-00:48 · 각 샷 약 3초' }, 'x', 'a');
  assert.equal(m.overlay, null);
  assert.equal(m.map.label, '1위 · 마리아나 해구');
  assert.equal(m.tag, '');
  assert.equal(normalizeDocShot({ tag: '0~3초' }, 'x', 'a').tag, '');
  assert.equal(normalizeDocShot({ tag: '고대 이집트' }, 'x', 'a').tag, '고대 이집트');
  const { mapSvg } = await import('../lib/mapsvg.mjs');
  assert.equal(mapSvg({ lat: 11.35, lon: 142.2, width: 1080, height: 1920 }).zoom, 1.25, '바다는 덜 확대');
});

test('날짜변경선 근처 지도에도 이웃 육지와 기준 지명이 보이고, 비교 막대는 비율대로 그린다', async () => {
  const { mapSvg } = await import('../lib/mapsvg.mjs');
  const m = mapSvg({ lat: -30, lon: -177, width: 1080, height: 1920, refs: [{ name: '뉴질랜드', lat: -41, lon: 174 }] });
  assert.match(m.svg, /뉴질랜드/);
  const { normalizeDocShot, overlayHtml } = await import('../lib/blocks.mjs');
  const bars = normalizeDocShot({ overlay: { type: 'bars', unit: 'm', items: [{ label: '에베레스트', value: '4,000' }, { label: '챌린저 해연', value: 10000 }] } }, 'x', 'a').overlay;
  assert.deepEqual(bars.items.map(x => x.value), [4000, 10000]);
  const html = overlayHtml(bars, { t0: 1, end: 4 }).html;
  assert.match(html, /height:40\.0%/);
  assert.match(html, /height:100\.0%/);
  assert.ok(!html.includes('bars cut'));
  const close = overlayHtml(normalizeDocShot({ overlay: { type: 'bars', items: [{ label: 'a', value: 10057 }, { label: 'b', value: 10800 }] } }, 'x', 'a').overlay, { t0: 1, end: 4 }).html;
  assert.match(close, /bars cut/, '비슷한 값은 아래를 잘라 차이를 보인다');
  assert.match(close, /height:64\.8%/);
});

test('남반구 위도를 양수로 준 실수는 기준 지명으로 바로잡는다', async () => {
  const { normalizeDocShot, fixHemisphere } = await import('../lib/blocks.mjs');
  const s = normalizeDocShot({ block: 'map', map: { lat: 29.5, lon: -176.5, label: '케르마데크', refs: [{ name: '뉴질랜드', lat: -38.5, lon: 176 }, { name: '통가', lat: -21.2, lon: -175.2 }] } }, 'x', 'a');
  assert.equal(s.map.lat, -29.5);
  assert.equal(fixHemisphere(11.35, 142.2, [{ lat: 13.4, lon: 144.8 }]), 11.35, '맞는 좌표는 그대로');
});

test('reuse 샷은 앞 사진 샷의 그림을 이어 쓴다(이미지를 새로 만들지 않음)', async () => {
  process.env.YTS_PHOTO_SOURCE = 'none';
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  process.env.YTS_DATA_DIR = mkdtempSync(join(tmpdir(), 'yts-reuse-'));
  const { visualsAll } = await import('../lib/visuals.mjs');
  const { normalizeDocShot } = await import('../lib/blocks.mjs');
  const shots = [normalizeDocShot({ image: { prompt: '번개' } }, 'x', 's1-1'), normalizeDocShot({ image: { prompt: '번개 이어서', reuse: true } }, 'x', 's1-2')].map(s => ({ ...s, frames: 30 }));
  const project = { format: 'short', data: { scenes: [{ id: 's1', narration: 'x', shots }] } };
  await visualsAll(project, { palette: {} }, process.env.YTS_DATA_DIR);
  assert.equal(shots[1].photo.path, shots[0].photo.path);
  assert.equal(shots[1].photo.reused, 's1-1');
});

test('가리키기: 대상을 화면 위쪽에 두고, 동그라미는 사진 속 같은 자리에 그린다', async () => {
  const { pointGeom, pointHtml } = await import('../lib/compose.mjs');
  const { normalizeDocShot } = await import('../lib/blocks.mjs');
  const sh = normalizeDocShot({ overlay: { type: 'point', target: '번개 끝', label: '한 걸음 약 50m' } }, 'x', 'a');
  assert.equal(sh.overlay.type, 'point');
  sh.photo = { path: '/x.png', w: 1024, h: 1536 };
  sh.overlay.box = { x0: 0.46, y0: 0.5, x1: 0.56, y1: 0.6 };
  const g = pointGeom(sh, { W: 1080, H: 1920 }, '50% 50%');
  const cy = g.oy + 0.55 * g.rh - 1920 * 0.08; // 화면 기준 대상 중심 높이
  assert.ok(Math.abs(cy / 1920 - 0.4) < 0.03, `대상 중심이 화면 40% 근처: ${(cy / 1920).toFixed(2)}`);
  assert.match(pointHtml(sh, { W: 1080, H: 1920, t0: 1, accent: '#ffd23f' }), /한 걸음 약 50m/);
  assert.equal(pointHtml({ ...sh, overlay: { ...sh.overlay, box: undefined } }, { W: 1080, H: 1920, t0: 1, accent: '#fff' }), '', '위치를 못 찾았으면 그리지 않는다');
});

test('드러내기 카메라는 첫 컷에 마스크 애니메이션을 붙이고, 제목 영역에 숨는 가리키기는 라벨만 띄운다', async () => {
  const { sceneHtml } = await import('../lib/compose.mjs');
  const scene = { narration: '번개가 뻗어요.', voice: { durationSec: 3, cues: [{ text: '번개가 뻗어요', start: 0, end: 3 }] },
    shots: [{ id: 'a', block: 'photo', camera: 'reveal-down', photo: { path: '/x.png', w: 1024, h: 1536 }, overlay: { type: 'point', target: '맨 위', label: '구름 속', box: { x0: 0.4, y0: 0.0, x1: 0.6, y1: 0.04 } }, at: '', frames: 90, startSec: 0, durationSec: 3 }] };
  const { page } = sceneHtml(scene, 1, { W: 1080, H: 1920, t: { palette: {} }, offset: 0, total: 3, grain: '/g.png', pinned: { lines: ['제목'], highlight: '' } });
  assert.match(page, /class="cam reveal reveal-down"/);
  assert.ok(!page.includes('class="ptr"'), '제목 밑에 숨는 대상은 동그라미를 그리지 않는다');
  assert.match(page, /구름 속/);
});

test('장면당 샷 수 상한: 첫 샷과 연출·움직임 샷을 남긴다', async () => {
  const { capShots } = await import('../lib/script.mjs');
  const shots = [{ id: 'a' }, { id: 'b' }, { id: 'c', overlay: { type: 'count' } }, { id: 'd' }, { id: 'e', motion: 'waves crash' }];
  const out = capShots({ shots }, 3);
  assert.deepEqual(out.shots.map(s => s.id), ['a', 'c', 'e']);
  assert.equal(capShots({ shots }, 9).shots.length, 5);
});

test('고쳐 쓴 장면에도 샷 상한이 걸린다', async () => {
  process.env.YTS_LLM = 'mock';
  const { loadTemplates } = await import('../lib/templates.mjs');
  const { planAngles, planBeats, writeAndReview } = await import('../lib/script.mjs');
  const t = loadTemplates().get('world-doc');
  const project = { format: 'short', topic: '사해', source: '', notes: '', data: {} };
  const a = await planAngles(t, project);
  const b = await planBeats(t, project, a.angles[a.chosen]);
  const { scenes } = await writeAndReview(t, project, { ...a, ...b });
  const every = t.retention.short.shotEverySec;
  for (const s of scenes) assert.ok(s.shots.length <= Math.max(1, Math.floor(s.targetSec / every)), `${s.id}: ${s.shots.length}샷`);
});

test('글자 연출을 끈 템플릿은 큰 숫자·꼬리표 없이 자막만 그린다', async () => {
  const { sceneHtml } = await import('../lib/compose.mjs');
  const scene = { id: 's1', narration: '3천 년 된 꿀', voice: { durationSec: 3, cues: [{ text: '3천 년 된 꿀', start: 0, end: 3 }] },
    shots: [{ id: 'a', block: 'photo', camera: 'push-in', photo: { path: '/tmp/x.jpg' }, tag: '고대 이집트', overlay: { type: 'count', value: 3000, unit: '년', label: '' }, at: '3천 년', frames: 90, startSec: 0, durationSec: 3 }] };
  const base = { W: 1080, H: 1920, offset: 0, total: 3, grain: '', pinned: null, pace: 'calm' };
  const on = sceneHtml(structuredClone(scene), 0, { ...base, t: { palette: {} } }).page;
  const off = sceneHtml(structuredClone(scene), 0, { ...base, t: { palette: {}, textOverlays: false } }).page;
  assert.match(on, /--target:3000/);
  assert.ok(!/--target:3000/.test(off) && !/class="tag"/.test(off));
  assert.match(off, /class="cap"/);
});
