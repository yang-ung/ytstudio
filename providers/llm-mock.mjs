// 로그인 없이도 전체 흐름을 확인할 수 있게, 각 단계의 출력 형식을 지키는 예시를 만든다.
const ROLE_TEXT = {
  hook: t => `${t}, 대부분은 반대로 알고 있어요.`,
  preview: t => `끝까지 보면 ${t}에서 가장 의외인 한 가지를 알게 돼요.`,
  cta: () => '당신 생각은 어떤가요? 댓글로 알려 주세요.',
  intro: t => `${t}을 고른 기준부터 짧게 말할게요.`,
  summary: () => '지금까지 나온 걸 빠르게 다시 볼게요.',
  outro: () => '이 이야기가 남긴 건 생각보다 단순했어요.',
  rehook: (t, s) => `${s.chapter}장, 여기서 질문이 하나 생겨요.`,
  payoff: () => '아까 던진 질문의 답이 바로 이거예요.',
  question: (t, s) => `${s.index}번 문제예요. 정답은 무엇일까요?`,
  answer: (t, s) => `${s.index}번 정답 공개. 이유는 간단해요.`,
};

function beatFor(s, i, slots, format) {
  const last = i === slots.length - 1;
  const chapterStart = s.chapter && (i === 0 || slots[i - 1].chapter !== s.chapter);
  const chapterEnd = s.chapter && (last || slots[i + 1].chapter !== s.chapter);
  const b = { purpose: `${s.role} 장면`, device: [], viewerQuestion: '다음엔 뭐가 나올까?', opens: [], closes: [], chapterTitle: '' };
  if (i === 0) { b.device.push('hook', 'open-loop'); b.opens.push('L1'); }
  if (s.role === 'preview') b.device.push('preview');
  if (chapterStart) { b.device.push('rehook', 'open-loop'); b.opens.push(`C${s.chapter}`); b.chapterTitle = `${s.chapter}장`; }
  if (chapterEnd) { b.device.push('payoff'); b.closes.push(`C${s.chapter}`); }
  if (last) { b.device.push('payoff'); b.closes.push('L1'); if (format === 'short') b.device.push('loop-ending'); }
  if (!b.device.length) b.device.push('specificity');
  return b;
}

