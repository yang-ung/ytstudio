// 다큐풍 합성 렌더러: 장면마다 HTML 한 장(사진·지도 + 카메라 + 연출 블록 + 자막 + 질감)을 만들고
// Chrome에서 프레임마다 시간을 맞춰 찍는다. 소리는 나레이션 + 블록이 정한 효과음 + 배경음을 섞는다.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { FFMPEG, dataDir } from './paths.mjs';
import { ffmpeg } from './proc.mjs';
import { FORMATS } from './templates.mjs';
import { FPS } from './voice.mjs';
import { mapSvg } from './mapsvg.mjs';
import { blockCss, cameraKeyframes, esc, overlayHtml } from './blocks.mjs';
import { mixAudio } from './sfx.mjs';
import { musicFor } from './render.mjs';

const even = n => Math.max(2, Math.round(n / 2) * 2);
const fileUrl = p => 'file://' + encodeURI(p).replace(/#/g, '%23').replace(/\?/g, '%3F');
const s2 = n => n.toFixed(2);

const norm = s => String(s).replace(/[\s.,!?…~'"“”‘’·:;()\-]/g, '');

/** 낱말이 들리는 대략의 시각(장면 기준 초). 자막 조각의 실제 시간 안에서 글자 위치로 찾는다. */
export function wordTime(scene, word) {
  if (!word || !scene.voice) return null;
  const full = norm(scene.narration), w = norm(word);
  const idx = w ? full.indexOf(w) : -1;
  if (idx < 0) return null;
  let acc = 0;
  for (const c of scene.voice.cues || []) {
    const n = norm(c.text).length;
    if (idx < acc + n) return +(c.start + (c.end - c.start) * (idx - acc) / Math.max(1, n)).toFixed(2);
    acc += n;
  }
  return +(scene.voice.durationSec * idx / Math.max(1, full.length)).toFixed(2);
}

async function grainFile() {
  const dir = join(dataDir(), 'sfx');
  mkdirSync(dir, { recursive: true });
  const f = join(dir, 'grain.png');
  if (!existsSync(f)) await ffmpeg(['-f', 'lavfi', '-i', 'color=c=gray:s=256x256', '-vf', 'noise=alls=80:allf=u', '-frames:v', '1', f]);
  return f;
}

const CUT_CAMERAS = ['push-in', 'pan-left', 'pull-out', 'pan-right', 'tilt-up']; // 드러내기(reveal-*)는 첫 컷에서만
const CROPS = ['50% 50%', '35% 40%', '65% 60%', '50% 30%'];

const dust = Array.from({ length: 40 }, (_, i) => {
  const r = n => ((Math.sin(i * 12.9898 + n * 78.233) * 43758.5453) % 1 + 1) % 1;
  return `<i style="left:${(r(1) * 100).toFixed(1)}%;top:${(r(2) * 100).toFixed(1)}%;width:${(2 + r(3) * 7).toFixed(1)}px;height:${(2 + r(3) * 7).toFixed(1)}px;opacity:${(0.25 + r(4) * 0.6).toFixed(2)};animation-duration:${(6 + r(5) * 8).toFixed(1)}s;animation-delay:-${(r(6) * 8).toFixed(1)}s"></i>`;
}).join('');

/** 장면 하나의 HTML과 효과음(장면 기준 시각)을 만든다. */
/** 상단 고정 제목: 영상 내내 같은 자리에 둔다. 첫 장면에서만 내려오며 등장한다. */
/**
 * 가리키기: 사진 속 대상(0~1 비율 사각형)을 배경 요소 안의 픽셀 위치로 바꿔 동그라미와 라벨을 그린다.
 * 배경 요소 안에 넣으므로 카메라가 움직여도 사진과 함께 움직인다.
 */
/**
 * 가리키는 샷의 배경 배치: 사진을 화면을 덮는 크기의 1.3배로 키워 여유를 만들고,
 * 대상이 화면 위쪽(약 40% 높이)에 오도록 구도를 정한다(아래 자막과 겹치지 않게).
 */
export function pointGeom(sh, { W, H }, crop) {
  const box = sh.overlay?.type === 'point' && sh.overlay.box;
  if (!box || !sh.photo?.w || !sh.photo?.h) return null;
  const bw = W * 1.16, bh = H * 1.16; // .bg는 화면보다 8%씩 크다(inset:-8%)
  const k = Math.max(bw / sh.photo.w, bh / sh.photo.h) * 1.3;
  const rw = sh.photo.w * k, rh = sh.photo.h * k;
  const fit = (center, want, size, room) => Math.max(0, Math.min(1, (want - center * size) / (room - size)));
  const px = fit((box.x0 + box.x1) / 2, bw / 2, rw, bw);
  const py = fit((box.y0 + box.y1) / 2, H * 0.08 + H * 0.4, rh, bh);
  return { rw, rh, bw, bh, crop: `${(px * 100).toFixed(1)}% ${(py * 100).toFixed(1)}%`, ox: (bw - rw) * px, oy: (bh - rh) * py };
}

/** 동그라미가 상단 고정 제목·꼬리표 영역(화면 위 topSafe px)에 들어가는지. 들어가면 가리키지 않는다. */
export function pointHidden(sh, { W, H, topSafe }) {
  const g = pointGeom(sh, { W, H }, '50% 50%');
  if (!g) return false;
  return g.oy + sh.overlay.box.y0 * g.rh - H * 0.08 < topSafe;
}

export function pointHtml(sh, { W, H, t0, accent, topSafe = 0 }) {
  const g = pointGeom(sh, { W, H }, '50% 50%');
  if (!g) return '';
  const box = sh.overlay.box, pad = 26;
  const x = g.ox + box.x0 * g.rw - pad, y = g.oy + box.y0 * g.rh - pad, w = (box.x1 - box.x0) * g.rw + pad * 2, h = (box.y1 - box.y0) * g.rh + pad * 2;
  // 라벨은 위에 두되, 위에 두면 상단 제목 영역(화면 기준)에 걸리면 아래로
  const labelAbove = y - 90 - H * 0.08 > topSafe;
  return `<svg class="ptr" style="left:${x.toFixed(0)}px;top:${y.toFixed(0)}px;--t:${t0.toFixed(2)}s" width="${w.toFixed(0)}" height="${h.toFixed(0)}" viewBox="0 0 ${w.toFixed(0)} ${h.toFixed(0)}">` +
    `<ellipse cx="${(w / 2).toFixed(0)}" cy="${(h / 2).toFixed(0)}" rx="${(w / 2 - 6).toFixed(0)}" ry="${(h / 2 - 6).toFixed(0)}" pathLength="100" fill="none" stroke="${accent}" stroke-width="10" stroke-linecap="round"/></svg>` +
    `<div class="ptrlabel" style="left:${(x + w / 2).toFixed(0)}px;top:${(labelAbove ? y - 20 : y + h + 20).toFixed(0)}px;--t:${(t0 + 0.35).toFixed(2)}s;transform:translate(-50%,${labelAbove ? '-100%' : '0'})">${esc(sh.overlay.label)}</div>`;
}

export function pinnedHtml(pinned, { first, portrait, accent }) {
  if (!pinned?.lines?.length) return '';
  const size = portrait ? 74 : 46;
  const line = l => {
    let t = esc(l);
    if (pinned.highlight && l.includes(pinned.highlight)) t = t.replace(esc(pinned.highlight), `<em style="color:${accent};font-style:normal">${esc(pinned.highlight)}</em>`);
    return `<div>${t}</div>`;
  };
  return `<div class="pinned" style="position:absolute;left:${portrait ? 40 : 60}px;right:${portrait ? 40 : 60}px;top:${portrait ? 70 : 36}px;text-align:center;` +
    `font-size:${size}px;font-weight:900;line-height:1.22;letter-spacing:-.01em;padding:${portrait ? '18px 20px 20px' : '10px 16px'};border-radius:24px;background:rgba(0,0,0,.62);` +
    `-webkit-text-stroke:${portrait ? 3 : 2}px #000;paint-order:stroke fill;${first ? 'opacity:0;animation:pindrop .45s cubic-bezier(.2,.8,.2,1.1) .05s forwards' : ''}">${pinned.lines.map(line).join('')}</div>`;
}

export function sceneHtml(scene, sceneIndex, ctx) {
  const { W, H, t, offset, total, grain, pinned } = ctx;
  const portrait = H > W;
  const shift = pinned ? (portrait ? 150 : 70) : 0;
  const TOP_SAFE = (pinned ? (portrait ? 330 : 150) : 0) + (portrait ? 60 : 30); // 상단 제목·꼬리표 아래부터 쓴다
  const accent = t.palette?.accent || '#ffd666';
  const dur = scene.voice.durationSec;
  const sfx = [];
  const shots = (scene.shots || []).filter(sh => sh.frames > 0);
  const html = [], css = [];
  shots.forEach((sh, k) => {
    const start = sh.startSec || 0, end = k === shots.length - 1 ? 9999 : start + sh.durationSec;
    const shotEnd = Math.min(dur, start + sh.durationSec);
    const name = `cam${k}`;
    let bg = '';
    if (sh.block === 'map' && sh.map) {
      const m = mapSvg({ lat: sh.map.lat, lon: sh.map.lon, width: W, height: H, palette: { accent: '#c0392b' }, refs: sh.map.refs || [], topSafe: pinned ? (portrait ? 330 : 150) : 0, card: sh.map.label ? { w: W * 0.82, h: sh.map.sub ? 150 : 100 } : null });
      const pinT = Math.max(start + 0.5, Math.min(shotEnd - 0.4, wordTime(scene, sh.at) ?? start + 0.7));
      sfx.push(['thud', pinT + 0.45]);
      css.push(`@keyframes zoom${k}{from{transform:scale(1)}to{transform:scale(${m.zoom})}}`);
      bg = `<div class="mapwrap" style="transform-origin:${m.pin.x}px ${m.pin.y}px;animation:zoom${k} 1.9s cubic-bezier(.6,0,.2,1) ${s2(start + 0.1)}s forwards">${m.svg}</div>
        <div class="paper"></div>
        <div class="pin" style="left:${m.pin.x}px;top:${m.pin.y}px"><div class="ring" style="--t:${s2(pinT + 0.45)}s"></div>
          <svg class="p" style="--t:${s2(pinT)}s" viewBox="0 0 68 96"><path d="M34 0C15 0 0 15 0 34c0 25 34 62 34 62s34-37 34-62C68 15 53 0 34 0z" fill="#ff4d4f"/><circle cx="34" cy="34" r="13" fill="#fff"/></svg></div>
        ${sh.map.label ? `<div class="mcard" style="top:${m.pin.y + 40}px;--t:${s2(pinT + 0.35)}s"><b>${esc(sh.map.label)}</b>${sh.map.sub ? `<span>${esc(sh.map.sub)}</span>` : ''}</div>` : ''}`;
    } else if (sh.photo?.source === 'screen' && sh.photo.path) {
      // 공식 사이트 화면: 글자 많은 화면을 꽉 채우면 자막·연출이 묻힌다 → 흐린 어두운 배경 위에 휴대폰 화면 카드로 띄우고 천천히 스크롤한다
      const len = Math.max(0.5, shotEnd - start);
      const top = TOP_SAFE + (portrait ? 10 : 0), ph = Math.round((portrait ? 1100 : 760) - top);
      css.push(`@keyframes ${name}_scroll{from{background-position:50% 0%}to{background-position:50% 22%}}`);
      bg = `<div class="cam" style="animation:hide .01s linear 9999s"><div class="bg" style="background-image:url('${fileUrl(sh.photo.path)}');filter:blur(30px) brightness(.32) saturate(.7);transform:scale(1.2)"></div></div>` +
        `<div class="phone" style="top:${top}px;height:${ph}px"><div class="scr" style="background-image:url('${fileUrl(sh.photo.path)}');animation:${name}_scroll ${s2(len)}s ease-in-out ${s2(start)}s both"></div></div>`;
    } else {
      if (sh.overlay?.type === 'point' && sh.overlay.box && pointHidden(sh, { W, H, topSafe: TOP_SAFE })) sh.overlay = { type: 'title', text: sh.overlay.label, sub: '', from: 'point' };
      const pointT0 = sh.overlay?.type === 'point' ? Math.max(start + 0.15, Math.min(shotEnd - 1.4, wordTime(scene, sh.at) ?? start + 0.3)) : 0;
      if (pointT0) sfx.push(['pop', pointT0]);
      // 긴 사진 샷은 같은 사진 안에서 구도·카메라를 바꾼 컷으로 나눈다(숏폼 약 3초, 롱폼 약 6초마다)
      const img = sh.photo?.path ? `background-image:url('${fileUrl(sh.photo.path)}');` : '';
      // 너무 어두운 사진은 밝게(평균 밝기 255 중 90쯤으로 끌어올림, 최대 2배)
      const luma = sh.photo?.luma;
      const lift = luma && luma < 75 ? `filter:saturate(1.08) contrast(1.06) brightness(${Math.min(2, Math.max(1, 0.95 * Math.sqrt(90 / luma))).toFixed(2)});` : '';
      const len = Math.max(0.5, shotEnd - start);
      // 호흡: fast는 사진을 3.2초마다 구도 바꿈, calm은 4.8초. 영상 샷은 calm이면 자르지 않는다(영상 자체가 움직이므로)
      const calm = ctx.pace === 'calm';
      const n = sh.clip?.path ? (calm ? 1 : Math.max(1, Math.ceil(len / 5.5 - 0.15))) : Math.max(1, Math.ceil(len / (portrait ? (calm ? 4.8 : 3.2) : (calm ? 8 : 6)) - 0.15));
      const cutLen = len / n;
      const cams = [sh.camera, ...CUT_CAMERAS.filter(c => c !== sh.camera)];
      const cropShift = sh.photo?.reused ? 2 : 0; // 이어 쓴 사진은 다른 부분을 보여 준다
      bg = Array.from({ length: n }, (_, c) => {
        const cs = start + c * cutLen, ce = c === n - 1 ? 9999 : cs + cutLen;
        css.push(cameraKeyframes(`${name}_${c}`, cams[c % cams.length]));
        const geom = pointGeom(sh, { W, H }, '50% 50%');
        const crop = geom ? geom.crop : CROPS[(c + cropShift) % CROPS.length]; // 가리키는 샷은 컷이 바뀌어도 같은 구도(동그라미 위치 유지)
        const callout = t.textOverlays === false ? '' : pointHtml(sh, { W, H, t0: pointT0, accent, topSafe: TOP_SAFE }); // 글자 연출을 끈 템플릿은 가리키기도 뺀다
        const size = geom ? `background-size:${geom.rw.toFixed(0)}px ${geom.rh.toFixed(0)}px;` : '';
        const reveal = c === 0 && /^reveal/.test(sh.camera) ? ` reveal ${sh.camera}` : '';
        // 드러내기: 아직 안 드러난 부분에도 같은 사진을 어둡고 흐리게 깔아 검은 화면이 되지 않게 한다
        const under = reveal ? `<div class="cam" style="animation:hide .01s linear ${s2(ce)}s forwards"><div class="bg" style="${img}${size}background-position:${crop};filter:brightness(.38) blur(6px) saturate(.8)"></div></div>` : '';
        // 영상 샷: 첫 컷에 영상(프레임마다 시각을 맞춰 찍는다), 이후 컷은 사진
        if (c === 0 && sh.clip?.path) {
          return `<div class="cam" style="animation:hide .01s linear ${s2(ce)}s forwards"><div class="bg vidbg" style="${lift}animation:${name}_${c} ${s2(Math.max(1, cutLen))}s linear ${s2(cs)}s both">` +
            `<video class="clip" data-start="${s2(cs)}" data-len="${s2(calm ? Math.min(cutLen, len) : 0)}" src="${fileUrl(sh.clip.path)}" muted playsinline preload="auto"></video>${callout}</div></div>`;
        }
        return under + `<div class="cam${reveal}" style="--rd:${s2(Math.max(1, cutLen * 0.85))}s;--rs:${s2(cs)}s;opacity:${c ? 0 : 1};${c ? `animation:punch .2s ease-out ${s2(cs)}s forwards, hide .01s linear ${s2(ce)}s forwards` : `animation:hide .01s linear ${s2(ce)}s forwards`}">` +
          `<div class="bg" style="${img}${lift}${size}background-position:${crop};animation:${name}_${c} ${s2(Math.max(1, cutLen))}s linear ${s2(cs)}s both">${callout}</div></div>`;
      }).join('') + (k === 0 && sceneIndex === 0 ? `<div class="dust">${dust}</div>` : '');
    }
    // 연출은 샷이 끝나기 최소 1.4초 전에는 뜨게 한다(늦게 뜨면 바로 사라져 흐릿하게만 보인다)
    const t0 = Math.max(start + 0.15, Math.min(shotEnd - 1.4, wordTime(scene, sh.at) ?? start + 0.3));
    if (sh.overlay?.type === 'point' && sh.overlay.box && pointHidden(sh, { W, H, topSafe: TOP_SAFE })) sh.overlay = { type: 'title', text: sh.overlay.label, sub: '', from: 'point' };
    const reveal = sh.overlay?.type === 'icons' && sh.overlay.revealAt ? wordTime(scene, sh.overlay.revealAt) : null;
    // 템플릿이 글자 연출을 끄면(textOverlays:false) 큰 숫자·비교·도장·가리키기·꼬리표 없이 자막만 둔다(인기 쇼츠처럼).
    const textOff = t.textOverlays === false;
    const ov = textOff ? { html: '', sfx: [] } : overlayHtml(sh.overlay, { t0, reveal: reveal && reveal > t0 ? reveal : null, end: shotEnd, width: W });
    sfx.push(...ov.sfx);
    const shake = ov.shake != null ? `animation:shake .35s linear ${s2(ov.shake + 0.28)}s` : '';
    const enter = k === 0 ? 'show 0.01s linear' : 'enter .22s ease-out';
    html.push(`<section class="shot" style="animation:${enter} ${s2(start)}s forwards, hide .01s linear ${s2(end)}s forwards">
      <div class="shakebox" style="${shake}">${bg}</div>
      ${sh.tag && t.textOverlays !== false ? `<div class="tag" style="--t:${s2(start + 0.2)}s">${esc(sh.tag)}</div>` : ''}
      ${sh.photo?.source === 'screen' && ov.html ? `<div style="position:absolute;inset:0;transform:translateY(${portrait ? 840 : 320}px)">${ov.html}</div>` : ov.html}</section>`); // 화면 카드 위가 아니라 그 아래에 띄운다
  });
  // 장면 첫 화면 전환: 첫 장면은 쿵, 이후는 번쩍·휘두르기를 번갈아
  if (sceneIndex === 0) sfx.push(['boom', 0.02]);
  else if (ctx.pace !== 'calm') sfx.push(['whoosh', 0]);
  // calm: 장면마다 번쩍임·휘두르기를 넣지 않고 다큐처럼 바로 넘긴다
  const transition = sceneIndex === 0 || ctx.pace === 'calm' ? '' : sceneIndex % 2 ? '<div class="flash"></div>' : '<div class="whip"></div>';
  const hl = (scene.highlight || []).filter(Boolean);
  const caps = (scene.voice.cues || []).map(c => {
    let txt = esc(c.text);
    for (const h of hl) txt = txt.replace(esc(h), `<em>${esc(h)}</em>`);
    return `<div class="cap" style="--a:${s2(c.start)}s;--b:${s2(c.end)}s"><span>${txt}</span></div>`;
  }).join('');
  const capTop = portrait ? 1150 : 820, capSize = portrait ? 88 : 66;
  const page = `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0;padding:0;word-break:keep-all}
html,body{width:${W}px;height:${H}px;overflow:hidden;background:#000;font-family:'Apple SD Gothic Neo',sans-serif;color:#fff}
.shot{position:absolute;inset:0;opacity:0;overflow:hidden}
@keyframes show{to{opacity:1}}@keyframes hide{to{opacity:0}}
.phone{position:absolute;left:9%;right:9%;border-radius:40px;overflow:hidden;border:8px solid #111;box-shadow:0 30px 80px rgba(0,0,0,.6);background:#fff}
.phone .scr{position:absolute;inset:0;background-size:100% auto;background-repeat:no-repeat}
@keyframes enter{from{opacity:0;transform:scale(1.06)}to{opacity:1;transform:none}}
@keyframes punch{from{opacity:1;transform:scale(1.07)}to{opacity:1;transform:none}}
.shakebox,.cam{position:absolute;inset:0}
.vidbg{background:#000}.vidbg video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.bg{position:absolute;inset:-8%;background:#222 center/cover;filter:saturate(1.08) contrast(1.04) brightness(.95)}
.dust{position:absolute;inset:0}.dust i{position:absolute;border-radius:50%;background:radial-gradient(#fff6d8,transparent 70%);animation:float linear infinite}
@keyframes float{from{transform:translate(0,40px)}to{transform:translate(60px,-260px)}}
.mapwrap{position:absolute;left:0;top:0;width:${W}px;height:${H}px}
.mapwrap .hl{animation:hl .6s ease 1.2s forwards}@keyframes hl{to{fill-opacity:.28;stroke-opacity:.9}}
.paper{position:absolute;inset:0;background:radial-gradient(ellipse at 50% 42%,transparent 35%,rgba(40,22,5,.7));pointer-events:none}
.pin{position:absolute;width:0;height:0}
.pin .p{position:absolute;left:-34px;top:-96px;width:68px;height:96px;opacity:0;transform:translateY(-220px);animation:drop .55s cubic-bezier(.3,1.4,.5,1) var(--t) forwards}
.pin .ring{position:absolute;left:-60px;top:-60px;width:120px;height:120px;border-radius:50%;border:6px solid #ff4d4f;opacity:0;animation:ring 1.1s ease-out var(--t) 2}
@keyframes drop{to{opacity:1;transform:none}}@keyframes ring{0%{opacity:.9;transform:scale(.3)}100%{opacity:0;transform:scale(2.2)}}
.mcard{position:absolute;left:50%;transform:translate(-50%,30px);opacity:0;background:rgba(20,14,6,.85);border:3px solid ${accent};border-radius:22px;padding:18px 30px;text-align:center;max-width:${Math.round(W * 0.82)}px;width:max-content;animation:cardin .5s cubic-bezier(.2,.8,.2,1) var(--t) forwards}
.mcard b{display:block;font-size:54px;color:${accent};line-height:1.2}.mcard span{display:block;font-size:34px;opacity:.9;line-height:1.3;margin-top:4px}
@keyframes cardin{to{opacity:1;transform:translate(-50%,0)}}
.tag{position:absolute;left:72px;top:${(portrait ? 250 : 90) + shift}px;font-size:40px;font-weight:700;letter-spacing:.03em;background:rgba(0,0,0,.5);border:2px solid ${accent}bb;padding:14px 26px;border-radius:999px;opacity:0;transform:translateX(-40px);animation:tagin .5s cubic-bezier(.2,.8,.2,1) var(--t) forwards}
@keyframes tagin{to{opacity:1;transform:none}}
@keyframes shake{20%{transform:translate(14px,-10px)}40%{transform:translate(-12px,8px)}60%{transform:translate(8px,6px)}80%{transform:translate(-5px,-4px)}}
${blockCss({ accent, portrait, shift })}
${css.join('\n')}
.flash{position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none;animation:flash .28s ease-out 0s forwards}@keyframes flash{0%{opacity:.85}100%{opacity:0}}
.whip{position:absolute;inset:0;pointer-events:none;opacity:0;background:linear-gradient(90deg,transparent,rgba(255,240,200,.55),transparent);animation:whip .3s ease-out 0s forwards}
@keyframes whip{0%{opacity:1;transform:translateX(-100%)}100%{opacity:0;transform:translateX(100%)}}
.grade{position:absolute;inset:0;pointer-events:none;background:linear-gradient(180deg,rgba(0,0,0,.4),transparent 20%,transparent 52%,rgba(0,0,0,.62) 80%)}
.vig{position:absolute;inset:0;pointer-events:none;box-shadow:inset 0 0 240px 40px rgba(0,0,0,.5)}
.grain{position:absolute;inset:-50%;pointer-events:none;background:url('${fileUrl(grain)}');opacity:.1;mix-blend-mode:overlay;animation:grain .5s steps(6) infinite}
@keyframes grain{0%{transform:translate(0,0)}20%{transform:translate(-8%,6%)}40%{transform:translate(5%,-9%)}60%{transform:translate(-4%,3%)}80%{transform:translate(9%,8%)}100%{transform:translate(0,0)}}
.bar{position:absolute;left:0;top:0;height:10px;background:${accent};width:${(offset / total * 100).toFixed(3)}%;animation:prog ${s2(dur)}s linear forwards}
@keyframes prog{to{width:${((offset + dur) / total * 100).toFixed(3)}%}}
.cap{position:absolute;left:60px;right:60px;top:${capTop}px;text-align:center;opacity:0;animation:capin .16s ease-out var(--a) forwards, hide .01s linear var(--b) forwards}
.cap span{font-size:${capSize}px;font-weight:900;line-height:1.25;-webkit-text-stroke:${portrait ? 12 : 10}px #000;paint-order:stroke fill;text-shadow:0 8px 24px rgba(0,0,0,.7)}
.cap em{font-style:normal;color:${accent}}
.ptr{position:absolute;overflow:visible;filter:drop-shadow(0 4px 12px rgba(0,0,0,.6))}
.ptr ellipse{stroke-dasharray:100;stroke-dashoffset:100;animation:draw .6s ease-out var(--t) forwards}
@keyframes draw{to{stroke-dashoffset:0}}
.ptrlabel{position:absolute;white-space:nowrap;font-size:52px;font-weight:900;color:#111;background:${accent};padding:8px 22px;border-radius:16px;opacity:0;animation:fadein .3s ease var(--t) forwards;box-shadow:0 8px 24px rgba(0,0,0,.5)}
.cam.reveal{-webkit-mask-size:100% 300%;mask-size:100% 300%;animation-name:hide,reveal!important}
.cam.reveal-down{-webkit-mask-image:linear-gradient(to bottom,#000 40%,transparent 60%);mask-image:linear-gradient(to bottom,#000 40%,transparent 60%);-webkit-mask-position:0 100%;mask-position:0 100%}
.cam.reveal-up{-webkit-mask-image:linear-gradient(to top,#000 40%,transparent 60%);mask-image:linear-gradient(to top,#000 40%,transparent 60%);-webkit-mask-position:0 0%;mask-position:0 0%}
.cam.reveal-down{animation:revealdown var(--rd) linear var(--rs) both!important}
.cam.reveal-up{animation:revealup var(--rd) linear var(--rs) both!important}
@keyframes revealdown{from{-webkit-mask-position:0 78%;mask-position:0 78%}to{-webkit-mask-position:0 0%;mask-position:0 0%}}
@keyframes revealup{from{-webkit-mask-position:0 22%;mask-position:0 22%}to{-webkit-mask-position:0 100%;mask-position:0 100%}}
@keyframes pindrop{from{opacity:0;transform:translateY(-40px)}to{opacity:1;transform:none}}
@keyframes capin{from{opacity:0;transform:translateY(24px) scale(.94)}to{opacity:1;transform:none}}
</style></head><body>
${html.join('\n')}
<div class="grade"></div><div class="vig"></div><div class="grain"></div><div class="bar"></div>
${pinnedHtml(pinned, { first: sceneIndex === 0, portrait, accent: t.palette?.pinnedAccent || '#ffd23f' })}
${transition}
${caps}
</body></html>`;
  return { page, sfx };
}

let chromePromise = null;
async function chrome() {
  if (!chromePromise) {
    // 동시에 불려도 브라우저는 하나만 띄운다(await 전에 약속을 먼저 잡는다)
    chromePromise = import('playwright-core').then(({ chromium }) => chromium.launch({ channel: process.env.YTS_CHROME_CHANNEL || 'chrome', headless: true })).catch(e => { chromePromise = null; throw new Error(`Chrome을 열지 못했습니다: ${e.message.split('\n')[0]}`); });
  }
  return chromePromise;
}
let idle = null;
export async function closeComposeBrowser() { clearTimeout(idle); const b = chromePromise; chromePromise = null; await (await b?.catch(() => null))?.close(); }
/** 렌더가 끝나고 1분 동안 쓰지 않으면 Chrome을 닫는다(서버가 계속 켜져 있어도 메모리를 돌려준다). */
function closeLater() { clearTimeout(idle); idle = setTimeout(() => closeComposeBrowser().catch(() => {}), 60_000); idle.unref?.(); }

/** 렌더용 Chrome을 빌려 페이지 하나로 작업한다(공식 사이트 화면 캡처 등). 끝나면 페이지를 닫고 Chrome은 1분 뒤 닫는다. */
export async function withChromePage(fn, { width = 430, height = 932, scale = 3 } = {}) {
  const b = await chrome();
  const ctx = await b.newContext({ viewport: { width, height }, deviceScaleFactor: scale, locale: 'ko-KR', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  try { return await fn(await ctx.newPage()); } finally { await ctx.close().catch(() => {}); closeLater(); }
}

async function shootScene(htmlFile, frames, out, { W, H, scale }) {
  const page = await (await chrome()).newPage({ viewport: { width: W, height: H }, deviceScaleFactor: scale });
  try {
    await page.goto(fileUrl(htmlFile));
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => Promise.all([...document.images].map(i => i.decode?.().catch(() => {}))));
    await page.waitForTimeout(150);
    await page.evaluate(() => document.getAnimations().forEach(a => a.pause()));
    const ow = even(W * scale), oh = even(H * scale);
    const ff = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
      '-frames:v', String(frames), '-vf', `scale=${ow}:${oh},setsar=1,format=yuv420p`, '-r', String(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', out], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    ff.stderr.on('data', d => { err += d; });
    const done = new Promise((res, rej) => { ff.on('error', rej); ff.on('close', c => (c === 0 ? res() : rej(new Error(`장면 인코딩 실패: ${err.slice(-300)}`)))); });
    const hasVideo = await page.evaluate(() => document.querySelectorAll('video.clip').length > 0);
    if (hasVideo) await page.evaluate(() => Promise.all([...document.querySelectorAll('video.clip')].map(v => (v.readyState >= 2 ? null : new Promise(r => { v.addEventListener('loadeddata', r, { once: true }); setTimeout(r, 15000); })))));
    for (let f = 0; f < frames; f++) {
      await page.evaluate(ms => document.getAnimations().forEach(a => { a.currentTime = ms; }), f * 1000 / FPS);
      if (hasVideo) await page.evaluate(t => Promise.all([...document.querySelectorAll('video.clip')].map(v => {
        // 영상 길이를 넘으면 마지막 프레임에서 멈춘다
        // calm: 영상이 샷보다 짧으면 느리게 틀어 샷을 채운다(최대 0.6배속까지)
        const len = Number(v.dataset.len) || 0, dur = v.duration || 1;
        const rate = len > dur ? Math.max(0.6, dur / len) : 1;
        const want = Math.max(0, Math.min(dur - 0.05, (t - Number(v.dataset.start)) * rate));
        if (Math.abs(v.currentTime - want) < 0.004) return null;
        return new Promise(r => { v.addEventListener('seeked', r, { once: true }); v.currentTime = want; setTimeout(r, 2000); });
      })), f / FPS);
      const jpg = await page.screenshot({ type: 'jpeg', quality: 88 });
      if (!ff.stdin.write(jpg)) await new Promise(r => ff.stdin.once('drain', r));
    }
    ff.stdin.end();
    await done;
  } finally { await page.close().catch(() => {}); }
}

export const isDocProject = project => (project.data.scenes || []).some(s => (s.shots || []).some(sh => sh.block));

export async function composeRender(project, t, dir, { scale = Number(process.env.YTS_RENDER_SCALE || 1), workers = Number(process.env.YTS_RENDER_WORKERS || 2), pace = process.env.YTS_PACE || '' } = {}) {
  const { width: W, height: H } = FORMATS[project.format];
  const scenes = project.data.scenes;
  for (const s of scenes) if (!s.voice?.audioPath) throw new Error(`${s.id} 음성이 없습니다. 음성 단계를 먼저 실행하세요.`);
  const total = scenes.reduce((a, s) => a + s.voice.durationSec, 0);
  const grain = await grainFile();
  const events = [];
  const jobs = [];
  let offset = 0;
  scenes.forEach((scene, i) => {
    const pinOn = (t.pinnedTitle?.[project.format] ?? project.format === 'short') && project.data.pinned?.lines?.length;
    const { page, sfx } = sceneHtml(scene, i, { W, H, t, offset, total, grain, pinned: pinOn ? project.data.pinned : null, pace: pace || t.pace || 'fast' });
    const htmlFile = join(dir, `${scene.id}.html`);
    writeFileSync(htmlFile, page);
    for (const [name, at] of sfx) events.push([name, offset + Math.max(0, at)]);
    jobs.push({ htmlFile, frames: Math.round(scene.voice.durationSec * FPS), out: join(dir, `${scene.id}.mp4`) });
    offset += scene.voice.durationSec;
  });
  // 장면을 몇 개씩 동시에 찍는다
  const queue = [...jobs];
  clearTimeout(idle);
  try {
    await Promise.all(Array.from({ length: Math.max(1, Math.min(workers, jobs.length)) }, async () => {
      while (queue.length) { const j = queue.shift(); await shootScene(j.htmlFile, j.frames, j.out, { W, H, scale }); }
    }));
  } finally { closeLater(); }
  writeFileSync(join(dir, 'clips.txt'), jobs.map(j => `file '${j.out.replace(/'/g, "'\\''")}'`).join('\n') + '\n');
  writeFileSync(join(dir, 'voices.txt'), scenes.map(s => `file '${s.voice.audioPath.replace(/'/g, "'\\''")}'`).join('\n') + '\n');
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', 'clips.txt', '-c', 'copy', 'video.mp4'], { cwd: dir });
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', 'voices.txt', '-c', 'copy', 'narration.wav'], { cwd: dir });
  const music = musicFor(t, project.id);
  await mixAudio({ narration: join(dir, 'narration.wav'), events, totalSec: total, mood: t.music?.mood, music, musicVolume: t.music?.volume, out: join(dir, 'audio.wav'), dir });
  await ffmpeg(['-i', 'video.mp4', '-i', 'audio.wav', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', 'final.mp4'], { cwd: dir });
  const { cutStats } = await import('./sheet.mjs');
  return { path: join(dir, 'final.mp4'), width: even(W * scale), height: even(H * scale), music: Boolean(music), musicFile: music || null, durationSec: total, style: 'doc', sfx: events.length, pace: pace || t.pace || 'fast', cuts: await cutStats(join(dir, 'final.mp4')).catch(() => null) };
}
