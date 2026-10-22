// 시청 유지 설계: 형식별 기본 규칙, 대본 작가에게 주는 원칙, 코드로 확인하는 검사.
import { splitSentences } from './captions.mjs';
import { longestOverlap } from './references.mjs';

export const CHARS_PER_SEC = 7; // 한국어 나레이션 보통 속도의 대략값(공백 포함)
export const estSec = text => String(text || '').length / CHARS_PER_SEC;

export const DEVICES = {
  hook: '첫 문장으로 붙잡기',
  'open-loop': '질문을 던지고 답을 뒤로 미루기',
  payoff: '미뤄 둔 답을 정확히 주기',
  'pattern-interrupt': '화면·리듬·관점 바꾸기',
  stakes: '모르면 손해인 이유',
  specificity: '구체적 숫자·이름·장면',
  contrast: 'A인 줄 알았는데 B',
  preview: '앞으로 얻을 것 미리 보여 주기',
  rehook: '장이 바뀔 때 다시 붙잡기',
  cliffhanger: '궁금한 순간에 끊기',
  'loop-ending': '마지막 문장이 첫 장면으로 이어짐',
  cta: '행동 요청',
};

const DEFAULTS = {
  short: { hookMaxSec: 3, shotEverySec: 3, minOpenLoops: 1, loopEnding: true, maxSentenceChars: 45 },
  long: { hookMaxSec: 15, previewWithinSec: 40, shotEverySec: 7, minOpenLoops: 3, loopEnding: false, maxSentenceChars: 60, rehookEachChapter: true },
};

export function retentionRules(t, format) {
  return { ...DEFAULTS[format], ...(t.retention?.[format] || {}), hookTypes: t.retention?.hookTypes || [] };
}

export const shotCountFor = (sec, rules) => Math.max(1, Math.round(sec / rules.shotEverySec));

/** 작가 원칙. 각도·설계·대본·검수 프롬프트가 함께 쓴다. */
export function craftPrinciples(format, rules) {
  const common = [
    '입말로 쓴다. 이야기하듯 "~는데", "~지만", "~더니"로 이어 말하고, 짧은 문장과 긴 문장을 섞어 리듬을 만든다. 정보를 한 문장씩 나열하지 않는다.',
    '추상어 대신 구체적 숫자, 이름, 장면을 쓴다("오래" 대신 "3천 년").',
    '"여러분"보다 "당신이 지금 ~할 때"처럼 시청자 상황을 그린다.',
    '대비를 쓴다: 다들 A라고 생각하지만 실제로는 B.',
    '질문(열린 고리)을 던졌으면 반드시 뒤에서 정확히 답한다. 답 없는 낚시는 금지.',
    '확인되지 않은 사실은 단정하지 않고 "~라는 기록이 있어요"처럼 수위를 낮춘다.',
    '인사, 자기소개, "오늘은 ~에 대해 알아보겠습니다" 같은 예열 문장을 쓰지 않는다.',
  ];
  const byFormat = format === 'short' ? [
    `첫 ${rules.hookMaxSec}초 안에 사람·사건이 등장하는 장면을 현재형으로 보여 주며 시작한다(사실 나열보다 사건). 화면과 목소리가 같은 장면을 말한다.`,
    `화면은 약 ${rules.shotEverySec}초마다 바뀐다. 장면마다 샷을 나눠 리듬을 만든다.`,
    rules.loopEnding ? '마지막 문장은 첫 문장으로 자연스럽게 이어지게 써서 다시 보게 만든다(루프 엔딩).' : '',
    '훅 바로 다음 문장에서 시청자가 품을 질문을 물음표로 말한다. 지명 소개나 "세계에서 가장 ~" 같은 상식으로 시간을 쓰지 않는다.',
    '결론을 맨 끝까지 미루되, 중간에 작은 보상을 하나 준다. 마지막은 완결된 한 문장으로 끝낸다(말줄임·대시 금지).',
  ] : [
    `첫 ${rules.hookMaxSec}초는 제목·썸네일이 약속한 것을 바로 확인시킨다.`,
    `${rules.previewWithinSec}초 안에 이 영상으로 얻을 것과, 뒤에서 풀 가장 궁금한 질문을 미리 말한다.`,
    '장이 바뀔 때마다 새 질문으로 다시 붙잡는다(리훅). 장의 끝은 다음 장이 궁금하게 끊는다.',
    `열린 고리를 최소 ${rules.minOpenLoops}개 운영하고, 중간 지점(전체의 1/3~2/3)에 가장 큰 보상 하나를 둔다.`,
    '"정리하자면", "마지막으로", "결론적으로"처럼 끝났다는 신호는 마지막 정리 장면 전에는 쓰지 않는다.',
    `화면은 약 ${rules.shotEverySec}초마다 바뀐다. 설명이 길면 예시·비교·숫자 화면으로 전환한다.`,
  ];
  return [...common, ...byFormat].filter(Boolean);
}

