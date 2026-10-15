// 사진 속 대상 찾기: 가리키기(point) 연출용. AI에게 사진을 보여 주고 대상의 위치(0~1 비율 사각형)를 받는다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ffmpeg, run } from './proc.mjs';
import { FFMPEG } from './paths.mjs';
import { getLLM } from '../providers/llm.mjs';

/** 이미지 가로·세로(px). */
export async function imageSize(file) {
  let text = '';
  try { await run(FFMPEG, ['-hide_banner', '-i', file]); } catch (e) { text = e.stderr || ''; }
  const m = text.match(/Video: [^\n]*?(\d{2,5})x(\d{2,5})/);
  return m ? { w: Number(m[1]), h: Number(m[2]) } : null;
}

export async function locateTarget(photoPath, target) {
  const small = join(tmpdir(), `yts-locate-${process.pid}-${Date.now()}.jpg`);
  await ffmpeg(['-i', photoPath, '-vf', 'scale=512:-2', '-q:v', '4', small]);
  const url = `data:image/jpeg;base64,${readFileSync(small).toString('base64')}`;
  const raw = await getLLM().generateJSON({
    task: 'locate', context: { target },
    instructions: '사진에서 요청한 대상을 찾아 위치를 돌려준다. 좌표는 사진 전체 대비 0~1 비율(왼쪽 위가 0,0). 대상이 사진에 분명히 없으면 found=false. 출력: {"found":true|false,"box":[x0,y0,x1,y1]}',
    prompt: `찾을 대상: ${target}`,
    images: [url],
  });
  const b = Array.isArray(raw?.box) ? raw.box.map(Number) : [];
  if (!raw?.found || b.length !== 4 || b.some(v => !Number.isFinite(v))) return null;
  const [x0, y0, x1, y1] = [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])].map(v => Math.max(0, Math.min(1, v)));
  if (x1 - x0 < 0.02 || y1 - y0 < 0.02 || (x1 - x0) * (y1 - y0) > 0.35) return null; // 너무 작거나 사진 전체면 가리키는 의미가 없다
  return { x0, y0, x1, y1 };
}
