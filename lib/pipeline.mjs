import { join } from 'node:path';
import { motionOf } from './videogen.mjs';
import { templateFor } from './templates.mjs';
import { projectDir } from './paths.mjs';
import { getProject, listProjects, saveProject } from './db.mjs';
import { planAngles, planBeats, writeAndReview } from './script.mjs';
import { voiceAll, voiceScene, timeShots } from './voice.mjs';
import { visualsAll, visualScene } from './visuals.mjs';
import { render } from './render.mjs';
import { generatePackage, makeThumbnail } from './package.mjs';

export const STEPS = ['plan', 'script', 'voice', 'visuals', 'motion', 'render', 'qa', 'package'];
export const STEP_LABELS = { plan: '기획', script: '대본', voice: '음성', visuals: '비주얼', motion: '영상화', render: '렌더', qa: '화면 검수', package: '패키징' };

const running = new Map();
export const isRunning = id => running.has(Number(id));
export function recoverInterruptedJobs() {
  for (const p of listProjects()) if (p.status === 'running' && !isRunning(p.id)) {
    saveProject({ ...p, status: 'error', error: `서버 재시작으로 ${STEP_LABELS[p.step] || p.step} 단계가 중단됐습니다. 저장된 자료를 유지하며 이 단계부터 다시 실행할 수 있습니다.` });
  }
}
/** 진행 중인 작업이 모두 끝날 때까지 기다린다(테스트·종료 정리용). */
export const waitAllJobs = () => Promise.allSettled([...running.values()]);