const END_SIGNALS = /(정리하자면|마지막으로|결론적으로|끝으로)/;
const FILLER = /(세계에서 (가장|제일) [^.?!]*(이에요|예요|죠|입니다)|(으)?로 유명해요)/;
const GREETING = /^(안녕하세요|여러분 안녕|오늘은|이번 영상에서는|이번 시간에는)/;
const END_ROLES = new Set(['summary', 'outro', 'cta', 'verdict', 'outlook']);

/**
 * 코드로 확인할 수 있는 규칙을 검사한다. LLM 평가와 별개로 항상 같은 결과를 낸다.
 * @returns {{level:'fail'|'warn', code:string, sceneId?:string, message:string}[]}
 */
export function checkScript(scenes, t, format) {
  const rules = retentionRules(t, format);
  const out = [];
  const add = (level, code, message, sceneId) => out.push({ level, code, message, ...(sceneId ? { sceneId } : {}) });
  if (!scenes.length) return [{ level: 'fail', code: 'empty', message: '장면이 없습니다.' }];

  for (const s of scenes) if (!s.narration.trim()) add('fail', 'empty-narration', '나레이션이 비어 있습니다.', s.id);

  const first = scenes[0];
  if (GREETING.test(first.narration.trim())) add('fail', 'hook-greeting', '첫 문장이 인사·예열로 시작합니다. 바로 훅으로 시작하세요.', first.id);
  const firstSentence = splitSentences(first.narration)[0] || '';
  if (estSec(firstSentence) > rules.hookMaxSec * 1.5) add('warn', 'hook-slow', `첫 문장이 약 ${Math.round(estSec(firstSentence))}초로 깁니다(목표 ${rules.hookMaxSec}초).`, first.id);

  for (const s of scenes) {
    const long = splitSentences(s.narration).filter(x => x.length > rules.maxSentenceChars);
    if (long.length) add('warn', 'long-sentence', `${rules.maxSentenceChars}자를 넘는 문장 ${long.length}개: "${long[0].slice(0, 30)}…"`, s.id);
    const shots = s.shots?.length || 1;
    const perShot = estSec(s.narration) / shots;
    if (perShot > rules.shotEverySec * 1.8) add('warn', 'slow-shots', `화면 하나가 약 ${Math.round(perShot)}초 유지됩니다(목표 ${rules.shotEverySec}초). 샷을 나누세요.`, s.id);
  }

  for (const s of scenes) {
    const est = estSec(s.narration);
    if (s.targetSec && est > s.targetSec * 1.4 + 1) add('warn', 'scene-long', `약 ${Math.round(est)}초로 목표(${s.targetSec}초)보다 깁니다. 핵심만 남기고 줄이세요.`, s.id);
  }

  const opened = new Map();
  scenes.forEach((s, i) => {
    for (const id of s.beat?.closes || []) if (opened.has(id)) opened.delete(id);
    for (const id of s.beat?.opens || []) opened.set(id, i);
  });
  const openCount = new Set(scenes.flatMap(s => s.beat?.opens || [])).size;
  for (const [id, i] of opened) add('warn', 'loop-unclosed', `열린 고리 ${id}가 끝까지 닫히지 않았습니다.`, scenes[i].id);
  if (openCount < rules.minOpenLoops) add('warn', 'few-loops', `열린 고리가 ${openCount}개입니다(최소 ${rules.minOpenLoops}개).`);

  if (rules.loopEnding) {
    const last = scenes.at(-1);
    if (!(last.beat?.device || []).includes('loop-ending')) add('warn', 'no-loop-ending', '마지막 장면이 첫 장면으로 이어지지 않습니다(루프 엔딩).', last.id);
  }

  const tail = scenes.at(-1).narration.trim();
  if (/(—|–|-|…|\.\.)$/.test(tail)) add('fail', 'dangling-end', '마지막 문장이 말줄임·대시로 끊깁니다. 완결된 한 문장으로 끝내세요.', scenes.at(-1).id);

  if (format === 'short') {
    // 쇼츠는 훅 직후 질문이 들려야 계속 본다: 처음 약 9초 안에 물음표가 있어야 한다
    let elapsed = 0, asked = false;
    for (const s of scenes) { if (elapsed > 9) break; if (/\?|(사연|이유|비밀|정체|진실)[이가은는]?\s?(있|숨|따로)/.test(s.narration)) { asked = true; break; } elapsed += estSec(s.narration); }
    if (!asked) add('warn', 'no-early-question', '처음 9초 안에 시청자가 품을 질문이 들리지 않습니다. 훅 다음에 바로 "왜?"를 던지세요.', scenes[Math.min(1, scenes.length - 1)].id);
    // 질문을 남발하면 매번 김이 빠진다: 쇼츠 한 편에 물음표는 두세 번까지
    const asks = scenes.flatMap(s => s.narration.match(/\?/g) || []).length;
    if (asks > 3) add('warn', 'question-spam', `질문이 ${asks}번 나옵니다. 핵심 질문 하나와 반전 앞 질문 정도만 남기고 나머지는 이야기로 바꾸세요.`, scenes.find((s, i) => i > 1 && s.narration.includes('?'))?.id);
    for (const s of scenes.slice(1, 3)) {
      const filler = splitSentences(s.narration).find(x => FILLER.test(x));
      if (filler) add('warn', 'filler-intro', `소개·상식 문장은 이탈 지점입니다: "${filler.slice(0, 30)}"`, s.id);
    }
  }

  if (format === 'long') {
    for (const s of scenes) if (!END_ROLES.has(s.role) && END_SIGNALS.test(s.narration)) add('warn', 'early-end-signal', '끝났다는 신호("정리하자면" 등)가 중간에 나옵니다. 시청자가 이탈하기 쉬운 지점입니다.', s.id);
    if (rules.rehookEachChapter) {
      const starts = scenes.filter((s, i) => s.chapter && (i === 0 || scenes[i - 1].chapter !== s.chapter));
      const weak = starts.filter(s => !(s.beat?.device || []).some(d => d === 'rehook' || d === 'open-loop'));
      if (weak.length) add('warn', 'weak-rehook', `장 시작 ${weak.length}곳에 리훅이 없습니다.`, weak[0].id);
    }
    let elapsed = 0, previewStart = null;
    for (const s of scenes) {
      if ((s.beat?.device || []).includes('preview')) { previewStart = elapsed; break; }
      elapsed += estSec(s.narration);
    }
    if (previewStart === null) add('warn', 'no-preview', '앞으로 얻을 것을 미리 보여 주는 장면이 없습니다.');
    else if (previewStart > rules.previewWithinSec) add('warn', 'late-preview', `미리보기가 약 ${Math.round(previewStart)}초에야 나옵니다(목표 ${rules.previewWithinSec}초 안).`);
  }

  // 레퍼런스를 따라 만들 때: 구조만 따르고 문장은 베끼지 않는다
  if (t.reference?.transcript) {
    const copied = longestOverlap(scenes.map(s => s.narration).join(' '), t.reference.transcript);
    if (copied.length >= 12) add('fail', 'copied-phrase', `레퍼런스 대본과 같은 구절이 있습니다: "${copied.slice(0, 30)}". 구조만 따르고 문장은 새로 쓰세요.`, scenes.find(s => s.narration.replace(/[\s.,?!"'~…]/g, '').includes(copied))?.id);
  }

  const total = scenes.reduce((a, s) => a + estSec(s.narration), 0);
  const [min, max] = t.variants[format].targetSec;
  if (total < min * 0.8) add('warn', 'too-short', `예상 길이 약 ${Math.round(total)}초로 목표(${min}~${max}초)보다 짧습니다.`);
  if (total > max * 1.2) add('warn', 'too-long', `예상 길이 약 ${Math.round(total)}초로 목표(${min}~${max}초)보다 깁니다.`);
  return out;
}

export const SCORE_KEYS = {
  hook: '훅',
  curiosity: '궁금증 유지',
  specificity: '구체성',
  pacing: '속도·전환',
  payoff: '보상',
  spoken: '입말',
  accuracy: '사실 신중함',
};
