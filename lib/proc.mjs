import { spawn } from 'node:child_process';
import { FFMPEG } from './paths.mjs';

export function run(cmd, args, { input, cwd, env, timeout } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env, timeout, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', reject);
    child.on('close', code => {
      if (code === 0) resolve(out);
      else reject(Object.assign(new Error(`${cmd.split('/').pop()} 실패(${code}): ${err.slice(-800)}`), { stderr: err }));
    });
    if (input) child.stdin.end(input); else child.stdin.end();
  });
}

export const ffmpeg = (args, opts) => run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args], opts);

// ffprobe 없이 ffmpeg 정보 출력으로 길이와 스트림을 읽는다(ffprobe-static은 arm64용이 아니었다).
async function info(file) {
  try { await run(FFMPEG, ['-hide_banner', '-i', file]); } catch (e) { return e.stderr || e.message; }
  return '';
}

export async function durationOf(file) {
  const m = (await info(file)).match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!m) throw new Error(`길이를 읽지 못했습니다: ${file}`);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

export async function probe(file) {
  const text = await info(file);
  const video = text.match(/Video: (\w+).*?, (\d{2,5})x(\d{2,5})/);
  const audio = text.match(/Audio: (\w+)/);
  return {
    durationSec: await durationOf(file),
    video: video ? { codec: video[1], width: Number(video[2]), height: Number(video[3]) } : null,
    audio: audio ? { codec: audio[1] } : null,
  };
}
