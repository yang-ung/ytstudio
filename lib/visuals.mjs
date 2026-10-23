import { dataDir } from './paths.mjs';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { FORMATS, visualFor } from './templates.mjs';
import { textCard, imageProvider } from '../providers/image.mjs';
import { renderMotion } from './motion.mjs';
import { lookFor, resolvePhoto } from './photos.mjs';
import { FPS } from './voice.mjs';

const even = n => Math.max(2, Math.round(n / 2) * 2);
const renderScale = () => Number(process.env.YTS_RENDER_SCALE || 1);

/** 샷 하나의 그림을 만든다. 실패하면 대체 그림으로 내려가고 이유를 남긴다. */
export async function visualShot(shot, scene, t, format, dir) {
  const { width, height } = FORMATS[format];
  const plan = visualFor(t, scene.role);
  const warnings = [];
  if (shot.kind === 'motion' && shot.layout && shot.frames > 0) {
    const out = join(dir, `${shot.id}-motion-${Date.now()}.mp4`);
    const poster = out.replace(/\.mp4$/, '.png');
    try {
      await renderMotion({ layout: shot.layout, data: shot.data }, { width: even(width * renderScale()), height: even(height * renderScale()), palette: t.palette, frames: shot.frames, fps: FPS, outMp4: out, posterPng: poster });
      return { kind: 'motion', assetPath: out, posterPath: poster, frames: shot.frames, warnings };
    } catch (e) { warnings.push(`모션그래픽 실패: ${e.message}`); }
  }
  const tryKinds = (shot.kind === 'card' || shot.kind === 'motion' ? ['text-card'] : [plan.kind, plan.fallback, 'text-card']).filter((k, i, a) => k && a.indexOf(k) === i);
  for (const kind of tryKinds) {
    if (kind === 'upload') { warnings.push('올린 그림이 없어 대체 그림을 씁니다.'); continue; }
    const out = join(dir, `${shot.id}-${kind}-${Date.now()}.png`);
    if (kind === 'ai-image') {
      const generate = imageProvider();
      if (!generate) { warnings.push('이미지 생성이 연결되지 않아 카드로 대체합니다.'); continue; }
      try {
        await generate(out, { prompt: [shot.prompt || scene.narration, shot.camera].filter(Boolean).join(', '), style: plan.style, width, height });
        return { kind, assetPath: out, warnings };
      } catch (e) { warnings.push(`이미지 생성 실패: ${e.message}`); continue; }
    }
    await textCard(out, { width, height, palette: t.palette });
    return { kind: 'text-card', assetPath: out, warnings };
  }
  throw new Error('배경을 만들지 못했습니다.');
}

/** 장면의 모든 샷 그림을 만든다. 직접 올린 그림(장면 단위로 잠김)은 그림 샷 전체에 쓴다. */
export async function visualScene(scene, t, format, dir, { force = false, used = new Set() } = {}) {
  const upload = scene.visual?.kind === 'upload' && scene.visual.assetPath && existsSync(scene.visual.assetPath) ? scene.visual : null;
  for (const shot of scene.shots || []) {
    if (shot.block) { // 다큐 스타일: 사진 샷만 이미지를 구한다(지도는 렌더할 때 그린다)
      if (shot.block !== 'photo' || shot.frames === 0) continue;
      if (!force && shot.photo?.path && existsSync(shot.photo.path)) { if (shot.photo.credit) used.add(shot.photo.credit.page); continue; }
      shot.photo = await resolvePhoto(shot, scene, t, format, dir, used);
      continue;
    }
    if (shot.frames === 0) continue;
    if (upload && shot.kind === 'image') { shot.visual = { kind: 'upload', assetPath: upload.assetPath, warnings: [] }; continue; }
    if (!force && shot.visual?.assetPath && existsSync(shot.visual.assetPath) && !(shot.visual.kind === 'motion' && shot.visual.frames !== shot.frames)) continue;
    shot.visual = await visualShot(shot, scene, t, format, dir);
  }
  return upload;
}

