// 효과음·배경음: 외부 음원 없이 ffmpeg로 합성한다(저작권 걱정 없음). 한 번 만든 것은 data/sfx에 둔다.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from './paths.mjs';
import { ffmpeg } from './proc.mjs';

export const SFX = {
  boom: 'aevalsrc=0.9*sin(2*PI*52*t)*exp(-4*t)+0.25*sin(2*PI*104*t)*exp(-7*t):s=48000:d=1.2',
  whoosh: 'anoisesrc=color=pink:amplitude=0.5:d=0.5:r=48000,bandpass=f=900:w=1400,afade=t=in:d=0.32,afade=t=out:st=0.32:d=0.18',
  pop: 'aevalsrc=0.6*sin(2*PI*(500+900*t)*t)*exp(-22*t):s=48000:d=0.3',
  tick: 'aevalsrc=0.35*sin(2*PI*2400*t)*exp(-90*t):s=48000:d=0.06',
  thud: 'aevalsrc=0.9*sin(2*PI*68*t)*exp(-9*t)+0.3*sin(2*PI*140*t)*exp(-14*t):s=48000:d=0.7',
  ding: 'aevalsrc=0.4*sin(2*PI*1320*t)*exp(-6*t)+0.2*sin(2*PI*1980*t)*exp(-8*t):s=48000:d=0.8',
};

// 분위기별 배경 화음(주파수). 템플릿 music.mood와 맞춘다.
const PADS = {
  calm: [110, 164.81, 220, 277.18], upbeat: [130.81, 196, 261.63, 329.63], tense: [110, 164.81, 220, 261.63],
  news: [98, 146.83, 196, 246.94], light: [130.81, 196, 261.63, 329.63], playful: [146.83, 220, 293.66, 369.99],
};

export async function sfxFile(name) {
  if (!SFX[name]) throw new Error(`알 수 없는 효과음: ${name}`);
  const dir = join(dataDir(), 'sfx');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.wav`);
  if (!existsSync(file)) await ffmpeg(['-f', 'lavfi', '-i', SFX[name], '-ac', '1', file]);
  return file;
}

export function padSource(mood, sec) {
  const f = PADS[mood] || PADS.calm;
  const amps = [0.1, 0.07, 0.06, 0.04];
  const expr = f.map((hz, i) => `${amps[i]}*sin(2*PI*${hz}*t)`).join('+');
  return `aevalsrc='${expr}':s=48000:d=${sec.toFixed(2)},tremolo=f=0.4:d=0.4,lowpass=f=900,aecho=0.6:0.5:120|240:0.3|0.2,afade=t=in:d=1.2,afade=t=out:st=${Math.max(0, sec - 1).toFixed(2)}:d=1`;
}

/**
 * 나레이션 + 효과음 + 배경음을 섞는다. 배경음은 나레이션이 나올 때 자동으로 줄인다.
 * events: [[이름, 절대 시각(초)], ...]  music: 파일 경로(없으면 화음 합성)
 */
export async function mixAudio({ narration, events, totalSec, mood, music, musicVolume = 0.12, out, dir }) {
  const used = [...new Set(events.map(e => e[0]))];
  const files = Object.fromEntries(await Promise.all(used.map(async n => [n, await sfxFile(n)])));
  const inputs = ['-i', narration];
  const filters = [];
  // 효과음은 종류별로 한 입력만 쓰고 asplit으로 나눠 시각마다 놓는다(입력 수를 줄임)
  used.forEach(name => inputs.push('-i', files[name]));
  const byName = Object.fromEntries(used.map(n => [n, events.filter(e => e[0] === n).map(e => e[1])]));
  const labels = [];
  used.forEach((name, k) => {
    const times = byName[name];
    const outs = times.map((_, j) => `[${name}${j}]`);
    filters.push(`[${k + 1}:a]asplit=${times.length}${outs.join('')}`);
    times.forEach((t, j) => { filters.push(`[${name}${j}]adelay=${Math.max(0, Math.round(t * 1000))}:all=1[d${name}${j}]`); labels.push(`[d${name}${j}]`); });
  });
  const musicIndex = used.length + 1;
  if (music) inputs.push('-stream_loop', '-1', '-i', music);
  const fx = labels.length ? `${labels.join('')}amix=inputs=${labels.length}:normalize=0,volume=0.7[fx]` : 'anullsrc=r=48000:cl=mono,atrim=0:0.1[fx]';
  filters.push(fx);
  filters.push(music
    ? `[${musicIndex}:a]volume=${musicVolume},aformat=sample_rates=48000:channel_layouts=mono,atrim=0:${totalSec.toFixed(2)}[pad]`
    : `${padSource(mood, totalSec)}[pad]`);
  filters.push('[0:a]aformat=sample_rates=48000:channel_layouts=mono,asplit=2[v1][v2]');
  filters.push('[pad][v1]sidechaincompress=threshold=0.03:ratio=3:attack=20:release=400[padd]'); // 말할 때 음악을 살짝만 낮춘다(너무 누르면 음악이 없는 것처럼 들린다)
  filters.push(`[v2][fx][padd]amix=inputs=3:normalize=0:duration=first,apad=whole_dur=${totalSec.toFixed(2)},atrim=0:${totalSec.toFixed(2)},alimiter=limit=0.95[a]`);
  const script = join(dir, 'mix.filter');
  writeFileSync(script, filters.join(';\n'));
  await ffmpeg([...inputs, '-filter_complex_script', script, '-map', '[a]', '-ar', '48000', '-ac', '2', out]);
  return out;
}
