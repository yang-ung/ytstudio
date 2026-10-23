import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { run, ffmpeg, durationOf } from '../lib/proc.mjs';
import { ROOT, dataDir } from '../lib/paths.mjs';
import { getSettings, DEFAULT_INSTRUCT } from '../lib/settings.mjs';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';

const ttsSettings = () => getSettings().tts || {};
// 템플릿이 정한 목소리(voice.tts)가 있으면 설정보다 앞선다
const ttsFor = opts => ({ ...ttsSettings(), ...(opts?.tts || {}) });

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

// 파이썬 음성 작업자: 모델 로딩이 느리므로 한 번 띄워 두고 요청을 차례로 보낸다(엔진별로 하나씩).
export const meloPython = () => process.env.YTS_MELO_PYTHON || join(homedir(), '.local/share/ytstudio/melotts-venv/bin/python');
export const ttsPython = () => process.env.YTS_TTS_PYTHON || join(homedir(), '.local/share/ytstudio/tts-venv/bin/python');
const workers = new Map();
function pyWorker(key, python, args, label) {
  if (workers.has(key)) return workers.get(key);
  const child = spawn(python, args, { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, TOKENIZERS_PARALLELISM: 'false' } });
  const waiting = [];
  let readyResolve, readyReject;
  const ready = new Promise((res, rej) => { readyResolve = res; readyReject = rej; });
  createInterface({ input: child.stdout }).on('line', line => {
    let msg; try { msg = JSON.parse(line); } catch { return; } // 라이브러리가 찍는 일반 출력은 무시
    if (msg.ready) return readyResolve();
    waiting.shift()?.(msg);
  });
  const fail = err => { readyReject(err); for (const w of waiting.splice(0)) w({ ok: false, error: err.message }); workers.delete(key); };
  child.on('error', fail);
  child.on('exit', code => fail(new Error(`${label} 작업자가 종료됐습니다(${code}).`)));
  let chain = Promise.resolve(), pending = 0;
  // 요청이 남아 있는 동안만 프로세스를 붙잡고, 쉬는 동안에는 서버·테스트 종료를 막지 않는다.
  const hold = on => { for (const h of [child, child.stdout, child.stdin]) on ? h.ref?.() : h.unref?.(); };
  const w = {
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
  workers.set(key, w);
  return w;
}
const meloWorker = () => pyWorker('melo', meloPython(), [join(ROOT, 'scripts/melo_worker.py')], 'MeloTTS');
export function stopMelo() { for (const w of workers.values()) w.child.kill(); workers.clear(); }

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

// 이 Mac에서 도는 최신 한국어 모델들(무료). 앞뒤 무음만 자르고, 문장 안의 쉼은 모델이 만든 그대로 둔다.
const trimEnds = 'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.03,areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08,areverse';
// 말하는 모델(Qwen)은 가끔 문장을 되풀이하거나 끝을 끌어 길어진다. 글자 수로 본 예상보다 훨씬 길면 다시 만든다.
const tooLong = (text, sec) => sec > String(text).replace(/[\s.,?!]/g, '').length / 7 * 1.7 + 0.4;
async function localSynth(worker, req, outWav, label, { checkLength = false } = {}) {
  const raw = tmpFile('wav');
  try {
    for (let attempt = 0; ; attempt++) {
      const res = await worker.request({ ...req, out: raw });
      if (!res.ok) throw new Error(`${label} 실패: ${res.error}`);
      if (!checkLength || attempt >= 2 || !tooLong(req.plain || req.text, await durationOf(raw))) break;
    }
    await ffmpeg(['-i', raw, '-af', trimEnds, '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', outWav]);
  } finally { rmSync(raw, { force: true }); }
}
const ttsScript = () => join(ROOT, 'scripts/tts_worker.py');
const QWEN = {
  custom: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-bf16',
  design: 'mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-bf16',
  base: 'mlx-community/Qwen3-TTS-12Hz-1.7B-Base-bf16',
};
const qwenWorker = kind => pyWorker(`qwen-${kind}`, ttsPython(), [ttsScript(), 'qwen', QWEN[kind]], 'Qwen3-TTS');
export const SUPERTONIC_VOICES = ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'];
export const QWEN_VOICES = ['Sohee', 'Vivian', 'Serena', 'Ryan', 'Aiden', 'Eric', 'Dylan'];

