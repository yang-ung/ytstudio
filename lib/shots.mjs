import { FPS } from './voice.mjs';

/** 장면을 실제로 화면에 나갈 샷 목록으로 바꾼다(프레임 수 포함). */
export function plannedShots(scene) {
  const frames = Math.round(scene.voice.durationSec * FPS);
  const used = (scene.shots || []).filter(sh => sh.frames > 0 && sh.visual?.assetPath);
  if (used.length && used.reduce((a, sh) => a + sh.frames, 0) === frames) return used.map(sh => ({ id: sh.id, frames: sh.frames, assetPath: sh.visual.assetPath, kind: sh.visual.kind, text: sh.text }));
  const asset = scene.visual?.assetPath || scene.shots?.find(sh => sh.visual?.assetPath)?.visual.assetPath;
  return asset ? [{ id: scene.id, frames, assetPath: asset, kind: scene.visual?.kind || 'image', text: '' }] : [];
}

