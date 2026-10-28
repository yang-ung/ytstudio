// 연출 블록: 샷 하나 = 배경(사진·지도) + 카메라 움직임 + 얹는 연출(카운트업·아이콘·도장…).
// 모델이 준 값을 안전하게 다듬고, 각 블록의 HTML·CSS와 효과음 시점을 만든다.
import { validLatLon } from './mapsvg.mjs';

export const BACKGROUNDS = { photo: '실사 사진(검색어·AI 묘사)', map: '지도 위 핀(위도·경도)' };
export const CAMERAS = ['push-in', 'pull-out', 'pan-left', 'pan-right', 'tilt-up', 'tilt-down', 'reveal-down', 'reveal-up'];
export const OVERLAYS = {
  none: '얹는 것 없음',
  count: '큰 숫자 {value:정수(0부터 올라감) 또는 text:"3.2~4.5"처럼 소수·범위, unit:단위 6자 이내, label:12자 이내}',
  icons: '이모지 아이콘 2~4개가 차례로 등장 {items:[{emoji,label,mystery?}], revealAt?:마지막 mystery가 공개되는 낱말}',
  stamp: '빨간 도장 쾅 {text:6자 이내, sub}',
  title: '큰 제목 글자 {text, sub}',
  compare: '두 가지 비교 카드 {left:{label,value}, right:{label,value}}',
  list: '항목이 하나씩 쌓임 {title, items:[최대 4개]}',
  rank: '순위 공개 {rank, name, note}',
  bars: '크기·높이·양 비교 막대(비율 정확) {unit, items:[{label, value:숫자}] 2~4개}',
  point: '사진 속 대상을 동그라미로 가리킴 {target:"사진 속에서 가리킬 것(눈에 보이는 구체적 부분)", label:"10자 이내 설명"}',
};

const str = (v, n) => String(v ?? '').trim().slice(0, n);
const arr = v => (Array.isArray(v) ? v : []);
// 화면 글자는 중간에서 자르면 틀린 정보가 된다("12월 31일" → "12월 3"): 너무 길면 자르지 않고 버린다
const fit = (v, n) => { const t = String(v ?? '').trim(); return t.length <= n ? t : ''; };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function normalizeOverlay(o) {
  const type = str(o?.type, 12);
  if (!OVERLAYS[type] || type === 'none') return null;
  if (type === 'count') {
    // 정수는 0부터 올라가는 카운트, 소수·범위(3.2~4.5 등)는 그대로 크게 띄운다
    const raw = String(o.text ?? o.value ?? '').replace(/,/g, '').trim();
    const unit = fit(o.unit, 6), label = fit(o.label, 18);
    if (/^-?\d{1,9}$/.test(raw) && !/^[.~\-\d]/.test(unit)) return { type, value: Number(raw), unit, label };
    const text = str(o.text || (String(o.value ?? '') + (/^[.~\-\d]/.test(unit) ? unit : '')), 10);
    return text ? { type, value: null, text, unit: /^[.~\-\d]/.test(unit) ? '' : unit, label } : null;
  }
  if (type === 'icons') {
    const items = arr(o.items).map(x => ({ emoji: str(x?.emoji, 8), label: fit(x?.label, 10), mystery: Boolean(x?.mystery) })).filter(x => x.emoji).slice(0, 4);
    return items.length >= 2 ? { type, items, revealAt: str(o.revealAt, 20) } : null;
  }
  if (type === 'stamp') return str(o.text, 8) ? { type, text: str(o.text, 8), sub: str(o.sub, 30) } : null;
  if (type === 'title') return fit(o.text, 24) ? { type, text: fit(o.text, 24), sub: fit(o.sub, 24) } : null;
  if (type === 'compare') { const c = o.left && o.right && { type, left: { label: fit(o.left.label, 12), value: fit(o.left.value, 14) }, right: { label: fit(o.right.label, 12), value: fit(o.right.value, 14) } }; return c && c.left.value && c.right.value ? c : null; }
  if (type === 'list') { const items = arr(o.items).map(x => fit(typeof x === 'string' ? x : x?.text, 22)).filter(x => x && !/https?:|www\./i.test(x)).slice(0, 4); return items.length >= 2 ? { type, title: fit(o.title, 20), items } : null; }
  if (type === 'rank') return str(o.rank, 4) && str(o.name, 20) ? { type, rank: str(o.rank, 4), name: str(o.name, 20), note: str(o.note, 30) } : null;
  if (type === 'point') return str(o.target, 60) && str(o.label, 14) ? { type, target: str(o.target, 60), label: str(o.label, 14) } : null;
  if (type === 'bars') {
    const items = arr(o.items).map(x => ({ label: str(x?.label, 10), value: Number(String(x?.value ?? '').replace(/[^0-9.\-]/g, '')) })).filter(x => x.label && Number.isFinite(x.value) && x.value > 0).slice(0, 4);
    return items.length >= 2 ? { type, unit: str(o.unit, 4), items } : null;
  }
  return null;
}

