// 로그인 없이도 전체 흐름을 확인할 수 있게 템플릿 구조대로 예시 문장을 만든다.
const ROLE_TEXT = {
  hook: t => `${t}, 끝까지 보면 생각이 달라질 거예요.`,
  cta: () => '도움이 됐다면 저장해 두고 댓글로 의견을 남겨 주세요.',
  intro: t => `오늘은 ${t}을 기준부터 차근차근 살펴볼게요.`,
  summary: () => '지금까지 내용을 짧게 다시 정리해 볼게요.',
  outro: () => '이 이야기가 남긴 건 생각보다 단순했어요.',
  question: (t, i) => `${i}번 문제. ${t}에 관한 질문이에요. 정답은 무엇일까요?`,
  answer: (t, i) => `${i}번 정답 공개. 이유는 간단해요.`,
};

export function mockGenerate({ task, context }) {
  if (task === 'script') {
    const { topic, slots } = context;
    return {
      title: `${topic} 정리`,
      scenes: slots.map(s => ({
        role: s.role,
        narration: (ROLE_TEXT[s.role] || ((t, i) => `${i}번째, ${t}의 핵심을 한 문장으로 말해 볼게요.`))(topic, s.index),
        overlayText: s.role === 'hook' ? topic.slice(0, 14) : `${s.role} ${s.index}`,
        visualPrompt: `${topic}을 상징하는 장면 ${s.index}`,
      })),
    };
  }
  if (task === 'package') {
    const { title, count } = context;
    return {
      titles: Array.from({ length: count }, (_, i) => `${title} ${['핵심만', '총정리', '꼭 알아야 할 것', '3분 요약', '모르면 손해'][i % 5]}`),
      description: `${title}에 대한 영상입니다.`,
      tags: ['정보', '요약', title.split(' ')[0]],
      thumbnailText: title.slice(0, 8),
    };
  }
  throw new Error(`mock: 알 수 없는 작업 ${task}`);
}
