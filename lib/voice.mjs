import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { ffmpeg, durationOf } from './proc.mjs';
import { splitSentences, splitCaptionChunks, timeChunks } from './captions.mjs';
import { getTTS } from '../providers/tts.mjs';
import { readNumbers } from './numread.mjs';
import { speakerLines } from './dialogue.mjs';

export const FPS = 30;
const GAP = 0.12, TAIL = 0.3, EMPTY = 1.5;

/** 아주 짧은 문장("하나!")은 말하는 모델이 소리를 못 만들기도 한다: 앞 문장(없으면 뒤 문장)에 붙여 한 번에 읽는다. */
export function mergeTiny(sentences, min = 5) {
  const len = x => x.replace(/[\s.,?!~…]/g, '').length;
  const out = []; // 문장 묶음: 한 번에 읽고, 자막은 원래 문장대로 나눈다
  for (const x of sentences) {
    if (out.length && len(x) < min) out[out.length - 1].push(x);
    else out.push([x]);
  }
  if (out.length > 1 && len(out[0].join('')) < min) out.splice(0, 2, [...out[0], ...out[1]]);
  return out;
}

/** 같은 사람이 이어 말하는 문장끼리 묶고, 아주 짧은 문장은 같은 사람의 앞 문장에 붙인다. */
export function groupBySpeaker(lines, min = 5) {
  const out = [];
  for (const l of lines) {
    const last = out.at(-1);
    if (last && last.speaker === l.speaker && l.text.replace(/[\s.,?!~…]/g, '').length < min) last.lines.push(l.text);
    else out.push({ speaker: l.speaker, lines: [l.text] });
  }
  return out;
}

/** 장면 하나의 음성을 만들고 자막 타이밍을 계산한다. 길이는 프레임 단위로 맞춘다. */
export async function voiceScene(scene, { dir, voice, maxChars }) {
  const tts = getTTS(voice?.tts?.provider || undefined); // 템플릿이 목소리를 정하면(키즈 등) 그걸 쓴다
  // 대사 영상(cast 목록)은 문장마다 말하는 사람을 나누고, 같은 사람의 짧은 문장끼리만 붙인다
  const cast = Array.isArray(voice?.cast) ? voice.cast : null;
  const groups = cast ? groupBySpeaker(speakerLines(scene.narration, cast)) : mergeTiny(splitSentences(scene.narration)).map(g => ({ speaker: null, lines: g }));
  const parts = [], cues = [];
  let t = 0;
  for (const [i, { speaker, lines: group }] of groups.entries()) {
    const sentence = group.join(' ');
    const wav = join(dir, `${scene.id}-${i}.wav`);
    const who = speaker && cast.find(c => c.name === speaker);
    await tts.synth(readNumbers(sentence), wav, { ...voice, role: scene.role, ...(who ? { speaker: { key: `${voice.castKey || 'cast'}-${who.key || who.name}`, design: who.voice } } : {}) }); // 숫자는 읽는 대로 바꿔 넘긴다(자막은 원문)
    const d = await durationOf(wav);
    cues.push(...timeChunks(group.flatMap(x => splitCaptionChunks(x, maxChars)), t, d));
    parts.push(wav);
    t += d + GAP;
  }
  const raw = groups.length ? t - GAP + TAIL : EMPTY;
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

/** 샷 경계를 음성 길이 안에서 정한다. 자막 조각이 시작하는 곳에 맞춰 화면이 말과 함께 바뀌게 한다. */
export function timeShots(scene) {
  const shots = scene.shots || [];
  if (!shots.length || !scene.voice) return;
  const total = Math.round(scene.voice.durationSec * FPS);
  const minF = Math.round(FPS * 0.8);
  const n = Math.max(1, Math.min(shots.length, Math.floor(total / minF)));
  const cueStarts = (scene.voice.cues || []).map(c => Math.round(c.start * FPS)).filter(f => f > 0 && f < total);
  const bounds = [0];
  for (let k = 1; k < n; k++) {
    const ideal = Math.round(total * k / n);
    const snap = cueStarts.reduce((best, f) => (best === null || Math.abs(f - ideal) < Math.abs(best - ideal) ? f : best), null) ?? ideal;
    const want = Math.abs(snap - ideal) <= FPS * 1.2 ? snap : ideal;
    bounds.push(Math.min(Math.max(bounds.at(-1) + minF, want), total - (n - k) * minF));
  }
  bounds.push(total);
  shots.forEach((sh, k) => {
    sh.frames = k < n ? bounds[k + 1] - bounds[k] : 0; // 남는 샷은 쓰지 않는다
    sh.startSec = k < n ? +(bounds[k] / FPS).toFixed(3) : null;
    sh.durationSec = +(sh.frames / FPS).toFixed(3);
  });
}

export async function voiceAll(project, t, dir) {
  const voice = { ...(t.voice || {}), ...(Array.isArray(t.cast) ? { cast: t.cast, castKey: t.id } : {}) };
  const maxChars = project.format === 'short' ? 14 : 24;
  for (const scene of project.data.scenes) {
    scene.voice = await voiceScene(scene, { dir, voice, maxChars });
    timeShots(scene);
  }
  writeFileSync(join(dir, 'voice.json'), JSON.stringify(project.data.scenes.map(s => ({ id: s.id, ...s.voice })), null, 2));
}
