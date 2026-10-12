import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { run, ffmpeg } from '../lib/proc.mjs';
import { ROOT } from '../lib/paths.mjs';

const tmpFile = ext => join(tmpdir(), `yts-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`);

// macOS 내장 음성(say). 설치 없이 바로 되는 예비 음성.
const sayTTS = {
  id: 'say',
  name: 'macOS 음성',
  async synth(text, outWav, { voice = 'Yuna', rate = 1 } = {}) {
    const aiff = tmpFile('aiff');
    try {
      await run('say', ['-v', voice, '-r', String(Math.round(180 * rate)), '-o', aiff, text]);
      await ffmpeg(['-i', aiff, '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', outWav]);
    } finally { rmSync(aiff, { force: true }); }
  },
  async voices() {
    const out = await run('say', ['-v', '?']);
    return out.split('\n').filter(l => /ko_KR/.test(l)).map(l => l.split(/\s{2,}/)[0].replace(/\s*\(.*$/, '').trim());
  },
};

// MeloTTS(오픈소스, MIT). 파이썬 작업자를 한 번 띄워 두고 요청을 차례로 보낸다(모델 로딩이 느리므로).
export const meloPython = () => process.env.YTS_MELO_PYTHON || join(homedir(), '.local/share/ytstudio/melotts-venv/bin/python');
let worker = null;
function meloWorker() {
  if (worker) return worker;
  const child = spawn(meloPython(), [join(ROOT, 'scripts/melo_worker.py')], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, TOKENIZERS_PARALLELISM: 'false' } });
  const waiting = [];
  let readyResolve, readyReject;
  const ready = new Promise((res, rej) => { readyResolve = res; readyReject = rej; });
  createInterface({ input: child.stdout }).on('line', line => {
    let msg; try { msg = JSON.parse(line); } catch { return; } // 라이브러리가 찍는 일반 출력은 무시
    if (msg.ready) return readyResolve();
    waiting.shift()?.(msg);
  });
  const fail = err => { readyReject(err); for (const w of waiting.splice(0)) w({ ok: false, error: err.message }); worker = null; };
  child.on('error', fail);
  child.on('exit', code => fail(new Error(`MeloTTS 작업자가 종료됐습니다(${code}).`)));
  let chain = Promise.resolve(), pending = 0;
  // 요청이 남아 있는 동안만 프로세스를 붙잡고, 쉬는 동안에는 서버·테스트 종료를 막지 않는다.
  const hold = on => { for (const h of [child, child.stdout, child.stdin]) on ? h.ref?.() : h.unref?.(); };
  worker = {
    child,
    request(req) {
      pending++; hold(true);
      const job = chain.then(async () => {
        await ready;
        return new Promise(res => { waiting.push(res); child.stdin.write(JSON.stringify(req) + '\n'); });
      }).finally(() => { if (--pending === 0) hold(false); });
      chain = job.catch(() => {});
      return job;
    },
  };
  hold(false);
  return worker;
}
export function stopMelo() { worker?.child.kill(); worker = null; }

const meloTTS = {
  id: 'melo',
  name: 'MeloTTS',
  available: () => existsSync(meloPython()),
  async synth(text, outWav, { rate = 1 } = {}) {
    const raw = tmpFile('wav');
    try {
      const res = await meloWorker().request({ text, out: raw, speed: rate });
      if (!res.ok) throw new Error(`MeloTTS 실패: ${res.error}`);
      // MeloTTS는 쉼표마다 1초 가까이 쉬고 끝에도 무음을 길게 남긴다. 숏폼 호흡에 맞게 긴 쉼을 0.2초 남짓으로 줄인다.
      const tighten = 'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.03:stop_periods=-1:stop_threshold=-45dB:stop_duration=0.25:stop_silence=0.18';
      await ffmpeg(['-i', raw, '-af', tighten, '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', outWav]);
    } finally { rmSync(raw, { force: true }); }
  },
  async voices() { return ['KR']; },
};

const PROVIDERS = { say: sayTTS, melo: meloTTS };
export const TTS_IDS = Object.keys(PROVIDERS);

/** 기본값: MeloTTS가 설치돼 있으면 MeloTTS, 아니면 macOS 음성. */
export function getTTS(id = process.env.YTS_TTS || (meloTTS.available() ? 'melo' : 'say')) {
  const p = PROVIDERS[id];
  if (!p) throw new Error(`알 수 없는 TTS: ${id}`);
  return p;
}
