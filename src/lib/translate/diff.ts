// 学生译文 → 改正后译文的逐词对比（西语按词，中文按字），用来在原句上标出删除 / 插入。
export type DiffPart = { t: 'same' | 'del' | 'ins'; s: string };

const tokens = (s: string, zh: boolean) => (zh ? [...s] : s.match(/\s+|[\p{L}\p{N}'’]+|[^\s\p{L}\p{N}]/gu) || []);

export const diffTokens = (from: string, to: string, zh = false): DiffPart[] => {
  const a = tokens(from, zh);
  const b = tokens(to, zh);
  const n = a.length;
  const m = b.length;
  // 句子很短，O(nm) 的 LCS 足够
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffPart[] = [];
  const push = (t: DiffPart['t'], s: string) => {
    const last = out[out.length - 1];
    if (last && last.t === t) last.s += s;
    else out.push({ t, s });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push('same', a[i]);
      i++;
      j++;
    } else if (L[i + 1][j] >= L[i][j + 1]) push('del', a[i++]);
    else push('ins', b[j++]);
  }
  while (i < n) push('del', a[i++]);
  while (j < m) push('ins', b[j++]);
  // 只差空白的删改不标：删掉的空白直接丢，插入的空白当成原样
  const merged: DiffPart[] = [];
  for (const p of out) {
    if (!p.s.trim() && p.t === 'del') continue;
    const q = !p.s.trim() ? { t: 'same' as const, s: p.s } : p;
    const last = merged[merged.length - 1];
    if (last && last.t === q.t) last.s += q.s;
    else merged.push({ ...q });
  }
  return merged;
};
