// AI 语法练习核心：考点表、出题位分配、题目校验 / 判分、旧题转换、审题解析、出题提示词。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SKILL_IDS, type Item, type Slot } from '../../src/lib/ai/model';
import { SKILLS, GROUPS, skillById, skillName } from '../../src/lib/ai/skills';
import { planSlots } from '../../src/lib/ai/scheduler';
import { normalizeItem, checkItem, legacyToItem, guessFormat, itemId } from '../../src/lib/ai/item';
import { buildGenPrompt, buildVerifyPrompt, parseVerify, GEN_MARKER, VERIFY_MARKER } from '../../src/lib/ai/prompt';

const slot = (skill: string, format: Slot['format']): Slot => ({ skill, format });

test('考点表：23 个考点与契约顺序一致，每个都有细项、典型错误、出题要点和可用的示范题', () => {
  assert.deepEqual(
    SKILLS.map((s) => s.id),
    [...SKILL_IDS],
  );
  assert.equal(GROUPS.length, 4);
  for (const s of SKILLS) {
    assert.ok(GROUPS.some((g) => g.id === s.group), `${s.id} 分组不存在`);
    assert.ok(s.subs.length >= 3 && s.traps.length >= 3 && s.guide.length > 30, `${s.id} 内容不完整`);
    assert.ok(s.formats.length >= 2, `${s.id} 题型太少`);
    if (s.level === 8) assert.equal(s.weight[4], 0, `${s.id} 是专八考点，专四特训不该出`);
    assert.ok(s.examples.length >= 1);
    for (const ex of s.examples) {
      const fmt = guessFormat(ex);
      const it = normalizeItem(ex, slot(s.id, fmt), s.level);
      assert.ok(it, `${s.id} 的示范题（${fmt}）没通过校验`);
      const ans = fmt === 'fix' ? [it!.gaps[0].wrong!, it!.gaps[0].answer] : it!.gaps.map((g) => g.answer);
      assert.equal(checkItem(it!, ans).verdict, 'right', `${s.id} 的示范题用标准答案作答应判对`);
    }
  }
  assert.equal(skillName('past'), skillById('past')!.name);
  assert.equal(skillName('不存在'), '不存在');
});

test('出题位：考试特训全是单选、只出该级别的考点、题数正确', () => {
  for (const level of [4, 8] as const) {
    const slots = planSlots({ kind: 'exam', level, count: 20 });
    assert.equal(slots.length, 20);
    assert.ok(slots.every((s) => s.format === 'choice'));
    for (const s of slots) assert.ok(skillById(s.skill)!.weight[level] > 0, `${s.skill} 不该出现在专${level === 4 ? '四' : '八'}特训`);
  }
  // 权重高的考点题数不少于权重低的
  const tally: Record<string, number> = {};
  for (const s of planSlots({ kind: 'exam', level: 4, count: 30 })) tally[s.skill] = (tally[s.skill] || 0) + 1;
  assert.ok((tally.past || 0) >= (tally.article || 0));
});

test('出题位：按考点练在考点 × 题型间轮换，跳过考点不支持的题型', () => {
  const slots = planSlots({ kind: 'skills', level: 4, skills: ['past', 'prep', 'synonym'], formats: ['choice', 'cloze'], count: 9 });
  assert.equal(slots.length, 9);
  assert.deepEqual(new Set(slots.map((s) => s.skill)), new Set(['past', 'prep', 'synonym']));
  for (const s of slots) assert.ok(skillById(s.skill)!.formats.includes(s.format), `${s.skill} 不支持 ${s.format}`);
  assert.ok(slots.some((s) => s.skill === 'past' && s.format === 'cloze'));
  // 细项轮换：同一考点的几个出题位不全是同一个细项
  const pastSubs = planSlots({ kind: 'skills', level: 4, skills: ['past'], formats: ['choice'], count: 4 }).map((s) => s.sub);
  assert.ok(new Set(pastSubs).size > 1);
});

test('出题位：错题变式每道原题一个出题位，考点 / 题型 / 细项与原题相同', () => {
  const ref = normalizeItem(skillById('prep')!.examples[0], slot('prep', guessFormat(skillById('prep')!.examples[0])), 4)!;
  const slots = planSlots({ kind: 'variants', level: 4, from: [ref, ref] });
  assert.equal(slots.length, 2);
  assert.equal(slots[0].skill, 'prep');
  assert.equal(slots[0].format, ref.format);
  assert.equal(slots[0].ref, ref);
});

