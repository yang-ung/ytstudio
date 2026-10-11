import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { run, ffmpeg } from '../lib/proc.mjs';

// macOS 내장 음성(say). 무료·오프라인이라 기본값으로 둔다. 다른 TTS는 같은 모양으로 추가한다.
const sayTTS = {
  id: 'say',
  name: 'macOS 음성',
  async synth(text, outWav, { voice = 'Yuna', rate = 1 } = {}) {
    const aiff = join(tmpdir(), `yts-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.aiff`);
    try {
      await run('say', ['-v', voice, '-r', String(Math.round(180 * rate)), '-o', aiff, text]);
      await ffmpeg(['-i', aiff, '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', outWav]);
    } finally { rmSync(aiff, { force: true }); }
  },
  async voices() {
    const out = await run('say', ['-v', '?']);
    return out.split('\n').filter(l => /ko_KR/.test(l)).map(l => l.split(/\s{2,}/)[0].trim());
  },
};

const PROVIDERS = { say: sayTTS };

export function getTTS(id = process.env.YTS_TTS || 'say') {
  const p = PROVIDERS[id];
  if (!p) throw new Error(`알 수 없는 TTS: ${id}`);
  return p;
}
