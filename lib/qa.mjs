// 자동 화면 검수: 렌더된 영상에서 샷마다 대표 프레임을 뽑아 AI에게 보여 주고, 문제가 있는 사진 샷은
// 이미지를 다시 만들어 다시 렌더한다. 같은 영상을 사람 대신 한 번 더 보는 단계다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ffmpeg } from './proc.mjs';
import { getLLM } from '../providers/llm.mjs';
import { lookFor, resolvePhoto } from './photos.mjs';
import { projectDir } from './paths.mjs';
import { wordTime } from './compose.mjs';
import { normalizeOverlay, OVERLAYS } from './blocks.mjs';
import { FORMATS } from './templates.mjs';
import { textCard } from '../providers/image.mjs';

export const QA_PROBLEMS = {
  mismatch: '나레이션·장면과 안 맞는 그림',
  text: '그림 속 글자·로고·워터마크',
  distorted: '손·얼굴·사물이 기괴하게 일그러짐',
  dark: '너무 어둡거나 흐려서 안 보임',
  overlap: '자막·제목·연출이 서로 겹치거나 잘림',
  dull: '같은 그림 반복·지루함',
  creepy: '보기 불쾌하거나 섬뜩함(장기·상처·기괴한 인형·아기 신체 노출 등)',
  unreviewed: '검수 응답이 없거나 일치하지 않음',
};

export function frameIssues(moments, decisions) {
  const list=Array.isArray(decisions) ? decisions : [];
  return moments.flatMap((m,n) => {
    const matches=list.filter(x => x && x.n === n);
    const ref={shotId:m.shot.id,sceneId:m.sceneId};
    if (matches.length !== 1 || typeof matches[0].ok !== 'boolean') return [{...ref,problem:'unreviewed',note:'이 프레임의 유효한 검수 결과가 없습니다.',fixPrompt:''}];
    const x=matches[0];
    return x.ok ? [] : [{...ref,problem:QA_PROBLEMS[x.problem] ? x.problem : 'mismatch',note:String(x.note || '').slice(0,200),fixPrompt:String(x.fixPrompt || '').slice(0,400)}];
  });
}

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

export async function reviewFrames(project, dir, { grabFrame = grab } = {}) {
  const total = project.data.render?.durationSec || Infinity;
  // 끝 직전으로 당기되 추출 실패도 미검수 문제로 남긴다.
  const all = shotMoments(project.data.scenes).slice(0, 24).map(m => ({ ...m, at: Math.min(m.at, total - 0.15) }));
  const moments = [], images = [], failed = [];
  for (const [i, m] of all.entries()) {
    try { images.push(await grabFrame(project.data.render.path, m.at, join(dir, `qa-${i}.jpg`))); moments.push(m); }
    catch { failed.push({ sceneId:m.sceneId,shotId:m.shot.id,problem:'unreviewed',note:'대표 프레임을 추출하지 못했습니다.',fixPrompt:'' }); }
  }
  if (!moments.length) return { issues: failed, overall: '검수할 프레임을 뽑지 못했습니다.', score: null, checked: 0 };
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
  const issues = [...failed,...frameIssues(moments,raw?.shots)];
  return { issues, overall: String(raw?.overall || '').slice(0, 300), score: Math.max(1, Math.min(10, Number(raw?.score) || 5)), checked: moments.length };
}

export async function applyLayoutEdits(project, t, issues, edits) {
  let fixed = 0;
  for (const edit of (Array.isArray(edits) ? edits : []).slice(0, 24)) {
    const issue = issues.find(i => i.problem !== 'unreviewed' && i.sceneId === edit?.sceneId && i.shotId === edit?.shotId);
    const scene = issue && project.data.scenes.find(s => s.id === issue.sceneId);
    const shot = scene?.shots.find(s => s.id === issue.shotId);
    const overlay = normalizeOverlay(edit?.overlay);
    if (!shot || shot.block !== 'photo' || !overlay) continue;
    if (edit.neutralBackground === true && scene.visual?.kind !== 'upload') {
      const path = join(projectDir(project.id, 'visual'), `${shot.id}-layout-${Date.now()}.png`);
      await textCard(path, { ...FORMATS[project.format], palette: t.palette });
      shot.photo = { path, source: 'layout_card', warnings: [], qaFix: issue.note };
      delete shot.clip;
    }
    shot.overlay = overlay;
    shot.at = typeof edit.at === 'string' && edit.at.length <= 20 && scene.narration.includes(edit.at) ? edit.at : '';
    fixed++;
  }
  return fixed;
}

export async function fixOverlays(project, t, issues) {
  const targets = issues.filter(i => i.problem !== 'unreviewed');
  if (!targets.length) return 0;
  const raw = await getLLM().generateJSON({
    task: 'layoutRepair',
    instructions: '영상 편집자로서 제공된 검수 문제 중 숫자·글자·배경 카드 배치 문제를 수정한다. problem 분류가 mismatch/dull이어도 계산식 누락은 overlay로 고친다. 나레이션의 숫자·조건을 그대로 보존한다. 실제 글자는 이미지에 그리지 않고 안전한 overlay로 표시한다. 빈 가격 카드에는 발화에 해당하는 금액·계산식을 넣는다. 카드 잘림/빈 카드/배경과 숫자 겹침은 neutralBackground=true로 단순 배경 위에 자체 설명이 되는 count/title/compare를 쓴다. at은 해당 나레이션의 실제 낱말이다. 글자 연출로 고칠 문제가 아니면 그 샷은 edits에서 제외한다. 임의 코드·경로·다른 샷 수정은 금지. 출력: {"edits":[{"sceneId":"...","shotId":"...","at":"...","overlay":{...},"neutralBackground":true|false}]}',
    prompt: JSON.stringify({ overlays: OVERLAYS, issues: targets, scenes: project.data.scenes.map(s => ({ id: s.id, narration: s.narration, shots: s.shots.map(sh => ({ id: sh.id, overlay: sh.overlay, at: sh.at })) })) }),
  });
  return applyLayoutEdits(project, t, targets, raw.edits);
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
    if (shot.photo?.source === 'layout_card') continue; // 같은 회차의 배치 수정을 빈 AI 카드로 되돌리지 않는다.
    if (issue.fixPrompt) shot.image.prompt = issue.fixPrompt;
    shot.photo = await resolvePhoto(shot, scene, t, project.format, dir, used, lookFor(project, shot, t));
    shot.photo.qaFix = issue.note;
    delete shot.clip; // 옛 사진으로 만든 영상은 버린다
    fixed++;
  }
  return fixed;
}
