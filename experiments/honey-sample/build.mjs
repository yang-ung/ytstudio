// 샘플: 「꿀은 왜 썩지 않을까」 숏폼 도입 15초. 실사 이미지 + HTML 모션 + 효과음.
// 사용법: node build.mjs --tts melo|say --out /path/honey-melo.mp4
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
const ROOT = resolve(import.meta.dirname, '../..') + '/';
const { values: ARGS } = parseArgs({ options: { tts: { type: 'string', default: 'melo' }, out: { type: 'string' } } });
const { getTTS } = await import(ROOT + 'providers/tts.mjs');
const { ffmpeg, durationOf } = await import(ROOT + 'lib/proc.mjs');
const { splitCaptionChunks, timeChunks } = await import(ROOT + 'lib/captions.mjs');
const { FFMPEG } = await import(ROOT + 'lib/paths.mjs');
const { chromium } = await import(ROOT + 'node_modules/playwright-core/index.mjs');

const DIR = join(import.meta.dirname, 'assets'); mkdirSync(DIR, { recursive: true }); // 이미지·HTML 작업 폴더(저장소에는 안 올림)
const OUT = join(DIR, `out-${ARGS.tts}`); mkdirSync(OUT, { recursive: true });
const FINAL = resolve(ARGS.out || join(DIR, `honey-${ARGS.tts}.mp4`)); mkdirSync(dirname(FINAL), { recursive: true });

// 위키미디어 공용 이미지(출처는 README). 없으면 내려받는다.
const IMAGES = {
  'tomb.jpg': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a5/Tumba_de_Rams%C3%A9s_V_y_de_Rams%C3%A9s_VI%2C_Valle_de_las_Reyes%2C_Luxor%2C_Egipto%2C_2022-04-03%2C_DD_48.jpg/1920px-Tumba_de_Rams%C3%A9s_V_y_de_Rams%C3%A9s_VI%2C_Valle_de_las_Reyes%2C_Luxor%2C_Egipto%2C_2022-04-03%2C_DD_48.jpg',
  'map.jpg': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/5/54/1805_Cary_Map_of_Egypt_-_Geographicus_-_Egypt-cary-1805.jpg/1920px-1805_Cary_Map_of_Egypt_-_Geographicus_-_Egypt-cary-1805.jpg',
  'comb.jpg': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e6/Fresh_honeycomb_dripping_honey_India.jpg/1920px-Fresh_honeycomb_dripping_honey_India.jpg',
  'jar.jpg': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c9/Antique_Glass_Honey_Jar_With_Rusted_Metal_Cap_%2831009798197%29.jpg/1920px-Antique_Glass_Honey_Jar_With_Rusted_Metal_Cap_%2831009798197%29.jpg',
};
for (const [name, url] of Object.entries(IMAGES)) {
  if (existsSync(join(DIR, name))) continue;
  const res = await fetch(url, { headers: { 'User-Agent': 'ytstudio-sample/0.1 (personal)' } });
  if (!res.ok) throw new Error(`이미지 내려받기 실패 ${name}: ${res.status}`);
  writeFileSync(join(DIR, name), Buffer.from(await res.arrayBuffer()));
}
const W = 1080, H = 1920, FPS = 30;
const GAP = 0.18;

const LINES = [
  { text: '3천 년 된 꿀을, 지금 먹을 수 있다면?', hl: ['3천 년'] },
  { text: '이집트 왕들의 계곡, 무덤 속 항아리에서 나온 실제 기록이에요.', hl: ['왕들의 계곡'] },
  { text: '비결은 딱 세 가지. 마지막 건, 벌이 직접 넣어요.', hl: ['세 가지', '벌이 직접'] },
  { text: '그런데 당신 집 꿀이 상하는 경우가, 딱 하나 있어요.', hl: ['딱 하나'] },
];

