import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { ffmpeg, durationOf } from './proc.mjs';
import { splitSentences, splitCaptionChunks, timeChunks } from './captions.mjs';
import { getTTS } from '../providers/tts.mjs';

export const FPS = 30;
const GAP = 0.12, TAIL = 0.3, EMPTY = 1.5;

/** 장면 하나의 음성을 만들고 자막 타이밍을 계산한다. 길이는 프레임 단위로 맞춘다. */
export async function voiceScene(scene, { dir, voice, maxChars }) {
  const tts = getTTS();
  const sentences = splitSentences(scene.narration);
  const parts = [], cues = [];
  let t = 0;
  for (const [i, sentence] of sentences.entries()) {
    const wav = join(dir, `${scene.id}-${i}.wav`);
    await tts.synth(sentence, wav, voice);
    const d = await durationOf(wav);
    cues.push(...timeChunks(splitCaptionChunks(sentence, maxChars), t, d));
    parts.push(wav);
    t += d + GAP;
  }
  const raw = sentences.length ? t - GAP + TAIL : EMPTY;
  const durationSec = Math.ceil(raw * FPS) / FPS;
  const out = join(dir, `${scene.id}.wav`);
  if (!parts.length) {
    await ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', String(durationSec), '-c:a', 'pcm_s16le', out]);
  } else {
    const inputs = parts.flatMap(p => ['-i', p]);
    const gap = `aevalsrc=0:s=48000:d=${GAP}`;
    // 문장 사이에 짧은 쉼을 넣어 이어 붙이고 끝을 프레임 길이에 맞춘다.
    const labels = [], filters = [];
    parts.forEach((_, i) => {
      labels.push(`[${i}:a]`);
      if (i < parts.length - 1) { filters.push(`${gap}[gap${i}]`); labels.push(`[gap${i}]`); }
    });
    const graph = `${filters.join(';')}${filters.length ? ';' : ''}${labels.join('')}concat=n=${labels.length}:v=0:a=1,apad,atrim=0:${durationSec}[a]`;
    await ffmpeg([...inputs, '-filter_complex', graph, '-map', '[a]', '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', out]);
  }
  return { audioPath: out, durationSec, cues };
}

export async function voiceAll(project, t, dir) {
  const voice = t.voice || {};
  const maxChars = project.format === 'short' ? 14 : 24;
  for (const scene of project.data.scenes) scene.voice = await voiceScene(scene, { dir, voice, maxChars });
  writeFileSync(join(dir, 'voice.json'), JSON.stringify(project.data.scenes.map(s => ({ id: s.id, ...s.voice })), null, 2));
}