test('校验：单选必须 4 个不同选项且含答案；选项打乱，干扰项说明按选项原文对齐', () => {
  const raw = {
    text: 'Te llamaré cuando ___ a casa.',
    gaps: [{ answer: 'llegue', options: ['llegue', 'llego', 'llegaré', 'llegara'] }],
    distractors: { llego: '指向将来要用虚拟式', llegaré: '时间从句不用将来时', llegara: '时态不呼应' },
  };
  const it = normalizeItem(raw, slot('subj-adv', 'choice'), 4)!;
  assert.ok(it);
  assert.deepEqual([...it.gaps[0].options!].sort(), ['llegara', 'llegaré', 'llego', 'llegue']);
  assert.equal(it.gaps[0].answer, 'llegue');
  assert.equal(it.distractors!['llegaré'], '时间从句不用将来时');
  assert.equal(it.skill, 'subj-adv'); // 考点由出题位决定
  assert.equal(it.id, itemId('choice', raw.text));
  // 只有 3 个不同选项 / 答案不在选项里 / 空格数不对 → 作废
  assert.equal(normalizeItem({ ...raw, gaps: [{ answer: 'llegue', options: ['llegue', 'llego', 'llego', 'llegaré'] }] }, slot('subj-adv', 'choice'), 4), null);
  assert.equal(normalizeItem({ ...raw, gaps: [{ answer: 'venga', options: ['llegue', 'llego', 'llegaré', 'llegara'] }] }, slot('subj-adv', 'choice'), 4), null);
  assert.equal(normalizeItem({ ...raw, text: 'Te llamaré cuando ___ a ___.' }, slot('subj-adv', 'choice'), 4), null);
});

test('校验：介词“不填”统一成 -；“a / b” 拆成可接受答案', () => {
  const it = normalizeItem({ text: 'Vi ___ mi hermano ayer.', gaps: [{ answer: 'a' }] }, slot('prep', 'fill'), 4)!;
  assert.equal(it.gaps[0].answer, 'a');
  const none = normalizeItem({ text: 'Necesito ___ dos horas más.', gaps: [{ answer: '不填' }] }, slot('prep', 'fill'), 4)!;
  // 真题卷用 / 表示不填冠词：单独一个 / 不能当成分隔符
  const zero = normalizeItem({ text: 'Es un punto de ___ encuentro.', gaps: [{ answer: '/', options: ['del', 'el', '/'] }] }, slot('article', 'choice'), 4, 3)!;
  assert.equal(zero.gaps[0].answer, '-');
  assert.deepEqual([...zero.gaps[0].options!].sort(), ['-', 'del', 'el']);
  assert.equal(none.gaps[0].answer, '-');
  const alt = normalizeItem({ text: 'Lo vi ___ salir.', gaps: [{ answer: 'al / a' }] }, slot('prep', 'fill'), 4)!;
  assert.deepEqual([alt.gaps[0].answer, ...alt.gaps[0].alts], ['al', 'a']);
});

test('校验：篇章 3–5 个空且每空有原形；改错的错误片段必须在句中恰好出现一次', () => {
  const cloze = normalizeItem(
    {
      text: 'Cuando ___ (llegar) a casa, mi madre ___ (preparar) la cena y mi hermano seguía ___ (estudiar).',
      gaps: [{ answer: 'llegué' }, { answer: 'preparaba' }, { answer: 'estudiando' }],
    },
    slot('past', 'cloze'),
    4,
  )!;
  assert.deepEqual(cloze.gaps.map((g) => g.base), ['llegar', 'preparar', 'estudiar']);
  assert.equal(normalizeItem({ text: 'Cuando ___ (llegar) a casa.', gaps: [{ answer: 'llegué' }] }, slot('past', 'cloze'), 4), null);

  const fix = normalizeItem({ text: 'Óscar pensaba de su familia todo el día.', gaps: [{ wrong: 'de', answer: 'en' }] }, slot('regimen', 'fix'), 4)!;
  assert.equal(fix.gaps[0].wrong, 'de');
  // 片段不在句中 / 出现两次 / 改法与原文相同 → 作废
  assert.equal(normalizeItem({ text: 'Pienso en ti.', gaps: [{ wrong: 'de', answer: 'en' }] }, slot('regimen', 'fix'), 4), null);
  assert.equal(normalizeItem({ text: 'Hablo de ti y de él.', gaps: [{ wrong: 'de', answer: 'en' }] }, slot('regimen', 'fix'), 4), null);
  assert.equal(normalizeItem({ text: 'Pienso de ti.', gaps: [{ wrong: 'de', answer: 'de' }] }, slot('regimen', 'fix'), 4), null);
  // 改错题不能有 ___
  assert.equal(normalizeItem({ text: 'Pienso ___ ti.', gaps: [{ wrong: 'de', answer: 'en' }] }, slot('regimen', 'fix'), 4), null);
});

