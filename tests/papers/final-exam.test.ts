// 期末语法：导入文件（data/期末语法-15套.json）的内容、导入校验、开卷、判分。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PAPERS, gradeExam, type PaperContent } from '../../src/lib/ai/exam';
import { finalGrammarItems, normalizeFinalGrammar } from '../../src/lib/ai/finalExam';
import { textParts } from '../../src/lib/ai/item';
import { importBankFiles } from '../../src/lib/bank/io';
import { bank } from '../../src/lib/bank/store';
import type { FinalGrammarContent, FinalGrammarEntry } from '../../src/lib/bank/model';

const FILE = path.join(import.meta.dirname, '../../data/期末语法-15套.json');
const file = JSON.parse(fs.readFileSync(FILE, 'utf8'));

const content = (c: FinalGrammarContent): PaperContent => ({
  paper: 'final',
  sections: PAPERS.final.sections.map((spec) => {
    const items = spec.id === 'prep' ? c.prep : c.mix;
    return { spec: { ...spec, count: items.length }, items, passages: [] };
  }),
});

test('期末语法导入文件：15 套，每套介词 10 + 综合 30，都能通过校验', () => {
  assert.equal(file.format, 'xiyu-bank');
  assert.equal(file.kind, 'fgram');
  assert.deepEqual(
    file.entries.map((e: { id: string }) => e.id),
    Array.from({ length: 15 }, (_, i) => `fg:es3-${i + 1}`),
  );
  const ids = new Set<string>();
  for (const e of file.entries) {
    const c = normalizeFinalGrammar(e.content);
    assert.equal(c.prep.length, 10);
    assert.equal(c.mix.length, 30);
    for (const it of [...c.prep, ...c.mix]) {
      assert.equal(textParts(it).filter((p) => p.type === 'gap').length, 1, it.text);
      assert.equal(new Set(it.gaps[0].options).size, 4, it.text);
      assert.ok(it.gaps[0].options!.includes(it.gaps[0].answer), it.text);
      assert.ok(it.expl, it.text);
      assert.ok(!ids.has(it.id), `重复：${it.text}`);
      ids.add(it.id);
    }
  }
  assert.equal(ids.size, 600);
});

const good = file.entries[0].content as FinalGrammarContent;
/** 把某一题的选项减到 n 个（答案留着） */
const trimmed = (part: 'prep' | 'mix', i: number, n: number): FinalGrammarContent => ({
  ...good,
  [part]: good[part].map((q, k) => {
    const g = q.gaps[0];
    return k === i ? { ...q, gaps: [{ ...g, options: [g.answer, ...g.options!.filter((o) => o !== g.answer).slice(0, n - 1)] }] } : q;
  }),
});

test('期末语法校验：没有题目、答案不在选项里、考点不存在都整套报错，说明是哪一题', () => {
  assert.throws(() => normalizeFinalGrammar({ prep: [], mix: [] }), /没有题目/);
  const badAnswer = { ...good, mix: [{ ...good.mix[0], gaps: [{ answer: 'zzz', alts: [], options: good.mix[0].gaps[0].options }] }, ...good.mix.slice(1)] };
  assert.throws(() => normalizeFinalGrammar(badAnswer), /综合第 1 题答案不在选项里/);
  const badSkill = { ...good, prep: [{ ...good.prep[0], skill: 'nope' }, ...good.prep.slice(1)] };
  assert.throws(() => normalizeFinalGrammar(badSkill), /介词第 1 题的考点“nope”不存在/);
  assert.throws(() => normalizeFinalGrammar(trimmed('prep', 2, 2)), /介词第 3 题只有 2 个选项/);
  assert.throws(() => normalizeFinalGrammar({ mix: [{ ...good.mix[0], text: 'Sin hueco.' }] }), /综合第 1 题题干里有 0 个空/);
});

test('真题卷：三选一、只有一部分的也收，判分按实际题数', () => {
  const three = normalizeFinalGrammar(trimmed('prep', 0, 3));
  assert.equal(three.prep[0].gaps[0].options!.length, 3);
  assert.ok(three.prep[0].gaps[0].options!.includes(three.prep[0].gaps[0].answer));
  const one = normalizeFinalGrammar({ prep: [], mix: good.mix.slice(0, 10) });
  assert.deepEqual([one.prep.length, one.mix.length], [0, 10]);
  assert.deepEqual([normalizeFinalGrammar({ mix: good.mix }).prep.length], [0]);
});

test('期末语法：从文件导入进题库（坏的一套跳过），再导入只合并', async () => {
  await bank.remove(bank.list('fgram').map((e) => e.id));
  const broken = { ...file, entries: [...file.entries, { ...file.entries[0], id: 'fg:es3-99', set: 99, content: { prep: [] } }] };
  const { text: msg } = await importBankFiles([new File([JSON.stringify(broken)], '期末语法-15套.json')]);
  assert.equal(msg, '已导入 15 套；跳过 1 套（第 99 套：没有题目）');
  const list = bank.list('fgram');
  assert.deepEqual(
    list.map((e) => e.set).sort((a, b) => a - b),
    Array.from({ length: 15 }, (_, i) => i + 1),
  );
  // 做过一次再导入改过的文件：题目更新，作答记录还在
  bank.record('fg:es3-1', { t: 1, right: 30, total: 40 });
  const edited = structuredClone(file);
  edited.entries[0].content.mix[0].expl = '改过的解析';
  assert.equal((await importBankFiles([new File([JSON.stringify(edited)], '期末语法-15套.json')])).text, '已导入 0 套，更新 1 套，合并 14 套的作答记录');
  assert.equal(bank.list('fgram').length, 15);
  const e1 = bank.get('fg:es3-1') as FinalGrammarEntry;
  assert.equal(e1.content.mix[0].expl, '改过的解析');
  assert.equal(e1.attempts.length, 1);
  // 一套都没导进来：报错里写原因，不说“不是题库文件”
  const none = { ...file, entries: [98, 99].map((set) => ({ ...file.entries[0], id: `fg:es3-${set}`, set, content: trimmed('prep', 0, 2) })) };
  await assert.rejects(importBankFiles([new File([JSON.stringify(none)], 'x.json')]), { message: '跳过 2 套（第 98 套：介词第 1 题只有 2 个选项 等）' });
});

test('期末语法：开卷选项重新打乱、题目顺序不变；全对 40 / 40，全空 0', () => {
  const e = file.entries[2] as FinalGrammarEntry;
  const c = normalizeFinalGrammar(e.content);
  const a = finalGrammarItems(c);
  assert.deepEqual(
    a.mix.map((x) => x.text),
    c.mix.map((x) => x.text),
  );
  assert.deepEqual(new Set(a.mix[0].gaps[0].options), new Set(c.mix[0].gaps[0].options));
  const right: Record<string, string> = {};
  content(a).sections.forEach((sec) => sec.items.forEach((it, i) => (right[`${sec.spec.id}:${i}`] = it.gaps[0].answer)));
  const r = gradeExam(content(a), right);
  assert.equal(r.unit, '题');
  assert.equal(r.score, 40);
  assert.deepEqual(
    r.parts.map((p) => [p.id, p.got, p.max]),
    [
      ['prep', 10, 10],
      ['mix', 30, 30],
    ],
  );
  assert.equal(gradeExam(content(a), {}).score, 0);
});
