// 음성용 숫자 읽기: "1,642미터" → "천육백사십이 미터", "세 명"처럼 고유어 단위는 고유어로.
// 음성 모델은 숫자·단위를 자주 틀리게 읽는다. 자막에는 원문을 쓰고, 음성 합성에만 이 결과를 넘긴다.

const DIGIT = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
const SMALL = ['', '십', '백', '천'];
const BIG = ['', '만', '억', '조', '경'];

/** 0 이상의 정수를 한자어로 읽는다. 십·백·천·만 앞의 '일'은 뺀다(만은 단독일 때 '만'). */
export function sino(n) {
  n = BigInt(n);
  if (n === 0n) return '영';
  const groups = [];
  for (let x = n; x > 0n; x /= 10000n) groups.push(Number(x % 10000n));
  const out = [];
  groups.forEach((g, gi) => {
    if (!g) return;
    let s = '';
    const ds = String(g).padStart(4, '0').split('').map(Number);
    ds.forEach((d, i) => {
      const pos = 3 - i;
      if (!d) return;
      s += (d === 1 && pos > 0 ? '' : DIGIT[d]) + SMALL[pos];
    });
    if (gi === 1 && g === 1) s = ''; // 10000 → 만 (일만 아님)
    out.unshift(s + BIG[gi]);
  });
  return out.join(' ').trim();
}

const NATIVE_ONES = ['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉'];
const NATIVE_TENS = ['', '열', '스물', '서른', '마흔', '쉰', '예순', '일흔', '여든', '아흔'];
/** 1~99를 고유어 관형형으로 읽는다(스물 → 스무). 범위 밖이면 null. */
export function native(n) {
  if (!Number.isInteger(n) || n < 1 || n > 99) return null;
  const t = Math.floor(n / 10), o = n % 10;
  if (n === 20) return '스무';
  return NATIVE_TENS[t] + NATIVE_ONES[o];
}

// 고유어로 세는 단위(99 이하일 때). '시'는 시각(세 시), '시간'도 고유어(세 시간).
const NATIVE_COUNTERS = ['개', '명', '마리', '살', '시간', '시', '번째', '번', '권', '가지', '군데', '사람', '그루', '척', '채', '벌', '켤레', '잔', '병'];
const UNITS = [
  ['km²', '제곱킬로미터'], ['㎢', '제곱킬로미터'], ['m²', '제곱미터'], ['㎡', '제곱미터'],
  ['km/h', '킬로미터 매시'], ['km', '킬로미터'], ['cm', '센티미터'], ['mm', '밀리미터'], ['kg', '킬로그램'], ['m', '미터'], ['g', '그램'],
  ['℃', '도'], ['°C', '도'], ['°', '도'], ['%', '퍼센트'], ['$', '달러'],
];

function readDecimal(intPart, frac) {
  return `${sino(intPart)} 점 ${frac.split('').map(d => (d === '0' ? '영' : DIGIT[d])).join('')}`;
}

/** 문장 안의 숫자를 읽는 대로 바꾼다. */
export function readNumbers(text) {
  let s = String(text);
  // 1,642 → 1642
  s = s.replace(/(\d{1,3})((?:,\d{3})+)(?!\d)/g, (m, a, b) => a + b.replace(/,/g, ''));
  // 단위 기호 → 한글 (숫자 바로 뒤에 올 때만)
  for (const [sym, word] of UNITS) {
    const esc = sym.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    s = s.replace(new RegExp(`(\\d)\\s?${esc}(?![A-Za-z])`, 'g'), `$1${word}`);
  }
  // 1만 → 만 (1억은 일억으로 읽는다)
  s = s.replace(/(^|[^\d])1만/g, '$1만');
  // 범위: 3~5 → 3에서 5
  s = s.replace(/(\d)\s?[~∼〜–-]\s?(\d)/g, '$1에서 $2');
  // 소수
  s = s.replace(/±/g, ' 플러스마이너스 ');
  s = s.replace(/(\d+)\.(\d+)/g, (m, a, b, at, all) => readDecimal(a, b) + (/[가-힣]/.test(all[at + m.length] || '') ? ' ' : ''));
  // 5천, 3백 → 오천, 삼백 (1천 → 천)
  s = s.replace(/(\d)(천|백|십)/g, (m, d, u) => (d === '1' ? u : DIGIT[d] + u));
  // 고유어 단위
  const counters = NATIVE_COUNTERS.join('|');
  s = s.replace(new RegExp(`(\\d+)\\s?(${counters})`, 'g'), (m, d, unit) => {
    const n = Number(d), nat = native(n);
    if (unit === '번째' && n === 1) return '첫 번째';
    return nat && !(unit === '시' && n > 12) ? `${nat} ${unit}` : `${sino(d)} ${unit}`;
  });
  // 나머지 정수는 한자어. 뒤에 한글 단위가 붙으면 띄워 읽는다(1642미터 → 천육백사십이 미터)
  s = s.replace(/\d+/g, (d, at, all) => {
    const next = all[at + d.length] || '';
    const word = d.length > 1 && d[0] === '0' ? d.split('').map(x => (x === '0' ? '공' : DIGIT[x])).join('') : sino(d);
    return /[가-힣]/.test(next) && !/^(만|억|조|경)/.test(all.slice(at + d.length)) ? `${word} ` : word;
  });
  return s.replace(/ {2,}/g, ' ');
}
