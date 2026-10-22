import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FONTS_DIR, ROOT, dataDir } from './paths.mjs';
import { ffmpeg } from './proc.mjs';
import { FORMATS } from './templates.mjs';
import { buildAss } from './ass.mjs';
import { FPS } from './voice.mjs';
import { plannedShots } from './shots.mjs';

const even = n => Math.max(2, Math.round(n / 2) * 2);
const listFile = (path, files) => writeFileSync(path, files.map(f => `file '${f.replace(/'/g, "'\\''")}'`).join('\n') + '\n');

/** 분위기(mood)에 맞는 배경음악. 음악 폴더의 "<mood>.wav" 또는 "<mood>-<번호>.wav" 중에서 영상마다 돌려 쓴다(모든 영상이 같은 곡이면 찍어 낸 티가 난다). */
export function musicFor(t, key = 0) {
  const mood = t.music?.mood;
  if (!mood) return null;
  const pattern = new RegExp(`^${mood}(-[\\w-]+)?\\.(mp3|m4a|wav)$`);
  for (const dir of [process.env.YTS_MUSIC_DIR, join(dataDir(), 'music'), join(ROOT, 'assets', 'music')].filter(Boolean)) {
    if (!existsSync(dir)) continue;
    const files = readdirSync(dir).filter(f => pattern.test(f)).sort();
    if (files.length) return join(dir, files[Math.abs(Number(key) || 0) % files.length]);
  }
  return null;
}

/** 배경음악 옆의 "<파일>.json"에 적힌 저작자 표시(CC BY 곡은 설명란에 꼭 넣어야 한다). */
export function musicCredit(file) {
  if (!file) return '';
  try { return JSON.parse(readFileSync(file.replace(/\.(mp3|m4a|wav)$/, '.json'), 'utf8')).credit || ''; } catch { return ''; }
}

/** 그림 한 장 + 천천히 움직이는 화면(켄 번스) 클립. */
async function shotClip(assetPath, frames, i, { W, H, dir, id, kind }) {
  if (kind === 'motion') { // 이미 움직이는 영상: 크기만 맞추고, 길이가 다르면 마지막 프레임을 늘리거나 자른다
    const out = join(dir, `${id}.mp4`);
    await ffmpeg(['-i', assetPath, '-frames:v', String(frames), '-vf', `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,format=yuv420p,tpad=stop_mode=clone:stop_duration=30`,
      '-r', String(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-an', out]);
    return out;
  }
  const zw = even(W * 1.12), zh = even(H * 1.12);
  const dur = (frames / FPS).toFixed(3);
  const x = i % 2 ? `(iw-ow)*(1-t/${dur})` : `(iw-ow)*t/${dur}`;
  const out = join(dir, `${id}.mp4`);
  await ffmpeg(['-loop', '1', '-framerate', String(FPS), '-i', assetPath, '-frames:v', String(frames),
    '-vf', `scale=${zw}:${zh}:force_original_aspect_ratio=increase,crop=${zw}:${zh},crop=${W}:${H}:x='${x}':y='(ih-oh)/2',setsar=1,format=yuv420p`,
    '-r', String(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-an', out]);
  return out;
}

export async function render(project, t, dir, { scale = Number(process.env.YTS_RENDER_SCALE || 1) } = {}) {
  const { composeRender, isDocProject } = await import('./compose.mjs');
  if (isDocProject(project)) return composeRender(project, t, dir, { scale });
  const base = FORMATS[project.format];
  const W = even(base.width * scale), H = even(base.height * scale);
  const scenes = project.data.scenes;
  for (const s of scenes) {
    if (!s.voice?.audioPath) throw new Error(`${s.id} 음성이 없습니다. 음성 단계를 먼저 실행하세요.`);
    if (!plannedShots(s).length) throw new Error(`${s.id} 배경이 없습니다. 비주얼 단계를 먼저 실행하세요.`);
  }
  const clips = [];
  let n = 0;
  for (const s of scenes) for (const shot of plannedShots(s)) clips.push(await shotClip(shot.assetPath, shot.frames, n++, { W, H, dir, id: shot.id, kind: shot.kind }));
  listFile(join(dir, 'clips.txt'), clips);
  listFile(join(dir, 'voices.txt'), scenes.map(s => s.voice.audioPath));
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', 'clips.txt', '-c', 'copy', 'video.mp4'], { cwd: dir });
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', 'voices.txt', '-c', 'copy', 'narration.wav'], { cwd: dir });
  writeFileSync(join(dir, 'subs.ass'), buildAss(project, t));

  const music = musicFor(t, project.id);
  const inputs = ['-i', 'video.mp4', '-i', 'narration.wav', ...(music ? ['-stream_loop', '-1', '-i', music] : [])];
  const video = `[0:v]ass=filename=subs.ass:fontsdir=${FONTS_DIR}[v]`;
  const audio = music
    ? `[1:a]asplit=2[n1][n2];[2:a]volume=${t.music.volume ?? 0.1},aformat=sample_rates=48000:channel_layouts=mono[bv];[bv][n1]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=300[bd];[n2][bd]amix=inputs=2:duration=first:normalize=0[a]`
    : '[1:a]anull[a]';
  const out = 'final.mp4';
  await ffmpeg([...inputs, '-filter_complex', `${video};${audio}`, '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-shortest', '-movflags', '+faststart', out], { cwd: dir });
  return { path: join(dir, out), width: W, height: H, music: Boolean(music), musicFile: music || null, durationSec: scenes.reduce((a, s) => a + s.voice.durationSec, 0) };
}
