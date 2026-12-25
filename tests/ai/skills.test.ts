// 考点数据的结构约束：触发结构、干扰项配方、红线、新考点，以及语境种子。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SKILL_IDS, FORMATS } from '../../src/lib/ai/model';
import { SKILLS, skillById } from '../../src/lib/ai/skills';
import { ANCHORS, SCENES, pickAnchor, pickScene } from '../../src/lib/ai/seeds';

/** 固定种子的伪随机数（mulberry32），保证测试可复现 */
const seeded = (seed: number) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};

test('考点表：顺序与 SKILL_IDS 一致，23 个考点', () => {
  assert.deepEqual(
    SKILLS.map((s) => s.id),
    [...SKILL_IDS],
  );
  assert.equal(SKILLS.length, 23);
});

test('新考点：比较与数量词（专四）、分裂句与绝对分句（专八）', () => {
  const cmp = skillById('comparison')!;
  assert.ok(cmp);
  assert.equal(cmp.level, 4);
  assert.equal(cmp.group, 'pron');
  assert.ok(cmp.weight[4] > 0 && cmp.weight[8] > 0);
  const fs = skillById('formal-syntax')!;
  assert.ok(fs);
  assert.equal(fs.level, 8);
  assert.equal(fs.group, 'link');
  assert.equal(fs.weight[4], 0);
  assert.ok(fs.weight[8] > 0);
});

test('细项：每个考点 3–8 个，不重复', () => {
  for (const s of SKILLS) {
    assert.ok(s.subs.length >= 3 && s.subs.length <= 8, `${s.id} 细项数 ${s.subs.length}`);
    assert.equal(new Set(s.subs).size, s.subs.length, `${s.id} 细项重复`);
    for (const ex of s.examples) if (ex.sub) assert.ok(s.subs.includes(ex.sub), `${s.id} 示范题的细项「${ex.sub}」不在 subs 里`);
  }
});

test('触发结构：每个细项 1–4 个，sub 合法、id 唯一且为 kebab-case、规则卡 ≤ 60 字', () => {
  for (const s of SKILLS) {
    const ids = new Set<string>();
    for (const t of s.triggers) {
      assert.ok(s.subs.includes(t.sub), `${s.id}/${t.id} 的细项「${t.sub}」不在 subs 里`);
      assert.match(t.id, /^[a-z0-9]+(-[a-z0-9]+)*$/, `${s.id}/${t.id} 不是 kebab-case`);
      assert.ok(!ids.has(t.id), `${s.id} 触发结构 id 重复：${t.id}`);
      ids.add(t.id);
      assert.ok(t.level === 4 || t.level === 8, `${s.id}/${t.id} level`);
      assert.ok(t.name.trim().length > 0, `${s.id}/${t.id} 缺名称`);
      assert.ok(t.rule.trim().length > 0 && t.rule.length <= 60, `${s.id}/${t.id} 规则卡 ${t.rule.length} 字：${t.rule}`);
    }
    for (const sub of s.subs) {
      const n = s.triggers.filter((t) => t.sub === sub).length;
      assert.ok(n >= 1 && n <= 4, `${s.id} 的细项「${sub}」有 ${n} 个触发结构`);
    }
  }
});

test('触发结构：专四考点在专四难度下有足够的触发结构可轮换', () => {
  for (const s of SKILLS.filter((x) => x.weight[4] > 0)) {
    const subs4 = new Set(s.triggers.filter((t) => t.level === 4).map((t) => t.sub));
    assert.ok(subs4.size >= 3, `${s.id} 只有 ${subs4.size} 个细项有专四触发结构`);
  }
});

test('干扰项配方：每个考点 2–5 个，id 为 A、B、C…，题型是考点题型的子集，选择 / 改错题型都有配方', () => {
  for (const s of SKILLS) {
    assert.ok(s.recipes.length >= 2 && s.recipes.length <= 5, `${s.id} 配方数 ${s.recipes.length}`);
    s.recipes.forEach((r, i) => {
      assert.equal(r.id, 'ABCDE'[i], `${s.id} 配方 id 应按 A、B、C… 排列`);
      assert.ok(r.name.trim() && r.desc.trim().length > 20, `${s.id}/${r.id} 内容不完整`);
      assert.ok(r.formats.length >= 1, `${s.id}/${r.id} 没有题型`);
      for (const f of r.formats) {
        assert.ok(FORMATS.includes(f), `${s.id}/${r.id} 题型 ${f} 不存在`);
        assert.ok(s.formats.includes(f), `${s.id}/${r.id} 的题型 ${f} 不是该考点支持的题型`);
      }
    });
    for (const f of ['choice', 'fix', 'cloze'] as const) {
      if (s.formats.includes(f)) assert.ok(s.recipes.some((r) => r.formats.includes(f)), `${s.id} 没有适用于 ${f} 的配方`);
    }
  }
});

