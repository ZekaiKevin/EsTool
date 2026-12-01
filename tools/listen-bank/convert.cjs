// 听力任务包 → xiyu-bank 导入文件（听力，无录音；练习时现合成）
// 用法：node convert.cjs <项目目录> <输出文件> <任务包目录…>
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ts = require('/opt/node22/lib/node_modules/typescript');

const [project, outFile, ...packs] = process.argv.slice(2);
const BUILD = '/tmp/xiyu-cjs';

const transpile = (dir, out) => {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) transpile(p, path.join(out, f.name));
    else if (/\.ts$/.test(f.name)) {
      fs.mkdirSync(out, { recursive: true });
      const js = ts.transpileModule(fs.readFileSync(p, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
      fs.writeFileSync(path.join(out, f.name.replace(/\.ts$/, '.js')), js);
    }
  }
};
fs.rmSync(BUILD, { recursive: true, force: true });
transpile(path.join(project, 'src/lib'), path.join(BUILD, 'lib'));
const { normalizeTask, TaskInvalid } = require(path.join(BUILD, 'lib/listen/parse.js'));
const { TASKS, MC_KEYS, LETTERS } = require(path.join(BUILD, 'lib/listen/model.js'));
const { reviewOfQs } = require(path.join(BUILD, 'lib/bank/model.js'));
const specOf = (id) => [...TASKS.A2, ...TASKS.B1].find((t) => t.id === id);

const HELPER = `
import json, sys
sys.path.insert(0, sys.argv[1])
import check_listen as c
out = {}
for sid in c.ORDER:
    data, err = c.load(sid)
    if data is None and err is None:
        continue
    errors = [err] if err else c.check_one(sid, data)[0]
    out[sid] = {'errors': errors, 'hash': None if err else c.fingerprint(data)}
print(json.dumps(out, ensure_ascii=False))
`;

const entries = [];
const report = { packs: [] };
const base = Date.now();
let order = 0;
for (const dir of packs) {
  const plan = JSON.parse(fs.readFileSync(path.join(dir, '派单表.json'), 'utf8'));
  const status = JSON.parse(execFileSync('python3', ['-I', '-c', HELPER, dir], { encoding: 'utf8', maxBuffer: 1 << 26 }));
  const r = { pack: plan.pack, total: plan.slots.length, ok: 0, missing: [], bad: {}, invalid: {}, reviewed: 0, split: 0, alts: [] };
  for (const slot of plan.slots) {
    const st = status[slot.slot];
    if (!st) { r.missing.push(slot.slot); continue; }
    if (st.errors.length) { r.bad[slot.slot] = st.errors; continue; }
    const raw = JSON.parse(fs.readFileSync(path.join(dir, '输出', `${slot.slot}.json`), 'utf8').replace(/^﻿/, ''));
    const spec = specOf(slot.task);
    const tplan = { topics: [], varieties: slot.segments.map((g) => g.variety), ...(slot.theme ? { theme: slot.theme } : {}) };
    let c;
    try {
      c = normalizeTask(raw, spec, tplan, `${spec.id}-`);
    } catch (e) {
      if (e instanceof TaskInvalid) { r.invalid[slot.slot] = e.message; continue; }
      throw e;
    }
    // 盲答复核
    let reviewed = false;
    let verifier = '';
    const ansPath = path.join(dir, '复核', '作答', `${slot.slot}.json`);
    if (fs.existsSync(ansPath)) {
      const a = JSON.parse(fs.readFileSync(ansPath, 'utf8').replace(/^﻿/, ''));
      if (a.hash === st.hash && Array.isArray(a.answers)) {
        reviewed = true;
        verifier = String(a.model || '').trim();
        const idx = (v, q) => {
          const s = String(v ?? '').trim().replace(/[).]$/, '');
          if (spec.kind === 'mc') return MC_KEYS.indexOf(s.toLowerCase());
          if (spec.kind === 'speaker') return 'ABC'.indexOf(s.toUpperCase());
          const i = LETTERS.indexOf(s.toUpperCase());
          return i >= 0 && i < q.choices.length ? i : -1;
        };
        c.qs = c.qs.map((q, i) => {
          const x = a.answers.find((y) => Number(y?.q) === i + 1) || a.answers[i];
          if (!x) return { ...q, unsure: true };
          const got = idx(x.answer, q);
          const also = (Array.isArray(x.also) ? x.also : []).map((v) => idx(v, q)).filter((k) => k >= 0 && k !== q.answer);
          const alt = got >= 0 && got !== q.answer ? got : also[0];
          if (alt != null && alt >= 0) { r.alts.push(`${slot.slot} 第${i + 1}题 标准${q.answer} 复核${alt} ${x.note || ''}`); return { ...q, alt }; }
          if (got < 0) return { ...q, unsure: true };
          return q;
        });
      }
    }
    const review = reviewOfQs(c.qs, !reviewed, true);
    if (reviewed) r.reviewed++;
    if (review === 'split') r.split++;
    const model = String(raw.model || '').trim();
    entries.push({
      id: `l:ag${plan.batch}-${slot.slot}`,
      kind: 'listen',
      t: base + order++ * 1000,
      model,
      ...(reviewed && verifier && verifier !== model ? { verifier } : {}),
      source: 'ai',
      review,
      attempts: [],
      level: spec.level,
      task: spec.id,
      accent: c.segments.every((s) => s.variety === 'es-ES') ? 'es' : 'mix',
      content: c,
      audio: {},
    });
    r.ok++;
  }
  report.packs.push(r);
}
fs.writeFileSync(outFile, JSON.stringify({ format: 'xiyu-bank', version: 1, kind: 'listen', exportedAt: new Date().toISOString(), entries }));
for (const r of report.packs) r.missing = r.missing.length;
console.log(JSON.stringify(report, null, 1));
console.log('entries', entries.length);
