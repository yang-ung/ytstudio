import { getTemplate } from './templates.mjs';
import { projectDir } from './paths.mjs';
import { getProject, saveProject } from './db.mjs';
import { planAngles, planBeats, writeAndReview } from './script.mjs';
import { voiceAll, voiceScene, timeShots } from './voice.mjs';
import { visualsAll, visualScene } from './visuals.mjs';
import { render } from './render.mjs';
import { generatePackage, makeThumbnail } from './package.mjs';

export const STEPS = ['plan', 'script', 'voice', 'visuals', 'render', 'package'];
export const STEP_LABELS = { plan: '기획', script: '대본', voice: '음성', visuals: '비주얼', render: '렌더', package: '패키징' };

const running = new Map();
export const isRunning = id => running.has(Number(id));

async function runStep(p, step) {
  const t = getTemplate(p.templateId);
  if (step === 'plan') {
    // 각도 후보가 이미 있으면 그대로 두고(사용자가 고른 각도 유지) 장면 설계만 다시 한다.
    const angles = p.data.plan?.angles?.length ? { angles: p.data.plan.angles, chosen: p.data.plan.chosen, pickReason: p.data.plan.pickReason } : await planAngles(t, p);
    const beats = await planBeats(t, p, angles.angles[angles.chosen]);
    const chosen = angles.angles[angles.chosen];
    p.data = { title: chosen.titleIdea || p.topic, pinned: chosen.pinned || null, plan: { ...angles, ...beats }, scenes: [] };
  } else if (step === 'script') {
    if (!p.data.plan?.beats) throw new Error('기획부터 실행하세요.');
    const { scenes, review } = await writeAndReview(t, p, p.data.plan);
    p.data = { ...p.data, scenes, review, render: undefined, package: undefined };
  } else if (step === 'voice') await voiceAll(p, t, projectDir(p.id, 'audio'));
  else if (step === 'visuals') await visualsAll(p, t, projectDir(p.id, 'visual'));
  else if (step === 'render') p.data.render = await render(p, t, projectDir(p.id, 'render'));
  else if (step === 'package') {
    const pkg = await generatePackage(p, t);
    pkg.thumbnailPath = await makeThumbnail(p, t, projectDir(p.id, 'render'), pkg.thumbnailText);
    p.data.package = pkg;
  } else throw new Error(`알 수 없는 단계: ${step}`);
}

/** steps를 차례로 실행한다. 백그라운드로 돌고 진행 상태는 DB에 남긴다. */
export function startJob(id, steps) {
  id = Number(id);
  if (running.has(id)) throw new Error('이미 작업 중입니다.');
  for (const s of steps) if (!STEPS.includes(s)) throw new Error(`알 수 없는 단계: ${s}`);
  const job = (async () => {
    let p = getProject(id);
    for (const step of steps) {
      p = saveProject({ ...p, status: 'running', step, error: null });
      try { await runStep(p, step); }
      catch (e) { saveProject({ ...p, status: 'error', error: `${STEP_LABELS[step]}: ${e.message}` }); return; }
      p = saveProject({ ...p, status: 'idle', step });
    }
    saveProject({ ...p, status: 'done' });
  })().finally(() => running.delete(id));
  running.set(id, job);
  return job;
}

export const nextSteps = from => STEPS.slice(STEPS.indexOf(from));

/** 장면 하나만 다시 만든다(음성 또는 그림). */
export async function redoScene(id, sceneId, what) {
  const p = getProject(id);
  const t = getTemplate(p.templateId);
  const scene = p.data.scenes?.find(s => s.id === sceneId);
  if (!scene) throw new Error('장면을 찾을 수 없습니다.');
  if (what === 'voice') {
    scene.voice = await voiceScene(scene, { dir: projectDir(p.id, 'audio'), voice: t.voice || {}, maxChars: p.format === 'short' ? 14 : 24 });
    timeShots(scene);
  }
  else if (what === 'visual') {
    if (scene.visual?.kind === 'upload') scene.visual = null; // 다시 만들기는 올린 그림 잠금을 푼다
    scene.visual = await visualScene(scene, t, p.format, projectDir(p.id, 'visual'), { force: true });
  }
  else throw new Error('voice 또는 visual만 가능합니다.');
  delete p.data.render;
  return saveProject(p);
}
