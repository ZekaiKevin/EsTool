// 文本归一化与判分。逻辑从旧版 raw_bundle.jsx 原样迁移，tests/parity.test.ts 会与旧代码逐项对拍。

export interface CheckResult {
  isCorrect: boolean;
  isFuzzy?: boolean;
  msg?: string;
  matchedAnswer?: string;
  isOverridden?: boolean;
}

export const shuffle = <T>(array: T[]): T[] => {
  let m = array.length;
  while (m) {
    const i = Math.floor(Math.random() * m--);
    const t = array[m];
    array[m] = array[i];
    array[i] = t;
  }
  return array;
};

// 只放宽西语元音重音；ñ 是独立字母，不能被归一化成 n。
export const stripAccents = (str: unknown): string =>
  String(str || '')
    .replace(/[áàâä]/g, 'a')
    .replace(/[éèêë]/g, 'e')
    .replace(/[íìîï]/g, 'i')
    .replace(/[óòôö]/g, 'o')
    .replace(/[úùûü]/g, 'u');

export const stripSpanishAccents = (text: unknown): string =>
  String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '');

export const normalizeAnswer = (str: unknown, { keepAccents = true }: { keepAccents?: boolean } = {}): string => {
  let text = String(str || '')
    .toLowerCase()
    .replace(/[，。！？；：（）【】《》“”‘’、]/g, ' ')
    .replace(/[.!?¿¡;:()[\]{}"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!keepAccents) text = stripAccents(text);
  return text;
};

export const checkStrictMatch = (user: unknown, correct: unknown): CheckResult => {
  const u = normalizeAnswer(user);
  const c = normalizeAnswer(correct);
  if (u === c) return { isCorrect: true, isFuzzy: false };
  if (u && normalizeAnswer(user, { keepAccents: false }) === normalizeAnswer(correct, { keepAccents: false })) {
    return { isCorrect: false, isFuzzy: true, msg: '词形基本正确，但重音符号需要修正' };
  }
  return { isCorrect: false };
};

const normalizeCn = (str: unknown): string =>
  String(str || '')
    .toLowerCase()
    .replace(/[，。！？；：（）【】《》“”‘’、,.;:!?/()\s]/g, '')
    .trim();

export const checkMeaningMatch = (user: unknown, correct: unknown): CheckResult => {
  const u = normalizeCn(user);
  if (!u) return { isCorrect: false };
  const sourceCandidates = Array.isArray(correct) ? correct : [correct];
  const candidates = sourceCandidates
    .flatMap((item) => String(item || '').split(/[；;，,、/]/))
    .map(normalizeCn)
    .filter(Boolean);
  if (candidates.some((c) => c === u)) return { isCorrect: true };
  if (u.length >= 2 && candidates.some((c) => c.includes(u) || u.includes(c))) {
    return { isCorrect: false, isFuzzy: true, msg: '释义接近，但需写出词库中的完整候选释义' };
  }
  return { isCorrect: false };
};

export const checkSpanishCandidates = (user: unknown, candidates: unknown, primaryAnswer = ''): CheckResult => {
  const uniqueCandidates = [
    ...new Set(
      (Array.isArray(candidates) ? candidates : [candidates])
        .flatMap((item) => String(item || '').split('/'))
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
  let fuzzyResult: CheckResult | null = null;
  for (const candidate of uniqueCandidates) {
    const result = checkStrictMatch(user, candidate);
    if (result.isCorrect) {
      const isAlternative = normalizeAnswer(candidate) !== normalizeAnswer(primaryAnswer);
      return {
        ...result,
        matchedAnswer: candidate,
        msg: result.msg || (isAlternative ? `已接受同义或性数变体：${candidate}` : undefined),
      };
    }
    if (result.isFuzzy && !fuzzyResult) fuzzyResult = { ...result, matchedAnswer: candidate };
  }
  return fuzzyResult || { isCorrect: false };
};

/** 逐字母对比：返回正确答案的每个字符，并标出用户漏写/写错的位置（基于最长公共子序列）。 */
export const diffChars = (correct: string, user: string): { ch: string; miss: boolean }[] => {
  const a = [...correct];
  const b = [...user.toLowerCase()];
  const al = a.map((c) => c.toLowerCase());
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = al[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: { ch: string; miss: boolean }[] = [];
  let i = 0;
  let j = 0;
  while (i < n) {
    if (j < m && al[i] === b[j]) {
      out.push({ ch: a[i], miss: false });
      i++;
      j++;
    } else if (j < m && dp[i][j + 1] >= dp[i + 1][j]) {
      j++;
    } else {
      out.push({ ch: a[i], miss: true });
      i++;
    }
  }
  return out;
};