async function runStep(p, step) {
  const t = templateFor(p);
  if (step === 'plan') {
    // 사실 확인용 조사: 각도를 새로 뽑을 때만(각도만 바꿔 다시 설계할 때는 이전 조사를 쓴다)
    const { needsResearch, research } = await import('./research.mjs');
    let researched = p.data.research || null, researchWarning = null;
    if (!p.data.plan?.angles?.length && needsResearch(t, p)) {
      try { researched = await research(t, p); } catch (e) { researched = null; researchWarning = `조사 단계를 건너뛰었습니다: ${e.message}`; }
    }
    p.data = { ...p.data, research: researched, researchWarning };
    // 각도 후보가 이미 있으면 그대로 두고(사용자가 고른 각도 유지) 장면 설계만 다시 한다.
    const angles = p.data.plan?.angles?.length ? { angles: p.data.plan.angles, chosen: p.data.plan.chosen, pickReason: p.data.plan.pickReason } : await planAngles(t, p);
    const beats = await planBeats(t, p, angles.angles[angles.chosen]);
    const chosen = angles.angles[angles.chosen];
    p.data = { title: chosen.titleIdea || p.topic, pinned: chosen.pinned || null, research: p.data.research, researchWarning: p.data.researchWarning, ...(p.data.reference ? { reference: p.data.reference } : {}), ...(p.data.prevEpisode ? { prevEpisode: p.data.prevEpisode, episode: p.data.episode } : {}), plan: { ...angles, ...beats }, scenes: [] }; // 레퍼런스 구조는 기획을 다시 해도 유지
  } else if (step === 'script') {
    if (!p.data.plan?.beats) throw new Error('기획부터 실행하세요.');
    const { scenes, review } = await writeAndReview(t, p, p.data.plan);
    p.data = { ...p.data, scenes, review, render: undefined, package: undefined };
  } else if (step === 'voice') await voiceAll(p, t, projectDir(p.id, 'audio'));
  else if (step === 'visuals') await visualsAll(p, t, projectDir(p.id, 'visual'));
  else if (step === 'motion') {
    // 설정에서 영상 생성을 켰으면 고른 샷의 사진을 움직이는 영상으로 바꾼다. 실패한 샷은 사진 그대로.
    const { videoReady, pickMotionShots, animatePhoto } = await import('./videogen.mjs');
    const cfg = videoReady();
    if (!cfg || t.motion === false) return; // 정보 카드·실제 화면 위주 템플릿(혜택 등)은 영상화하지 않는다
    const targets = pickMotionShots(p.data.scenes, cfg.maxShots);
    const dir = projectDir(p.id, 'motion');
    const queue = [...targets];
    await Promise.all(Array.from({ length: Math.min(2, queue.length) }, async () => {
      while (queue.length) {
        const sh = queue.shift();
        const prompt = (sh.motion || 'Dynamic documentary footage: the camera dollies forward through the scene while the environment moves visibly — wind, water, clouds racing, light shifting.').slice(0, 400);
        try { sh.clip = { ...(await animatePhoto(sh.photo.path, prompt, { format: p.format, out: join(dir, `${sh.id}-${Date.now()}.mp4`) })), prompt, photo: sh.photo.path }; sh.clip.motion = await motionOf(sh.clip.path); }
        catch (e) { sh.photo.warnings = [...(sh.photo.warnings || []), `영상화 실패: ${e.message}`]; }
      }
    }));
  } else if (step === 'render') {
    p.data.render = await render(p, t, projectDir(p.id, 'render'));
    const { contactSheet } = await import('./sheet.mjs');
    p.data.render.sheetPath = await contactSheet(p.data.render.path).catch(() => null);
  }
  else if (step === 'qa') {
    // 다큐 스타일만: 화면을 보고 그림 문제가 있는 샷을 다시 만든 뒤 다시 렌더한다(기본 1회)
    const { isDocProject } = await import('./compose.mjs');
    if (!isDocProject(p)) return;
    if (!p.data.render?.path) p.data.render = await render(p, t, projectDir(p.id, 'render'));
    const { reviewFrames, fixPhotos, fixOverlays } = await import('./qa.mjs');
    const rounds = [];
    const repairs = Math.max(0, Number(process.env.YTS_QA_ROUNDS ?? 2));
    for (let r = 0; repairs > 0 && r <= repairs; r++) {
      const review = await reviewFrames(p, projectDir(p.id, 'render'));
      const hadClip = new Set(p.data.scenes.flatMap(s => s.shots).filter(sh => sh.clip).map(sh => sh.id));
      const fixed = r < repairs && review.issues.length ? await fixOverlays(p, t, review.issues) + await fixPhotos(p, t, review.issues) : 0;
      // 사진을 다시 만든 샷에 영상이 있었다면 새 사진으로 영상도 다시 만든다
      const { videoReady, animatePhoto } = await import('./videogen.mjs');
      if (fixed && videoReady()) {
        for (const sh of p.data.scenes.flatMap(s => s.shots).filter(sh => hadClip.has(sh.id) && !sh.clip && sh.photo?.source !== 'layout_card').slice(0, 1)) { // 영상 다시 만들기는 회차당 1개(한 개에 수 분)
          const prompt = (sh.motion || 'Dynamic documentary footage: the camera dollies forward through the scene while the environment moves visibly.').slice(0, 400);
          try { sh.clip = { ...(await animatePhoto(sh.photo.path, prompt, { format: p.format, out: join(projectDir(p.id, 'motion'), `${sh.id}-${Date.now()}.mp4`) })), prompt, photo: sh.photo.path }; sh.clip.motion = await motionOf(sh.clip.path); }
          catch (e) { sh.photo.warnings = [...(sh.photo.warnings || []), `영상 다시 만들기 실패: ${e.message}`]; }
        }
      }
      rounds.push({ ...review, fixed });
      if (!fixed) break;
      p.data.render = await render(p, t, projectDir(p.id, 'render'));
    }
    const { contactSheet } = await import('./sheet.mjs');
    if (p.data.render?.path) p.data.render.sheetPath = await contactSheet(p.data.render.path).catch(() => null);
    const last = rounds.at(-1);
    p.data.qa = { rounds, status: repairs === 0 ? 'skipped' : last?.checked > 0 && !last.issues.length ? 'passed' : 'needs_changes', at: new Date().toISOString() };
    if (p.data.qa.status === 'needs_changes') throw new Error('화면 검수에서 해결되지 않은 문제가 있습니다. 저장된 검수 기록을 확인하여 수정 후 QA부터 다시 실행하세요.');
  }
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
    p = saveProject({ ...p, data: { ...p.data, timing: { start: Date.now(), steps: {} } } });
    for (const step of steps) {
      p = saveProject({ ...p, status: 'running', step, error: null });
      const t0 = Date.now();
      try { await runStep(p, step); }
      catch (e) { console.error(`[${p.id}] ${step}`, e); saveProject({ ...p, status: 'error', error: `${STEP_LABELS[step]}: ${e.message}` }); return; }
      p.data.timing = { ...(p.data.timing || {}), steps: { ...(p.data.timing?.steps || {}), [step]: Math.round((Date.now() - t0) / 1000) } };
      p = saveProject({ ...p, status: 'idle', step });
    }
    const unresolved=p.data.qa?.status === 'needs_changes';
    saveProject({ ...p, status: unresolved ? 'error' : 'done', error: unresolved ? '화면 검수에 해결되지 않은 문제가 남아 있습니다.' : null, data: { ...p.data, timing: { ...(p.data.timing || {}), end: Date.now() } } });
  })().finally(() => running.delete(id));
  running.set(id, job);
  return job;
}

export const nextSteps = from => STEPS.slice(STEPS.indexOf(from));

/** 장면 하나만 다시 만든다(음성 또는 그림). */
export async function redoScene(id, sceneId, what) {
  const p = getProject(id);
  const t = templateFor(p);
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