const supertonicTTS = {
  id: 'supertonic',
  name: 'Supertonic 3',
  available: () => existsSync(ttsPython()),
  async synth(text, outWav, opts = {}) {
    const { rate = 1 } = opts;
    const { voice } = ttsFor(opts);
    await localSynth(pyWorker('supertonic', ttsPython(), [ttsScript(), 'supertonic'], 'Supertonic'), { text, voice: SUPERTONIC_VOICES.includes(voice) ? voice : 'F1', speed: rate }, outWav, 'Supertonic');
  },
  async voices() { return SUPERTONIC_VOICES; },
};

const qwenTTS = {
  id: 'qwen',
  name: 'Qwen3-TTS',
  available: () => existsSync(ttsPython()),
  async synth(text, outWav, opts = {}) {
    const { rate = 1 } = opts;
    const { voice, instruct } = ttsFor(opts);
    await localSynth(qwenWorker('custom'), { text, voice: QWEN_VOICES.includes(voice) ? voice : 'Sohee', instruct, speed: rate }, outWav, 'Qwen3-TTS', { checkLength: true });
  },
  async voices() { return QWEN_VOICES; },
};

// 문장 설명으로 만든 목소리. 문장마다 새로 설계하면 목소리가 흔들리므로, 설명당 기준 녹음을 한 번 만들고 그 목소리를 복제해 읽는다.
const REF_TEXT = '세상에는 아직 우리가 모르는 장소가 많아요. 오늘은 숫자 하나로 시작해 볼게요. 정말 그럴까요?';
const refs = new Map();
async function designedRef(instruct) {
  const file = join(dataDir(), 'voices', `design-${createHash('sha1').update(instruct).digest('hex').slice(0, 12)}.wav`);
  const textFile = file.replace(/\.wav$/, '.txt'); // 기준 녹음의 대본. 직접 넣은 녹음이면 그 대본을 쓴다
  const result = () => ({ file, text: existsSync(textFile) ? readFileSync(textFile, 'utf8').trim() : REF_TEXT });
  if (existsSync(file)) return result();
  if (!refs.has(file)) refs.set(file, (async () => {
    mkdirSync(dirname(file), { recursive: true });
    const res = await qwenWorker('design').request({ text: REF_TEXT, instruct, out: file });
    if (!res.ok) throw new Error(`목소리 설계 실패: ${res.error}`);
    return result();
  })().finally(() => refs.delete(file)));
  return refs.get(file);
}
const qwenDesignTTS = {
  id: 'qwen-design',
  name: 'Qwen3-TTS 목소리 설계',
  available: () => existsSync(ttsPython()),
  async synth(text, outWav, opts = {}) {
    const { rate = 1 } = opts;
    const { instruct } = ttsFor(opts);
    const ref = await designedRef(instruct || DEFAULT_INSTRUCT);
    await localSynth(qwenWorker('base'), { text, ref_audio: ref.file, ref_text: ref.text, speed: rate }, outWav, 'Qwen3-TTS', { checkLength: true });
  },
  async voices() { return []; },
};

// Fish Audio S2(로컬, 연구·비상업 무료 / 상업은 별도 라이선스). 기준 녹음으로 목소리를 고정하고, 장면 역할에 맞는 감정 태그를 앞에 붙인다.
// 태그는 읽히지 않고 말투만 바꾼다. 말 속도는 모델이 만든 자연스러운 속도를 그대로 쓴다(늘이고 줄이면 어색해진다).
const FISH_MODEL = 'mlx-community/fish-audio-s2-pro-8bit';
const FISH_TAGS = { hook: '[excited, storytelling]', question: '[curious]', reveal: '[storytelling]', twist: '[low voice, suspense]', payoff: '[satisfied, warm]' };
export const fishVoiceFile = name => join(dataDir(), 'voices', `fish-${name || 'default'}.wav`);
const fishTTS = {
  id: 'fish',
  name: 'Fish Audio S2',
  available: () => existsSync(ttsPython()),
  async synth(text, outWav, opts = {}) {
    const { role } = opts;
    const ref = fishVoiceFile(ttsFor(opts).voice);
    const refText = existsSync(ref) ? readFileSync(ref.replace(/\.wav$/, '.txt'), 'utf8').trim() : '';
    const tag = FISH_TAGS[role] || '';
    await localSynth(pyWorker('fish', ttsPython(), [ttsScript(), 'mlx', FISH_MODEL], 'Fish Audio S2'),
      { text: tag ? `${tag} ${text}` : text, plain: text, ...(existsSync(ref) ? { ref_audio: ref, ref_text: refText } : {}) }, outWav, 'Fish Audio S2', { checkLength: true });
  },
  async voices() { return ['default']; },
};

