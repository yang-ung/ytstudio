// 이미지 → 영상: 샷의 AI 사진을 움직이는 짧은 영상으로 만든다(fal.ai 또는 Gemini API의 Veo).
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { ffmpeg, run } from './proc.mjs';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { FFMPEG } from './paths.mjs';
import { getSettings, VIDEO_MODELS } from './settings.mjs';
import { comfyGenerate } from './comfy.mjs';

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

// 이 Mac에서 LTX-2(MLX)로 만든다: 무료, 대신 클립당 몇 분. 한 번에 하나씩만 돈다(메모리).
export const ltxCli = () => process.env.YTS_LTX_CLI || join(homedir(), '.local/share/ytstudio/ltx-2-mlx/.venv/bin/ltx-2-mlx');
let localChain = Promise.resolve();
async function viaLocal({ model, imagePath, prompt, format, out }) {
  const [W, H] = format === 'short' ? [544, 960] : [960, 544];
  // CRF 0 uses the original image; the CLI's redundant pipe re-encode can deadlock on macOS.
  const job = localChain.then(() => run(ltxCli(), ['generate', '--model', model, '--distilled', '--image', imagePath, '0', '1', '0', '--prompt', prompt,
    '--height', String(H), '--width', String(W), '--frames', '97', '--frame-rate', '24', '--seed', '7', '-o', out],
  { env: { ...process.env, PATH: `${dirname(FFMPEG)}:${process.env.PATH}` }, timeout: 20 * 60_000 }));
  localChain = job.catch(() => {});
  await job;
  if (!existsSync(out)) throw new Error('로컬 모델이 영상을 만들지 못했습니다.');
  return out;
}

export function videoReady() {
  const s = getSettings();
  const v = s.video;
  if (v.provider === 'fal' && s.falKey && v.maxShots > 0) return { provider: 'fal', key: s.falKey, model: v.model, maxShots: v.maxShots };
  if (v.provider === 'gemini' && s.geminiKey && v.maxShots > 0) return { provider: 'gemini', key: s.geminiKey, model: v.model, maxShots: v.maxShots };
  if (v.provider === 'local' && existsSync(ltxCli()) && v.maxShots > 0) return { provider: 'local', model: v.model, maxShots: v.maxShots };
  if (v.provider === 'comfyui' && v.comfyUrl && v.maxShots > 0) return { provider: 'comfyui', url: v.comfyUrl, model: v.model, maxShots: v.maxShots };
  return null;
}

export async function animatePhoto(photoPath, prompt, { format, out }) {
  const cfg = videoReady();
  if (!cfg) throw new Error('영상 생성이 설정되지 않았습니다.');
  if (cfg.provider === 'local') await viaLocal({ model: cfg.model, imagePath: photoPath, prompt, format, out });
  else if (cfg.provider === 'comfyui') {
    // 윈도우 PC가 꺼져 있거나 연결이 안 되면 이 Mac의 LTX로 대신 만든다
    try { await comfyGenerate({ url: cfg.url, imagePath: photoPath, prompt, format, out }); }
    catch (e) {
      if (!existsSync(ltxCli())) throw e;
      await viaLocal({ model: VIDEO_MODELS.local[0].id, imagePath: photoPath, prompt, format, out });
      return { path: out, provider: 'local', model: VIDEO_MODELS.local[0].id, name: `${VIDEO_MODELS.local[0].name} (PC 연결 실패로 대체: ${e.message.slice(0, 80)})` };
    }
  } else {
    const image = await dataUri(photoPath);
    await (cfg.provider === 'fal' ? viaFal : viaGemini)({ key: cfg.key, model: cfg.model, image, prompt, format, out });
  }
  const info = Object.values(VIDEO_MODELS).flat().find(m => m.id === cfg.model);
  return { path: out, provider: cfg.provider, model: cfg.model, name: info?.name || cfg.model };
}

/** 움직임 크기: 이웃 프레임 차이의 평균 밝기(0~255). 1 안팎이면 사진 확대 수준, 5 이상이면 눈에 띄는 영상. */
export async function motionOf(file) {
  try {
    const out = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'scale=128:-2,tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-']);
    const v = [...out.matchAll(/YAVG=([\d.]+)/g)].map(m => Number(m[1]));
    return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) : null;
  } catch { return null; }
}

/** 영상으로 만들 샷 고르기: 움직임 묘사가 있는 샷 → 첫 장면 첫 샷 → 드러내기 샷 순서로 최대 n개. */
export function pickMotionShots(scenes, n) {
  const shots = scenes.flatMap((s, si) => (s.shots || []).filter(sh => sh.block === 'photo' && sh.frames > 0 && sh.photo?.path && !['plain', 'screen'].includes(sh.photo.source)).map((sh, k) => ({ sh, si, k })));
  const score = ({ sh, si, k }) => (sh.motion ? 4 : 0) + (sh.image?.cast ? 2 : 0) + (si === 0 && k === 0 ? 3 : 0) + (/^reveal/.test(sh.camera) ? 2 : 0) + (sh.durationSec >= 2.5 ? 1 : 0);
  return shots.filter(x => score(x) > 0).sort((a, b) => score(b) - score(a)).slice(0, n).map(x => x.sh);
}
