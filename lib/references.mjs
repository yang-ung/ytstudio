// 레퍼런스: 지금 잘 되는 쇼츠를 모아 보고(플레이보드 쇼츠 차트), 고른 영상의 구조(박자표)를 분석해
// 같은 구조로 새 영상을 만든다. 대본의 표현과 화면은 따라 하지 않는다(저작권·유튜브 재사용 정책).
// 분석에 쓴 원본 영상·소리는 분석이 끝나면 지우고, 분석 결과(문장 시간·역할·모아보기)만 남긴다.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { dataDir, FFMPEG, ROOT } from './paths.mjs';
import { ffmpeg, durationOf, run } from './proc.mjs';
import { getLLM } from '../providers/llm.mjs';

const arr = v => (Array.isArray(v) ? v : []);
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const refDir = (...p) => join(dataDir(), 'references', ...p);

export const CHART_CATEGORIES = {
  all: '전체', education: '교육·키즈', entertainment: '엔터테인먼트', 'people-blogs': '인물·블로그', comedy: '코미디',
  'howto-style': '노하우·스타일', 'science-technology': '과학·기술', 'pets-animals': '동물', 'film-animation': '영화·애니',
  'news-politics': '뉴스', sports: '스포츠', 'travel-events': '여행', gaming: '게임', 'autos-vehicles': '자동차',
};
export const CHART_PERIODS = { daily: '일간', weekly: '주간', monthly: '월간' };

const decode = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

/** 플레이보드 쇼츠 차트 HTML에서 영상 목록을 뽑는다. */
export function parseChart(html) {
  return html.split('<tr class="chart__row"').slice(1).map(row => {
    const id = row.match(/\/video\/([\w-]{11})\?channelId=([\w-]+)/);
    if (!id) return null;
    const title = row.match(/class="title__label"[^>]*><h3[^>]*>([\s\S]*?)<\/h3>/);
    const views = row.match(/<td class="score"[\s\S]*?>([\d,]+)<\/span>/);
    const channel = row.match(/<span class="name"[^>]*>([\s\S]*?)<\/span>/);
    const subs = row.match(/subs__count[^>]*>([\d,]+)</);
    const date = row.match(/title__date[^>]*>\s*([\d.]+)\s*</);
    return {
      id: id[1], channelId: id[2], title: decode(str(title?.[1], 200)), views: Number((views?.[1] || '0').replace(/,/g, '')),
      channel: decode(str(channel?.[1], 80)), subscribers: Number((subs?.[1] || '0').replace(/,/g, '')), publishedAt: date?.[1] || '',
      thumbnail: `https://i.ytimg.com/vi/${id[1]}/mqdefault.jpg`, url: `https://www.youtube.com/shorts/${id[1]}`,
    };
  }).filter(Boolean);
}

