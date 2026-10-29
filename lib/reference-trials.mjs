// Fixed local package trials for research colleagues; never a shell or publishing API.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { dataDir, FFMPEG, ROOT } from './paths.mjs';
import { run } from './proc.mjs';

export const TRIAL_TOOLS = ['yt_dlp', 'google_api_python_client', 'youtube_transcript_api', 'pyscenedetect', 'whisperx', 'qwen3_vl'];
const hash = value => createHash('sha256').update(value).digest('hex');
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);
const stamp = () => new Date().toISOString();
const safeError = error => String(error?.message || error).replace(/(key|token|password|authorization)=([^&\s]+)/gi, '$1=[redacted]').replace(/\/(?:Users|home|private|tmp|var)\/[^\s"']+/g, '[local path]').slice(-1800);

export function trialOptions(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !['start_seconds', 'duration_seconds', 'retry'].includes(k))) throw new Error('지원하지 않는 시험 인자입니다.');
  if ('retry' in body && typeof body.retry !== 'boolean') throw new Error('retry는 boolean이어야 합니다.');
  const start = body.start_seconds ?? 0, duration = body.duration_seconds ?? 20;
  if (![start, duration].every(v => typeof v === 'number' && Number.isFinite(v)) || start < 0 || duration <= 0 || start + duration > 180) throw new Error('시험 구간은 0~180초 안의 양수 길이여야 합니다.');
  return { start_seconds: start, duration_seconds: duration };
}

