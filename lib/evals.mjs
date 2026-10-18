// 평가 세트: 고정 주제 여러 개를 한 번에 만들고, 점수·결함·시간·모아보기를 모아 이전 실행과 비교한다.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { dataDir, ROOT } from './paths.mjs';
import { createProject, getProject } from './db.mjs';
import { STEPS, startJob, isRunning } from './pipeline.mjs';

export const DEFAULT_TOPICS = [
  '사하라 사막은 원래 초록색이었다',
  '피라미드는 누가 지었을까',
  '사해에서는 왜 가라앉지 않을까',
  '바이칼호는 왜 그렇게 깊을까',
  '세계에서 가장 외딴 유인도 트리스탄다쿠냐',
  '베네치아는 어떻게 물 위에 세워졌나',
  '이스터섬 모아이는 어떻게 옮겼나',
  '우유니 소금사막은 왜 거울이 될까',
  '남극 얼음 밑에 호수가 있다',
  '체르노빌 숲의 나무는 왜 잘 썩지 않을까',
];

const dir = () => { const d = join(dataDir(), 'evals'); mkdirSync(d, { recursive: true }); return d; };
const fileOf = id => join(dir(), `${id}.json`);
const gitSha = () => { try { return execFileSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD']).toString().trim(); } catch { return ''; } };

export function listEvals() {
  return readdirSync(dir()).filter(f => f.endsWith('.json')).map(f => summarize(JSON.parse(readFileSync(join(dir(), f), 'utf8')))).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export const getEval = id => (existsSync(fileOf(id)) ? summarize(JSON.parse(readFileSync(fileOf(id), 'utf8')), true) : null);

/** 프로젝트 하나에서 비교할 지표를 뽑는다. */
export function metricsOf(p) {
  if (!p) return null;
  const qa = p.data.qa?.rounds?.at(-1);
  const created = Date.parse(p.createdAt + 'Z'), updated = Date.parse(p.updatedAt + 'Z');
  return {
    status: p.status, error: p.error || null,
    durationSec: p.data.render?.durationSec ? Math.round(p.data.render.durationSec) : null,
    genMin: p.data.timing?.start && p.data.timing?.end ? +((p.data.timing.end - p.data.timing.start) / 60000).toFixed(1) : (p.status === 'done' && created && updated ? +((updated - created) / 60000).toFixed(1) : null), // 대기열 시간 제외
    stepSec: p.data.timing?.steps || null,
    scores: p.data.review?.scores || null,
    qaScore: qa?.score ?? null, qaIssues: qa?.issues?.length ?? null, qaFixed: (p.data.qa?.rounds || []).reduce((a, r) => a + (r.fixed || 0), 0),
    checks: p.data.review?.checks?.length ?? null,
    research: p.data.research?.facts?.length ?? 0,
    cutSec: p.data.render?.cuts?.avgSec ?? null,
    videoShots: p.data.scenes ? p.data.scenes.flatMap(s => s.shots || []).filter(sh => sh.clip).length : 0,
    motion: (() => { const v = (p.data.scenes || []).flatMap(s => s.shots || []).map(sh => sh.clip?.motion).filter(Number.isFinite); return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) : null; })(),
    title: p.data.title || p.topic, hook: p.data.plan?.angles?.[p.data.plan?.chosen]?.hook || '',
  };
}

const avg = xs => { const v = xs.filter(x => Number.isFinite(x)); return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) : null; };

function summarize(ev, detail = false) {
  const items = ev.items.map(it => { const p = getProject(it.projectId); return { ...it, running: isRunning(it.projectId), metrics: metricsOf(p) }; });
  const m = items.map(i => i.metrics).filter(Boolean);
  const done = m.filter(x => x.status === 'done');
  const agg = {
    total: items.length, done: done.length, failed: m.filter(x => x.status === 'error').length, running: items.filter(i => i.running).length,
    qaScore: avg(done.map(x => x.qaScore)), qaIssues: avg(done.map(x => x.qaIssues)),
    hook: avg(done.map(x => x.scores?.hook)), curiosity: avg(done.map(x => x.scores?.curiosity)), payoff: avg(done.map(x => x.scores?.payoff)), accuracy: avg(done.map(x => x.scores?.accuracy)),
    durationSec: avg(done.map(x => x.durationSec)), genMin: avg(done.map(x => x.genMin)),
    videoShots: avg(done.map(x => x.videoShots)), motion: avg(done.map(x => x.motion)), cutSec: avg(done.map(x => x.cutSec)),
  };
  return { id: ev.id, name: ev.name, createdAt: ev.createdAt, sha: ev.sha, templateId: ev.templateId, format: ev.format, note: ev.note || '', agg, ...(detail ? { items } : {}) };
}

/** 평가를 시작한다. 프로젝트를 모두 만들고, 동시에 concurrency개씩 돌린다. */
export function startEval({ name, topics = DEFAULT_TOPICS, templateId = 'world-doc', format = 'short', note = '', concurrency = Number(process.env.YTS_EVAL_CONCURRENCY || 2) }) {
  const id = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12) + '-' + Math.random().toString(36).slice(2, 6);
  const items = topics.map(topic => ({ topic, projectId: createProject({ templateId, format, topic, notes: '' }).id }));
  const ev = { id, name: name || `평가 ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, createdAt: new Date().toISOString(), sha: gitSha(), templateId, format, note, items };
  writeFileSync(fileOf(id), JSON.stringify(ev, null, 2));
  const queue = [...items];
  const next = async () => { while (queue.length) { const it = queue.shift(); try { await startJob(it.projectId, STEPS); } catch {} } };
  for (let i = 0; i < Math.max(1, concurrency); i++) next();
  return getEval(id);
}
