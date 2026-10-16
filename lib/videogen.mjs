// 이미지 → 영상: 샷의 AI 사진을 움직이는 짧은 영상으로 만든다(fal.ai 또는 Gemini API의 Veo).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ffmpeg } from './proc.mjs';
import { getSettings, VIDEO_MODELS } from './settings.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function dataUri(photoPath) {
  const small = join(tmpdir(), `yts-i2v-${process.pid}-${Date.now()}.jpg`);
  await ffmpeg(['-i', photoPath, '-vf', 'scale=1080:-2', '-q:v', '3', small]);
  return `data:image/jpeg;base64,${readFileSync(small).toString('base64')}`;
}

async function download(url, out, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`영상 내려받기 실패(${res.status})`);
  writeFileSync(out, Buffer.from(await res.arrayBuffer()));
  return out;
}

/** 모델마다 입력 이름이 다르다. */
export function falInput(model, { image, prompt, format }) {
  if (model.includes('kling-video')) return { start_image_url: image, prompt, duration: '5', generate_audio: false, negative_prompt: 'blur, distort, low quality, text, watermark' };
  if (model.includes('veo3')) return { image_url: image, prompt, duration: '4s', aspect_ratio: format === 'short' ? '9:16' : '16:9', resolution: '720p', generate_audio: false };
  return { image_url: image, prompt, duration: '6', prompt_optimizer: true }; // Hailuo
}

async function viaFal({ key, model, image, prompt, format, out }) {
  const H = { Authorization: `Key ${key}`, 'Content-Type': 'application/json' };
  const base = process.env.YTS_FAL_QUEUE || 'https://queue.fal.run';
  const sub = await fetch(`${base}/${model}`, { method: 'POST', headers: H, body: JSON.stringify(falInput(model, { image, prompt, format })) });
  if (!sub.ok) throw new Error(`fal 요청 실패(${sub.status}): ${(await sub.text()).slice(0, 200)}`);
  const { status_url, response_url } = await sub.json();
  const deadline = Date.now() + 10 * 60_000;
  for (;;) {
    if (Date.now() > deadline) throw new Error('fal 영상 생성이 10분을 넘겼습니다.');
    await sleep(4000);
    const st = await (await fetch(status_url, { headers: H })).json();
    if (st.status === 'COMPLETED') break;
    if (st.status === 'FAILED' || st.error) throw new Error(`fal 생성 실패: ${JSON.stringify(st.error || st).slice(0, 200)}`);
  }
  const result = await (await fetch(response_url, { headers: H })).json();
  if (!result?.video?.url) throw new Error(`fal 결과에 영상이 없습니다: ${JSON.stringify(result).slice(0, 200)}`);
  return download(result.video.url, out);
}

async function viaGemini({ key, model, image, prompt, format, out }) {
  const base = process.env.YTS_GEMINI_API || 'https://generativelanguage.googleapis.com/v1beta';
  const H = { 'x-goog-api-key': key, 'Content-Type': 'application/json' };
  const [, mime, b64] = image.match(/^data:([^;]+);base64,(.*)$/) || [];
  const res = await fetch(`${base}/models/${model}:predictLongRunning`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ instances: [{ prompt, image: { bytesBase64Encoded: b64, mimeType: mime } }], parameters: { aspectRatio: format === 'short' ? '9:16' : '16:9', durationSeconds: 4 } }),
  });
  if (!res.ok) throw new Error(`Gemini 요청 실패(${res.status}): ${(await res.text()).slice(0, 200)}`);
  let op = await res.json();
  const deadline = Date.now() + 10 * 60_000;
  while (!op.done) {
    if (Date.now() > deadline) throw new Error('Veo 영상 생성이 10분을 넘겼습니다.');
    await sleep(6000);
    op = await (await fetch(`${base}/${op.name}`, { headers: H })).json();
  }
  if (op.error) throw new Error(`Veo 생성 실패: ${JSON.stringify(op.error).slice(0, 200)}`);
  const uri = op.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
  if (!uri) throw new Error('Veo 결과에 영상이 없습니다.');
  return download(uri, out, { 'x-goog-api-key': key });
}

export function videoReady() {
  const s = getSettings();
  const v = s.video;
  if (v.provider === 'fal' && s.falKey && v.maxShots > 0) return { provider: 'fal', key: s.falKey, model: v.model, maxShots: v.maxShots };
  if (v.provider === 'gemini' && s.geminiKey && v.maxShots > 0) return { provider: 'gemini', key: s.geminiKey, model: v.model, maxShots: v.maxShots };
  return null;
}

export async function animatePhoto(photoPath, prompt, { format, out }) {
  const cfg = videoReady();
  if (!cfg) throw new Error('영상 생성이 설정되지 않았습니다.');
  const image = await dataUri(photoPath);
  const fn = cfg.provider === 'fal' ? viaFal : viaGemini;
  await fn({ key: cfg.key, model: cfg.model, image, prompt, format, out });
  const info = [...VIDEO_MODELS.fal, ...VIDEO_MODELS.gemini].find(m => m.id === cfg.model);
  return { path: out, provider: cfg.provider, model: cfg.model, name: info?.name || cfg.model };
}

/** 영상으로 만들 샷 고르기: 움직임 묘사가 있는 샷 → 첫 장면 첫 샷 → 드러내기 샷 순서로 최대 n개. */
export function pickMotionShots(scenes, n) {
  const shots = scenes.flatMap((s, si) => (s.shots || []).filter(sh => sh.block === 'photo' && sh.frames > 0 && sh.photo?.path && sh.photo.source !== 'plain').map((sh, k) => ({ sh, si, k })));
  const score = ({ sh, si, k }) => (sh.motion ? 4 : 0) + (si === 0 && k === 0 ? 3 : 0) + (/^reveal/.test(sh.camera) ? 2 : 0) + (sh.durationSec >= 2.5 ? 1 : 0);
  return shots.filter(x => score(x) > 0).sort((a, b) => score(b) - score(a)).slice(0, n).map(x => x.sh);
}