// VoxCPM2(Apache 2.0 — 수익 창출 채널에도 사용 가능). 기준 녹음(voices/vox-<이름>.wav + .txt)으로 목소리를 고정하고,
// 장면 역할에 맞는 말투 지시를 괄호로 앞에 붙인다(읽히지 않는다). 말 속도는 모델이 만든 그대로.
export const voxPython = () => process.env.YTS_VOX_PYTHON || join(homedir(), '.local/share/ytstudio/voxcpm-venv/bin/python');
const VOX_STYLES = { hook: '생생하고 힘 있게, 이야기를 시작하듯', question: '궁금하다는 듯이', reveal: '이야기를 들려주듯 또렷하게', twist: '목소리를 낮추고 긴장감 있게', payoff: '차분하고 여운 있게' };
export const voxVoiceFile = name => join(dataDir(), 'voices', `vox-${name || 'default'}.wav`);
const VOX_SAMPLE = '안녕? 오늘 정말 이상한 일이 있었어. 내 말 좀 들어 볼래? 진짜 깜짝 놀랄 거야!';
const voxDesigning = new Map();
async function voxCharacterRef({ key, design }) {
  const file = voxVoiceFile(String(key).replace(/[^\w가-힣-]/g, '_'));
  if (existsSync(file) || !design) return file;
  if (!voxDesigning.has(file)) voxDesigning.set(file, (async () => {
    mkdirSync(dirname(file), { recursive: true });
    const res = await pyWorker('voxcpm', voxPython(), [ttsScript(), 'voxcpm'], 'VoxCPM2').request({ text: VOX_SAMPLE, style: design, out: file });
    if (!res.ok) throw new Error(`캐릭터 목소리 설계 실패: ${res.error}`);
    writeFileSync(file.replace(/\.wav$/, '.txt'), VOX_SAMPLE);
    return file;
  })().finally(() => voxDesigning.delete(file)));
  return voxDesigning.get(file);
}

const voxTTS = {
  id: 'voxcpm',
  name: 'VoxCPM2',
  available: () => existsSync(voxPython()),
  async synth(text, outWav, opts = {}) {
    // 캐릭터 대사: 캐릭터 목소리 설명으로 기준 녹음을 한 번 설계해 두고, 이후로는 그 목소리를 복제해 읽는다
    const ref = opts.speaker ? await voxCharacterRef(opts.speaker) : voxVoiceFile(ttsFor(opts).voice);
    const refText = existsSync(ref) ? readFileSync(ref.replace(/\.wav$/, '.txt'), 'utf8').trim() : '';
    await localSynth(pyWorker('voxcpm', voxPython(), [ttsScript(), 'voxcpm'], 'VoxCPM2'),
      { text, plain: text, style: VOX_STYLES[opts.role] || '', ...(existsSync(ref) ? { ref_audio: ref, ref_text: refText } : {}) }, outWav, 'VoxCPM2', { checkLength: true });
  },
  async voices() { return ['default']; },
};

const PROVIDERS = { say: sayTTS, melo: meloTTS, supertonic: supertonicTTS, qwen: qwenTTS, 'qwen-design': qwenDesignTTS, fish: fishTTS, voxcpm: voxTTS };
export const TTS_IDS = Object.keys(PROVIDERS);

/** 기본값: 환경 변수 → 설정 화면에서 고른 음성 → MeloTTS → macOS 음성. */
export function getTTS(id = process.env.YTS_TTS || ttsSettings().provider || (meloTTS.available() ? 'melo' : 'say')) {
  const p = PROVIDERS[id];
  if (!p) throw new Error(`알 수 없는 TTS: ${id}`);
  return p;
}
