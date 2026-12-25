// 期末模拟卷（final.json）→ 题库导入文件（kind = final）。
//   node --import tsx tools/banks/final-listen/convert.mjs <输出.json> <第1套 final.json> <第2套 final.json> …
// 只取卷子里的听力部分：listening（两段录音 + 题）、tingyi（听译）、dictado（听写）。
// 内容过一遍软件自己的 normalizeFinalContent，不对就报错退出。
import fs from 'node:fs';
import { normalizeFinalContent } from '../../../src/lib/final/model.ts';

const [out, ...inputs] = process.argv.slice(2);
if (!out || !inputs.length) {
  console.error('用法：node --import tsx tools/banks/final-listen/convert.mjs <输出.json> <final.json>…');
  process.exit(1);
}

/** 第 1–3 套有虚拟过去完成时（当时还没学），标成备用 */
const SPARE = new Set([1, 2, 3]);
/** 第 1–6 套每 3 套由易到难；第 7–12 套单数对标第 5 套、双数对标第 6 套 */
const levelOf = (set) => (set <= 6 ? ((set - 1) % 3) + 1 : set % 2 ? 2 : 3);
const T0 = Date.UTC(2026, 11, 8);

const entries = inputs.map((file) => {
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  const set = Number(d.exam);
  if (!Number.isInteger(set)) throw new Error(`${file}：没有套号（exam）`);
  const segments = d.listening.map((a, i) => ({
    id: `a${i + 1}`,
    speakers: a.speakers,
    turns: a.turns.map((t) => ({ s: t.s, text: t.text, zh: t.zh || '' })),
    variety: a.variety,
  }));
  const qs = d.listening.flatMap((a, i) =>
    a.questions.map((q) => ({ id: `q${q.n}`, seg: i, stem: q.stem, choices: q.options, answer: q.answer, evidence: q.evidence || '', why: q.why || '' })),
  );
  const ty = d.tingyi.map((t) => ({ n: t.n, zh: t.zh, ref: t.reference_es, alts: t.alternatives || [], point: t.point || '', rule: t.scoring || '' }));
  const dc = { title: d.dictado.title, text: d.dictado.text, zh: d.dictado.zh || '', chunks: d.dictado.chunks, rule: d.dictado.scoring || '' };
  // 细则里未分段扣 0.5 的（默认 0.25）
  if (/未分段扣\s*0\.5/.test(dc.rule)) dc.deduct = { para: 0.5 };
  const content = normalizeFinalContent({ mc: { segments, qs }, titles: d.listening.map((a) => a.title_es || ''), ty, dc });
  const e = {
    id: `f:es3-${set}`,
    kind: 'final',
    t: T0 + set * 1000,
    model: 'Claude',
    source: 'ai',
    review: 'none',
    attempts: [],
    set,
    course: 'Español III',
    level: levelOf(set),
    content,
    audio: {},
  };
  if (SPARE.has(set)) Object.assign(e, { spare: true, note: '含虚拟过去完成时' });
  return e;
});

entries.sort((a, b) => a.set - b.set);
fs.writeFileSync(out, JSON.stringify({ format: 'xiyu-bank', version: 1, kind: 'final', exportedAt: new Date(T0).toISOString(), entries }, null, 1));
console.log(`已写出 ${entries.length} 套：${entries.map((e) => `第 ${e.set} 套（${e.content.mc.qs.length} 题 · ${e.content.ty.length} 句 · ${e.content.dc.chunks.length} 段）`).join('，')}`);
