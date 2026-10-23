// ComfyUI(윈도우 RTX PC 등)에서 이미지→영상을 만든다. 워크플로(API 형식 JSON)의 {{자리}}를 채워 큐에 넣고, 끝나면 영상을 받아 온다.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ROOT } from './paths.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
export const DEFAULT_WORKFLOW = () => join(ROOT, 'comfy', 'wan22-ti2v-5b.json');
const NEGATIVE = '흐릿함, 일그러진 얼굴, 손가락 이상, 글자, 자막, 워터마크, 정지 화면, 저화질, blurry, distorted, text, watermark, static';

/** 워크플로의 자리를 채운다. 숫자 자리("{{WIDTH}}")는 따옴표째 숫자로 바꾼다. */
export function fillWorkflow(json, values) {
  let s = typeof json === 'string' ? json : JSON.stringify(json);
  for (const [k, v] of Object.entries(values)) {
    s = typeof v === 'number' ? s.split(`"{{${k}}}"`).join(String(v)) : s.split(`{{${k}}}`).join(JSON.stringify(String(v)).slice(1, -1));
  }
  return JSON.parse(s);
}

async function api(url, path, init = {}, timeout = 30_000) {
  const res = await fetch(`${url.replace(/\/$/, '')}${path}`, { ...init, signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`ComfyUI ${path} 실패(${res.status}): ${(await res.text().catch(() => '')).slice(0, 200)}`);
  return res;
}

export async function comfyCheck(url) {
  const j = await (await api(url, '/system_stats', {}, 8000)).json();
  const gpu = j.devices?.[0];
  return { ok: true, comfy: j.system?.comfyui_version || '', gpu: gpu ? `${gpu.name} (VRAM ${Math.round((gpu.vram_total || 0) / 2 ** 30)}GB)` : '' };
}

/** 이미지 한 장 → 영상 파일. 클립 길이는 약 4초(97프레임, 24fps). */
export async function comfyGenerate({ url, workflowFile = DEFAULT_WORKFLOW(), imagePath, prompt, format, out, timeoutMin = 30 }) {
  const form = new FormData();
  form.append('image', new Blob([readFileSync(imagePath)]), `yts-${Date.now()}-${basename(imagePath)}`);
  form.append('overwrite', 'true');
  const up = await (await api(url, '/upload/image', { method: 'POST', body: form }, 60_000)).json();
  const [W, H] = format === 'short' ? [704, 1280] : [1280, 704];
  const workflow = fillWorkflow(readFileSync(workflowFile, 'utf8'), {
    IMAGE: up.subfolder ? `${up.subfolder}/${up.name}` : up.name, PROMPT: prompt, NEGATIVE, WIDTH: W, HEIGHT: H, LENGTH: 97,
    SEED: Math.floor(Math.random() * 2 ** 31), PREFIX: `ytstudio/clip-${Date.now()}`,
  });
  const { prompt_id: id, node_errors: errors } = await (await api(url, '/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: workflow, client_id: 'ytstudio' }) })).json();
  if (!id) throw new Error(`ComfyUI가 작업을 받지 않았습니다: ${JSON.stringify(errors || {}).slice(0, 200)}`);
  const deadline = Date.now() + timeoutMin * 60_000;
  for (;;) {
    if (Date.now() > deadline) throw new Error(`ComfyUI가 ${timeoutMin}분 안에 끝내지 못했습니다.`);
    await sleep(3000);
    const h = (await (await api(url, `/history/${id}`)).json())[id];
    if (!h) continue;
    if (h.status?.status_str === 'error') throw new Error(`ComfyUI 실행 오류: ${JSON.stringify(h.status.messages?.find(m => m[0] === 'execution_error')?.[1]?.exception_message || '').slice(0, 200)}`);
    const files = Object.values(h.outputs || {}).flatMap(o => [...(o.videos || []), ...(o.gifs || []), ...(o.images || [])]).filter(f => /\.(mp4|webm|mov)$/i.test(f.filename));
    if (!files.length) { if (h.status?.completed) throw new Error('ComfyUI 결과에 영상이 없습니다(워크플로의 저장 노드 확인).'); continue; }
    const f = files[0];
    const q = new URLSearchParams({ filename: f.filename, subfolder: f.subfolder || '', type: f.type || 'output' });
    writeFileSync(out, Buffer.from(await (await api(url, `/view?${q}`, {}, 120_000)).arrayBuffer()));
    return out;
  }
}
