// 설정: 외부 API 키와 영상 생성 옵션. 서버의 data/settings.json(본인만 읽기)에만 두고, 화면에는 가려서 보여 준다.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { dataDir } from './paths.mjs';

export const VIDEO_MODELS = {
  fal: [
    { id: 'fal-ai/minimax/hailuo-2.3-fast/standard/image-to-video', name: 'Hailuo 2.3 Fast (768p)', price: '6초 $0.19', clipSec: 6 },
    { id: 'fal-ai/kling-video/v3/standard/image-to-video', name: 'Kling v3 Standard', price: '초당 약 $0.08~', clipSec: 5 },
    { id: 'fal-ai/veo3.1/image-to-video', name: 'Veo 3.1 (소리 없음)', price: '초당 $0.20', clipSec: 4 },
  ],
  local: [
    { id: 'dgrauet/ltx-2.3-mlx-q8', name: 'LTX-2.3 (이 Mac, MLX 8비트)', price: '무료 · 클립당 수 분', clipSec: 4 },
  ],
  comfyui: [
    { id: 'wan2.2-ti2v-5b', name: 'Wan 2.2 5B (윈도우 PC · ComfyUI)', price: '무료 · 클립당 수 분(GPU)', clipSec: 4 },
  ],
  gemini: [
    { id: 'veo-3.1-fast-generate-preview', name: 'Veo 3.1 Fast (Gemini API)', price: 'Google 요금표 참고', clipSec: 4 },
  ],
};

export const TTS_PROVIDERS = ['voxcpm', 'fish', 'melo', 'supertonic', 'qwen', 'qwen-design', 'say'];
export const DEFAULT_INSTRUCT = '30대 한국 남성 다큐멘터리 내레이터. 낮고 따뜻한 목소리, 차분하지만 긴장감 있는 속도, 또박또박한 발음.';

const file = () => process.env.YTS_SETTINGS_FILE || join(dataDir(), 'settings.json');
const DEFAULTS = { falKey: '', geminiKey: '', youtubeClientId: '', youtubeClientSecret: '', video: { provider: 'none', model: VIDEO_MODELS.fal[0].id, maxShots: 4 }, tts: { provider: '', voice: '', instruct: '' } };

export function getSettings() {
  let s = {};
  try { s = existsSync(file()) ? JSON.parse(readFileSync(file(), 'utf8')) : {}; } catch { s = {}; }
  const merged = { ...DEFAULTS, ...s, video: { ...DEFAULTS.video, ...(s.video || {}) }, tts: { ...DEFAULTS.tts, ...(s.tts || {}) } };
  merged.falKey ||= process.env.FAL_KEY || '';
  merged.geminiKey ||= process.env.GEMINI_API_KEY || '';
  return merged;
}

const mask = k => (k ? `${k.slice(0, 4)}…${k.slice(-4)}` : '');

export function publicSettings() {
  const s = getSettings();
  return { falKey: mask(s.falKey), geminiKey: mask(s.geminiKey), hasFal: Boolean(s.falKey), hasGemini: Boolean(s.geminiKey), youtubeClientId: mask(s.youtubeClientId), youtubeClientSecret: mask(s.youtubeClientSecret), hasYoutubeClient: Boolean(s.youtubeClientId && s.youtubeClientSecret), tts: s.tts, ttsProviders: TTS_PROVIDERS, defaultInstruct: DEFAULT_INSTRUCT, video: s.video, models: VIDEO_MODELS };
}

/** 일부만 바꾼다. 키에 빈 문자열을 주면 지운다. 키 값은 그대로 두려면 보내지 않는다. */
export function updateSettings(patch) {
  const s = getSettings();
  let raw = {};
  try { raw = existsSync(file()) ? JSON.parse(readFileSync(file(), 'utf8')) : {}; } catch { raw = {}; }
  for (const k of ['falKey', 'geminiKey', 'youtubeClientId', 'youtubeClientSecret']) if (typeof patch[k] === 'string') raw[k] = patch[k].trim().slice(0, 300);
  if (patch.video) {
    const v = { ...s.video, ...raw.video };
    if (['none', 'fal', 'gemini', 'local', 'comfyui'].includes(patch.video.provider)) v.provider = patch.video.provider;
    if (typeof patch.video.comfyUrl === 'string' && (patch.video.comfyUrl === '' || /^https?:\/\/[\w.:-]+(\/[\w./-]*)?$/.test(patch.video.comfyUrl.trim()))) v.comfyUrl = patch.video.comfyUrl.trim();
    if (typeof patch.video.model === 'string' && /^[\w.\-/]{3,120}$/.test(patch.video.model)) v.model = patch.video.model;
    if (patch.video.maxShots !== undefined) v.maxShots = Math.max(0, Math.min(12, Math.round(Number(patch.video.maxShots)) || 0));
    raw.video = v;
  }
  if (patch.tts) {
    const v = { ...s.tts, ...raw.tts };
    if (patch.tts.provider === '' || TTS_PROVIDERS.includes(patch.tts.provider)) v.provider = patch.tts.provider;
    if (typeof patch.tts.voice === 'string' && /^[A-Za-z0-9_]{0,20}$/.test(patch.tts.voice)) v.voice = patch.tts.voice;
    if (typeof patch.tts.instruct === 'string') v.instruct = patch.tts.instruct.trim().slice(0, 300);
    raw.tts = v;
  }
  mkdirSync(dirname(file()), { recursive: true });
  writeFileSync(file(), JSON.stringify(raw, null, 2));
  chmodSync(file(), 0o600);
  return publicSettings();
}
