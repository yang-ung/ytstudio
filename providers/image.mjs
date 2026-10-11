import { writeFileSync } from 'node:fs';
import { codexResponses, userMessage } from './codex.mjs';
import { hasCodexLogin } from './codex-auth.mjs';
import { ffmpeg } from '../lib/proc.mjs';

const ass = c => c.replace('#', '0x');

/** 글자 없는 단색 배경 카드. 글자는 렌더 단계에서 자막 레이어로 얹는다. */
export async function textCard(outPng, { width, height, palette }) {
  const bg = ass(palette?.bg || '#111111');
  const accent = ass(palette?.accent || '#ffd23f');
  const bar = Math.round(Math.min(width, height) * 0.012);
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=${bg}:s=${width}x${height}`, '-frames:v', '1',
    '-vf', `vignette=PI/5,drawbox=x=${Math.round(width * 0.08)}:y=${Math.round(height * 0.3)}:w=${bar}:h=${Math.round(height * 0.4)}:color=${accent}:t=fill`,
    outPng]);
}

export async function aiImage(outPng, { prompt, style, width, height }) {
  const size = height > width ? '1024x1536' : width > height ? '1536x1024' : '1024x1024';
  const events = await codexResponses({
    instructions: '요청한 장면의 이미지를 생성한다. 이미지 안에 글자, 로고, 워터마크를 넣지 않는다.',
    input: userMessage(`${prompt}\n스타일: ${style || '사진풍'}\n구도: ${height > width ? '세로' : '가로'}, 주요 피사체는 화면 중앙`),
    tools: [{ type: 'image_generation', size }],
  });
  const item = events.find(e => e.type === 'response.output_item.done' && e.item?.type === 'image_generation_call')?.item;
  if (!item?.result) throw new Error('이미지가 생성되지 않았습니다.');
  writeFileSync(outPng, Buffer.from(item.result, 'base64'));
}

export function imageProvider() {
  const choice = process.env.YTS_IMAGE || (hasCodexLogin() ? 'codex' : 'none');
  return choice === 'codex' ? aiImage : null;
}
