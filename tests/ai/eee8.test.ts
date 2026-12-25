import test from 'node:test';
import assert from 'node:assert/strict';
import { planSlots, EEE8_HARD_SHARE } from '../../src/lib/ai/scheduler';
import { SKILLS } from '../../src/lib/ai/skills';
import { buildGenPrompt, HARDEN_NOTE } from '../../src/lib/ai/prompt';

const levelOf = (s: { skill: string; trigger?: string }) => SKILLS.find((k) => k.id === s.skill)?.triggers?.find((t) => t.id === s.trigger)?.level;

/** 可复现的随机数 */
const seeded = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

test('专八：专八触发结构占多数（以前“全部可用”时只占三成多，难的只剩词汇）', () => {
  let n = 0;
  let hard = 0;
  for (let r = 0; r < 60; r++) {
    for (const s of planSlots({ kind: 'exam', level: 8, count: 20 }, undefined, seeded(r + 1))) {
      n++;
      if (levelOf(s) === 8) hard++;
    }
  }
  assert.ok(hard / n > EEE8_HARD_SHARE - 0.12, `专八结构占 ${(hard / n).toFixed(2)}`);
  // 专四卷不受影响：一个专八结构都不出
  for (let r = 0; r < 20; r++) for (const s of planSlots({ kind: 'exam', level: 4, count: 20 }, undefined, seeded(r + 7))) assert.notEqual(levelOf(s), 8);
});

test('专八：抽到基础结构时提示词要求在判断层面加难；专四不加', () => {
  const basic = SKILLS.find((s) => s.id === 'past')!.triggers.find((t) => t.level === 4)!;
  const hard = SKILLS.find((s) => s.id === 'past')!.triggers.find((t) => t.level === 8)!;
  const slot = (trigger: string) => ({ skill: 'past', format: 'choice' as const, trigger, sub: basic.sub });
  assert.ok(buildGenPrompt([slot(basic.id)], 8, []).includes(HARDEN_NOTE));
  assert.ok(!buildGenPrompt([slot(hard.id)], 8, []).includes(HARDEN_NOTE));
  assert.ok(!buildGenPrompt([slot(basic.id)], 4, []).includes(HARDEN_NOTE));
  assert.match(buildGenPrompt([slot(basic.id)], 8, []), /不要靠生僻词加难度/);
});

test('每个有专八权重的考点都至少有一个专八触发结构', () => {
  const missing = SKILLS.filter((s) => s.weight[8] > 0 && !(s.triggers ?? []).some((t) => t.level === 8)).map((s) => s.id);
  assert.deepEqual(missing, []);
});
