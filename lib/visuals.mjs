import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { FORMATS, visualFor } from './templates.mjs';
import { textCard, imageProvider } from '../providers/image.mjs';
import { renderMotion } from './motion.mjs';
import { resolvePhoto } from './photos.mjs';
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

export async function visualsAll(project, t, dir) {
  const used = new Set(); // 한 영상 안에서 같은 사진을 두 번 쓰지 않는다
  for (const scene of project.data.scenes) {
    const upload = await visualScene(scene, t, project.format, dir, { force: true, used });
    if (!(scene.shots || []).some(sh => sh.block)) scene.visual = upload;
  }
}