const chartCache = new Map();
/** 한국 쇼츠 조회수 차트(카테고리·기간별). 6시간 캐시. */
export async function shortsChart({ category = 'all', period = 'weekly' } = {}) {
  if (!CHART_CATEGORIES[category]) category = 'all';
  if (!CHART_PERIODS[period]) period = 'weekly';
  const key = `${category}:${period}`, hit = chartCache.get(key);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.data;
  const base = process.env.YTS_CHART_BASE || 'https://playboard.co';
  const res = await fetch(`${base}/en/chart/short/most-viewed-${category}-videos-in-south-korea-${period}`, { headers: { 'User-Agent': 'Mozilla/5.0 (ytStudio personal research)' }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`쇼츠 차트를 읽지 못했습니다(${res.status}).`);
  const items = parseChart(await res.text());
  if (!items.length) throw new Error('쇼츠 차트에서 영상을 찾지 못했습니다(사이트 구조가 바뀌었을 수 있음).');
  const data = { category, period, items, fetchedAt: new Date().toISOString() };
  chartCache.set(key, { at: Date.now(), data });
  return data;
}

/* ---------- 분석 ---------- */

const ytdlp = () => process.env.YTS_YTDLP || join(homedir(), '.local/bin/yt-dlp');
const sttPython = () => process.env.YTS_TTS_PYTHON || join(homedir(), '.local/share/ytstudio/tts-venv/bin/python');
const validId = id => /^[\w-]{11}$/.test(id);
const running = new Map();

export function getReference(id) {
  if (!validId(id)) return null;
  const f = refDir(id, 'analysis.json');
  if (running.has(id)) return { id, status: 'running', step: running.get(id) };
  try { return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; } catch { return null; }
}

export function listReferences() {
  if (!existsSync(refDir())) return [];
  return readdirSync(refDir()).filter(validId).map(getReference).filter(Boolean)
    .map(r => ({ id: r.id, status: r.status, title: r.meta?.title || '', channel: r.meta?.channel || '', views: r.meta?.views || 0, durationSec: r.durationSec || 0, format: r.format || '', analyzedAt: r.analyzedAt || null }));
}

/** 분석 시작(백그라운드). 이미 끝난 분석은 다시 하지 않는다(force면 다시). */
export function startAnalysis(id, meta = {}, { force = false } = {}) {
  if (!validId(id)) throw new Error('영상 id가 올바르지 않습니다.');
  if (running.has(id)) return getReference(id);
  const done = getReference(id);
  if (done?.status === 'done' && !force) return done;
  running.set(id, '내려받는 중');
  const job = analyze(id, meta, step => running.set(id, step))
    .catch(e => saveRef(id, { id, status: 'error', error: e.message, meta, at: new Date().toISOString() }))
    .finally(() => running.delete(id));
  job.catch(() => {});
  return getReference(id);
}

function saveRef(id, data) {
  mkdirSync(refDir(id), { recursive: true });
  writeFileSync(refDir(id, 'analysis.json'), JSON.stringify(data, null, 2));
  return data;
}

/** 장면 전환 시각(초). ffmpeg은 정보를 stderr로 내므로 직접 읽는다. */
function sceneCuts(video) {
  return new Promise((resolve, reject) => {
    const c = spawn(FFMPEG, ['-hide_banner', '-i', video, '-vf', "select='gt(scene,0.3)',showinfo", '-f', 'null', '-']);
    let err = '';
    c.stderr.on('data', d => { err += d; });
    c.on('error', reject);
    c.on('close', () => resolve([...err.matchAll(/pts_time:([\d.]+)/g)].map(m => Number(m[1]))));
  });
}

async function analyze(id, meta, step) {
  const dir = refDir(id);
  mkdirSync(dir, { recursive: true });
  const src = join(dir, 'src.mp4'), wav = join(dir, 'src.wav');
  try {
    await run(ytdlp(), ['--js-runtimes', `node:${process.execPath}`, '--ffmpeg-location', FFMPEG, '-S', 'res:480,ext:mp4', '--merge-output-format', 'mp4', '-o', src, `https://www.youtube.com/shorts/${id}`]);
    const durationSec = await durationOf(src);
    if (durationSec > 180) throw new Error(`쇼츠가 아닙니다(${Math.round(durationSec)}초).`);
    step('받아 적는 중');
    await ffmpeg(['-i', src, '-vn', '-ac', '1', '-ar', '16000', wav]);
    const { segments } = JSON.parse(await run(sttPython(), [join(ROOT, 'scripts/transcribe.py'), wav]));
    step('컷 찾는 중');
    const cuts = await sceneCuts(src);
    // 샷마다 가운데 프레임(최대 16장)을 뽑아 모델에게 보여 주고, 화면에는 모아보기 한 장을 남긴다
    const bounds = [0, ...cuts, durationSec];
    let shots = bounds.slice(0, -1).map((s, i) => ({ start: +s.toFixed(2), end: +bounds[i + 1].toFixed(2) })).filter(s => s.end - s.start > 0.25);
    const pick = shots.length > 16 ? shots.filter((_, i) => i % Math.ceil(shots.length / 16) === 0) : shots;
    const images = [];
    for (const [i, s] of pick.entries()) {
      const f = join(dir, `f${i}.jpg`);
      await ffmpeg(['-ss', ((s.start + s.end) / 2).toFixed(2), '-i', src, '-frames:v', '1', '-vf', 'scale=270:-2', '-q:v', '5', f]);
      images.push(f);
    }
    await ffmpeg([...images.flatMap(f => ['-i', f]), '-filter_complex', `${images.map((_, i) => `[${i}:v]`).join('')}hstack=inputs=${images.length}`, join(dir, 'sheet.jpg')]).catch(() => {});
    step('구조 분석 중');
    const raw = await getLLM().generateJSON({
      task: 'referenceAnalysis', context: { segments, shots: pick },
      instructions: [
        '너는 유튜브 쇼츠 편집 분석가다. 잘 된 쇼츠의 "구조"만 뽑는다. 원문 문장·고유한 표현은 옮기지 말고, 각 구간이 시청자에게 무엇을 하는지 일반화해서 쓴다.',
        '문장 조각(번호·시간)과 샷별 대표 화면(시간 순)을 보고 박자표를 만든다. 구간은 연속된 문장 조각 묶음이며 모든 조각을 빠짐없이 덮는다.',
        'role: hook(붙잡기) | question(궁금증) | reveal(단서·전개) | twist(반전) | payoff(결말·보상) | cta(행동 요청)',
        '출력: {"format":"형식 이름(예: 실화 반전형, 실험 비교형, 동요형)","summary":"무엇에 관한 영상인지 한 줄","hookType":"첫 문장 유형","whyItWorks":["잘 되는 이유 3개 이내"],"visualStyle":"화면 방식(실사 촬영/애니메이션/AI 그림/스톡 등)과 구도 특징","voice":"말투·목소리 특징","beats":[{"from":첫 조각 번호,"to":끝 조각 번호,"role":"역할","technique":"이 구간이 하는 일(일반화)","visual":"이 구간 화면 종류"}],"topicIdeas":["같은 구조로 만들 만한 다른 주제 3개"]}',
      ].join('\n'),
      prompt: `길이 ${durationSec.toFixed(1)}초, 컷 ${cuts.length}번\n문장 조각:\n${segments.map((s, i) => `${i}. [${s.start}~${s.end}초] ${s.text}`).join('\n')}\n\n화면(순서대로): ${pick.map((s, i) => `${i}=${s.start}~${s.end}초`).join(', ')}`,
      images: images.map(f => `data:image/jpeg;base64,${readFileSync(f).toString('base64')}`),
    });
    const beats = buildBeats(raw.beats, segments, cuts, durationSec);
    return saveRef(id, {
      id, status: 'done', meta, analyzedAt: new Date().toISOString(), durationSec: +durationSec.toFixed(1), cuts: cuts.length,
      avgShotSec: +(durationSec / (cuts.length + 1)).toFixed(2),
      charsPerSec: +(segments.reduce((a, s) => a + s.text.replace(/\s/g, '').length, 0) / Math.max(1, segments.reduce((a, s) => a + s.end - s.start, 0))).toFixed(2),
      format: str(raw.format, 40), summary: str(raw.summary, 200), hookType: str(raw.hookType, 100), whyItWorks: arr(raw.whyItWorks).map(x => str(x, 200)).slice(0, 3),
      visualStyle: str(raw.visualStyle, 200), voice: str(raw.voice, 150), topicIdeas: arr(raw.topicIdeas).map(x => str(x, 80)).filter(Boolean).slice(0, 3),
      beats, transcript: segments.map(s => s.text).join(' '), segments,
    });
  } finally {
    for (const f of readdirSync(dir)) if (/^(src\.|f\d+\.jpg)/.test(f)) rmSync(join(dir, f), { force: true });
  }
}

const ROLES = new Set(['hook', 'question', 'reveal', 'twist', 'payoff', 'cta']);
/** 모델이 준 구간을 시간·컷 수가 붙은 박자표로 정리한다. 빈틈·겹침은 조각 순서로 바로잡는다. */
export function buildBeats(rawBeats, segments, cuts, durationSec) {
  const n = segments.length;
  if (!n) return [];
  let list = arr(rawBeats).map(b => ({ from: Math.max(0, Math.min(n - 1, Math.round(Number(b.from)) || 0)), to: Math.max(0, Math.min(n - 1, Math.round(Number(b.to)) || 0)), role: ROLES.has(b.role) ? b.role : 'reveal', technique: str(b.technique, 200), visual: str(b.visual, 120) }))
    .filter(b => b.to >= b.from).sort((a, b) => a.from - b.from);
  if (!list.length) list = [{ from: 0, to: n - 1, role: 'reveal', technique: '', visual: '' }];
  // 빈틈 없이 이어 붙인다
  list.forEach((b, i) => { b.from = i === 0 ? 0 : list[i - 1].to + 1; if (i === list.length - 1) b.to = n - 1; });
  list = list.filter(b => b.from <= b.to);
  return list.map((b, i) => {
    const start = i === 0 ? 0 : segments[b.from].start, end = i === list.length - 1 ? durationSec : segments[list[i + 1].from].start;
    return { role: b.role, start: +start.toFixed(2), sec: +Math.max(1, end - start).toFixed(1), shots: Math.max(1, cuts.filter(c => c >= start && c < end).length + (i === 0 ? 1 : 0)), technique: b.technique, visual: b.visual, chars: segments.slice(b.from, b.to + 1).reduce((a, s) => a + s.text.replace(/\s/g, '').length, 0) };
  });
}

/** 박자표를 템플릿 구조로 바꾼다: 장면 하나 = 박자 하나, 샷 수는 레퍼런스의 컷 수를 따른다. */
export function referenceStructure(ref) {
  return ref.beats.map(b => ({ role: b.role, sec: Math.max(2, Math.round(b.sec)), shots: b.shots, rule: `레퍼런스의 같은 구간(${b.sec}초, 컷 ${b.shots}개, 약 ${b.chars}자): ${b.technique}${b.visual ? ` · 화면: ${b.visual}` : ''}. 같은 역할을 이 영상의 내용과 우리 표현으로.` }));
}

/** 레퍼런스 대본과 겹치는 가장 긴 구절(공백 무시). 12자 이상 겹치면 베낀 것으로 본다. */
export function longestOverlap(a, b) {
  const x = String(a).replace(/[\s.,?!"'~…]/g, ''), y = String(b).replace(/[\s.,?!"'~…]/g, '');
  let best = '', prev = new Array(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i++) {
    const cur = new Array(y.length + 1).fill(0);
    for (let j = 1; j <= y.length; j++) if (x[i - 1] === y[j - 1]) { cur[j] = prev[j - 1] + 1; if (cur[j] > best.length) best = x.slice(i - cur[j], i); }
    prev = cur;
  }
  return best;
}
