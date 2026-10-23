import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './paths.mjs';

export const FORMATS = {
  short: { aspect: '9:16', width: 1080, height: 1920 },
  long: { aspect: '16:9', width: 1920, height: 1080 },
};
export const VISUAL_KINDS = ['ai-image', 'text-card', 'upload'];
export const OVERLAY_KINDS = ['title', 'label', 'countdown', 'number'];
export const CAPTION_STYLES = ['bold-center', 'bottom'];

const templatesDir = () => process.env.YTS_TEMPLATES_DIR || join(ROOT, 'templates');

function checkItems(items, path, need) {
  for (const s of items) {
    if (s.group) {
      need(s.group === 'chapter', `${path} 그룹은 chapter만 가능`);
      need(Number.isInteger(s.count) && s.count > 0, `${path}.chapter.count`);
      need(Array.isArray(s.scenes) && s.scenes.length > 0, `${path}.chapter.scenes`);
      checkItems(s.scenes || [], `${path}.chapter`, need);
      continue;
    }
    need(typeof s.role === 'string' && s.role, `${path} 구조에 role 필요`);
    need(Number.isFinite(s.sec) && s.sec > 0, `${path}.${s.role}.sec`);
    need(s.count === undefined || (Number.isInteger(s.count) && s.count > 0), `${path}.${s.role}.count`);
    if (s.pairWith) {
      const partner = items.find(x => x.role === s.pairWith);
      need(partner && (partner.count || 1) === (s.count || 1), `${path}.${s.role}.pairWith 짝 개수 불일치`);
    }
  }
}

export function validateTemplate(t) {
  const errors = [];
  const need = (cond, msg) => { if (!cond) errors.push(`${t?.id || '?'}: ${msg}`); };
  need(typeof t.id === 'string' && /^[a-z0-9-]+$/.test(t.id), 'id는 소문자·숫자·하이픈');
  need(typeof t.name === 'string' && t.name, 'name 필요');
  need(typeof t.tone === 'string' && t.tone, 'tone 필요');
  need(t.variants && Object.keys(t.variants).length > 0, 'variants 필요');
  for (const [format, v] of Object.entries(t.variants || {})) {
    need(FORMATS[format], `알 수 없는 형식 ${format}`);
    need(Array.isArray(v.targetSec) && v.targetSec.length === 2 && v.targetSec[0] < v.targetSec[1], `${format}.targetSec`);
    need(Array.isArray(v.structure) && v.structure.length > 0, `${format}.structure`);
    checkItems(v.structure || [], `${format}`, need);
  }
  const visuals = [t.visual?.default, ...Object.values(t.visual?.byRole || {})];
  need(t.visual?.default, 'visual.default 필요');
  for (const v of visuals.filter(Boolean)) need(VISUAL_KINDS.includes(v.kind), `visual.kind ${v.kind}`);
  for (const list of Object.values(t.overlays || {})) for (const o of list) need(OVERLAY_KINDS.includes(o), `overlay ${o}`);
  for (const c of Object.values(t.captions || {})) need(CAPTION_STYLES.includes(c), `caption ${c}`);
  return errors;
}

export function loadTemplates() {
  const out = new Map();
  for (const file of readdirSync(templatesDir()).filter(f => f.endsWith('.json')).sort()) {
    const t = JSON.parse(readFileSync(join(templatesDir(), file), 'utf8'));
    const errors = validateTemplate(t);
    if (errors.length) throw new Error(`템플릿 오류(${file}): ${errors.join('; ')}`);
    if (out.has(t.id)) throw new Error(`템플릿 id 중복: ${t.id}`);
    out.set(t.id, t);
  }
  return out;
}

export function getTemplate(id) {
  const t = loadTemplates().get(id);
  if (!t) throw new Error(`템플릿을 찾을 수 없습니다: ${id}`);
  return t;
}

/** 프로젝트에 레퍼런스 구조가 있으면 그 박자표로 바꾼 템플릿을 돌려준다(말투·화면 규칙은 템플릿 그대로). */
export function templateFor(p) {
  const t = getTemplate(p.templateId);
  const ref = p.data?.reference;
  if (!ref?.structure?.length) return t;
  const total = ref.structure.reduce((a, b) => a + b.sec, 0);
  return { ...t, reference: ref, variants: { ...t.variants, [p.format]: { ...t.variants[p.format], structure: ref.structure, targetSec: [Math.round(total * 0.85), Math.round(total * 1.15)] } } };
}

function expandItems(items, extra = {}) {
  const slots = [];
  const paired = new Set(items.filter(s => s.pairWith).map(s => s.pairWith));
  for (const s of items) {
    if (s.group === 'chapter') {
      for (let c = 1; c <= s.count; c++) {
        slots.push(...expandItems(s.scenes, { chapter: c, chapterCount: s.count, chapterRule: s.rule || '' }));
      }
      continue;
    }
    if (paired.has(s.role)) continue;
    const count = s.count || 1;
    const partner = s.pairWith && items.find(x => x.role === s.pairWith);
    for (let i = 0; i < count; i++) {
      slots.push({ role: s.role, index: i + 1, count, sec: s.sec, rule: s.rule || '', ...(s.shots ? { shots: s.shots } : {}), ...extra });
      if (partner) slots.push({ role: partner.role, index: i + 1, count, sec: partner.sec, rule: partner.rule || '', ...extra });
    }
  }
  return slots;
}

/** 구조를 장면 슬롯 목록으로 펼친다. 장(chapter) 그룹은 반복하고, pairWith는 짝 역할과 번갈아 배치한다. */
export function expandStructure(t, format) {
  const v = t.variants[format];
  if (!v) throw new Error(`${t.name} 템플릿은 ${format} 형식을 지원하지 않습니다.`);
  return expandItems(v.structure);
}

export const estimatedSec = (t, format) => expandStructure(t, format).reduce((a, s) => a + s.sec, 0);

export function visualFor(t, role) {
  return { ...t.visual.default, ...(t.visual.byRole?.[role] || {}) };
}

export function overlaysFor(t, role) {
  return t.overlays?.[role] || [];
}

export function captionStyleFor(t, format) {
  return t.captions?.[format] || (format === 'short' ? 'bold-center' : 'bottom');
}

export function templateSummary(t) {
  return {
    id: t.id, name: t.name, genre: t.genre, description: t.description,
    formats: Object.fromEntries(Object.entries(t.variants).map(([f, v]) => [f, {
      targetSec: v.targetSec, scenes: expandStructure(t, f).length, chapters: Math.max(0, ...expandStructure(t, f).map(x => x.chapterCount || 0)),
    }])),
    requiresSource: Boolean(t.requiresSource),
    series: Boolean(t.series),
  };
}
