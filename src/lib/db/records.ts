// 练习记录/YYYY-MM.md 的拆和拼：每组一段，标题行是“## 11 月 4 日 15:30 · 单词默写”，用标题行认是哪一组。
// 同一分钟里有两组同名的，后一组的标题带上秒数。
const SECTION = /^## (\d+) 月 (\d+) 日 (\d{2}):(\d{2})(?::(\d{2}))? · /;
const pad = (n: number) => String(n).padStart(2, '0');

export const recordTitle = (t: number, name: string, seconds = false) => {
  const d = new Date(t);
  return `## ${d.getMonth() + 1} 月 ${d.getDate()} 日 ${pad(d.getHours())}:${pad(d.getMinutes())}${seconds ? `:${pad(d.getSeconds())}` : ''} · ${name}`;
};

/** 一个月的记录文件拆成一组组：标题行 → 整段。标题重复的都留着 */
export const splitRecords = (text: string): Map<string, string> => {
  const out = new Map<string, string>();
  for (const part of text.replace(/\r\n/g, '\n').split(/\n(?=## )/)) {
    if (!SECTION.test(part)) continue;
    let key = part.split('\n', 1)[0];
    while (out.has(key)) key += ' ';
    out.set(key, `${part.trimEnd()}\n`);
  }
  return out;
};

const bodyOf = (text: string) => text.slice(text.indexOf('\n')).trim();

/** 软件里的几组写进这个月的记录：已有的换成新的，没有的加上 */
export const mergeRecords = (recs: Map<string, string>, list: { id: string; t: number; name: string; body: string }[]) => {
  for (const s of list) {
    const short = recordTitle(s.t, s.name);
    const long = recordTitle(s.t, s.name, true);
    const twin = list.some((x) => x.id !== s.id && x.t < s.t && recordTitle(x.t, x.name) === short);
    const key = twin || recs.has(long) ? long : short;
    // 旧版把同一分钟的两组写成一样的标题：这一组换了标题，原来那段去掉
    for (const [k, text] of recs) if (k !== key && k.trimEnd() === short && bodyOf(text) === s.body.trim()) recs.delete(k);
    recs.set(key, `${key}\n\n${s.body.trim()}\n`);
  }
};

const whenOf = (title: string) => {
  const m = SECTION.exec(title)!;
  return Number(m[2]) * 86400 + Number(m[3]) * 3600 + Number(m[4]) * 60 + Number(m[5] || 0);
};
export const joinRecords = (m: string, recs: Map<string, string>) => {
  const [y, mm] = m.split('-');
  const list = [...recs].sort((a, b) => whenOf(b[0]) - whenOf(a[0])).map((x) => x[1]);
  return [`# ${y} 年 ${Number(mm)} 月 · 练习记录`, '', `共 ${list.length} 组`, '', ...list].join('\n');
};