/** 모델이 준 샷을 다듬는다. at/revealAt은 나레이션에 실제로 있는 낱말만 남긴다. */
export function normalizeDocShot(raw, narration, id) {
  let block = BACKGROUNDS[raw?.block] ? raw.block : 'photo';
  const lat = Number(raw?.map?.lat), lon = Number(raw?.map?.lon);
  const refs = arr(raw?.map?.refs).map(r => ({ name: str(r?.name, 10), lat: Number(r?.lat), lon: Number(r?.lon) })).filter(r => r.name && validLatLon(r.lat, r.lon)).slice(0, 3);
  const map = block === 'map' && validLatLon(lat, lon) ? { lat: fixHemisphere(lat, lon, refs), lon, label: str(raw.map.label, 16), sub: str(raw.map.sub, 18), refs } : null;
  if (block === 'map' && !map) block = 'photo';
  let overlay = normalizeOverlay(raw?.overlay);
  // 지도 샷에는 연출을 얹지 않는다(지명 카드와 겹친다). 순위는 지명 카드에 합친다.
  if (map && overlay) {
    if (overlay.type === 'rank' && !map.label.startsWith(overlay.rank)) map.label = `${overlay.rank}위 · ${map.label}`.slice(0, 18);
    overlay = null;
  }
  const inText = w => (w && narration.includes(w) ? w : '');
  if (overlay?.type === 'icons') overlay.revealAt = inText(overlay.revealAt);
  return {
    id, block,
    image: { url: /^https:\/\//.test(String(raw?.image?.url || '')) ? str(raw.image.url, 300) : '', query: str(raw?.image?.query, 80), prompt: str(raw?.image?.prompt, 400), reuse: raw?.image?.reuse === true || raw?.image?.reuse === 'prev', cast: raw?.image?.cast === true || (Array.isArray(raw?.image?.cast) && raw.image.cast.length ? raw.image.cast.map(x => String(x).slice(0, 12)).slice(0, 4) : false) },
    camera: CAMERAS.includes(raw?.camera) ? raw.camera : 'push-in',
    motion: str(raw?.motion, 200), // 영상으로 만들 때의 움직임 묘사(영어)
    tag: /\d\s*[~\-–]\s*\d+\s*초|\d{1,2}:\d{2}|샷|초\s*$/.test(String(raw?.tag || '')) ? '' : str(raw?.tag, 20), // 시간 메모 같은 꼬리표는 버린다
    ...(map ? { map } : {}),
    overlay,
    at: inText(str(raw?.at, 20)),
  };
}

// 모델이 남반구 위도를 양수로 주는 실수(케르마데크 29.5 → -29.5)를 기준 지명으로 바로잡는다
const gap = (a, b) => Math.hypot(a.lat - b.lat, ((a.lon - b.lon + 540) % 360) - 180);
export function fixHemisphere(lat, lon, refs) {
  if (!refs.length || lat === 0) return lat;
  const near = p => Math.min(...refs.map(r => gap(p, r)));
  return near({ lat, lon }) > 20 && near({ lat: -lat, lon }) < 12 ? -lat : lat;
}

const CAMERA_KEYS = {
  'push-in': ['scale(1.04)', 'scale(1.22)'],
  'pull-out': ['scale(1.3) rotate(-2deg)', 'scale(1.04) rotate(0deg)'],
  'pan-left': ['scale(1.2) translateX(5%)', 'scale(1.2) translateX(-5%)'],
  'pan-right': ['scale(1.2) translateX(-5%)', 'scale(1.2) translateX(5%)'],
  'tilt-up': ['scale(1.2) translateY(5%)', 'scale(1.2) translateY(-5%)'],
  'tilt-down': ['scale(1.2) translateY(-5%)', 'scale(1.2) translateY(5%)'],
  'reveal-down': ['scale(1.06)', 'scale(1.12)'],
  'reveal-up': ['scale(1.06)', 'scale(1.12)'],
};
export const cameraKeyframes = (name, camera) => {
  const [a, b] = CAMERA_KEYS[camera] || CAMERA_KEYS['push-in'];
  return `@keyframes ${name}{from{transform:${a}}to{transform:${b}}}`;
};

/**
 * 얹는 연출 HTML. t0은 등장 시각(장면 기준 초), reveal은 미스터리 공개 시각.
 * 효과음 시점도 함께 돌려준다(장면 기준 초).
 */
/** 글자 수로 가로 폭을 어림해 화면을 넘지 않는 글자 크기를 정한다(숫자·영문 0.6em, 한글 1em). */
export function fitSize(text, width, max, lines = 1) {
  const em = [...String(text)].reduce((a, c) => a + (/[0-9A-Za-z.,~%\-+:/ ]/.test(c) ? 0.6 : 1), 0);
  return Math.max(48, Math.min(max, Math.floor((width - 140) * lines / Math.max(1, em))));
}

/** 금액을 읽는 대로: 295200원 → 29만 5,200원, 330만 원 → 330만 원 */
export function moneyText(value, unit) {
  if (/만\s*원$/.test(unit)) return `${value.toLocaleString('ko-KR')}만 원`;
  if (value < 10000) return `${value.toLocaleString('ko-KR')}원`;
  const man = Math.floor(value / 10000), rest = value % 10000;
  return `${man.toLocaleString('ko-KR')}만${rest ? ` ${rest.toLocaleString('ko-KR')}` : ''}원`;
}

export function overlayHtml(o, { t0, reveal, end, width = 1080 }) {
  const sfx = [];
  const s = n => n.toFixed(2);
  if (!o) return { html: '', sfx };
  if (o.type === 'count') {
    const shown = o.value === null ? o.text : String(Math.abs(o.value));
    const size = fitSize(`${o.value !== null && o.value < 0 ? '-' : ''}${shown}${o.unit}`, width, 230);
    const year = o.value !== null && /^년/.test(o.unit) && o.value >= 1000 && o.value <= 2100; // 서기 연도는 올라가며 세면 엉뚱한 해(1676년)가 지나간다(3천 년 같은 기간은 센다)
    const money = o.value !== null && /원$/.test(o.unit); // 금액은 세는 동안 엉뚱한 액수가 보이고 쉼표도 없다 → 읽기 쉬운 형태로 바로 띄운다
    const percent = /^(%|퍼센트)$/.test(o.unit); // 계산 설명에서 중간 비율은 다른 정답으로 보인다.
    const big = o.value !== null && (Math.abs(o.value) >= 10000 || /^(일|월|시|분|호|차)$/.test(o.unit)); // 큰 수는 쉼표가 필요하고, 날짜(31일)는 세면 "20일" 같은 엉뚱한 날이 지나간다 // 큰 수는 쉼표가 있어야 읽힌다(올라가는 숫자에는 쉼표를 못 넣는다)
    if (o.value === null || year || money || big || percent) { // 소수·범위·연도·금액·비율·큰 수는 세지 않고 쾅 띄운다
      sfx.push(['thud', t0 + 0.15]);
      const shownText = year ? String(o.value) : money ? moneyText(o.value, o.unit) : big ? o.value.toLocaleString('ko-KR') : percent && o.value !== null ? String(o.value) : o.text;
      return { sfx, html: `<div class="ov big" style="--t:${s(t0)}s;font-size:${fitSize(shownText + (money ? '' : o.unit), width, 230)}px">${esc(shownText)}${esc(money ? "" : o.unit)}${o.label ? `<small>${esc(o.label)}</small>` : ''}</div>` };
    }
    const ticks = Math.max(4, Math.min(9, Math.round((end - t0) * 4)));
    sfx.push(...Array.from({ length: ticks }, (_, i) => ['tick', t0 + i * 0.11]));
    const cd = Math.max(0.5, Math.min(1.3, (end - t0) * 0.45)); // 짧은 샷에서는 빨리 다 세고 숫자를 보여 준다
    return { sfx, html: `<div class="ov big count" style="--t:${s(t0)}s;--cd:${s(cd)}s;--target:${o.value};font-size:${size}px"><span class="v"></span>${esc(o.unit)}${o.label ? `<small>${esc(o.label)}</small>` : ''}</div>` };
  }
  if (o.type === 'icons') {
    const step = Math.min(0.45, Math.max(0.25, ((reveal ?? end) - t0) / (o.items.length + 1)));
    const items = o.items.map((it, i) => {
      const at = t0 + i * step;
      sfx.push(['pop', at]);
      const mystery = it.mystery && reveal;
      if (mystery) sfx.push(['ding', reveal]);
      return `<div class="ic" style="--t:${s(at)}s"><div class="c">${mystery ? `<span class="q" style="--r:${s(reveal - 0.2)}s">?</span><span class="rv" style="--r:${s(reveal)}s">${esc(it.emoji)}</span>` : esc(it.emoji)}</div>` +
        `<b class="nm">${mystery ? `<span class="q" style="--r:${s(reveal - 0.1)}s">???</span><span class="rv" style="--r:${s(reveal)}s">${esc(it.label)}</span>` : esc(it.label)}</b></div>`;
    }).join('');
    return { sfx, html: `<div class="ov icons">${items}</div>` };
  }
  if (o.type === 'stamp') {
    sfx.push(['thud', t0 + 0.28]);
    return { sfx, shake: t0, html: `<div class="ov stamp" style="--t:${s(t0)}s;font-size:${fitSize(o.text, 660 + 140, 140)}px">${esc(o.text)}</div>${o.sub ? `<div class="ov stampsub" style="--t:${s(t0 + 0.35)}s">${esc(o.sub)}</div>` : ''}` };
  }
  if (o.type === 'title') {
    sfx.push(['pop', t0]);
    return { sfx, html: `<div class="ov title" style="--t:${s(t0)}s"><b style="font-size:${fitSize(o.text, width, 110, 2)}px">${esc(o.text)}</b>${o.sub ? `<small>${esc(o.sub)}</small>` : ''}</div>` };
  }
  if (o.type === 'compare') {
    sfx.push(['pop', t0], ['pop', t0 + 0.6]);
    return { sfx, html: `<div class="ov compare"><div class="card" style="--t:${s(t0)}s"><span>${esc(o.left.label)}</span><b>${esc(o.left.value)}</b></div><i style="--t:${s(t0 + 0.35)}s">VS</i><div class="card r" style="--t:${s(t0 + 0.6)}s"><span>${esc(o.right.label)}</span><b>${esc(o.right.value)}</b></div></div>` };
  }
  if (o.type === 'list') {
    const step = Math.min(0.7, Math.max(0.3, (end - t0) * 0.7 / o.items.length));
    return {
      sfx: o.items.map((_, i) => ['pop', t0 + i * step]),
      html: `<div class="ov list">${o.title ? `<div class="lt">${esc(o.title)}</div>` : ''}${o.items.map((x, i) => `<div class="li" style="--t:${s(t0 + i * step)}s"><b>${i + 1}</b>${esc(x)}</div>`).join('')}</div>`,
    };
  }
  if (o.type === 'bars') {
    const max = Math.max(...o.items.map(x => x.value)), min = Math.min(...o.items.map(x => x.value));
    // 값이 비슷하면(최소/최대 > 0.8) 아래를 잘라 차이를 보이게 하고 물결 표시로 알린다
    const floor = min / max > 0.8 ? Math.max(0, min - (max - min) * 1.5) : 0;
    const pct = v => (12 + 88 * (v - floor) / Math.max(1e-9, max - floor)).toFixed(1);
    const step = Math.min(0.5, Math.max(0.25, (end - t0) * 0.5 / o.items.length));
    return {
      sfx: o.items.map((_, i) => ['pop', t0 + i * step]),
      // 높이는 직접 지정하고 아래에서 위로 늘린다(높이를 변수로 애니메이션하면 프레임 촬영에서 비율이 사라진다)
      html: `<div class="ov bars${floor ? ' cut' : ''}">${o.items.map((x, i) => `<div class="bar1" style="--t:${s(t0 + i * step)}s"><b>${esc(x.value.toLocaleString('ko-KR'))}${esc(o.unit)}</b><i style="height:${floor ? pct(x.value) : (x.value / max * 100).toFixed(1)}%"></i><span>${esc(x.label)}</span></div>`).join('')}</div>`,
    };
  }
  if (o.type === 'rank') {
    sfx.push(['thud', t0 + 0.2]);
    return { sfx, html: `<div class="ov rank" style="--t:${s(t0)}s"><b>${esc(o.rank)}<small>위</small></b><span>${esc(o.name)}</span>${o.note ? `<small>${esc(o.note)}</small>` : ''}</div>` };
  }
  return { html: '', sfx };
}

/** 모든 블록이 쓰는 CSS. 1080 기준 크기를 세로·가로 모두에 쓴다(가로는 높이 기준으로 줄임). */
export function blockCss({ accent = '#ffd666', portrait = true, shift = 0 }) {
  const top = (portrait ? 300 : 120) + shift; // 상단 고정 제목이 있으면 그만큼 내린다
  return `
.ov{position:absolute;left:0;right:0;opacity:0;animation:popin .45s cubic-bezier(.2,.8,.2,1.15) var(--t) forwards;text-align:center;text-shadow:0 8px 30px rgba(0,0,0,.75)}
@keyframes popin{from{opacity:0;transform:scale(1.5)}to{opacity:1;transform:none}}
.big{top:${top + 140}px;font-weight:900;line-height:1;color:${accent}}
.big small{display:block;font-size:64px;color:#fff;margin-top:14px;letter-spacing:.06em}
@property --n{syntax:'<integer>';inherits:false;initial-value:0}
.count{counter-reset:n var(--n);animation:popin .45s cubic-bezier(.2,.8,.2,1.15) var(--t) forwards, cnt var(--cd,1.3s) cubic-bezier(.1,.7,.2,1) var(--t) forwards}
.count .v::before{content:counter(n)}
@keyframes cnt{to{--n:var(--target)}}
.icons{top:${top}px;display:flex;justify-content:center;gap:40px;opacity:1;animation:none}
.ic{width:240px;opacity:0;transform:scale(.3);animation:pop .45s cubic-bezier(.2,.8,.2,1.4) var(--t) forwards}
.ic .c{width:200px;height:200px;margin:0 auto;border-radius:50%;background:rgba(15,10,0,.6);border:6px solid ${accent};display:grid;place-items:center;font-size:112px;box-shadow:0 12px 40px rgba(0,0,0,.6)}
.ic .c span,.ic .nm span{grid-area:1/1}.ic .nm{display:grid;font-size:46px;margin-top:16px}
.ic .q{animation:fadeout .2s ease var(--r) forwards}.ic .c .q{color:${accent};font-weight:900}
.ic .rv{opacity:0;transform:rotateY(90deg);animation:flipin .4s ease var(--r) forwards}
@keyframes pop{to{opacity:1;transform:scale(1)}}@keyframes flipin{to{opacity:1;transform:none}}@keyframes fadeout{to{opacity:0}}
.stamp{top:${top + 130}px;left:50%;right:auto;margin-left:-330px;width:660px;font-size:140px;font-weight:900;color:#ff4d4f;white-space:nowrap;border:14px solid #ff4d4f;border-radius:30px;padding:8px 0 22px;background:rgba(0,0,0,.25);transform:rotate(-8deg) scale(2.4);animation:stamp .32s cubic-bezier(.5,0,.75,0) var(--t) forwards}
@keyframes stamp{to{opacity:1;transform:rotate(-8deg) scale(1)}}
.stampsub{top:${top + 520}px;font-size:54px;font-weight:800;animation:fadein .4s ease var(--t) forwards}
.title{top:${top + 60}px;padding:0 70px}.title b{display:block;font-size:110px;font-weight:900;line-height:1.15}.title small{display:block;font-size:54px;color:${accent};margin-top:18px}
.compare{top:${top + 40}px;display:flex;flex-direction:${portrait ? 'column' : 'row'};align-items:center;justify-content:center;gap:26px;opacity:1;animation:none}
.compare .card,.compare i{opacity:0;animation:popin .45s cubic-bezier(.2,.8,.2,1.15) var(--t) forwards}
.compare .card{min-width:520px;background:rgba(10,10,10,.6);border:4px solid rgba(255,255,255,.35);border-radius:28px;padding:26px 40px}
.compare .card span{display:block;font-size:46px;opacity:.85}.compare .card b{display:block;font-size:110px;font-weight:900}
.compare .card.r b{color:${accent}}.compare i{font-style:normal;font-size:70px;font-weight:900;color:${accent}}
.list{top:${top}px;left:90px;right:90px;text-align:left;opacity:1;animation:none}
.list .lt{font-size:56px;font-weight:900;color:${accent};margin-bottom:22px}
.list .li{display:flex;align-items:center;gap:26px;font-size:62px;font-weight:800;margin:16px 0;background:rgba(10,10,10,.55);border-radius:22px;padding:18px 26px;opacity:0;transform:translateX(-60px);animation:slidein .4s cubic-bezier(.2,.8,.2,1) var(--t) forwards}
.list .li b{min-width:84px;height:84px;border-radius:50%;background:${accent};color:#111;display:grid;place-items:center;font-size:48px}
@keyframes slidein{to{opacity:1;transform:none}}
.rank{top:${top + 60}px}.rank b{display:block;font-size:300px;font-weight:900;color:${accent};line-height:1}.rank b small{font-size:96px;color:#fff}
.rank span{display:block;font-size:96px;font-weight:900;margin-top:10px}.rank small{display:block;font-size:48px;margin-top:10px}
@keyframes fadein{to{opacity:1}}
.bars{top:${top}px;left:90px;right:90px;height:${portrait ? 560 : 300}px;display:flex;align-items:flex-end;justify-content:center;gap:40px;opacity:1;animation:none}
.bar1{flex:1;max-width:220px;height:100%;min-height:0;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:10px;opacity:0;animation:fadein .3s ease var(--t) forwards}
.bar1 i{display:block;width:100%;background:linear-gradient(${accent},${accent}aa);border-radius:16px 16px 4px 4px;box-shadow:0 10px 30px rgba(0,0,0,.5);transform:scaleY(0);transform-origin:50% 100%;animation:barup .7s cubic-bezier(.2,.8,.2,1) var(--t) forwards}
.bar1 b{font-size:${portrait ? 46 : 34}px;font-weight:900}.bar1 span{font-size:${portrait ? 40 : 30}px;font-weight:800}
@keyframes barup{to{transform:scaleY(1)}}
.bars.cut::after{content:'≈';position:absolute;left:0;right:0;bottom:${portrait ? 70 : 50}px;text-align:center;font-size:60px;font-weight:900;color:#fff;opacity:.85}`;
}
