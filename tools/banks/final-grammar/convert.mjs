// 期末语法单选（sets.json）→ 题库导入文件（kind = fgram）。
//   node --import tsx tools/banks/final-grammar/convert.mjs [输出.json] [sets.json]
// 每题过一遍软件自己的 normalizeFinalGrammar，不对就报错退出。
import fs from 'node:fs';
import path from 'node:path';
import { normalizeFinalGrammar } from '../../../src/lib/ai/finalExam.ts';

const here = path.dirname(new URL(import.meta.url).pathname);
const src = process.argv[3] || path.join(here, 'sets.json');
const d = JSON.parse(fs.readFileSync(src, 'utf8'));
const out = process.argv[2] || path.join(here, `../../../data/期末语法-${d.sets.length}套.json`);
const T0 = Date.UTC(2026, 11, 10);

const raw = (q) => ({ skill: q.k, text: q.t, answer: q.a, options: [q.a, ...q.o], expl: q.e });

const entries = d.sets.map((s, i) => {
  const set = i + 1;
  let content;
  try {
    content = normalizeFinalGrammar({ prep: s.prep.map(raw), mix: s.mix.map(raw) });
  } catch (err) {
    throw new Error(`第 ${set} 套：${err.message}`);
  }
  // 选项按字母排，文件内容稳定（开卷时再打乱）
  for (const it of [...content.prep, ...content.mix]) for (const g of it.gaps) g.options = [...g.options].sort((a, b) => a.localeCompare(b, 'es'));
  return { id: `fg:es3-${set}`, kind: 'fgram', t: T0 + set * 1000, model: 'Claude', source: 'ai', review: 'none', attempts: [], set, course: d.course, content };
});

fs.writeFileSync(out, JSON.stringify({ format: 'xiyu-bank', version: 1, kind: 'fgram', exportedAt: new Date(T0).toISOString(), entries }, null, 1));
console.log(`已写出 ${path.basename(out)}：${entries.map((e) => `第 ${e.set} 套（介词 ${e.content.prep.length} · 综合 ${e.content.mix.length}）`).join('，')}`);
