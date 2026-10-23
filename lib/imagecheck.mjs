// 그림 검사: AI 그림을 만들자마자(영상화·렌더 전에) 비전 모델이 한 번에 훑어보고, 틀린 그림은 한 번 다시 그린다.
// 렌더 뒤 화면 검수(qa.mjs)까지 기다리면 잘못된 그림이 4분짜리 영상화까지 거친 다음에야 발견된다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ffmpeg } from './proc.mjs';
import { getLLM } from '../providers/llm.mjs';
import { lookFor, resolvePhoto } from './photos.mjs';

export const IMAGE_PROBLEMS = {
  mismatch: '나레이션·장면 설명과 다른 그림(주요 피사체나 행동이 없음)',
  face_cut: '사람 얼굴이 잘리거나 화면 맨 위 15%(제목 띠 자리)에 걸침',
  extra_people: '설명에 없는 사람이 등장함',
  off_model: '주인공의 얼굴·머리·옷이 기준 그림과 다름',
  dark: '너무 어두워 피사체가 안 보임',
  text: '글자·로고·워터마크가 들어감',
  distorted: '손가락·얼굴·물체가 일그러짐',
};

async function thumb(path, out) {
  await ffmpeg(['-i', path, '-vf', 'scale=384:-2', '-q:v', '5', out]);
  return `data:image/jpeg;base64,${readFileSync(out).toString('base64')}`;
}

/** 그림들을 검사해 문제 목록을 돌려준다. 그림당 한 줄 결과. */
export async function checkImages(project, t, items, dir) {
  if (!items.length) return [];
  const st = project.data.research?.story;
  const cast = Array.isArray(t.cast) ? t.cast.map(c => `${c.name}=${c.look}`).join(' / ') : st?.protagonist?.look || t.cast?.look;
  const refFiles = Array.isArray(t.cast) ? Object.values(project.data.castRefs || {}) : project.data.castRef ? [project.data.castRef] : [];
  const images = [];
  for (const [i, it] of items.entries()) images.push(await thumb(it.shot.photo.path, join(dir, `check-${i}.jpg`)));
  for (const [i, f] of refFiles.entries()) images.push(await thumb(f, join(dir, `check-cast-${i}.jpg`)));
  const raw = await getLLM().generateJSON({
    task: 'imageCheck', context: { count: items.length },
    instructions: [
      '너는 쇼츠 영상의 그림 감독이다. 모든 답은 한국어로 쓴다. 영상화하기 전에 그림마다 쓸 수 있는지 판정한다.',
      `문제 유형: ${Object.entries(IMAGE_PROBLEMS).map(([k, v]) => `${k}=${v}`).join(' / ')}`,
      '사소한 취향 문제는 통과시킨다. 시청자가 어색하게 느끼거나 말과 화면이 어긋나는 것만 잡는다.',
      cast ? `캐릭터 외모: ${cast}. ${refFiles.length ? `마지막 ${refFiles.length}장은 캐릭터 기준 그림이다(판정 대상 아님).` : ''} 캐릭터가 나오는 그림은 기준과 같은 모습이어야 한다.` : '',
      t.madeForKids ? '어린이용 영상이다: 설명에 없는 아이·어른이 나오면 extra_people, 무섭거나 위험해 보이면 mismatch로 잡는다.' : '',
      '틀린 그림은 fixPrompt에 다시 그릴 장면을 구체적으로 쓴다(무엇이 어디서 무엇을 하는지, 구도, 밝기, 글자 없음).',
      '출력: {"shots":[{"n":번호,"ok":true|false,"problem":"유형","note":"무엇이 문제인지","fixPrompt":"다시 그릴 묘사"}]}',
    ].filter(Boolean).join('\n'),
    prompt: items.map((it, n) => `${n}. 나레이션: ${it.scene.narration}\n   그림 설명: ${it.shot.image?.prompt || it.shot.image?.query || ''}${Array.isArray(it.shot.image?.cast) ? ` (등장: ${it.shot.image.cast.join(', ')})` : it.shot.image?.cast ? ' (주인공 등장)' : ''}`).join('\n'),
    images,
  });
  const byN = new Map((Array.isArray(raw?.shots) ? raw.shots : []).filter(x => Number.isInteger(x?.n) && items[x.n]).map(x => [x.n, x]));
  return items.map((it, n) => {
    const x = byN.get(n);
    if (!x || x.ok !== false) return { ...it, ok: true };
    return { ...it, ok: false, problem: IMAGE_PROBLEMS[x.problem] ? x.problem : 'mismatch', note: String(x.note || '').slice(0, 200), fixPrompt: String(x.fixPrompt || '').slice(0, 400) };
  });
}

/** 검사 → 틀린 그림만 한 번 다시 그린다. 다시 그린 그림도 문제가 남으면 기록만 남긴다(무한 반복 방지). */
export async function checkAndFixImages(project, t, dir, used) {
  const items = project.data.scenes.flatMap(scene => (scene.shots || [])
    .filter(sh => sh.block === 'photo' && sh.frames !== 0 && sh.photo?.source === 'ai' && !sh.photo.reused)
    .map(shot => ({ scene, shot })));
  let results;
  try { results = await checkImages(project, t, items, dir); } catch (e) { return { checked: 0, fixed: 0, error: e.message }; }
  let fixed = 0;
  for (const r of results) {
    r.shot.photo.check = r.ok ? { ok: true } : { ok: false, problem: r.problem, note: r.note };
    if (r.ok) continue;
    const before = r.shot.photo;
    const prompt = r.fixPrompt || r.shot.image.prompt;
    r.shot.image = { ...r.shot.image, originalPrompt: r.shot.image.originalPrompt || r.shot.image.prompt, prompt };
    try {
      r.shot.photo = await resolvePhoto(r.shot, r.scene, t, project.format, dir, used, lookFor(project, r.shot, t));
      r.shot.photo.check = { ok: true, redrawn: true, problem: r.problem, note: r.note };
      r.shot.photo.warnings = [...(r.shot.photo.warnings || []), `그림 검사: ${r.note || IMAGE_PROBLEMS[r.problem]} → 다시 그림`];
      fixed++;
    } catch (e) { r.shot.photo = { ...before, warnings: [...(before.warnings || []), `다시 그리기 실패: ${e.message}`] }; }
  }
  return { checked: results.length, fixed, problems: results.filter(r => !r.ok).map(r => ({ shotId: r.shot.id, problem: r.problem, note: r.note })) };
}