/** 주인공 기준 그림: 같은 인물이 샷마다 다른 얼굴로 나오지 않게, 먼저 한 장을 만들고 이후 샷의 참고 그림으로 쓴다. */
async function makeCastRef(project, t, dir) {
  if (Array.isArray(t.cast)) return makeCastRefs(project, t);
  const st = project.data.research?.story || (t.cast ? { protagonist: { role: t.cast.role, look: t.cast.look }, setting: { era: '' } } : null);
  const generate = imageProvider();
  if (!st?.protagonist?.look || !generate || !project.data.scenes.some(s => (s.shots || []).some(sh => sh.image?.cast))) return;
  if (project.data.castRef && existsSync(project.data.castRef)) return;
  const out = join(dir, `cast-${Date.now()}.png`);
  try {
    await generate(out, { prompt: `인물 기준 그림: ${st.protagonist.role}. ${st.protagonist.look}.${st.setting.era ? ` ${st.setting.era} 시대 고증.` : ''} 정면을 보는 상반신, 얼굴이 또렷한 밝은 빛, 단순한 배경.`, style: t.cast ? t.visual.default.style : '실사 인물 사진, 글자 없음', width: 1024, height: 1024 });
    project.data.castRef = out;
  } catch { /* 기준 그림이 없으면 글 묘사만으로 맞춘다 */ }
}

/** 연속극 캐릭터 기준 그림: 템플릿마다 한 번 만들어 data/cast/<템플릿>/에 두고 모든 화에서 다시 쓴다(화마다 얼굴이 바뀌지 않게). */
async function makeCastRefs(project, t) {
  const generate = imageProvider();
  const dir = join(dataDir(), 'cast', t.id);
  mkdirSync(dir, { recursive: true });
  project.data.castRefs = {};
  for (const c of t.cast) {
    const file = join(dir, `${c.key || c.name}.png`);
    if (!existsSync(file) && generate) {
      try { await generate(file, { prompt: `캐릭터 기준 그림: ${c.name}(${c.role}). ${c.look}. 정면을 보는 전신, 표정이 또렷한 밝은 빛, 단순한 밝은 배경, 이 캐릭터 혼자.`, style: t.visual.default.style, width: 1024, height: 1024 }); } catch { continue; }
    }
    if (existsSync(file)) project.data.castRefs[c.name] = file;
  }
}

export async function visualsAll(project, t, dir) {
  const used = new Set(); // 한 영상 안에서 같은 사진을 두 번 쓰지 않는다
  const scenes = project.data.scenes;
  if (!scenes.some(s => (s.shots || []).some(sh => sh.block))) {
    for (const scene of scenes) scene.visual = await visualScene(scene, t, project.format, dir, { force: true, used });
    return;
  }
  // 다큐 스타일: 사진 샷을 여러 장 동시에 만든다(AI 이미지가 한 장에 수십 초 걸린다)
  // reuse 샷(같은 과정을 이어 설명)은 바로 앞 사진 샷의 그림을 구도만 바꿔 다시 쓴다
  const reuseOf = new Map();
  for (const scene of scenes) {
    let prev = null;
    for (const sh of scene.shots || []) {
      if (sh.block !== 'photo' || sh.frames === 0) continue;
      if (sh.image?.reuse && prev) reuseOf.set(sh, prev); else prev = sh;
    }
  }
  await makeCastRef(project, t, dir);
  const jobs = scenes.flatMap(scene => (scene.shots || []).filter(sh => sh.block === 'photo' && sh.frames !== 0 && !reuseOf.has(sh)).map(shot => ({ scene, shot })));
  const queue = [...jobs];
  const workers = Math.max(1, Number(process.env.YTS_IMAGE_WORKERS || 3));
  await Promise.all(Array.from({ length: Math.min(workers, jobs.length) }, async () => {
    while (queue.length) {
      const { scene, shot } = queue.shift();
      shot.photo = await resolvePhoto(shot, scene, t, project.format, dir, used, lookFor(project, shot, t));
    }
  }));
  // 그림 검사: 영상화 전에 틀린 그림(말과 다름·얼굴 잘림·없는 인물 등)을 한 번 다시 그린다
  if (process.env.YTS_IMAGE_CHECK !== '0') {
    const { checkAndFixImages } = await import('./imagecheck.mjs');
    project.data.imageCheck = { ...(await checkAndFixImages(project, t, dir, used)), at: new Date().toISOString() };
  }
  for (const [shot, source] of reuseOf) shot.photo = { ...source.photo, reused: source.id };
  // 가리키기 연출: 사진 속 대상 위치를 찾는다. 못 찾으면 라벨만 제목처럼 띄운다.
  const { locateTarget } = await import('./locate.mjs');
  for (const scene of scenes) for (const shot of scene.shots || []) {
    if (shot.overlay?.type !== 'point' || !shot.photo?.path) continue;
    let box = null;
    try { box = await locateTarget(shot.photo.path, shot.overlay.target); } catch (e) { shot.photo.warnings = [...(shot.photo.warnings || []), `대상 찾기 실패: ${e.message}`]; }
    if (box) shot.overlay.box = box;
    else shot.overlay = { type: 'title', text: shot.overlay.label, sub: '', from: 'point' };
  }
}
