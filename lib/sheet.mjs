// 모아보기: 영상을 2초 간격으로 잘라 한 장에 붙인다(평가·검토용).
import { join, dirname } from 'node:path';
import { ffmpeg } from './proc.mjs';

export async function contactSheet(video, { every = 2, cols = 12, width = 160 } = {}) {
  const out = join(dirname(video), 'sheet.jpg');
  await ffmpeg(['-i', video, '-vf', `fps=1/${every},scale=${width}:-2,tile=${cols}x3:padding=4:color=0x111111`, '-frames:v', '1', '-q:v', '4', out]);
  return out;
}
