// 阅读任务包 → xiyu-bank 导入文件（用软件自己的 normalizeRead 转换，和现场出题存进题库的格式一样）
// 用法：node convert.cjs [--model=名字] <项目目录> <输出文件> <任务包目录…>
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// --model=名字：统一改写条目的模型名（不写就用输出文件里的 model）
const argv = process.argv.slice(2);
const MODEL = (argv.find((a) => a.startsWith('--model=')) || '').slice(8).trim();
const [project, outFile, ...packs] = argv.filter((a) => !a.startsWith('--model='));
const load = require('../ts-load.cjs')(project);
const { normalizeRead, ReadInvalid } = load('read/parse');
const { taskById, KEYS, LETTERS } = load('read/model');
const { reviewOfQs } = load('bank/model');

// 用包里的检查脚本判断哪些份合格，顺便拿内容指纹和段落还原的盲答顺序
const HELPER = `
import json, sys
sys.path.insert(0, sys.argv[1])
import check_read as c
out = {}
for sid in c.ORDER:
    data, err = c.load(sid)
    if data is None and err is None:
        continue
    errors = [err] if err else c.check_one(sid, data)[0]
    ok = not errors
    out[sid] = {'errors': errors, 'hash': c.fingerprint(data) if ok else None,
                'order': c.sheet_order(data) if ok and c.TASKS[c.SLOTS[sid]['task']]['kind'] == 'gapped' else None}
print(json.dumps(out, ensure_ascii=False))
`;
const ws = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();

/**
 * 选项里有 a / e / o / y 这样的单字母词时（完形常见），normalizeRead 会把答案字母当成选项原文认错：
 * 这种题把答案字母换成选项原文再交给它。其余照旧用字母（选项原文末尾的句号会被它去掉，按原文反而对不上）。
 */
const answersToText = (raw) => {
  const o = JSON.parse(JSON.stringify(raw));
  const fix = (q) => {
    if (!q || !Array.isArray(q.options)) return;
    const k = KEYS.indexOf(String(q.answer ?? '').trim().toLowerCase());
    if (k >= 0 && k < q.options.length && q.options.some((x) => /^[A-Ja-j]$/.test(String(x).trim()))) q.answer = q.options[k];
  };
  (o.questions || []).forEach(fix);
  (o.gaps || []).forEach(fix);
  return o;
};

const entries = [];
const report = { packs: [] };
const base = Date.now();
let order = 0;
for (const dir of packs) {
  const plan = JSON.parse(fs.readFileSync(path.join(dir, '派单表.json'), 'utf8'));
  const status = JSON.parse(execFileSync('python3', ['-I', '-c', HELPER, dir], { encoding: 'utf8', maxBuffer: 1 << 26 }));
  const r = { pack: plan.pack, title: plan.title, total: plan.slots.length, ok: 0, missing: 0, bad: {}, invalid: {}, reviewed: 0, split: 0, alts: [] };
  for (const slot of plan.slots) {
    const st = status[slot.slot];
    if (!st) { r.missing++; continue; }
    if (st.errors.length) { r.bad[slot.slot] = st.errors; continue; }
    const raw = JSON.parse(fs.readFileSync(path.join(dir, '输出', `${slot.slot}.json`), 'utf8').replace(/^﻿/, ''));
    const spec = taskById(slot.task);
    let c;
    try {
      c = normalizeRead(answersToText(raw), spec, null, `${spec.id}-`);
    } catch (e) {
      if (e instanceof ReadInvalid) { r.invalid[slot.slot] = `${e.code}：${e.message}`; continue; }
      throw e;
    }
    // 盲答复核：和标准答案不一致的记为 alt（两个都算对），漏答记为存疑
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
          if (spec.kind === 'passage' || spec.kind === 'cloze') return KEYS.slice(0, q.choices.length).indexOf(s.toLowerCase());
          const k = LETTERS.indexOf(s.toUpperCase());
          if (spec.kind === 'match') return k >= 0 && k < q.choices.length ? k : -1;
          // 段落还原：盲答卷上的字母 → 片段原文 → 软件里的选项下标
          const frag = st.order[k];
          return frag == null ? -1 : q.choices.findIndex((x) => ws(x) === ws(frag));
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
    const model = MODEL || String(raw.model || '').trim();
    entries.push({
      id: `r:ag${plan.batch}-${slot.slot}`,
      kind: 'read',
      t: base + order++ * 1000,
      model,
      ...(reviewed && verifier && verifier !== model ? { verifier } : {}),
      source: 'ai',
      review,
      attempts: [],
      paper: spec.paper,
      task: spec.id,
      content: c,
    });
    r.ok++;
  }
  report.packs.push(r);
}
fs.writeFileSync(outFile, JSON.stringify({ format: 'xiyu-bank', version: 1, kind: 'read', exportedAt: new Date().toISOString(), entries }));
console.log(JSON.stringify(report, null, 1));
console.log('entries', entries.length);
