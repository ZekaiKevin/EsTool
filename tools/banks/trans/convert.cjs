// 翻译任务包 → xiyu-bank 导入文件（用软件自己的 parseGenObject 转换，和现场出题存进题库的格式一样）
// 审校标了问题、写题的对话既没改也没答复的句子不收。
// 用法：node convert.cjs [--model=名字] <项目目录> <输出文件> <任务包目录…>
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// --model=名字：统一改写条目的模型名（不写就用输出文件里的 model）
const argv = process.argv.slice(2);
const MODEL = (argv.find((a) => a.startsWith('--model=')) || '').slice(8).trim();
const [project, outFile, ...packs] = argv.filter((a) => !a.startsWith('--model='));
const load = require('../ts-load.cjs')(project);
const { parseGenObject } = load('translate/prompt');
const { TOPICS } = load('translate/model');
const { bankId } = load('bank/model');

const HELPER = `
import json, sys
sys.path.insert(0, sys.argv[1])
import check_trans as c
out = {}
for sid in c.ORDER:
    data, err = c.load(sid)
    if data is None and err is None:
        continue
    errors = [err] if err else c.check_one(sid, data)[0]
    out[sid] = {'errors': errors, 'review': None if errors else c.review_of(sid, data)}
print(json.dumps(out, ensure_ascii=False))
`;

const entries = [];
const seen = new Set();
const report = { packs: [] };
const base = Date.now();
let order = 0;
for (const dir of packs) {
  const plan = JSON.parse(fs.readFileSync(path.join(dir, '派单表.json'), 'utf8'));
  const status = JSON.parse(execFileSync('python3', ['-I', '-c', HELPER, dir], { encoding: 'utf8', maxBuffer: 1 << 26 }));
  const r = { pack: plan.pack, dir: plan.dir, level: plan.level, slots: plan.slots.length, ok: 0, sentences: 0, missing: 0, bad: {}, reviewed: 0, stale: 0, dropped: [], replied: 0, invalid: [], dup: 0 };
  for (const slot of plan.slots) {
    const st = status[slot.slot];
    if (!st) { r.missing++; continue; }
    if (st.errors.length) { r.bad[slot.slot] = st.errors; continue; }
    const raw = JSON.parse(fs.readFileSync(path.join(dir, '输出', `${slot.slot}.json`), 'utf8').replace(/^﻿/, ''));
    const rv = st.review;
    if (rv.state === 'fresh') r.reviewed++;
    if (rv.state === 'stale') r.stale++;
    r.replied += Object.keys(rv.replied).length;
    r.ok++;
    for (const x of raw.sentences) {
      if (rv.flagged[String(x.n)]) { r.dropped.push(`${slot.slot}#${x.n} ${rv.flagged[String(x.n)]}`); continue; }
      const s = parseGenObject(x, plan.dir, plan.level, 'ai');
      if (!s || !TOPICS.includes(s.topic)) { r.invalid.push(`${slot.slot}#${x.n}`); continue; }
      const id = bankId.trans(s.id);
      if (seen.has(id)) { r.dup++; continue; }
      seen.add(id);
      const model = MODEL || String(raw.model || '').trim();
      const verifier = rv.state === 'fresh' && rv.model && rv.model !== model ? { verifier: rv.model } : {};
      entries.push({ id, kind: 'trans', t: base + order++ * 1000, model, ...verifier, source: 'ai', attempts: [], s });
      r.sentences++;
    }
  }
  report.packs.push(r);
}
fs.writeFileSync(outFile, JSON.stringify({ format: 'xiyu-bank', version: 1, kind: 'trans', exportedAt: new Date().toISOString(), entries }));
console.log(JSON.stringify(report, null, 1));
console.log('entries', entries.length);
