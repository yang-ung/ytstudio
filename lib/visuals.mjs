import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { FORMATS, visualFor } from './templates.mjs';
import { textCard, imageProvider } from '../providers/image.mjs';

/** 장면 하나의 배경 그림을 정한다. 직접 올린 그림·잠근 그림은 건드리지 않는다. */
export async function visualScene(scene, t, format, dir, { force = false } = {}) {
  const { width, height } = FORMATS[format];
  const plan = visualFor(t, scene.role);
  const current = scene.visual;
  if (!force && current?.assetPath && existsSync(current.assetPath) && (current.locked || current.kind === 'upload')) return current;
  const warnings = [];
  const tryKinds = [plan.kind, plan.fallback, 'text-card'].filter((k, i, a) => k && a.indexOf(k) === i);
  for (const kind of tryKinds) {
    if (kind === 'upload') { warnings.push('올린 그림이 없어 대체 그림을 씁니다.'); continue; }
    const out = join(dir, `${scene.id}-${kind}-${Date.now()}.png`);
    if (kind === 'ai-image') {
      const generate = imageProvider();
      if (!generate) { warnings.push('이미지 생성이 연결되지 않아 카드로 대체합니다.'); continue; }
      try {
        await generate(out, { prompt: scene.visualPrompt || scene.narration, style: plan.style, width, height });
        return { kind, assetPath: out, prompt: scene.visualPrompt, warnings };
      } catch (e) { warnings.push(`이미지 생성 실패: ${e.message}`); continue; }
    }
    await textCard(out, { width, height, palette: t.palette });
    return { kind: 'text-card', assetPath: out, warnings };
  }
  throw new Error('배경을 만들지 못했습니다.');
}

export async function visualsAll(project, t, dir) {
  for (const scene of project.data.scenes) scene.visual = await visualScene(scene, t, project.format, dir);
}
