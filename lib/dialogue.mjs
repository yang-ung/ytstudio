// 대사 있는 영상(연속극 등): 나레이션 안의 "이름: 대사" 표시로 말하는 사람을 나눈다.
// 표시는 음성(캐릭터별 목소리)에만 쓰고, 자막·화면에는 대사만 남긴다.
import { splitSentences } from './captions.mjs';

const NARRATOR = /^(내레이션|나레이션|해설)$/;

/** 문장마다 말하는 사람을 붙인다. 표시가 없는 문장은 같은 장면 안에서 바로 앞 사람이 이어서 말한 것으로 본다. */
export function speakerLines(narration, cast = []) {
  const names = new Set(cast.map(c => c.name));
  let speaker = null;
  return splitSentences(narration).map(s => {
    const m = s.match(/^([^\s:：]{1,8})\s*[:：]\s*(.+)$/);
    if (m && (names.has(m[1]) || NARRATOR.test(m[1]))) {
      speaker = NARRATOR.test(m[1]) ? null : m[1];
      return { speaker, text: m[2].trim() };
    }
    return { speaker, text: s };
  }).filter(l => l.text);
}

/** 자막·검사용: 말하는 사람 표시를 뺀 나레이션. */
export function stripSpeakers(narration, cast = []) {
  return speakerLines(narration, cast).map(l => l.text).join(' ');
}
