import { createServer } from 'node:http';
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, relative, resolve, sep } from 'node:path';
import { ROOT, dataDir, projectDir } from './lib/paths.mjs';
import { loadTemplates, templateSummary, FORMATS } from './lib/templates.mjs';
import { createProject, deleteProject, getProject, listProjects, saveProject } from './lib/db.mjs';
import { STEPS, STEP_LABELS, isRunning, nextSteps, redoScene, startJob, recoverInterruptedJobs } from './lib/pipeline.mjs';
import { getLLM } from './providers/llm.mjs';
import { hasCodexLogin } from './providers/codex-auth.mjs';
import { imageProvider } from './providers/image.mjs';
import { getTTS } from './providers/tts.mjs';
import { YT_CATEGORIES, googleTrends, suggestTopics, youtubePopular } from './lib/trends.mjs';
import { DEFAULT_TOPICS, getEval, listEvals, startEval } from './lib/evals.mjs';
import { publicSettings, updateSettings } from './lib/settings.mjs';
import { stripSpeakers } from './lib/dialogue.mjs';
import { comfyCheck } from './lib/comfy.mjs';
import { CHART_CATEGORIES, CHART_PERIODS, getReference, listReferences, referenceStructure, shortsChart, startAnalysis } from './lib/references.mjs';
import { referenceTrials } from './lib/reference-trials.mjs';
import { PRIVACY, authUrl, disconnect, finishAuth, uploadVideo, youtubeStatus } from './lib/youtube.mjs';
import { COOKIE, allowLoginAttempt, authEnabled, checkInvite, checkPassword, clearLoginAttempts, cookieValue, issueSession, validSession } from './lib/auth.mjs';

const PUBLIC_ORIGIN = process.env.YTS_PUBLIC_ORIGIN || '';
const PUBLIC_FILES = new Set(['/login.html', '/style.css']);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4', '.wav': 'audio/wav', '.json': 'application/json' };
const UPLOAD_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
const MAX_UPLOAD = 20 * 1024 * 1024;

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};

async function readBody(req, limit = 2 * 1024 * 1024) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw new HttpError(413, '요청이 너무 큽니다.'); chunks.push(c); }
  return Buffer.concat(chunks);
}
const readJson = async req => { const b = await readBody(req); try { return b.length ? JSON.parse(b) : {}; } catch { throw new HttpError(400, 'JSON 형식이 아닙니다.'); } };

function mediaUrl(id, path) {
  if (!path) return null;
  const rel = relative(join(dataDir(), 'projects', String(id)), path);
  if (rel.startsWith('..') || rel.includes(`..${sep}`)) return null;
  return `/media/${id}/${rel.split(sep).map(encodeURIComponent).join('/')}?v=${existsSync(path) ? Math.round(statSync(path).mtimeMs) : 0}`;
}

function view(p) {
  if (!p) return p;
  const scenes = (p.data.scenes || []).map(s => ({
    ...s,
    shots: (s.shots || []).map(sh => ({ ...sh, clip: sh.clip && { name: sh.clip.name, url: mediaUrl(p.id, sh.clip.path) }, photo: sh.photo && { source: sh.photo.source, credit: sh.photo.credit || null, warnings: sh.photo.warnings || [], qaFix: sh.photo.qaFix || null, url: mediaUrl(p.id, sh.photo.path) }, visual: sh.visual && { kind: sh.visual.kind, warnings: sh.visual.warnings || [], url: mediaUrl(p.id, sh.visual.posterPath || sh.visual.assetPath), clipUrl: sh.visual.kind === 'motion' ? mediaUrl(p.id, sh.visual.assetPath) : null } })),
    voice: s.voice && { durationSec: s.voice.durationSec, cues: s.voice.cues, url: mediaUrl(p.id, s.voice.audioPath) },
    visual: s.visual && { kind: s.visual.kind, locked: Boolean(s.visual.locked), warnings: s.visual.warnings || [], url: mediaUrl(p.id, s.visual.assetPath) },
  }));
  const render = p.data.render && { ...p.data.render, url: mediaUrl(p.id, p.data.render.path), path: undefined };
  const pkg = p.data.package && { ...p.data.package, thumbnailUrl: mediaUrl(p.id, p.data.package.thumbnailPath), thumbnailPath: undefined };
  const youtube = uploads.has(p.id) ? { ...p.data.youtube, status: 'uploading', progress: uploads.get(p.id) } : p.data.youtube;
  return { ...p, running: isRunning(p.id), data: { ...p.data, scenes, render, package: pkg, youtube } };
}

