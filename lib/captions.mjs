/** 문장 단위로 나눈다. 문장은 음성 합성 단위가 된다(문장 안 억양을 지키기 위해). */
export function splitSentences(text) {
  return String(text || '').replace(/\s+/g, ' ').trim()
    .split(/(?<=[.?!…。])\s+/).map(s => s.trim()).filter(Boolean);
}

const cleanForDisplay = s => s.replace(/[.,…]+$/u, '').trim();

/** 한 문장을 화면 자막 조각으로 나눈다. 쉼표에서 먼저 끊고, 길면 띄어쓰기에서 끊는다. */
export function splitCaptionChunks(sentence, maxChars = 14) {
  const chunks = [];
  for (const part of sentence.split(/(?<=,)\s+/)) {
    let line = '';
    for (const word of part.split(' ').filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && next.length > maxChars) { chunks.push(line); line = word; } else line = next;
    }
    if (line) chunks.push(line);
  }
  return chunks.map(cleanForDisplay).filter(Boolean);
}

/** 문장 길이(초)를 글자 수 비율로 자막 조각에 나눠 준다. */
export function timeChunks(chunks, startSec, durationSec) {
  const weights = chunks.map(c => Math.max(1, c.replace(/\s/g, '').length));
  const total = weights.reduce((a, b) => a + b, 0);
  let t = startSec;
  return chunks.map((text, i) => {
    const d = durationSec * weights[i] / total;
    const cue = { text, start: +t.toFixed(3), end: +(t + d).toFixed(3) };
    t += d;
    return cue;
  });
}
