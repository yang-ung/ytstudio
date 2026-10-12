// HTML 모션그래픽: 레이아웃별 HTML/CSS 애니메이션을 만들고, Chrome에서 프레임마다 시간을 맞춰 찍어 영상으로 만든다.
// 애니메이션은 모두 CSS로 정의하고 document.getAnimations()의 currentTime을 직접 정하므로 결과가 매번 같다.
import { spawn } from 'node:child_process';
import { FFMPEG } from './paths.mjs';

export const LAYOUTS = {
  title: '큰 글자가 단어별로 등장 {text, sub}',
  number: '큰 숫자 카운트업 {value, unit, label}',
  list: '항목이 하나씩 등장 {title, items:[최대 5개]}',
  compare: '두 가지 비교 {title, left:{label,value}, right:{label,value}}',
  bar: '막대그래프 {title, unit, items:[{label, value:숫자}] 최대 5개}',
  rank: '순위 공개 {rank, name, note}',
  quote: '인용·핵심 문장 강조 {text, by}',
  timeline: '시간 순서 {items:[{when, text}] 최대 5개}',
};

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clip = (s, n) => String(s ?? '').trim().slice(0, n);
const arr = v => (Array.isArray(v) ? v : []);

/** 모델이 준 레이아웃·데이터를 안전한 모양으로 다듬는다. 쓸 수 없으면 null. */
export function normalizeMotion(layout, data = {}) {
  if (!LAYOUTS[layout] || !data || typeof data !== 'object') return null;
  const d = data;
  const out = {
    title: () => (clip(d.text, 40) ? { text: clip(d.text, 40), sub: clip(d.sub, 40) } : null),
    number: () => (clip(d.value, 12) ? { value: clip(d.value, 12), unit: clip(d.unit, 8), label: clip(d.label, 30) } : null),
    list: () => { const items = arr(d.items).map(x => clip(typeof x === 'string' ? x : x?.text, 30)).filter(Boolean).slice(0, 5); return items.length ? { title: clip(d.title, 30), items } : null; },
    compare: () => (d.left && d.right ? { title: clip(d.title, 30), left: { label: clip(d.left.label, 16), value: clip(d.left.value, 16) }, right: { label: clip(d.right.label, 16), value: clip(d.right.value, 16) } } : null),
    bar: () => {
      const items = arr(d.items).map(x => ({ label: clip(x?.label, 14), value: Number(String(x?.value).replace(/[^0-9.\-]/g, '')) })).filter(x => x.label && Number.isFinite(x.value) && x.value >= 0).slice(0, 5);
      return items.length >= 2 ? { title: clip(d.title, 30), unit: clip(d.unit, 6), items } : null;
    },
    rank: () => (clip(d.rank, 4) && clip(d.name, 30) ? { rank: clip(d.rank, 4), name: clip(d.name, 30), note: clip(d.note, 40) } : null),
    quote: () => (clip(d.text, 80) ? { text: clip(d.text, 80), by: clip(d.by, 30) } : null),
    timeline: () => { const items = arr(d.items).map(x => ({ when: clip(x?.when, 12), text: clip(x?.text, 24) })).filter(x => x.when || x.text).slice(0, 5); return items.length >= 2 ? { items } : null; },
  }[layout]();
  return out;
}

/** 등장 시점을 장면 길이 안에 고르게 펼친다(말하는 동안 하나씩 나오게). */
const spread = (n, dur, start = 0.15, end = 0.7) => Array.from({ length: n }, (_, i) => +(dur * (start + (n === 1 ? 0 : (end - start) * i / (n - 1)))).toFixed(2));

