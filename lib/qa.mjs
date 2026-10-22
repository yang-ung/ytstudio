// 자동 화면 검수: 렌더된 영상에서 샷마다 대표 프레임을 뽑아 AI에게 보여 주고, 문제가 있는 사진 샷은
// 이미지를 다시 만들어 다시 렌더한다. 같은 영상을 사람 대신 한 번 더 보는 단계다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ffmpeg } from './proc.mjs';
import { getLLM } from '../providers/llm.mjs';
import { lookFor, resolvePhoto } from './photos.mjs';
import { projectDir } from './paths.mjs';
import { wordTime } from './compose.mjs';

export const QA_PROBLEMS = {
  mismatch: '나레이션·장면과 안 맞는 그림',
  text: '그림 속 글자·로고·워터마크',
  distorted: '손·얼굴·사물이 기괴하게 일그러짐',
  dark: '너무 어둡거나 흐려서 안 보임',
  overlap: '자막·제목·연출이 서로 겹치거나 잘림',
  dull: '같은 그림 반복·지루함',
  creepy: '보기 불쾌하거나 섬뜩함(장기·상처·기괴한 인형·아기 신체 노출 등)',
};

/** 샷 가운데 시점(영상 전체 기준 초)을 모은다. */
export function shotMoments(scenes) {
  const out = [];
  let offset = 0;
  for (const s of scenes) {
    for (const sh of s.shots || []) {
      if (!sh.frames) continue;
      // 연출(카운트 등)이 다 끝난 뒤를 본다. 올라가는 중간 숫자를 보고 틀렸다고 하지 않게.
      const start = sh.startSec || 0, end = start + sh.durationSec;
      const ovAt = sh.overlay ? (wordTime(s, sh.at) ?? start + 0.3) + 1.6 : 0;
      const at = offset + Math.min(end - 0.12, Math.max(start + sh.durationSec * 0.7, ovAt));
      out.push({ sceneId: s.id, shot: sh, at: Math.max(0, at), narration: s.narration });
    }
    offset += s.voice?.durationSec || 0;
  }
  return out;
}

async function grab(video, at, file) {
  await ffmpeg(['-ss', at.toFixed(2), '-i', video, '-frames:v', '1', '-vf', 'scale=432:-2', '-q:v', '4', file]);
  return `data:image/jpeg;base64,${readFileSync(file).toString('base64')}`;
}

export async function reviewFrames(project, dir) {
  const total = project.data.render?.durationSec || Infinity;
  // 영상 끝을 넘는 시점은 뽑을 수 없으니 끝 직전으로 당기고, 뽑기에 실패한 샷은 빼고 검수한다
  const all = shotMoments(project.data.scenes).slice(0, 24).map(m => ({ ...m, at: Math.min(m.at, total - 0.15) }));
  const moments = [], images = [];
  for (const [i, m] of all.entries()) {
    try { images.push(await grab(project.data.render.path, m.at, join(dir, `qa-${i}.jpg`))); moments.push(m); } catch {}
  }
  if (!moments.length) return { issues: [], overall: '검수할 프레임을 뽑지 못했습니다.', score: null, checked: 0 };
  const raw = await getLLM().generateJSON({
    task: 'visualQA', context: { moments },
    instructions: [
      '너는 유튜브 쇼츠 편집 감독이다. 모든 답은 반드시 한국어로만 쓴다(중국어·일본어·영어 문장 금지). 영상의 샷별 대표 화면을 보고, 그대로 올리면 시청자가 이탈하거나 어색하게 느낄 문제만 짚는다.',
      `문제 유형: ${Object.entries(QA_PROBLEMS).map(([k, v]) => `${k}=${v}`).join(' / ')}`,
      '사소한 취향 문제는 넘어간다. 사진 샷의 그림 문제(mismatch, text, distorted, dark, dull, creepy)는 fixPrompt에 다시 만들 그림을 구체적으로 쓴다(실사 다큐 사진, 글자 없음). 그림을 바꿔도 안 풀리는 문제(연출 타이밍·글자 배치)는 fixPrompt를 비운다.',
      '출력: {"shots":[{"n":번호,"ok":true|false,"problem":"유형","note":"무엇이 문제인지","fixPrompt":"다시 만들 그림 묘사"}],"overall":"한 줄 총평","score":1~10}',
    ].join('\n'),
    prompt: moments.map((m, i) => `${i}. 장면 ${m.sceneId} · ${m.shot.block === 'map' ? `지도(${m.shot.map?.label})` : `사진: ${m.shot.image?.prompt || m.shot.image?.query}`}${m.shot.overlay ? ` · 연출 ${m.shot.overlay.type}` : ''}\n   나레이션: ${m.narration}`).join('\n'),
    images,
  });
  const list = Array.isArray(raw?.shots) ? raw.shots : [];
  const issues = list.filter(x => x && x.ok === false && Number.isInteger(x.n) && moments[x.n]).map(x => ({
    shotId: moments[x.n].shot.id, sceneId: moments[x.n].sceneId, problem: QA_PROBLEMS[x.problem] ? x.problem : 'mismatch',
    note: String(x.note || '').slice(0, 200), fixPrompt: String(x.fixPrompt || '').slice(0, 400),
  }));
  return { issues, overall: String(raw?.overall || '').slice(0, 300), score: Math.max(1, Math.min(10, Number(raw?.score) || 5)), checked: moments.length };
}

/** 그림 문제가 있는 사진 샷만 다시 만든다. 고친 샷 수를 돌려준다. */
export async function fixPhotos(project, t, issues) {
  const dir = projectDir(project.id, 'visual');
  const used = new Set();
  let fixed = 0;
  for (const issue of issues) {
    if (issue.problem === 'overlap' || !issue.fixPrompt) continue; // 그림을 바꿔도 안 풀리는 문제는 건드리지 않는다
    // 영상 샷은 다시 만들기가 비싸다: 심각한 문제(장면 불일치·글자·왜곡·섬뜩함)만 고친다
    const sceneOf = project.data.scenes.find(s => s.id === issue.sceneId);
    const shotOf = sceneOf?.shots.find(sh => sh.id === issue.shotId);
    if (shotOf?.clip && !['mismatch', 'text', 'distorted', 'creepy'].includes(issue.problem)) continue;
    const scene = project.data.scenes.find(s => s.id === issue.sceneId);
    const shot = scene?.shots.find(sh => sh.id === issue.shotId);
    if (!shot || shot.block !== 'photo' || scene.visual?.kind === 'upload') continue;
    if (issue.fixPrompt) shot.image.prompt = issue.fixPrompt;
    shot.photo = await resolvePhoto(shot, scene, t, project.format, dir, used, lookFor(project, shot, t));
    shot.photo.qaFix = issue.note;
    delete shot.clip; // 옛 사진으로 만든 영상은 버린다
    fixed++;
  }
  return fixed;
}