// 1) 음성
const tts = getTTS(ARGS.tts);
let t = 0.35; // 첫 효과음 뒤 시작
for (const [i, l] of LINES.entries()) {
  l.wav = join(OUT, `l${i}.wav`);
  await tts.synth(l.text, l.wav, { voice: 'Yuna', rate: ARGS.tts === 'melo' ? 1.15 : 1.12 });
  l.dur = await durationOf(l.wav);
  l.start = t; l.end = t + l.dur; t = l.end + GAP;
  l.cues = timeChunks(splitCaptionChunks(l.text, 13), l.start, l.dur);
}
const TOTAL = +(LINES.at(-1).end + 0.9).toFixed(2);
const FRAMES = Math.round(TOTAL * FPS);
// 문장 안 특정 낱말이 들리는 대략의 시각(글자 비율)
const at = (l, word) => { const i = l.text.indexOf(word); return +(l.start + l.dur * (i < 0 ? 0 : i) / l.text.length).toFixed(2); };
const [L1, L2, L3, L4] = LINES;
const S = { s1: 0, s2: L2.start - 0.25, s3: L3.start - 0.2, s4: L4.start - 0.15, end: TOTAL };
const T = {
  pin: at(L2, '왕들의') + 0.1, count: L1.start + 0.15,
  icon1: at(L3, '세 가지') + 0.05, icon2: at(L3, '세 가지') + 0.45, icon3: at(L3, '세 가지') + 0.85, bee: at(L3, '벌이'),
  stamp: at(L4, '딱 하나'),
};
console.log({ TOTAL, S, T });