export function motionHtml({ layout, data }, { width, height, palette = {}, durationSec = 4 }) {
  const portrait = height > width;
  const u = Math.min(width, height) / 100; // 짧은 변의 1%
  const px = n => `${Math.round(n * u)}px`;
  const bg = palette.bg || '#101418', fg = palette.fg || '#ffffff', accent = palette.accent || '#ffd23f';
  // 자막 자리(아래쪽)를 비워 둔다.
  const area = portrait ? { top: height * 0.1, bottom: height * 0.36 } : { top: height * 0.08, bottom: height * 0.2 };
  let body = '', css = '';
  const d = data;
  if (layout === 'title') {
    const words = d.text.split(/\s+/);
    const at = spread(words.length, durationSec, 0.05, 0.35);
    body = `<h1 class="kin">${words.map((w, i) => `<span style="animation-delay:${at[i]}s">${esc(w)}</span>`).join(' ')}</h1>${d.sub ? `<p class="sub" style="animation-delay:${(at.at(-1) + 0.4).toFixed(2)}s">${esc(d.sub)}</p>` : ''}`;
    css = `.kin{font-size:${px(portrait ? 13 : 10)};line-height:1.15;font-weight:800;text-align:center;margin:0}
      .kin span{display:inline-block;opacity:0;transform:translateY(40%) scale(.9);animation:rise .45s cubic-bezier(.2,.8,.2,1.2) forwards}
      .sub{font-size:${px(5)};color:${accent};text-align:center;opacity:0;animation:fade .5s forwards;margin-top:${px(4)}}`;
  } else if (layout === 'number') {
    const integer = /^-?\d{1,9}$/.test(d.value.replace(/,/g, ''));
    const target = integer ? Number(d.value.replace(/,/g, '')) : 0;
    body = `<div class="num ${integer ? 'count' : 'pop'}">${integer ? '' : esc(d.value)}<small>${esc(d.unit)}</small></div>${d.label ? `<div class="lab">${esc(d.label)}</div>` : ''}`;
    css = `@property --n{syntax:'<integer>';inherits:false;initial-value:0}
      .num{font-size:${px(portrait ? 34 : 26)};font-weight:900;color:${accent};text-align:center;line-height:1;letter-spacing:-.02em}
      .num small{font-size:.4em;margin-left:.08em;color:${fg}}
      .num.count{counter-reset:n var(--n)}
      .num.count::before{content:counter(n)}
      .num.count{animation:count ${Math.min(1.6, durationSec * 0.5).toFixed(2)}s cubic-bezier(.1,.7,.2,1) .15s both}
      @keyframes count{from{--n:0}to{--n:${target}}}
      .num.pop{opacity:0;animation:pop .5s cubic-bezier(.2,.8,.2,1.3) .15s forwards}
      .lab{font-size:${px(6)};text-align:center;margin-top:${px(4)};opacity:0;animation:fade .5s .6s forwards}`;
  } else if (layout === 'list') {
    const at = spread(d.items.length, durationSec);
    body = `${d.title ? `<div class="ttl">${esc(d.title)}</div>` : ''}<ol class="lst">${d.items.map((x, i) => `<li style="animation-delay:${at[i]}s"><b>${i + 1}</b>${esc(x)}</li>`).join('')}</ol>`;
    css = `.ttl{font-size:${px(6)};color:${accent};font-weight:800;margin-bottom:${px(4)}}
      .lst{list-style:none;padding:0;margin:0;display:grid;gap:${px(2.6)}}
      .lst li{font-size:${px(portrait ? 6.4 : 5)};font-weight:700;display:flex;align-items:center;gap:${px(3)};opacity:0;transform:translateX(-12%);animation:slide .45s cubic-bezier(.2,.8,.2,1) forwards;background:rgba(255,255,255,.06);padding:${px(2.2)} ${px(3)};border-radius:${px(2)}}
      .lst b{background:${accent};color:${bg};min-width:${px(8)};height:${px(8)};border-radius:50%;display:grid;place-items:center;font-size:.8em}`;
  } else if (layout === 'compare') {
    body = `${d.title ? `<div class="ttl">${esc(d.title)}</div>` : ''}<div class="cmp"><div class="card l"><span>${esc(d.left.label)}</span><b>${esc(d.left.value)}</b></div><div class="vs">VS</div><div class="card r"><span>${esc(d.right.label)}</span><b>${esc(d.right.value)}</b></div></div>`;
    css = `.ttl{font-size:${px(6)};color:${accent};font-weight:800;text-align:center;margin-bottom:${px(5)}}
      .cmp{display:flex;${portrait ? 'flex-direction:column;' : ''}align-items:center;justify-content:center;gap:${px(4)}}
      .card{background:rgba(255,255,255,.07);border:${px(.5)} solid rgba(255,255,255,.18);border-radius:${px(3)};padding:${px(5)} ${px(6)};min-width:${px(portrait ? 70 : 34)};text-align:center;opacity:0}
      .card span{display:block;font-size:${px(5)};opacity:.8}.card b{display:block;font-size:${px(portrait ? 12 : 10)};margin-top:${px(1.5)}}
      .card.l{animation:fromL .5s cubic-bezier(.2,.8,.2,1) .15s forwards}.card.r{animation:fromR .5s cubic-bezier(.2,.8,.2,1) ${(durationSec * 0.35).toFixed(2)}s forwards}
      .card.r b{color:${accent}}
      .vs{font-size:${px(7)};font-weight:900;color:${accent};opacity:0;animation:pop .4s ${(durationSec * 0.25).toFixed(2)}s forwards}`;
  } else if (layout === 'bar') {
    const max = Math.max(...d.items.map(x => x.value)) || 1;
    const at = spread(d.items.length, durationSec, 0.1, 0.55);
    body = `${d.title ? `<div class="ttl">${esc(d.title)}</div>` : ''}<div class="bars">${d.items.map((x, i) => `<div class="row"><span>${esc(x.label)}</span><div class="track"><i style="--w:${(x.value / max * 100).toFixed(1)}%;animation-delay:${at[i]}s"></i></div><b style="animation-delay:${(at[i] + 0.5).toFixed(2)}s">${esc(x.value.toLocaleString('ko-KR'))}${esc(d.unit)}</b></div>`).join('')}</div>`;
    css = `.ttl{font-size:${px(6)};color:${accent};font-weight:800;margin-bottom:${px(5)}}
      .bars{display:grid;gap:${px(3.4)}}
      .row{display:grid;grid-template-columns:${px(portrait ? 22 : 18)} 1fr ${px(portrait ? 20 : 16)};align-items:center;gap:${px(2.5)};font-size:${px(portrait ? 5 : 4)};font-weight:700}
      .track{height:${px(portrait ? 6 : 5)};background:rgba(255,255,255,.08);border-radius:${px(1.5)};overflow:hidden}
      .track i{display:block;height:100%;width:0;background:${accent};border-radius:inherit;animation:grow .8s cubic-bezier(.2,.8,.2,1) forwards}
      .row b{opacity:0;animation:fade .4s forwards;text-align:right}
      @keyframes grow{to{width:var(--w)}}`;
  } else if (layout === 'rank') {
    body = `<div class="rk">${esc(d.rank)}<small>위</small></div><div class="nm">${esc(d.name)}</div>${d.note ? `<div class="nt">${esc(d.note)}</div>` : ''}`;
    css = `.rk{font-size:${px(portrait ? 46 : 34)};font-weight:900;color:${accent};text-align:center;line-height:1;opacity:0;animation:slam .5s cubic-bezier(.2,.8,.2,1.2) .1s forwards}
      .rk small{font-size:.32em;color:${fg}}
      .nm{font-size:${px(portrait ? 9 : 7)};font-weight:800;text-align:center;margin-top:${px(3)};opacity:0;animation:rise .5s .55s forwards}
      .nt{font-size:${px(4.6)};text-align:center;opacity:0;margin-top:${px(2)};animation:fade .5s 1s forwards}
      @keyframes slam{from{opacity:0;transform:scale(2.2)}to{opacity:1;transform:scale(1)}}`;
  } else if (layout === 'quote') {
    body = `<blockquote class="qt"><span class="mark">“</span><span class="hl">${esc(d.text)}</span></blockquote>${d.by ? `<div class="by">— ${esc(d.by)}</div>` : ''}`;
    css = `.qt{margin:0;font-size:${px(portrait ? 8 : 6.4)};font-weight:800;line-height:1.45;text-align:center;opacity:0;animation:fade .5s .1s forwards}
      .mark{display:block;font-size:2.4em;line-height:.6;color:${accent}}
      .hl{background:linear-gradient(${accent}55,${accent}55) no-repeat 0 85%/0% 40%;animation:sweep ${Math.min(1.8, durationSec * 0.5).toFixed(2)}s ease .5s forwards}
      .by{text-align:center;font-size:${px(4.4)};opacity:0;margin-top:${px(3)};animation:fade .5s ${(durationSec * 0.5).toFixed(2)}s forwards}
      @keyframes sweep{to{background-size:100% 40%}}`;
  } else if (layout === 'timeline') {
    const at = spread(d.items.length, durationSec, 0.15, 0.7);
    body = `<div class="tl"><div class="line"></div>${d.items.map((x, i) => `<div class="pt" style="animation-delay:${at[i]}s"><i></i><b>${esc(x.when)}</b><span>${esc(x.text)}</span></div>`).join('')}</div>`;
    css = `.tl{position:relative;display:grid;gap:${px(portrait ? 6 : 4)};padding-left:${px(8)}}
      .line{position:absolute;left:${px(2.6)};top:${px(1)};bottom:${px(1)};width:${px(.8)};background:${accent};transform-origin:top;transform:scaleY(0);animation:draw ${(durationSec * 0.75).toFixed(2)}s linear .1s forwards}
      .pt{position:relative;opacity:0;animation:slide .45s forwards}
      .pt i{position:absolute;left:${px(-7)};top:${px(1.2)};width:${px(4)};height:${px(4)};border-radius:50%;background:${accent}}
      .pt b{display:block;font-size:${px(4.6)};color:${accent}}.pt span{font-size:${px(portrait ? 6 : 4.8)};font-weight:700}
      @keyframes draw{to{transform:scaleY(1)}}`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;word-break:keep-all;overflow-wrap:anywhere}html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden}
    body{background:radial-gradient(120% 90% at 50% 30%, ${bg}, #000 140%);color:${fg};font-family:'Apple SD Gothic Neo','Pretendard',sans-serif;-webkit-font-smoothing:antialiased}
    .stage{position:absolute;left:${Math.round(width * 0.08)}px;right:${Math.round(width * 0.08)}px;top:${Math.round(area.top)}px;bottom:${Math.round(area.bottom)}px;display:flex;flex-direction:column;justify-content:center}
    .bgbar{position:absolute;left:0;top:0;height:${px(1)};background:${accent};width:0;animation:prog ${durationSec}s linear forwards}
    @keyframes rise{to{opacity:1;transform:none}}@keyframes fade{to{opacity:1}}@keyframes slide{to{opacity:1;transform:none}}
    @keyframes pop{0%{opacity:0;transform:scale(.6)}100%{opacity:1;transform:scale(1)}}
    @keyframes fromL{from{opacity:0;transform:translateX(-30%)}to{opacity:1;transform:none}}@keyframes fromR{from{opacity:0;transform:translateX(30%)}to{opacity:1;transform:none}}
    @keyframes prog{to{width:100%}}
    ${css}
  </style></head><body><div class="bgbar"></div><div class="stage">${body}</div></body></html>`;
}

let browserPromise = null, idleTimer = null;
async function browser() {
  clearTimeout(idleTimer);
  if (!browserPromise) {
    const { chromium } = await import('playwright-core');
    browserPromise = chromium.launch({ channel: process.env.YTS_CHROME_CHANNEL || 'chrome', headless: true }).catch(e => {
      browserPromise = null;
      throw new Error(`모션그래픽용 Chrome을 열지 못했습니다: ${e.message.split('\n')[0]}`);
    });
  }
  return browserPromise;
}
function releaseLater() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => { const b = browserPromise; browserPromise = null; (await b?.catch(() => null))?.close(); }, 60_000);
  idleTimer.unref?.();
}
export async function closeMotionBrowser() {
  clearTimeout(idleTimer);
  const b = browserPromise; browserPromise = null;
  await (await b?.catch(() => null))?.close();
}

/** 모션그래픽 한 샷을 frames 길이의 MP4로 찍는다. posterPng에는 70% 시점 화면을 남긴다. */
export async function renderMotion(motion, { width, height, palette, frames, fps = 30, outMp4, posterPng }) {
  const durationSec = frames / fps;
  const page = await (await browser()).newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  try {
    await page.setContent(motionHtml(motion, { width, height, palette, durationSec }), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => document.getAnimations().forEach(a => a.pause()));
    const ff = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
      '-frames:v', String(frames), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(fps), outMp4], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    ff.stderr.on('data', d => { err += d; });
    const done = new Promise((resolve, reject) => { ff.on('error', reject); ff.on('close', code => (code === 0 ? resolve() : reject(new Error(`모션 인코딩 실패: ${err.slice(-300)}`)))); });
    const posterAt = Math.floor(frames * 0.7);
    for (let f = 0; f < frames; f++) {
      await page.evaluate(ms => document.getAnimations().forEach(a => { a.currentTime = ms; }), f * 1000 / fps);
      const jpg = await page.screenshot({ type: 'jpeg', quality: 88 });
      if (f === posterAt && posterPng) await page.screenshot({ type: 'png', path: posterPng });
      if (!ff.stdin.write(jpg)) await new Promise(r => ff.stdin.once('drain', r));
    }
    ff.stdin.end();
    await done;
  } finally {
    await page.close().catch(() => {});
    releaseLater();
  }
}
