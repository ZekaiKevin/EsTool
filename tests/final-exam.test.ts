// 期末模拟：内置题目的结构、选项、判分。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAPERS, gradeExam, paperTotals, type PaperContent } from '../src/lib/ai/exam';
import { FINAL_SET_COUNT, finalSet } from '../src/lib/ai/finalExam';
import { textParts } from '../src/lib/ai/item';
import { skillById } from '../src/lib/ai/skills';

const content = (n: number, shuffle = false): PaperContent => {
  const s = finalSet(n, shuffle);
  return { paper: 'final', sections: PAPERS.final.sections.map((spec) => ({ spec, items: spec.id === 'prep' ? s.prep : s.mix, passages: [] })) };
};

test('期末卷：5 套，每套介词 10 + 综合 30，不设分值', () => {
  assert.equal(FINAL_SET_COUNT, 5);
  assert.deepEqual(paperTotals(PAPERS.final), { count: 40, points: null });
  for (let n = 0; n < FINAL_SET_COUNT; n++) {
    const s = finalSet(n);
    assert.equal(s.prep.length, 10);
    assert.equal(s.mix.length, 30);
  }
});

test('期末卷：每题一个空、四个不同选项含答案、考点存在、全部题目不重复', () => {
  const ids = new Set<string>();
  for (let n = 0; n < FINAL_SET_COUNT; n++) {
    const s = finalSet(n);
    for (const it of [...s.prep, ...s.mix]) {
      assert.equal(textParts(it).filter((p) => p.type === 'gap').length, 1, it.text);
      assert.ok(!textParts(it).some((p) => p.type === 'gap' && p.base), `空后不能紧跟括号：${it.text}`);
      const opts = it.gaps[0].options!;
      assert.equal(new Set(opts).size, 4, it.text);
      assert.ok(opts.includes(it.gaps[0].answer), it.text);
      assert.ok(skillById(it.skill), `${it.skill}：${it.text}`);
      assert.ok(it.expl, it.text);
      assert.ok(!ids.has(it.id), `重复：${it.text}`);
      ids.add(it.id);
    }
  }
  assert.equal(ids.size, 200);
});

test('期末卷：全对 40 / 40，全空 0，按部分统计', () => {
  const c = content(2);
  const right: Record<string, string> = {};
  c.sections.forEach((sec) => sec.items.forEach((it, i) => (right[`${sec.spec.id}:${i}`] = it.gaps[0].answer)));
  const r = gradeExam(c, right);
  assert.equal(r.unit, '题');
  assert.equal(r.score, 40);
  assert.deepEqual(
    r.parts.map((p) => [p.id, p.got, p.max]),
    [
      ['prep', 10, 10],
      ['mix', 30, 30],
    ],
  );
  assert.equal(gradeExam(c, {}).score, 0);
});

test('期末卷：选项每次打乱，题目顺序不变', () => {
  const a = finalSet(0);
  const b = finalSet(0);
  assert.deepEqual(
    a.mix.map((x) => x.text),
    b.mix.map((x) => x.text),
  );
  assert.deepEqual(new Set(a.mix[0].gaps[0].options), new Set(b.mix[0].gaps[0].options));
});