test('判分：填空 / 单选 / 篇章 / 改错的对、只差重音、错', () => {
  const fill = normalizeItem({ text: 'Ayer ___ tarde.', gaps: [{ answer: 'llegué' }] }, slot('past', 'fill'), 4)!;
  assert.equal(checkItem(fill, ['llegué']).verdict, 'right');
  assert.equal(checkItem(fill, ['Llegué ']).verdict, 'right');
  assert.equal(checkItem(fill, ['llegue']).verdict, 'accent');
  assert.equal(checkItem(fill, ['llegaba']).verdict, 'wrong');
  assert.equal(checkItem(fill, ['']).verdict, 'wrong');

  const choice = normalizeItem({ text: 'Ojalá ___ mañana.', gaps: [{ answer: 'llueva', options: ['llueva', 'llueve', 'lloverá', 'llovería'] }] }, slot('subj-noun', 'choice'), 4)!;
  assert.equal(checkItem(choice, ['llueva']).verdict, 'right');
  assert.equal(checkItem(choice, ['llueve']).verdict, 'wrong');

  const cloze = normalizeItem(
    { text: 'Cuando ___ (llegar), ella ___ (cocinar) y él ___ (leer).', gaps: [{ answer: 'llegué' }, { answer: 'cocinaba' }, { answer: 'leía' }] },
    slot('past', 'cloze'),
    4,
  )!;
  assert.equal(checkItem(cloze, ['llegué', 'cocinaba', 'leía']).verdict, 'right');
  assert.equal(checkItem(cloze, ['llegue', 'cocinaba', 'leia']).verdict, 'accent');
  const partial = checkItem(cloze, ['llegué', 'cocinó', 'leía']);
  assert.equal(partial.verdict, 'wrong');
  assert.deepEqual(partial.gaps.map((g) => g.isCorrect), [true, false, true]);

  const fix = normalizeItem({ text: 'Óscar pensaba de su familia todo el día.', gaps: [{ wrong: 'de', answer: 'en' }] }, slot('regimen', 'fix'), 4)!;
  assert.equal(checkItem(fix, ['de', 'en']).verdict, 'right');
  assert.equal(checkItem(fix, ['pensaba de', 'pensaba en']).verdict, 'right'); // 连带选了相邻的词也算对
  assert.equal(checkItem(fix, ['su', 'en']).verdict, 'wrong'); // 找错了位置
  assert.equal(checkItem(fix, ['de', 'con']).verdict, 'wrong'); // 改错了
  assert.equal(checkItem(fix, ['', '']).verdict, 'wrong');
});

test('旧题转换：旧版单选 / 填空 / 动词篇章转成统一格式，中文考点名映射到新考点', () => {
  const choice = legacyToItem({ type: 'choice', topic: '时态辨析', text: 'Es posible que ___ a nevar.', options: ['empieza', 'empiece', 'empezará', 'empezaría'], answer: 'empiece', hint: 'h', expl: 'e', trans: 't' })!;
  assert.equal(choice.format, 'choice');
  assert.equal(choice.skill, 'past');
  const fill = legacyToItem({ type: 'fill', topic: '介词冠词填空', text: 'Se casó ___ un ingeniero.', answer: 'con' })!;
  assert.equal(fill.skill, 'prep');
  assert.equal(fill.format, 'fill');
  const cloze = legacyToItem({
    type: 'verb_context',
    topic: '动词语境变位',
    text: 'Ayer, cuando ___ (llegar) a casa, mi madre ___ (preparar) la cena y mi hermano seguía ___ (estudiar).',
    blanks: [
      { infinitive: 'llegar', answer: 'llegué', expl: '推进叙事' },
      { infinitive: 'preparar', answer: 'preparaba', expl: '背景' },
      { infinitive: 'estudiar', answer: 'estudiando', expl: 'seguir + 副动词' },
    ],
  })!;
  assert.equal(cloze.format, 'cloze');
  assert.equal(cloze.gaps[2].why, 'seguir + 副动词');
  // 选项坏掉的旧选择题退化成填空，不丢
  const broken = legacyToItem({ type: 'choice', topic: '代词使用', text: 'No ___ vayas.', options: ['te me', 'me te'], answer: 'te me' })!;
  assert.equal(broken.format, 'fill');
  assert.equal(broken.skill, 'obj-pron');
  assert.equal(legacyToItem({ type: 'fill' }), null);
});