const topicJobs = new Map(); // 웹 검색 주제 찾기 결과(6시간)
const uploads = new Map(); // 프로젝트 id → 업로드 진행률(%)
const redirectUri = req => `${PUBLIC_ORIGIN || `http://${req.headers.host}`}/api/youtube/callback`;

/** 완성 영상을 유튜브에 올린다. 오래 걸릴 수 있어 백그라운드로 돌리고 결과는 프로젝트에 남긴다. */
function startUpload(p, meta) {
  uploads.set(p.id, 0);
  uploadVideo({ path: p.data.render.path, thumbnailPath: p.data.package?.thumbnailPath, madeForKids: Boolean(loadTemplates().get(p.templateId)?.madeForKids), ...meta, onProgress: n => uploads.set(p.id, n) })
    .then(r => ({ status: 'done', ...r }), e => ({ status: 'error', error: e.message }))
    .then(result => {
      const fresh = getProject(p.id);
      if (fresh) { fresh.data.youtube = { ...result, at: new Date().toISOString(), history: [...(fresh.data.youtube?.history || []), ...(result.videoId ? [{ videoId: result.videoId, at: new Date().toISOString() }] : [])] }; saveProject(fresh); }
      uploads.delete(p.id);
    });
}

function mustProject(id) {
  const p = getProject(Number(id));
  if (!p) throw new HttpError(404, '프로젝트가 없습니다.');
  return p;
}
const notRunning = p => { if (isRunning(p.id)) throw new HttpError(409, '작업이 끝난 뒤 다시 시도하세요.'); };

const SAMPLE_FILE = /^[A-Za-z0-9._-]+\.(mp4|webm|png|jpg)$/;
const samplesDir = () => join(dataDir(), 'samples');

