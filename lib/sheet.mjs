// 모아보기: 영상을 2초 간격으로 잘라 한 장에 붙인다(평가·검토용).
import { join, dirname } from 'node:path';
import { ffmpeg, run, durationOf } from './proc.mjs';
import { FFMPEG } from './paths.mjs';

export async function contactSheet(video, { every = 2, cols = 12, width = 160 } = {}) {
  const out = join(dirname(video), 'sheet.jpg');
  await ffmpeg(['-i', video, '-vf', `fps=1/${every},scale=${width}:-2,tile=${cols}x3:padding=4:color=0x111111`, '-frames:v', '1', '-q:v', '4', out]);
  return out;
}

/** 컷 통계: 화면이 크게 바뀌는 지점(장면 전환 점수 0.3 이상)을 세어 평균 컷 간격(초)을 낸다. */
export async function cutStats(video) {
  const out = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', video, '-vf', "scale=160:-2,select='gt(scene,0.3)',metadata=print:file=-", '-f', 'null', '-']);
  const times = [...out.matchAll(/pts_time:([\d.]+)/g)].map(m => Number(m[1]));
  const dur = await durationOf(video);
  return { cuts: times.length, avgSec: +(dur / (times.length + 1)).toFixed(2) };
}