test('不规则拼写配方只出现在专门考不规则形式的考点，并注明适用范围', () => {
  for (const s of SKILLS) {
    for (const r of s.recipes.filter((x) => /拼写/.test(x.name))) {
      assert.ok(['imper', 'nonfinite', 'comparison'].includes(s.id), `${s.id} 不该有拼写配方`);
      assert.match(r.desc, /只用于/, `${s.id}/${r.id} 要写明只用于考拼写的题`);
    }
  }
});

test('红线 avoid：每个考点 1–5 条', () => {
  for (const s of SKILLS) {
    assert.ok(s.avoid.length >= 1 && s.avoid.length <= 5, `${s.id} avoid 有 ${s.avoid.length} 条`);
    for (const a of s.avoid) assert.ok(a.trim().length > 4, `${s.id} avoid 条目太短`);
  }
});

test('出题要点：3–6 行', () => {
  for (const s of SKILLS) {
    const lines = s.guide.split('\n').filter((l) => l.trim());
    assert.ok(lines.length >= 3 && lines.length <= 6, `${s.id} guide 有 ${lines.length} 行`);
  }
});

test('语境种子：约 20 个场景、约 200 个名词，名词不重复且带冠词，每个场景都有名词', () => {
  assert.ok(SCENES.length >= 18 && SCENES.length <= 26, `场景数 ${SCENES.length}`);
  assert.equal(new Set(SCENES.map((s) => s.name)).size, SCENES.length, '场景重名');
  assert.ok(SCENES.some((s) => s.level === 4) && SCENES.some((s) => s.level === 8));
  assert.ok(ANCHORS.length >= 180 && ANCHORS.length <= 260, `名词数 ${ANCHORS.length}`);
  assert.equal(new Set(ANCHORS.map((a) => a.es.toLowerCase())).size, ANCHORS.length, '名词重复');
  const sceneNames = new Set(SCENES.map((s) => s.name));
  for (const a of ANCHORS) {
    assert.match(a.es, /^(el|la|los|las) \S/, `「${a.es}」缺冠词`);
    assert.ok(a.zh.trim(), `「${a.es}」缺中文`);
    assert.ok(a.level === 4 || a.level === 8);
    assert.ok(sceneNames.has(a.scene), `「${a.es}」的场景不存在`);
  }
  for (const s of SCENES) assert.ok(ANCHORS.filter((a) => a.scene === s.name && a.level <= s.level).length >= 5, `场景「${s.name}」名词太少`);
  assert.ok(ANCHORS.filter((a) => a.level === 8).length >= 60, '专八书面语名词太少');
  // 几个容易写错冠词的词
  const es = new Set(ANCHORS.map((a) => a.es));
  for (const w of ['el aula', 'el mapa', 'el clima', 'el agua potable', 'la sartén', 'el sofá']) assert.ok(es.has(w), w);
});

test('语境种子：抽取遵守难度，专四只抽专四，专八可以抽到专四', () => {
  const rand = seeded(42);
  const levels8 = new Set<number>();
  for (let i = 0; i < 300; i++) {
    const s4 = pickScene(4, rand);
    assert.equal(s4.level, 4);
    const a4 = pickAnchor(4, s4, rand);
    assert.equal(a4.level, 4);
    assert.equal(a4.scene, s4.name, '给了场景就抽同场景的名词');
    assert.equal(pickAnchor(4, undefined, rand).level, 4);
    const s8 = pickScene(8, rand);
    levels8.add(s8.level);
    const a8 = pickAnchor(8, s8.name, rand);
    assert.equal(a8.scene, s8.name);
  }
  assert.deepEqual([...levels8].sort(), [4, 8], '专八应能抽到两种难度的场景');
  // 专四下给一个专八场景：同场景没有可用名词，退回专四名词
  assert.equal(pickAnchor(4, '外刊时评', seeded(1)).level, 4);
  // 同一种子结果相同
  assert.deepEqual(pickAnchor(8, undefined, seeded(7)), pickAnchor(8, undefined, seeded(7)));
  assert.deepEqual(pickScene(8, seeded(9)), pickScene(8, seeded(9)));
});