// 2) 화면(HTML 한 장에 전체 타임라인)
const dust = Array.from({ length: 46 }, (_, i) => {
  const r = (n) => ((Math.sin(i * 12.9898 + n * 78.233) * 43758.5453) % 1 + 1) % 1;
  return `<i style="left:${(r(1) * 100).toFixed(1)}%;top:${(r(2) * 100).toFixed(1)}%;width:${(2 + r(3) * 7).toFixed(1)}px;height:${(2 + r(3) * 7).toFixed(1)}px;opacity:${(0.25 + r(4) * 0.6).toFixed(2)};animation-duration:${(6 + r(5) * 8).toFixed(1)}s;animation-delay:-${(r(6) * 8).toFixed(1)}s"></i>`;
}).join('');
const capHtml = LINES.flatMap(l => l.cues.map(c => {
  let txt = c.text.replace(/[&<>]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[m]));
  for (const h of l.hl) txt = txt.replace(h, `<em>${h}</em>`);
  return `<div class="cap" style="--a:${c.start}s;--d:${(c.end - c.start).toFixed(2)}s"><span>${txt}</span></div>`;
})).join('');
const shot = (name, from, to) => `--in:${from.toFixed(2)}s;--len:${(to - from).toFixed(2)}s`;
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0;padding:0;word-break:keep-all}
html,body{width:${W}px;height:${H}px;overflow:hidden;background:#000;font-family:'Apple SD Gothic Neo',sans-serif;color:#fff}
.shot{position:absolute;inset:0;opacity:0;overflow:hidden;animation:show 0.01s linear var(--in) forwards, hide 0.01s linear calc(var(--in) + var(--len)) forwards}
@keyframes show{to{opacity:1}} @keyframes hide{to{opacity:0}}
.bg{position:absolute;inset:-6%;background-size:cover;background-position:center}
/* 1. 무덤 천장: 위에서 내려다보다 천천히 빠지는 화면 + 먼지 */
#s1 .bg{background-image:url(tomb.jpg);transform:scale(1.35) rotate(-4deg);filter:saturate(1.15) contrast(1.05) brightness(.82);animation:s1cam var(--len) cubic-bezier(.3,.1,.3,1) var(--in) forwards}
@keyframes s1cam{to{transform:scale(1.04) rotate(0deg)}}
.dust{position:absolute;inset:0}.dust i{position:absolute;border-radius:50%;background:radial-gradient(#fff6d8,transparent 70%);animation:float linear infinite}
@keyframes float{from{transform:translate(0,40px)}to{transform:translate(60px,-260px)}}
.tag{position:absolute;left:72px;top:250px;display:flex;align-items:center;gap:16px;font-size:40px;font-weight:700;letter-spacing:.04em;background:rgba(0,0,0,.45);border:2px solid rgba(255,214,102,.7);padding:14px 26px;border-radius:999px;opacity:0;transform:translateX(-40px);animation:tagin .5s cubic-bezier(.2,.8,.2,1) calc(var(--in) + .2s) forwards}
.tag b{color:#ffd666}
@keyframes tagin{to{opacity:1;transform:none}}
.big{position:absolute;left:0;right:0;top:470px;text-align:center;font-weight:900;font-size:230px;line-height:1;color:#ffd666;text-shadow:0 10px 40px rgba(0,0,0,.8);opacity:0;transform:scale(1.6);animation:slam .45s cubic-bezier(.2,.8,.2,1.15) var(--t) forwards}
.big small{display:block;font-size:64px;color:#fff;margin-top:14px;letter-spacing:.06em}
@keyframes slam{to{opacity:1;transform:scale(1)}}
@property --n{syntax:'<integer>';inherits:false;initial-value:0}
.count{counter-reset:n var(--n);animation:slam .45s cubic-bezier(.2,.8,.2,1.15) var(--t) forwards, cnt 1.3s cubic-bezier(.1,.7,.2,1) var(--t) forwards}
.count .v::before{content:counter(n)}
@keyframes cnt{to{--n:3000}}
/* 2. 고지도: 이집트 전체 → 룩소르로 확대, 핀 */
#s2 .map{position:absolute;left:${540-1288}px;top:${760-1290}px;width:1920px;height:1711px;background:url(map.jpg) center/cover;filter:sepia(.35) contrast(1.05) brightness(.95);transform-origin:1288px 1290px;transform:scale(1.45);animation:s2cam 2.2s cubic-bezier(.6,0,.2,1) calc(var(--in) + .1s) forwards}
@keyframes s2cam{to{transform:scale(2.9)}}
#s2{background:radial-gradient(ellipse at 50% 40%,#d9c9a3,#8a7550 75%,#3a2c16)}
#s2 .paper{position:absolute;inset:0;background:radial-gradient(ellipse at 55% 45%,transparent 35%,rgba(40,22,5,.75));pointer-events:none}
.pin{position:absolute;left:540px;top:760px;width:0;height:0}
.pin .p{position:absolute;left:-34px;top:-96px;width:68px;height:96px;opacity:0;transform:translateY(-220px);animation:drop .55s cubic-bezier(.3,1.4,.5,1) ${T.pin}s forwards}
.pin .ring{position:absolute;left:-60px;top:-60px;width:120px;height:120px;border-radius:50%;border:6px solid #ff4d4f;opacity:0;animation:ring 1.1s ease-out ${(T.pin + 0.45).toFixed(2)}s 2}
@keyframes drop{to{opacity:1;transform:none}} @keyframes ring{0%{opacity:.9;transform:scale(.3)}100%{opacity:0;transform:scale(2.2)}}
.card{position:absolute;left:50%;top:800px;transform:translate(-50%,30px);opacity:0;background:rgba(20,14,6,.82);border:2px solid #ffd666;border-radius:22px;padding:22px 34px;text-align:center;animation:cardin .5s cubic-bezier(.2,.8,.2,1) ${(T.pin + 0.35).toFixed(2)}s forwards}
.card b{display:block;font-size:58px;color:#ffd666}.card span{font-size:36px;opacity:.85}
@keyframes cardin{to{opacity:1;transform:translate(-50%,0)}}
/* 3. 벌집 꿀 + 아이콘 3개 */
#s3 .bg{background-image:url(comb.jpg);background-position:30% 40%;transform:scale(1.1);filter:saturate(1.2) brightness(.8);animation:s3cam var(--len) linear var(--in) forwards}
@keyframes s3cam{to{transform:scale(1.32) translate(3%,4%)}}
.icons{position:absolute;left:0;right:0;top:300px;display:flex;justify-content:center;gap:44px}
.ic{width:250px;text-align:center;opacity:0;transform:scale(.3);animation:pop .45s cubic-bezier(.2,.8,.2,1.4) var(--t) forwards}
.ic .c{width:210px;height:210px;margin:0 auto;border-radius:50%;background:rgba(15,10,0,.6);border:6px solid #ffd666;display:grid;place-items:center;font-size:118px;box-shadow:0 12px 40px rgba(0,0,0,.6)}
.ic b{display:block;font-size:48px;margin-top:18px;text-shadow:0 4px 16px #000}
.ic .q,.ic .bee{grid-area:1/1}
.nm{display:grid}.nm span{grid-area:1/1}.nm .b2{opacity:0;animation:fadein .2s ease ${T.bee}s forwards}.nm .q2{animation:fadeout .15s ease ${(T.bee - 0.1).toFixed(2)}s forwards}
@keyframes fadein{to{opacity:1}}@keyframes fadeout{to{opacity:0}}
.ic .bee{opacity:0;transform:rotateY(90deg);animation:flipin .4s ease ${T.bee}s forwards}
.ic .q{animation:flipout .2s ease ${(T.bee - 0.2).toFixed(2)}s forwards;color:#ffd666;font-weight:900}
@keyframes pop{to{opacity:1;transform:scale(1)}} @keyframes flipin{to{opacity:1;transform:none}} @keyframes flipout{to{opacity:0;transform:rotateY(90deg)}}
/* 4. 오래된 꿀병 + 도장 */
#s4 .bg{background-image:url(jar.jpg);background-position:58% 50%;transform:scale(1.05);filter:brightness(.72) saturate(.95);animation:s4cam var(--len) cubic-bezier(.2,.6,.3,1) var(--in) forwards}
@keyframes s4cam{to{transform:scale(1.22) translate(-1%,1%)}}
#s4 .shake{position:absolute;inset:0;animation:shake .35s linear ${T.stamp}s}
@keyframes shake{20%{transform:translate(14px,-10px)}40%{transform:translate(-12px,8px)}60%{transform:translate(8px,6px)}80%{transform:translate(-5px,-4px)}}
.stamp{position:absolute;left:50%;top:430px;margin-left:-330px;width:660px;text-align:center;font-size:150px;font-weight:900;color:#ff4d4f;border:14px solid #ff4d4f;border-radius:30px;padding:10px 0 22px;transform:rotate(-8deg) scale(2.4);opacity:0;background:rgba(0,0,0,.25);animation:stamp .32s cubic-bezier(.5,0,.75,0) ${T.stamp}s forwards}
@keyframes stamp{to{opacity:1;transform:rotate(-8deg) scale(1)}}
.qm{position:absolute;left:0;right:0;top:760px;text-align:center;font-size:56px;font-weight:800;opacity:0;animation:tagin .4s ease ${(T.stamp + 0.35).toFixed(2)}s forwards;text-shadow:0 4px 18px #000}
/* 전환: 흰 번쩍 + 휘두르기 */
.flash{position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none;animation:flash .28s ease-out var(--at) forwards}
@keyframes flash{0%{opacity:.85}100%{opacity:0}}
.whip{position:absolute;inset:0;pointer-events:none;opacity:0;background:linear-gradient(90deg,transparent,rgba(255,240,200,.55),transparent);animation:whip .3s ease-out var(--at) forwards}
@keyframes whip{0%{opacity:1;transform:translateX(-100%)}100%{opacity:0;transform:translateX(100%)}}
/* 공통 질감 */
.grade{position:absolute;inset:0;pointer-events:none;background:linear-gradient(180deg,rgba(0,0,0,.55),transparent 22%,transparent 52%,rgba(0,0,0,.78) 82%);}
.vig{position:absolute;inset:0;pointer-events:none;box-shadow:inset 0 0 260px 60px rgba(0,0,0,.75)}
.grain{position:absolute;inset:-50%;pointer-events:none;background:url(grain.png);opacity:.10;mix-blend-mode:overlay;animation:grain .5s steps(6) infinite}
@keyframes grain{0%{transform:translate(0,0)}20%{transform:translate(-8%,6%)}40%{transform:translate(5%,-9%)}60%{transform:translate(-4%,3%)}80%{transform:translate(9%,8%)}100%{transform:translate(0,0)}}
.bar{position:absolute;left:0;top:0;height:10px;width:0;background:#ffd666;animation:prog ${TOTAL}s linear forwards}
@keyframes prog{to{width:100%}}
/* 자막: 단어 강조 */
.cap{position:absolute;left:60px;right:60px;top:1150px;text-align:center;opacity:0;animation:capin .16s ease-out var(--a) forwards, hide .01s linear calc(var(--a) + var(--d)) forwards}
.cap span{font-size:88px;font-weight:900;line-height:1.25;-webkit-text-stroke:12px #000;paint-order:stroke fill;text-shadow:0 8px 24px rgba(0,0,0,.7)}
.cap em{font-style:normal;color:#ffd666}
@keyframes capin{from{opacity:0;transform:translateY(24px) scale(.94)}to{opacity:1;transform:none}}
</style></head><body>
<section class="shot" id="s1" style="${shot('s1', S.s1, S.s2)}"><div class="bg"></div><div class="dust">${dust}</div>
  <div class="tag">🏺 <span>고대 이집트 · <b>왕들의 무덤</b></span></div>
  <div class="big count" style="--t:${T.count}s"><span class="v"></span>년<small>된 꿀</small></div></section>
<section class="shot" id="s2" style="${shot('s2', S.s2, S.s3)}"><div class="map"></div><div class="paper"></div>
  <div class="pin"><div class="ring"></div><svg class="p" viewBox="0 0 68 96"><path d="M34 0C15 0 0 15 0 34c0 25 34 62 34 62s34-37 34-62C68 15 53 0 34 0z" fill="#ff4d4f"/><circle cx="34" cy="34" r="13" fill="#fff"/></svg></div>
  <div class="card"><b>왕들의 계곡</b><span>이집트 룩소르 근처</span></div></section>
<section class="shot" id="s3" style="${shot('s3', S.s3, S.s4)}"><div class="bg"></div>
  <div class="icons">
    <div class="ic" style="--t:${T.icon1}s"><div class="c">💧</div><b>수분</b></div>
    <div class="ic" style="--t:${T.icon2}s"><div class="c">🍋</div><b>산성</b></div>
    <div class="ic" style="--t:${T.icon3}s"><div class="c"><span class="q">?</span><span class="bee">🐝</span></div><b class="nm"><span class="q2">???</span><span class="b2">효소</span></b></div>
  </div></section>
<section class="shot" id="s4" style="${shot('s4', S.s4, S.end + 1)}"><div class="shake"><div class="bg"></div></div>
  <div class="stamp">딱 하나</div><div class="qm">당신 집 꿀이 상하는 경우</div></section>
<div class="grade"></div><div class="vig"></div><div class="grain"></div><div class="bar"></div>
<div class="flash" style="--at:${S.s2.toFixed(2)}s"></div><div class="whip" style="--at:${S.s3.toFixed(2)}s"></div><div class="flash" style="--at:${S.s4.toFixed(2)}s;"></div>
${capHtml}
</body></html>`;
writeFileSync(join(DIR, 'sample.html'), html);

// 필름 입자 텍스처
await ffmpeg(['-f', 'lavfi', '-i', 'color=c=gray:s=256x256', '-vf', 'noise=alls=80:allf=u', '-frames:v', '1', join(DIR, 'grain.png')]);

// 3) 프레임 촬영 → 영상
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: W, height: H } });
await page.goto('file://' + join(DIR, 'sample.html'));
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(300);
await page.evaluate(() => document.getAnimations().forEach(a => a.pause()));
const silent = join(OUT, 'video.mp4');
const ff = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-frames:v', String(FRAMES), '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', silent], { stdio: ['pipe', 'inherit', 'inherit'] });
const done = new Promise((r, j) => ff.on('close', c => (c ? j(new Error('ffmpeg ' + c)) : r())));
console.time('frames');
for (let f = 0; f < FRAMES; f++) {
  // 무한 반복 애니메이션(먼지·입자)도 같은 시각으로 맞춘다
  await page.evaluate(ms => document.getAnimations().forEach(a => { a.currentTime = ms; }), f * 1000 / FPS);
  const jpg = await page.screenshot({ type: 'jpeg', quality: 90 });
  if (!ff.stdin.write(jpg)) await new Promise(r => ff.stdin.once('drain', r));
  if ([45, 140, 175, 280, 330, 420].includes(f)) await page.screenshot({ path: join(OUT, `frame-${f}.png`) });
}
ff.stdin.end(); await done; await browser.close();
console.timeEnd('frames');

// 4) 소리: 나레이션 + 효과음 + 배경 드론
const sfx = {
  boom: 'aevalsrc=0.9*sin(2*PI*52*t)*exp(-4*t)+0.25*sin(2*PI*104*t)*exp(-7*t):s=48000:d=1.2',
  whoosh: 'anoisesrc=color=pink:amplitude=0.5:d=0.5:r=48000,bandpass=f=900:w=1400,afade=t=in:d=0.32,afade=t=out:st=0.32:d=0.18',
  pop: 'aevalsrc=0.6*sin(2*PI*(500+900*t)*t)*exp(-22*t):s=48000:d=0.3',
  tick: 'aevalsrc=0.35*sin(2*PI*2400*t)*exp(-90*t):s=48000:d=0.06',
  thud: 'aevalsrc=0.9*sin(2*PI*68*t)*exp(-9*t)+0.3*sin(2*PI*140*t)*exp(-14*t):s=48000:d=0.7',
  ding: 'aevalsrc=0.4*sin(2*PI*1320*t)*exp(-6*t)+0.2*sin(2*PI*1980*t)*exp(-8*t):s=48000:d=0.8',
};
for (const [k, src] of Object.entries(sfx)) await ffmpeg(['-f', 'lavfi', '-i', src, '-ac', '1', join(OUT, `${k}.wav`)]);
const events = [
  ['boom', 0.05], ['whoosh', S.s2 - 0.25], ['thud', T.pin + 0.45], ['whoosh', S.s3 - 0.25],
  ['pop', T.icon1], ['pop', T.icon2], ['pop', T.icon3], ['ding', T.bee], ['whoosh', S.s4 - 0.2], ['thud', T.stamp + 0.3],
  ...Array.from({ length: 9 }, (_, i) => ['tick', T.count + i * 0.11]),
];
const inputs = [], filters = [];
LINES.forEach((l, i) => { inputs.push('-i', l.wav); filters.push(`[${i}:a]adelay=${Math.round(l.start * 1000)}:all=1[n${i}]`); });
filters.push(`${LINES.map((_, i) => `[n${i}]`).join('')}amix=inputs=${LINES.length}:normalize=0,apad=whole_dur=${TOTAL}[voice]`);
events.forEach(([k, time], j) => { inputs.push('-i', join(OUT, `${k}.wav`)); filters.push(`[${LINES.length + j}:a]adelay=${Math.round(time * 1000)}:all=1[e${j}]`); });
filters.push(`${events.map((_, j) => `[e${j}]`).join('')}amix=inputs=${events.length}:normalize=0,volume=0.7[fx]`);
// 배경: 낮은 화음 드론(라 단조) + 느린 떨림
filters.push(`aevalsrc='0.10*sin(2*PI*110*t)+0.07*sin(2*PI*164.81*t)+0.06*sin(2*PI*220*t)+0.04*sin(2*PI*261.63*t)':s=48000:d=${TOTAL},tremolo=f=0.4:d=0.4,lowpass=f=900,aecho=0.6:0.5:120|240:0.3|0.2,afade=t=in:d=1.2,afade=t=out:st=${(TOTAL - 1).toFixed(2)}:d=1[pad]`);
filters.push('[voice]asplit=2[v1][v2]');
filters.push('[pad][v1]sidechaincompress=threshold=0.02:ratio=6:attack=15:release=250[padd]');
filters.push(`[v2][fx][padd]amix=inputs=3:normalize=0:duration=longest,atrim=0:${TOTAL},alimiter=limit=0.95[a]`);
await ffmpeg([...inputs, '-filter_complex', filters.join(';'), '-map', '[a]', '-ar', '48000', '-ac', '2', join(OUT, 'audio.wav')]);
await ffmpeg(['-i', silent, '-i', join(OUT, 'audio.wav'), '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', FINAL]);
console.log('done', FINAL, TOTAL);