export function mockGenerate({ task, context }) {
  if (task === 'angles') {
    const { topic } = context;
    const endings = ['대부분은 반대로 알고 있어요.', '이것부터 틀렸어요.', '딱 하나의 숫자로 설명돼요.', '당신 집에서도 일어나요.', '왜 그럴까요?'];
    return {
      angles: ['의외의 사실', '흔한 오해', '숫자 하나', '내 생활', '질문'].map((kind, i) => ({
        hook: `${topic}, ${endings[i]}`, hookScore: [6, 5, 8, 4, 3][i], hookVisual: `${topic}을 상징하는 강한 장면`, pinned: { lines: [`${topic.slice(0, 8)}`, '모르면 손해'], highlight: '손해' }, promise: `${topic}을 ${kind} 관점에서 이해한다`, titleIdea: `${topic} ${kind}`, thumbnailIdea: kind, why: `${kind}로 붙잡는다`,
      })),
      pick: 0, pickReason: '가장 의외성이 크다',
    };
  }
  if (task === 'beats') {
    const { slots, format } = context;
    return { promise: '핵심을 끝까지 정리한다', loops: [{ id: 'L1', question: '진짜 이유는?' }], beats: slots.map((s, i) => ({ i, ...beatFor(s, i, slots, format) })) };
  }
  if (task === 'pickImage') return { index: 0 };
  if (task === 'locate') return { found: true, box: [0.3, 0.35, 0.6, 0.55] };
  if (task === 'research') return { facts: [{ fact: `${context.topic}에 관한 예시 사실`, source: '예시 출처', url: 'https://example.org/fact' }], caveats: [], story: { fit: 7, title: '예시 사건', protagonist: { name: '예시 인물', role: '제빵사', look: '40대 남성, 흰 앞치마' }, setting: { place: '배', era: '1912년', look: '기울어진 갑판' }, timeline: [{ event: '갑판에서 술을 마신다', stakes: '생사' }], turn: '반전', outcome: '살아남는다' } };
  if (task === 'imageCheck') return { shots: Array.from({ length: context.count }, (_, n) => ({ n, ok: n !== 0, problem: 'face_cut', note: '예시: 얼굴이 잘림', fixPrompt: '얼굴이 화면 가운데 오는 인물 사진' })) };
  if (task === 'layoutRepair') return { edits: [] };
  if (task === 'visualQA') return { shots: context.moments.map((m, n) => ({ n, ok: n !== 0 || Boolean(m.shot.photo?.qaFix), problem: 'dark', note: '예시: 첫 화면이 어둡다', fixPrompt: '밝은 자연광의 꿀병 사진' })), overall: '예시 검수', score: 7 };
  if (task === 'script' && context.kinds?.[0] === 'doc') {
    const { topic, slots, indices, rules } = context;
    const overlays = [
      { type: 'count', value: 3000, unit: '년', label: '된 꿀' },
      { type: 'icons', items: [{ emoji: '💧', label: '수분' }, { emoji: '🍋', label: '산성' }, { emoji: '🐝', label: '효소', mystery: true }], revealAt: '구체적' },
      { type: 'stamp', text: '딱 하나', sub: '예외' },
      { type: 'point', target: '꿀병 뚜껑', label: '여기가 핵심' },
      { type: 'none' },
    ];
    return {
      scenes: indices.map(i => {
        const s = slots[i];
        const narration = (ROLE_TEXT[s.role] || ((t, x) => `${x.index}번째, ${t}의 핵심은 생각보다 구체적이에요.`))(topic, s);
        const n = Math.max(1, Math.round(s.sec / rules.shotEverySec));
        const word = narration.split(' ')[1] || narration.split(' ')[0];
        return {
          i, narration, highlight: [word],
          shots: Array.from({ length: n }, (_, k) => (k === 1 && i % 3 === 1
            ? { block: 'map', map: { lat: 25.74, lon: 32.6, label: '왕들의 계곡', sub: '이집트 룩소르 근처' }, overlay: { type: 'none' }, at: word }
            : { block: 'photo', camera: ['push-in', 'pull-out', 'pan-left'][k % 3], image: { query: 'honey jar', prompt: `${topic} 장면` }, tag: k === 0 ? '고대 이집트' : '', overlay: overlays[(i + k) % overlays.length], at: word })),
        };
      }),
    };
  }
  if (task === 'script') {
    const { topic, slots, indices, rules } = context;
    return {
      scenes: indices.map(i => {
        const s = slots[i];
        const text = (ROLE_TEXT[s.role] || ((t, x) => `${x.index}번째, ${t}의 핵심은 생각보다 구체적이에요.`))(topic, s);
        const shots = Math.max(1, Math.round(s.sec / rules.shotEverySec));
        return {
          i, narration: text, overlayText: s.role === 'hook' ? topic.slice(0, 12) : `${s.role} ${s.index}`,
          shots: Array.from({ length: shots }, (_, k) => (k % 3 === 1
            ? { kind: 'motion', layout: 'number', data: { value: String(10 + i), unit: '%', label: `${topic} 핵심 숫자` }, prompt: '', camera: '', text: '' }
            : { kind: k % 3 ? 'card' : 'image', prompt: `${topic} 장면 ${i}-${k}`, camera: '천천히 다가감', text: `${s.index}` })),
        };
      }),
    };
  }
  if (task === 'critique') {
    const first = context.scenes[0];
    return { scores: { hook: 4, curiosity: 3, specificity: 3, pacing: 4, payoff: 4, spoken: 4, accuracy: 4 }, issues: [{ sceneId: first.id, problem: '훅이 조금 일반적', fix: '구체적 숫자를 넣는다' }], summary: '구성은 좋고 훅을 더 구체적으로' };
  }
  if (task === 'rewrite') {
    const { scenes, targets } = context;
    return {
      scenes: targets.map(x => {
        const i = scenes.findIndex(s => s.id === x.sceneId);
        return { i, narration: `${scenes[i].narration.replace(/[.?!]$/, '')}, 숫자로 보면 3배 차이예요.`, overlayText: scenes[i].overlayText, shots: scenes[i].shots };
      }),
    };
  }
  if (task === 'topicSearch') return { topics: [{ topic: '청년 월세 지원 20만 원', hook: '월 20만 원, 1년간 받을 수 있어요', whyNow: '다음 달 마감', deadline: '11월 30일', officialUrl: 'https://www.bokjiro.go.kr/x', notes: '19~34세 무주택 청년' }] };
  if (task === 'topics') {
    const { trends, videos, templates } = context;
    const base = [...trends.map(t => t.title), ...videos.map(v => v.title)].slice(0, 6);
    return { topics: (base.length ? base : ['꿀', '잠', '커피']).map((b, i) => ({ topic: `${b}, 사람들이 모르는 사실`, templateId: templates[i % templates.length], hook: `${b}에 대해 대부분은 반대로 알고 있어요.`, whyNow: `지금 '${b}' 검색이 늘었다`, basedOn: b, notes: '숫자 위주로' })) };
  }
  if (task === 'package') {
    const { title, count } = context;
    return {
      titles: Array.from({ length: count }, (_, i) => `${title} ${['핵심만', '총정리', '꼭 알아야 할 것', '한 번에 이해', '모르면 손해'][i % 5]}`),
      description: `${title}에 대한 영상입니다.`,
      tags: ['정보', '요약', title.split(' ')[0]],
      thumbnailText: title.slice(0, 8),
    };
  }
  throw new Error(`mock: 알 수 없는 작업 ${task}`);
}