test('审题解析：盲做答案一致才通过；有歧义、答案不一致、无法解析都不通过', () => {
  const it: Item = normalizeItem({ text: 'Ayer ___ tarde.', gaps: [{ answer: 'llegué' }] }, slot('past', 'fill'), 4)!;
  assert.equal(parseVerify('{"answers":["llegué"],"ambiguous":false,"reason":"ok"}', it).pass, true);
  assert.equal(parseVerify('<think>想一想</think>\n```json\n{"answers":["llegué"],"ambiguous":false}\n```', it).pass, true);
  assert.equal(parseVerify('{"answers":["llegaba"],"ambiguous":false}', it).code, 'mismatch');
  assert.equal(parseVerify('{"answers":["llegué"],"ambiguous":true,"reason":"两个都行"}', it).code, 'ambiguous');
  assert.equal(parseVerify('我觉得这题没问题', it).code, 'unparsable');
  assert.equal(parseVerify('{"answers":[],"ambiguous":false}', it).code, 'unparsable');
  assert.equal(parseVerify('{"answers":["llegue"],"ambiguous":false,"natural":5}', it).pass, true, '填空只差重音算一致');
  const low = parseVerify('{"answers":["llegué"],"ambiguous":false,"natural":3,"reason":"tarde 放在句末很生硬"}', it);
  assert.equal(low.code, 'unnatural');
  assert.equal(low.reason, 'tarde 放在句末很生硬');
  assert.equal(parseVerify('{"answers":["llegué"],"ambiguous":false,"natural":"4"}', it).pass, true);

  const choice = normalizeItem({ text: 'Ojalá ___ mañana.', gaps: [{ answer: 'llueva', options: ['llueva', 'llueve', 'lloverá', 'llovería'] }] }, slot('subj-noun', 'choice'), 4)!;
  const letter = 'ABCD'[choice.gaps[0].options!.indexOf('llueva')];
  const full = '"defense":{"llueve":{"valid":false},"lloverá":{"valid":false},"llovería":{"valid":false}}';
  assert.equal(parseVerify(`{"answers":["${letter}"],${full},"ambiguous":false}`, choice).pass, true); // 只写字母也认
  assert.equal(parseVerify(`{"answers":["${letter}. llueva"],${full},"ambiguous":false}`, choice).pass, true);
  // 反方辩护漏写（或只写了一部分）= 没审
  assert.equal(parseVerify(`{"answers":["llueva"],"ambiguous":false}`, choice).code, 'unparsable');
  assert.equal(parseVerify('{"answers":["llueva"],"defense":{"llueve":{"valid":false}},"ambiguous":false}', choice).code, 'unparsable');
  // 反方辩护：其他选项被判“也成立” → 有歧义；为自己选的答案写 valid 不算
  const ok = parseVerify('{"answers":["llueva"],"defense":{"llueve":{"valid":false,"why":"ojalá 要虚拟式"},"lloverá":{"valid":false},"llovería":{"valid":false}},"ambiguous":false,"leak":false,"natural":5}', choice);
  assert.equal(ok.pass, true);
  const amb = parseVerify('{"answers":["llueva"],"defense":{"llueve":{"valid":false},"lloverá":{"valid":false},"llovería":{"valid":"true","why":"口语里也能说"}},"ambiguous":false,"leak":false,"natural":5}', choice);
  assert.equal(amb.code, 'ambiguous');
  assert.match(amb.reason, /llovería/);
  const byLetter = 'ABCD'[choice.gaps[0].options!.indexOf('llueve')];
  assert.equal(parseVerify(`{"answers":["llueva"],"defense":{"${byLetter}":{"valid":true}},"ambiguous":false}`, choice).code, 'ambiguous', '辩护的键是字母也认');
  assert.equal(parseVerify('{"answers":["llueva"],"defense":{"llueva":{"valid":true},"llueve":{"valid":false},"lloverá":{"valid":false},"llovería":{"valid":false}},"ambiguous":false}', choice).pass, true);
  assert.equal(parseVerify(`{"answers":["llueva"],${full},"ambiguous":false,"leak":true,"reason":"只有它是虚拟式"}`, choice).code, 'leak');
  // 答案不一致优先于其他判断
  assert.equal(parseVerify('{"answers":["llueve"],"ambiguous":true,"leak":true}', choice).code, 'mismatch');

  const fix = normalizeItem({ text: 'Óscar pensaba de su familia todo el día.', gaps: [{ wrong: 'de', answer: 'en' }] }, slot('regimen', 'fix'), 4)!;
  assert.equal(parseVerify('{"answers":["de","en"],"ambiguous":false}', fix).pass, true);
  assert.equal(parseVerify('{"answers":["de → en"],"ambiguous":false}', fix).pass, true);
});