/** 비교용 샘플 목록(samples.json). 그룹마다 같은 장면의 여러 버전을 나란히 보여 준다. */
function listSamples() {
  const file = join(samplesDir(), 'samples.json');
  if (!existsSync(file)) return [];
  let groups;
  try { groups = JSON.parse(readFileSync(file, 'utf8')); } catch { return []; }
  return (Array.isArray(groups) ? groups : []).map(g => ({
    id: String(g.id || ''), title: String(g.title || ''), description: String(g.description || ''), createdAt: g.createdAt || null, layout: g.layout === 'pairs' ? 'pairs' : 'grid',
    items: (Array.isArray(g.items) ? g.items : []).filter(it => SAMPLE_FILE.test(String(it.file || '')) && existsSync(join(samplesDir(), it.file))).map(it => ({
      label: String(it.label || it.file), note: String(it.note || ''), pair: String(it.pair || ''), marks: (Array.isArray(it.marks) ? it.marks : []).map(Number).filter(Number.isFinite).slice(0, 12),
      poster: SAMPLE_FILE.test(String(it.poster || '')) && existsSync(join(samplesDir(), it.poster)) ? `/samples-media/${encodeURIComponent(it.poster)}` : null,
      url: `/samples-media/${encodeURIComponent(it.file)}?v=${Math.round(statSync(join(samplesDir(), it.file)).mtimeMs)}`,
    })),
  })).filter(g => g.items.length);
}

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // after 'api'
  const m = req.method;
  if (parts[0] === 'reference-trials' && parts.length === 2) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(parts[1])) throw new HttpError(400, '영상 ID가 올바르지 않습니다.');
    if (m === 'GET') { const result = referenceTrials.read(parts[1]); if (!result) throw new HttpError(404, '시험 결과가 없습니다.'); return send(res, 200, result); }
    if (m === 'POST') {
      const body = await readJson(req);
      try { return send(res, 202, referenceTrials.start(parts[1], body)); }
      catch (error) { throw new HttpError(error.status === 409 ? 409 : 400, error.message); }
    }
  }
  if (m === 'GET' && parts[0] === 'status') {
    const llm = getLLM();
    let voices = [];
    try { voices = await getTTS().voices(); } catch {}
    return send(res, 200, { llm: llm.name, model: llm.model, codexLogin: hasCodexLogin(), image: imageProvider() ? 'openai(ChatGPT 로그인)' : '없음(카드로 대체)', tts: getTTS().name, voices, steps: STEPS, stepLabels: STEP_LABELS });
  }
  if (parts[0] === 'video' && parts[1] === 'comfy-check' && m === 'POST') { // 윈도우 PC ComfyUI 연결 확인
    const { url: u } = await readJson(req);
    try { return send(res, 200, await comfyCheck(String(u || publicSettings().video.comfyUrl || ''))); } catch (e) { return send(res, 200, { ok: false, error: e.message }); }
  }
  if (parts[0] === 'settings') {
    if (m === 'GET') return send(res, 200, publicSettings());
    if (m === 'PUT') return send(res, 200, updateSettings(await readJson(req)));
  }
  if (parts[0] === 'youtube') {
    if (m === 'GET' && !parts[1]) return send(res, 200, { ...youtubeStatus(), redirectUri: redirectUri(req) });
    if (m === 'POST' && parts[1] === 'connect') {
      try { return send(res, 200, { url: authUrl(redirectUri(req)) }); } catch (e) { throw new HttpError(400, e.message); }
    }
    if (m === 'GET' && parts[1] === 'callback') { // Google이 돌려보내는 주소. 결과는 설정 화면에서 보여 준다.
      let msg = 'connected';
      try {
        if (url.searchParams.get('error')) throw new Error(url.searchParams.get('error'));
        await finishAuth(String(url.searchParams.get('code') || ''), String(url.searchParams.get('state') || ''));
      } catch (e) { msg = 'error:' + e.message.slice(0, 200); }
      res.writeHead(302, { Location: '/?youtube=' + encodeURIComponent(msg), 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (m === 'POST' && parts[1] === 'disconnect') return send(res, 200, await disconnect());
  }
  if (parts[0] === 'references') {
    if (m === 'GET' && parts[1] === 'chart') {
      try { return send(res, 200, { ...(await shortsChart({ category: url.searchParams.get('category') || 'all', period: url.searchParams.get('period') || 'weekly' })), categories: CHART_CATEGORIES, periods: CHART_PERIODS, analyzed: listReferences() }); }
      catch (e) { throw new HttpError(424, e.message); } // 502는 Cloudflare가 자기 오류 화면으로 바꿔 버린다
    }
    if (m === 'GET' && !parts[1]) return send(res, 200, listReferences());
    if (parts[1] && m === 'GET') {
      const ref = getReference(String(parts[1]));
      if (!ref) throw new HttpError(404, '분석한 적 없는 영상입니다.');
      const sheet = join(dataDir(), 'references', ref.id, 'sheet.jpg');
      return send(res, 200, { ...ref, sheetUrl: existsSync(sheet) ? `/reference-media/${ref.id}/sheet.jpg?v=${Math.round(statSync(sheet).mtimeMs)}` : null });
    }
    if (parts[1] && parts[2] === 'analyze' && m === 'POST') {
      const b = await readJson(req);
      const meta = { title: String(b.meta?.title || '').slice(0, 200), channel: String(b.meta?.channel || '').slice(0, 80), views: Number(b.meta?.views) || 0, url: `https://www.youtube.com/shorts/${parts[1]}` };
      try { return send(res, 202, startAnalysis(String(parts[1]), meta, { force: Boolean(b.force) })); } catch (e) { throw new HttpError(400, e.message); }
    }
  }
  if (m === 'GET' && parts[0] === 'samples') return send(res, 200, listSamples());
  if (parts[0] === 'evals') {
    if (m === 'GET' && !parts[1]) return send(res, 200, { evals: listEvals(), defaultTopics: DEFAULT_TOPICS });
    if (m === 'GET' && parts[1]) {
      const ev = getEval(String(parts[1]).replace(/[^a-z0-9-]/gi, ''));
      if (!ev) throw new HttpError(404, '없는 평가입니다.');
      ev.items = ev.items.map(it => { const p = getProject(it.projectId); return { ...it, sheetUrl: p?.data.render?.sheetPath ? mediaUrl(p.id, p.data.render.sheetPath) : null, videoUrl: p?.data.render?.path ? mediaUrl(p.id, p.data.render.path) : null }; });
      return send(res, 200, ev);
    }
    if (m === 'POST') {
      const b = await readJson(req);
      const topics = (Array.isArray(b.topics) && b.topics.length ? b.topics : DEFAULT_TOPICS).map(t => String(t).trim().slice(0, 200)).filter(Boolean).slice(0, 20);
      const templateId = String(b.templateId || 'world-doc');
      if (!loadTemplates().get(templateId)) throw new HttpError(400, '없는 템플릿입니다.');
      return send(res, 201, startEval({ name: String(b.name || '').slice(0, 80), topics, templateId, format: b.format === 'long' ? 'long' : 'short', note: String(b.note || '').slice(0, 300) }));
    }
  }
  if (m === 'GET' && parts[0] === 'templates') return send(res, 200, [...loadTemplates().values()].map(templateSummary));
  if (m === 'GET' && parts[0] === 'trends') {
    const [google, youtube] = await Promise.allSettled([googleTrends(url.searchParams.get('geo') || 'KR'), youtubePopular({ categoryId: url.searchParams.get('category') || '' })]);
    return send(res, 200, {
      google: google.status === 'fulfilled' ? { items: google.value } : { items: [], error: google.reason.message },
      youtube: youtube.status === 'fulfilled' ? youtube.value : { enabled: true, items: [], error: youtube.reason.message },
      categories: YT_CATEGORIES,
    });
  }
  if (m === 'POST' && parts[0] === 'topics') {
    const b = await readJson(req);
    const format = b.format === 'long' ? 'long' : 'short';
    const trends = (Array.isArray(b.trends) ? b.trends : []).slice(0, 15).map(t => ({ title: String(t.title || '').slice(0, 80), traffic: String(t.traffic || '').slice(0, 20), news: (Array.isArray(t.news) ? t.news : []).slice(0, 3).map(n => ({ title: String(n.title || '').slice(0, 120) })) }));
    const videos = (Array.isArray(b.videos) ? b.videos : []).slice(0, 15).map(v => ({ title: String(v.title || '').slice(0, 120), channel: String(v.channel || '').slice(0, 60), views: Number(v.views) || 0 }));
    const args = { templateId: String(b.templateId || ''), format, focus: String(b.focus || '').slice(0, 200), trends, videos };
    // 웹 검색으로 찾는 템플릿(혜택 등)은 2분 가까이 걸려 Cloudflare 제한(100초)에 걸린다: 백그라운드로 돌리고 같은 요청을 다시 보내면 결과를 준다
    if (loadTemplates().get(args.templateId)?.topicSearch) {
      const key = `${args.templateId}:${format}:${args.focus}`, job = topicJobs.get(key);
      if (job?.result && Date.now() - job.at < 6 * 3600e3) return send(res, 200, job.result);
      if (job?.error && !job.running) { topicJobs.delete(key); throw new HttpError(400, job.error); }
      if (!job?.running) {
        const j = { running: true, at: Date.now() };
        topicJobs.set(key, j);
        suggestTopics(args).then(r => Object.assign(j, { running: false, result: r, at: Date.now() }), e => Object.assign(j, { running: false, error: e.message }));
      }
      return send(res, 202, { pending: true });
    }
    try { return send(res, 200, await suggestTopics(args)); }
    catch (e) { throw new HttpError(400, e.message); }
  }
  if (parts[0] !== 'projects') throw new HttpError(404, '없는 주소입니다.');
  if (parts.length === 1) {
    if (m === 'GET') return send(res, 200, listProjects().map(p => ({ id: p.id, title: p.data.title || p.topic, topic: p.topic, templateId: p.templateId, format: p.format, status: p.status, step: p.step, updatedAt: p.updatedAt, running: isRunning(p.id) })));
    if (m === 'POST') {
      const b = await readJson(req);
      const templates = loadTemplates();
      const t = templates.get(b.templateId);
      if (!t) throw new HttpError(400, '템플릿을 고르세요.');
      if (!FORMATS[b.format] || !t.variants[b.format]) throw new HttpError(400, '이 템플릿이 지원하지 않는 형식입니다.');
      const topic = String(b.topic || '').trim();
      if (!topic) throw new HttpError(400, '주제를 입력하세요.');
      let reference = null;
      if (b.referenceId) { // 잘 된 쇼츠의 구조(박자표)를 따라 만든다
        const ref = getReference(String(b.referenceId));
        if (ref?.status !== 'done') throw new HttpError(400, '레퍼런스 분석이 끝난 뒤에 만들 수 있습니다.');
        if (b.format !== 'short') throw new HttpError(400, '레퍼런스 따라 만들기는 숏폼만 됩니다.');
        reference = { id: ref.id, meta: ref.meta, format: ref.format, summary: ref.summary, hookType: ref.hookType, whyItWorks: ref.whyItWorks, visualStyle: ref.visualStyle, structure: referenceStructure(ref), transcript: ref.transcript };
      }
      let p = createProject({ templateId: t.id, format: b.format, topic: topic.slice(0, 200), source: String(b.source || '').slice(0, 20000), notes: String(b.notes || '').slice(0, 2000) });
      if (reference) { p.data.reference = reference; p = saveProject(p); }
      if (b.autoRun !== false) startJob(p.id, b.through === 'script' ? ['plan', 'script'] : STEPS);
      return send(res, 201, view(getProject(p.id)));
    }
  }
  const p = mustProject(parts[1]);
  const sub = parts[2];
  if (!sub) {
    if (m === 'GET') return send(res, 200, view(p));
    if (m === 'DELETE') { notRunning(p); deleteProject(p.id); return send(res, 200, { ok: true }); }
    if (m === 'PATCH') {
      notRunning(p);
      const b = await readJson(req);
      if (b.layoutEdits !== undefined) {
        const edits=b.layoutEdits;
        if (!Array.isArray(edits) || edits.length<1 || edits.length>24 || new Set(edits.map(e=>`${e?.sceneId}/${e?.shotId}`)).size!==edits.length) throw new HttpError(400,'장면 연출 대상을 확인하세요.');
        const {applyLayoutEdits}=await import('./lib/qa.mjs');
        const targets=edits.map(e=>({sceneId:e?.sceneId,shotId:e?.shotId,problem:'overlap',note:'제작 담당자의 장면 연출 수정'}));
        if (await applyLayoutEdits(p,loadTemplates().get(p.templateId),targets,edits)!==edits.length) throw new HttpError(400,'지원하는 실제 샷의 안전한 연출을 지정하세요.');
        delete p.data.render;
      }
      for (const k of ['topic', 'notes', 'source']) if (typeof b[k] === 'string') p[k] = b[k];
      if (b.title !== undefined) p.data.title = String(b.title).slice(0, 100);
      if (b.pinned !== undefined) { // 상단 고정 제목: 두 줄 이내, 빈 값이면 끈다
        const lines = (Array.isArray(b.pinned?.lines) ? b.pinned.lines : []).map(l => String(l).trim().slice(0, 16)).filter(Boolean).slice(0, 2);
        const hl = String(b.pinned?.highlight || '').trim().slice(0, 12);
        p.data.pinned = lines.length ? { lines, highlight: lines.some(l => l.includes(hl)) ? hl : '' } : null;
        delete p.data.render;
      }
      if (Array.isArray(b.scenes)) {
        for (const edit of b.scenes) {
          const s = p.data.scenes?.find(x => x.id === edit.id);
          if (!s) throw new HttpError(400, `없는 장면: ${edit.id}`);
          if (typeof edit.narration === 'string' && edit.narration !== s.narration) {
            s.narration = edit.narration.trim(); s.voice = null;
            for (const sh of s.shots || []) { delete sh.frames; delete sh.startSec; delete sh.durationSec; }
          }
          if (typeof edit.overlayText === 'string') s.overlayText = edit.overlayText.slice(0, 24);
          if (typeof edit.visualPrompt === 'string') s.visualPrompt = edit.visualPrompt;
        }
        delete p.data.render;
      }
      return send(res, 200, view(saveProject(p)));
    }
  }
  if (sub === 'run' && m === 'POST') {
    notRunning(p);
    const b = await readJson(req);
    const steps = Array.isArray(b.steps) ? b.steps : nextSteps(b.from || 'plan');
    if (steps[0] === 'script' && !p.data.plan?.beats) throw new HttpError(400, '기획부터 만드세요.');
    if (!['plan', 'script'].includes(steps[0]) && !p.data.scenes?.length) throw new HttpError(400, '대본부터 만드세요.');
    if (b.freshAngles) { p.data = { ...p.data, plan: undefined }; saveProject(p); }
    try { startJob(p.id, steps); } catch (e) { throw new HttpError(400, e.message); }
    return send(res, 202, view(getProject(p.id)));
  }
  if (sub === 'sample' && m === 'POST') {
    // 완성된 영상을 "샘플 비교"에 올린다. 같은 주제의 손 샘플과 나란히 비교하는 용도.
    if (!p.data.render?.path || !existsSync(p.data.render.path)) throw new HttpError(400, '렌더가 끝난 뒤에 올릴 수 있습니다.');
    const b = await readJson(req);
    const groupId = String(b.group || 'auto').replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'auto';
    mkdirSync(samplesDir(), { recursive: true });
    const file = `project-${p.id}-${Date.now()}.mp4`;
    copyFileSync(p.data.render.path, join(samplesDir(), file));
    const thumb = p.data.package?.thumbnailPath;
    const poster = thumb && existsSync(thumb) ? file.replace(/\.mp4$/, '.jpg') : null;
    if (poster) copyFileSync(thumb, join(samplesDir(), poster));
    const listFile = join(samplesDir(), 'samples.json');
    let groups = [];
    try { groups = existsSync(listFile) ? JSON.parse(readFileSync(listFile, 'utf8')) : []; } catch { groups = []; }
    let g = groups.find(x => x.id === groupId);
    if (!g) {
      g = { id: groupId, title: String(b.title || '자동 생성 영상').slice(0, 80), description: '왼쪽은 장면마다 손으로 연출한 기준 샘플, 나머지는 사이트에서 자동으로 만든 영상입니다.', createdAt: new Date().toISOString().slice(0, 10), items: [] };
      if (existsSync(join(samplesDir(), 'honey-melo.mp4'))) g.items.push({ file: 'honey-melo.mp4', poster: 'honey-melo.jpg', label: '기준: 손으로 만든 샘플', note: '장면별 직접 연출 · MeloTTS' });
      groups.unshift(g);
    }
    const tpl = loadTemplates().get(p.templateId);
    g.items.push({ file, ...(poster ? { poster } : {}), label: String(b.label || `자동: ${p.data.title || p.topic}`).slice(0, 60), note: `${tpl?.name || p.templateId} · ${p.format === 'short' ? '숏폼' : '롱폼'} · ${Math.round(p.data.render.durationSec)}초 · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}` });
    writeFileSync(listFile, JSON.stringify(groups, null, 2));
    return send(res, 200, { ok: true, group: groupId });
  }
  if (sub === 'youtube' && m === 'POST') {
    notRunning(p);
    if (uploads.has(p.id)) throw new HttpError(409, '이미 올리는 중입니다.');
    if (!p.data.render?.path || !existsSync(p.data.render.path)) throw new HttpError(400, '렌더가 끝난 뒤에 올릴 수 있습니다.');
    if (!youtubeStatus().connected) throw new HttpError(400, '설정에서 유튜브 채널을 먼저 연결하세요.');
    const b = await readJson(req);
    if (!PRIVACY.includes(b.privacy)) throw new HttpError(400, '공개 범위를 고르세요.');
    const k = p.data.package || {};
    startUpload(p, { title: String(b.title || k.titles?.[0] || p.data.title || p.topic), description: String(b.description ?? k.description ?? ''), tags: Array.isArray(b.tags) ? b.tags.map(String) : (k.tags || []), privacy: b.privacy });
    return send(res, 202, view(getProject(p.id)));
  }
  if (sub === 'next' && m === 'POST') { // 연속극: 이 화의 내용을 넘겨 다음 화를 만든다
    const t = loadTemplates().get(p.templateId);
    if (!t?.series) throw new HttpError(400, '연속극 템플릿에서만 다음 화를 만들 수 있습니다.');
    if (!p.data.scenes?.length) throw new HttpError(400, '이 화의 대본이 아직 없습니다.');
    const episode = p.data.episode || 1;
    const summary = p.data.scenes.map(s => stripSpeakers(s.narration, t.cast)).join(' ').slice(0, 1500);
    const b = await readJson(req);
    let next = createProject({ templateId: t.id, format: p.format, topic: String(b.topic || `${p.data.title || p.topic} ${episode + 1}화`).slice(0, 200), notes: String(b.notes || '').slice(0, 2000) });
    next.data.episode = episode + 1;
    next.data.prevEpisode = { id: p.id, episode, title: p.data.title || p.topic, summary };
    next = saveProject(next);
    if (b.autoRun !== false) startJob(next.id, STEPS);
    return send(res, 201, view(getProject(next.id)));
  }
  if (sub === 'angle' && m === 'POST') {
    notRunning(p);
    const { index } = await readJson(req);
    if (!p.data.plan?.angles?.[index]) throw new HttpError(400, '없는 각도입니다.');
    p.data.plan.chosen = index;
    saveProject(p);
    startJob(p.id, ['plan', 'script']);
    return send(res, 202, view(getProject(p.id)));
  }
  if (sub === 'scenes' && parts[3] && m === 'POST') {
    notRunning(p);
    const what = parts[4];
    if (what === 'upload') {
      const ext = UPLOAD_EXT[(req.headers['content-type'] || '').split(';')[0]];
      if (!ext) throw new HttpError(415, 'PNG, JPG, WEBP만 올릴 수 있습니다.');
      const s = p.data.scenes?.find(x => x.id === parts[3]);
      if (!s) throw new HttpError(404, '장면이 없습니다.');
      const file = join(projectDir(p.id, 'visual'), `${s.id}-upload-${Date.now()}${ext}`);
      writeFileSync(file, await readBody(req, MAX_UPLOAD));
      s.visual = { kind: 'upload', assetPath: file, locked: true, warnings: [] };
      for (const sh of s.shots || []) if (sh.kind === 'image') sh.visual = { kind: 'upload', assetPath: file, warnings: [] };
      delete p.data.render;
      return send(res, 200, view(saveProject(p)));
    }
    if (what === 'voice' || what === 'visual') {
      try { return send(res, 200, view(await redoScene(p.id, parts[3], what))); }
      catch (e) { throw new HttpError(400, e.message); }
    }
  }
  throw new HttpError(404, '없는 주소입니다.');
}

function serveFile(res, file, cache = 'no-cache') {
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': statSync(file).size, 'Cache-Control': cache });
  createReadStream(file).pipe(res);
}

function serveMedia(req, res, url) {
  const [, kind, id, ...rest] = url.pathname.split('/');
  let base, file;
  if (kind === 'reference-trial-media') {
    if (!/^[A-Za-z0-9_-]{11}$/.test(id || '') || rest.join('/') !== 'sheet.png') { res.writeHead(404); return res.end(); }
    file = referenceTrials.sheetFile(id);
    if (!file) { res.writeHead(404); return res.end(); }
    return serveFile(res, file, 'no-store');
  } else if (kind === 'reference-media') { // /reference-media/<영상 id>/sheet.jpg
    if (!/^[\w-]{11}$/.test(id || '') || rest.join('/') !== 'sheet.jpg') { res.writeHead(404); return res.end(); }
    base = resolve(dataDir(), 'references', id); file = resolve(base, 'sheet.jpg');
  } else if (kind === 'samples-media') { // /samples-media/<파일>
    const name = decodeURIComponent(id || '');
    if (!SAMPLE_FILE.test(name) || rest.length) { res.writeHead(404); return res.end(); }
    base = resolve(samplesDir()); file = resolve(base, name);
  } else {
    base = resolve(dataDir(), 'projects', String(Number(id)));
    file = resolve(base, ...rest.map(decodeURIComponent));
  }
  if (!file.startsWith(base + sep)) { res.writeHead(403); return res.end(); }
  const size = existsSync(file) ? statSync(file).size : 0;
  const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
  if (range && size) { // 영상 탐색용 범위 요청
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    res.writeHead(206, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
    return createReadStream(file, { start, end }).pipe(res);
  }
  return serveFile(res, file);
}

function startSession(res) {
  const { token, maxAge } = issueSession();
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${PUBLIC_ORIGIN.startsWith('https') ? '; Secure' : ''}`);
}

/** 개인 링크: 맞으면 세션을 주고 첫 화면으로, 아니면 로그인 화면으로. 주소창에 토큰이 남지 않게 바로 이동한다. */
function enter(req, res, url) {
  const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
  const token = url.pathname.slice('/enter/'.length);
  const ok = authEnabled() && allowLoginAttempt(`enter:${ip}`) && checkInvite(token);
  if (ok) { clearLoginAttempts(`enter:${ip}`); startSession(res); }
  res.writeHead(302, { Location: ok ? '/' : '/login.html', 'Cache-Control': 'no-store' });
  res.end();
}

async function login(req, res) {
  if (!authEnabled()) throw new HttpError(400, '비밀번호가 설정되지 않았습니다.');
  const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
  if (!allowLoginAttempt(ip)) throw new HttpError(429, '시도가 너무 많습니다. 15분 뒤 다시 시도하세요.');
  const { password } = await readJson(req);
  if (!checkPassword(password || '')) throw new HttpError(401, '비밀번호가 맞지 않습니다.');
  clearLoginAttempts(ip);
  startSession(res);
  return send(res, 200, { ok: true });
}

export function createApp() {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    try {
      // 공개 주소로 열 때는 다른 사이트에서 보낸 쓰기 요청을 막는다.
      if (PUBLIC_ORIGIN && !['GET', 'HEAD'].includes(req.method) && req.headers.origin !== PUBLIC_ORIGIN) throw new HttpError(403, '허용되지 않은 요청입니다.');
      if (url.pathname === '/api/login' && req.method === 'POST') return await login(req, res);
      if (url.pathname.startsWith('/enter/') && req.method === 'GET') return enter(req, res, url);
      if (url.pathname === '/api/logout' && req.method === 'POST') {
        res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${PUBLIC_ORIGIN.startsWith('https') ? '; Secure' : ''}`);
        return send(res, 200, { ok: true });
      }
      if (authEnabled() && !validSession(cookieValue(req)) && !PUBLIC_FILES.has(url.pathname)) {
        if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/') || url.pathname.startsWith('/samples-media/') || url.pathname.startsWith('/reference-media/') || url.pathname.startsWith('/reference-trial-media/')) throw new HttpError(401, '로그인이 필요합니다.');
        res.writeHead(302, { Location: '/login.html' });
        return res.end();
      }
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (url.pathname.startsWith('/media/') || url.pathname.startsWith('/samples-media/') || url.pathname.startsWith('/reference-media/') || url.pathname.startsWith('/reference-trial-media/')) return serveMedia(req, res, url);
      const rel = url.pathname === '/' ? 'index.html' : normalize(url.pathname).replace(/^[/\\]+/, '');
      const file = resolve(ROOT, 'web', rel);
      if (!file.startsWith(resolve(ROOT, 'web') + sep)) { res.writeHead(403); return res.end(); }
      return serveFile(res, file);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      send(res, e.status || 500, { error: e.message });
    }
  });
  server.once('listening', recoverInterruptedJobs);
  return server;
}

if (import.meta.main) {
  if (PUBLIC_ORIGIN && !authEnabled()) {
    console.error('공개 주소(YTS_PUBLIC_ORIGIN)로 열려면 먼저 비밀번호를 설정하세요: node scripts/set-password.mjs');
    process.exit(1);
  }
  const port = Number(process.env.PORT || 5310);
  const host = process.env.HOST || '127.0.0.1';
  createApp().listen(port, host, () => console.log(`ytStudio: http://${host}:${port}`));
}