export class ReferenceTrials {
  constructor({ directory = join(dataDir(), 'reference-trials'), execute = run, root = ROOT, ffmpeg = FFMPEG, node = process.execPath, python, whisperPython, vlmPython } = {}) {
    this.directory = directory; this.execute = execute; this.root = root; this.ffmpeg = ffmpeg; this.node = node;
    this.python = python || process.env.YTS_RESEARCH_PYTHON || join(homedir(), '.local/share/ytstudio/research-venv/bin/python');
    this.whisperPython = whisperPython || process.env.YTS_RESEARCH_WHISPERX_PYTHON || join(homedir(), '.local/share/ytstudio/research-whisperx-venv/bin/python');
    this.vlmPython = vlmPython || process.env.YTS_RESEARCH_VLM_PYTHON || join(homedir(), '.local/share/ytstudio/research-vlm-venv/bin/python');
    this.running = new Map(); this.queue = Promise.resolve();
    // One service owns this directory. Recover even jobs which nobody queries after restart.
    if (existsSync(directory)) for (const id of readdirSync(directory)) if (validId(id)) {
      for (const key of readdirSync(this.folder(id))) if (/^[a-f0-9]{16}$/.test(key)) this.recover(join(this.folder(id), key));
    }
  }
  folder(id) { if (!validId(id)) throw new Error('영상 ID가 올바르지 않습니다.'); return join(this.directory, id); }
  cleanup(folder) {
    for (const name of readdirSync(folder)) if (/^(source\.|clip\.mp4$|audio\.wav$|request\.json$)/.test(name)) rmSync(join(folder, name), { force: true });
  }
  recover(folder) {
    if (!existsSync(join(folder, 'result.json'))) return;
    const report = JSON.parse(readFileSync(join(folder, 'result.json'), 'utf8'));
    this.cleanup(folder);
    if (report.status === 'running') {
      report.status = 'failed'; report.phase = 'interrupted'; report.finished_at = stamp();
      report.error = '실행기가 종료됐습니다. 실제 결과를 보존했습니다. 재시험은 retry=true로 명시적으로 요청하세요.';
      this.save(folder, report);
    }
  }
  read(id) {
    const folder = this.folder(id), pointer = join(folder, 'latest.json');
    if (!existsSync(pointer)) return null;
    const key = JSON.parse(readFileSync(pointer, 'utf8')).key;
    if (!/^[a-f0-9]{16}$/.test(key)) throw new Error('시험 기록이 올바르지 않습니다.');
    if (!this.running.has(id)) this.recover(join(folder, key));
    return JSON.parse(readFileSync(join(folder, key, 'result.json'), 'utf8'));
  }
  sheetFile(id) {
    const report = this.read(id);
    if (!report?.sheet) return null;
    const file = join(this.folder(id), report.job_id, 'sheet.png');
    if (!existsSync(file) || statSync(file).size > 20 * 1024 * 1024 || hash(readFileSync(file)) !== report.sheet.sha256) throw new Error('관측 PNG 원본을 확인할 수 없습니다.');
    return file;
  }
  save(folder, report) {
    report.observed_at = stamp(); delete report.content_hash;
    report.content_hash = hash(JSON.stringify(report));
    const tmp = join(folder, 'result.json.tmp'); writeFileSync(tmp, JSON.stringify(report, null, 2), { mode: 0o600 }); renameSync(tmp, join(folder, 'result.json'));
  }
  environmentFingerprint() {
    return [this.python, this.whisperPython, this.vlmPython].map(p => {
      const dir = join(p, '../../lib/python3.12/site-packages');
      try { return readdirSync(dir).filter(n => n.endsWith('.dist-info')).sort().join(','); } catch { return 'not-installed'; }
    }).join('|');
  }
  start(id, body = {}) {
    const folder = this.folder(id), options = trialOptions(body);
    if (process.env.YTS_LLM === 'mock' && this.execute === run) throw new Error('mock 모드에서는 실제 공급자 시험을 실행하지 않습니다.');
    if (this.running.has(id)) {
      const active = this.read(id), scope = active.request_options || active.input;
      if (scope.start_seconds !== options.start_seconds || scope.duration_seconds !== options.duration_seconds) {
        const error = new Error('같은 영상의 다른 구간을 시험 중입니다. 완료 후 요청하세요.'); error.status = 409; throw error;
      }
      return active;
    }
    const recipe = readFileSync(join(this.root, 'scripts/reference_trial_worker.py'));
    const recipeKey = hash(JSON.stringify([options, hash(recipe), this.environmentFingerprint(), Boolean(process.env.YTS_YOUTUBE_API_KEY)])).slice(0, 16);
    const previous = this.read(id);
    if ((previous?.recipe_key || previous?.job_id) === recipeKey && !body.retry && ['completed', 'failed'].includes(previous.status)) return previous;
    const key = body.retry ? hash(recipeKey + randomUUID()).slice(0, 16) : recipeKey;
    const job = join(folder, key);
    if (!body.retry && existsSync(join(job, 'result.json'))) {
      this.recover(job);
      writeFileSync(join(folder, 'latest.json'), JSON.stringify({ key }), { mode: 0o600 });
      return this.read(id);
    }
    mkdirSync(job, { recursive: true, mode: 0o700 });
    const report = { video_id: id, job_id: key, recipe_key: recipeKey, request_options: options, status: 'running', phase: 'queued', created_at: stamp(), input: { video_id: id, url: `https://www.youtube.com/shorts/${id}`, ...options }, versions: {}, results: {} };
    this.save(job, report); writeFileSync(join(folder, 'latest.json'), JSON.stringify({ key }), { mode: 0o600 });
    this.running.set(id, key);
    const task = this.queue.catch(() => {}).then(() => this.perform(id, job, report, options))
      .catch(error => { report.status = 'failed'; report.phase = 'failed'; report.finished_at = stamp(); report.error = safeError(error); this.save(job, report); })
      .finally(() => this.running.delete(id));
    this.queue = task; return report;
  }
  async perform(id, folder, report, options) {
    const requestFile = join(folder, 'request.json');
    const request = { video_id: id, directory: folder, ffmpeg: this.ffmpeg, node: this.node, ...options, clip: join(folder, 'clip.mp4'), audio: join(folder, 'audio.wav') };
    const env = { PATH: dirname(this.ffmpeg) + delimiter + (process.env.PATH || ''), HOME: homedir(), TOKENIZERS_PARALLELISM: 'false', HF_HUB_DISABLE_PROGRESS_BARS: '1', HF_HUB_ETAG_TIMEOUT: '15', HF_HUB_DOWNLOAD_TIMEOUT: '60', YTS_YOUTUBE_API_KEY: process.env.YTS_YOUTUBE_API_KEY || '' };
    const writeRequest = () => writeFileSync(requestFile, JSON.stringify(request), { mode: 0o600 });
    const worker = async (tool, python = this.python) => {
      report.phase = tool; this.save(folder, report); writeRequest();
      try {
        const raw = await this.execute(python, [join(this.root, 'scripts/reference_trial_worker.py'), tool, requestFile], { env, timeout: 15 * 60_000 });
        if (Buffer.byteLength(raw) > 2 * 1024 * 1024) throw new Error('시험 응답이 너무 큽니다.');
        const result = JSON.parse(raw);
        if (!['passed', 'failed', 'unavailable'].includes(result.status)) throw new Error('시험 결과 형식이 올바르지 않습니다.');
        return result;
      } catch (error) { return { status: 'unavailable', error: safeError(error) }; }
    };
    try {
      try { report.versions.ffmpeg = String(await this.execute(this.ffmpeg, ['-version'], { timeout: 10_000 })).split('\n')[0]; }
      catch (error) { report.versions.ffmpeg = null; report.media_error = safeError(error); }
      report.results.yt_dlp = await worker('yt_dlp');
      let mediaReady = false, audioReady = false;
      if (report.results.yt_dlp.status === 'passed') {
        try {
        const output = report.results.yt_dlp.output;
        if (!/^source\.(mp4|webm|mkv)$/.test(output?.source_file || '') || !/^[a-f0-9]{64}$/.test(output?.source_sha256 || '')) throw new Error('다운로드 원본 식별자를 확인할 수 없습니다.');
        if (!(options.start_seconds < output.duration_seconds)) throw new Error('시작 시각이 실제 영상 길이를 벗어났습니다.');
        request.duration_seconds = Math.min(options.duration_seconds, output.duration_seconds - options.start_seconds);
        report.input = { ...report.input, ...output, duration_seconds: request.duration_seconds, source_duration_seconds: output.duration_seconds, source_observed_at: stamp() };
        const source = join(folder, output.source_file);
        if (statSync(source).size > 200 * 1024 * 1024 || hash(readFileSync(source)) !== output.source_sha256) throw new Error('정확한 다운로드 바이트를 확인할 수 없습니다.');
        try {
          await this.execute(this.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(request.start_seconds), '-i', source, '-t', String(request.duration_seconds), '-vf', 'scale=480:-2', '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac', request.clip], { timeout: 180_000 });
          report.input.clip_sha256 = hash(readFileSync(request.clip));
          mediaReady = true;
          try {
            await this.execute(this.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', request.clip, '-vn', '-ac', '1', '-ar', '16000', request.audio], { timeout: 90_000 });
            report.input.audio_sha256 = hash(readFileSync(request.audio));
            audioReady = true;
          } catch (error) { report.audio_error = safeError(error); }
          const sheet = await worker('sheet');
          if (sheet.status === 'passed' && sheet.output?.filename === 'sheet.png' && hash(readFileSync(join(folder, 'sheet.png'))) === sheet.output.sha256) report.sheet = sheet.output;
          else report.sheet_error = sheet.error || '관측 PNG 해시가 일치하지 않습니다.';
        } catch (error) { report.media_error = safeError(error); }
        } catch (error) { report.media_error = safeError(error); }
      }
      // Independent read trials still run when one downloader/provider fails.
      for (const tool of ['google_api_python_client', 'youtube_transcript_api', 'pyscenedetect', 'whisperx', 'qwen3_vl']) {
        report.results[tool] = (!mediaReady && ['pyscenedetect', 'whisperx', 'qwen3_vl'].includes(tool)) || (!audioReady && tool === 'whisperx')
          ? { status: 'unavailable', reason: tool === 'whisperx' ? 'source_audio_unavailable' : 'source_media_unavailable', scope: 'Not evaluated; this is not poor content quality.' }
          : await worker(tool, tool === 'whisperx' ? this.whisperPython : tool === 'qwen3_vl' ? this.vlmPython : this.python);
      }
      for (const [tool, result] of Object.entries(report.results)) report.versions[tool] = result.version ?? null;
      report.status = 'completed'; report.phase = 'finished'; report.finished_at = stamp();
      report.limits = ['Candidate statuses describe actual execution, not universal accuracy.', 'Optional failures do not imply poor source-video quality.', 'No upload, original-video rewrite, account authentication or paid service is performed.'];
      this.save(folder, report);
    } finally {
      this.cleanup(folder);
    }
  }
}

export const referenceTrials = new ReferenceTrials();