test('提示词：出题只带选中考点的要点；审题不泄露答案；两种请求都带标记', () => {
  const slots = planSlots({ kind: 'skills', level: 4, skills: ['prep', 'obj-pron'], formats: ['choice'], count: 4 });
  const p = buildGenPrompt(slots, 4, ['Ya lo sé.']);
  assert.ok(p.includes(GEN_MARKER));
  assert.ok(p.includes(skillById('prep')!.name) && p.includes(skillById('obj-pron')!.name));
  assert.ok(!p.includes(skillById('relative')!.guide.slice(0, 20)), '没选的考点不该进提示词');
  assert.ok(p.includes('Ya lo sé.'), '已出过的题干要写进去重列表');
  assert.match(p, /slot 4/);

  for (const s of slots) {
    const line = p.split('\n').find((l) => l.startsWith(`slot ${slots.indexOf(s) + 1}：`))!;
    assert.ok(line.includes('题型「单选」'));
    if (s.scene) assert.ok(line.includes(`场景「${s.scene.replace(/[「」]/g, '')}」`));
    if (s.anchor) assert.ok(line.includes('背景名词「'));
    if (s.trigger) assert.ok(line.includes('触发结构「'));
    if (s.recipe) assert.ok(line.includes('干扰项配方「'));
  }
  assert.ok(p.includes('只示意结构，不要模仿内容'));
  const avoid = skillById('prep')!.avoid ?? [];
  if (avoid.length) assert.ok(p.includes('不要这样出') && p.includes(avoid[0]));

  const it = normalizeItem({ text: 'Ayer ___ tarde.', gaps: [{ answer: 'llegué' }], expl: '解析里有答案 llegué', trans: '昨天我到晚了' }, slot('past', 'fill'), 4)!;
  const v = buildVerifyPrompt(it);
  assert.ok(v.includes(VERIFY_MARKER));
  assert.ok(!v.includes('llegué') && !v.includes('昨天我到晚了'), '审题提示词不能带答案、解析和翻译');
  assert.ok(v.includes('"natural"') && v.includes('"ambiguous"'));

  // 单选：带规则卡、反方辩护、选项泄露（豁免不规则变位拼写）
  const trig = (skillById('subj-noun')!.triggers ?? [])[0];
  const ch = normalizeItem(
    { text: 'Ojalá ___ mañana.', gaps: [{ answer: 'llueva', options: ['llueva', 'llueve', 'lloverá', 'llovería'] }], expl: '答案是 llueva' },
    { skill: 'subj-noun', format: 'choice', ...(trig ? { trigger: trig.id, sub: trig.sub } : {}) },
    4,
  )!;
  const vc = buildVerifyPrompt(ch);
  assert.ok(vc.includes('"defense"') && vc.includes('"leak"') && vc.includes('不规则变位'));
  assert.ok(!vc.includes('答案是'));
  if (trig) assert.ok(vc.includes(trig.rule), '审题要附上触发结构的规则卡');
});

test('审题解析：反方辩护的键漏写重音也认；去掉重音后撞车（tu / tú）不认', () => {
  const choice = normalizeItem({ text: 'Ojalá ___ mañana.', gaps: [{ answer: 'llueva', options: ['llueva', 'llueve', 'lloverá', 'llovería'] }] }, slot('subj-noun', 'choice'), 4)!;
  const r = parseVerify('{"answers":["llueva"],"defense":{"llueve":{"valid":false},"llovera":{"valid":false},"lloveria":{"valid":false}},"ambiguous":false,"leak":false,"natural":5}', choice);
  assert.equal(r.pass, true, r.reason);
  // 数组里每项一个单键对象
  const arr = parseVerify('{"answers":["llueva"],"defense":[{"llueve":false},{"lloverá":false},{"llovería":false}],"ambiguous":false,"leak":false,"natural":5}', choice);
  assert.equal(arr.pass, true, arr.reason);
  const tu = normalizeItem({ text: '¿___ coche es nuevo?', gaps: [{ answer: 'Tu', options: ['Tu', 'Tú', 'Su', 'El'] }] }, slot('obj-pron', 'choice'), 4)!;
  const t = parseVerify('{"answers":["Tu"],"defense":{"tu":{"valid":false},"Su":{"valid":false},"El":{"valid":false}},"ambiguous":false,"leak":false,"natural":5}', tu);
  assert.equal(t.code, 'unparsable', '“tu”就是正确项本身，没检查到“Tú”');
});
