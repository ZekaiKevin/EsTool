// 练习记录/YYYY-MM.md 的拆和拼：每组一段，标题行是“## 11 月 4 日 15:30 · 单词默写”。
const SECTION = /^## (\d+) 月 (\d+) 日 (\d{2}):(\d{2}) · /;
/** 一个月的记录文件拆成一组组：标题行 → 整段 */
export const splitRecords = (text: string): Map<string, string> => {
  const out = new Map<string, string>();
  for (const part of text.replace(/\r\n/g, '\n').split(/\n(?=## )/)) if (SECTION.test(part)) out.set(part.split('\n', 1)[0], `${part.trimEnd()}\n`);
  return out;
};
const whenOf = (title: string) => {
  const m = SECTION.exec(title)!;
  return Number(m[2]) * 1440 + Number(m[3]) * 60 + Number(m[4]);
};
export const joinRecords = (m: string, recs: Map<string, string>) => {
  const [y, mm] = m.split('-');
  const list = [...recs].sort((a, b) => whenOf(b[0]) - whenOf(a[0])).map((x) => x[1]);
  return [`# ${y} 年 ${Number(mm)} 月 · 练习记录`, '', `共 ${list.length} 组`, '', ...list].join('\n');
};
