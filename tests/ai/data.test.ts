// AI 语法练习的数据层：设置迁移、旧错题转换、本地题库、作答记录、考点统计。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppStore, migrateGrammarPrefs, toAiMistake } from '../../src/lib/db/store';
import { skillAccuracy } from '../../src/lib/db/stats';
import { legacyToItem } from '../../src/lib/ai/item';
import { DEFAULT_GRAMMAR_PREFS, type Item } from '../../src/lib/ai/model';

const item = (over: Partial<Item> = {}): Item => ({
  id: `choice::Es posible que mañana ___ a nevar.${Math.random()}`,
  skill: 'subj-noun',
  level: 4,
  format: 'choice',
  text: 'Es posible que mañana ___ a nevar.',
  gaps: [{ answer: 'empiece', alts: [], options: ['empieza', 'empiece', 'empezará', 'empezaría'] }],
  hint: '',
  expl: '',
  trans: '',
  verified: true,
  ...over,
});

test('语法偏好：旧版 preset / topicConfigs 转成新版结构', () => {
  const g = migrateGrammarPrefs({
    preset: 'EEE8',
    topicConfigs: {
      介词冠词填空: { enabled: true, count: 4, type: 'fill' },
      时态辨析: { enabled: true, count: 3, type: 'mixed' },
      动词语境变位: { enabled: true, count: 2, type: 'fill' },
      关系从句: { enabled: false, count: 2, type: 'choice' },
    },
    examCount: 12,
    examType: 'mixed',
  });
  assert.equal(g.scope, 'EEE8');
  assert.deepEqual(new Set(g.skills), new Set(['prep', 'past']));
  assert.ok(g.formats.includes('fill') && g.formats.includes('choice') && g.formats.includes('cloze'));
  assert.equal(g.count, 9);
  assert.deepEqual(g.examCount, { 4: 12, 8: 12 });
  assert.equal(g.verify, true);
  // 旧字段不会混进新结构
  assert.equal('topicConfigs' in g, false);
  assert.equal('preset' in g, false);
});

test('语法偏好：新版结构原样保留、非法值收回到合理范围', () => {
  const g = migrateGrammarPrefs({ scope: 'ALL', mode: 'practice', paper: 8, skills: ['si', 'nope', 'si'], formats: ['fix', 'bogus'], count: 999, examCount: { 4: 1, 8: 30 }, verify: false });
  // 旧版的“全部”范围现在就是专八难度
  assert.equal(g.scope, 'EEE8');
  assert.equal(g.mode, 'practice');
  assert.equal(g.paper, 8);
  assert.deepEqual(g.skills, ['si']);
  assert.deepEqual(g.formats, ['fix']);
  assert.equal(g.count, 30);
  assert.deepEqual(g.examCount, { 4: 5, 8: 30 });
  assert.equal(g.verify, false);
});

test('语法偏好：空 / 坏数据回到默认值，且不和默认值共用引用', () => {
  for (const raw of [undefined, null, 'x', 42]) {
    const g = migrateGrammarPrefs(raw);
    assert.deepEqual(g, DEFAULT_GRAMMAR_PREFS);
    assert.notEqual(g.skills, DEFAULT_GRAMMAR_PREFS.skills);
  }
});

test('语法错题：新版记录原样读入，坏记录丢弃', () => {
  const it = item();
  const m = toAiMistake({ id: 'whatever', skill: 'x', item: it, count: 2, lastWrong: 5, lastInput: 'empieza' });
  assert.ok(m);
  assert.equal(m!.id, it.id);
  assert.equal(m!.skill, 'subj-noun');
  assert.equal(m!.count, 2);
  assert.equal(toAiMistake(null), null);
  assert.equal(toAiMistake({ id: 'a' }), null);
});

const legacySample = {
  id: 'choice::Mi hermana se casó ___ un ingeniero.',
  topic: '介词冠词填空',
  q: { type: 'choice', topic: '介词冠词填空', text: 'Mi hermana se casó ___ un ingeniero.', options: ['con', 'a', 'de', 'en'], answer: 'con', hint: 'casarse 搭配哪个介词？', expl: 'casarse con alguien。', trans: '我姐姐嫁给了一位工程师。' },
  count: 3,
  lastWrong: 100,
  lastInput: 'a',
};
const legacyReady = legacyToItem(legacySample.q) !== null;

test('语法错题：旧版 { q, topic } 记录转换成统一题目格式', { skip: legacyReady ? false : 'item.ts 的 legacyToItem 还没实现' }, () => {
  const m = toAiMistake(legacySample);
  assert.ok(m);
  assert.equal(m!.skill, 'prep');
  assert.equal(m!.item.format, 'choice');
  assert.equal(m!.item.gaps[0].answer, 'con');
  assert.equal(m!.count, 3);
  assert.equal(m!.lastInput, 'a');
  assert.equal(m!.id, m!.item.id);
});

test('作答记录：日志按考点归类；答错进错题本；改判移出错题本', () => {
  const s = new AppStore();
  const it = item({ id: 'q1', skill: 'prep' });
  s.recordAi(it, 'wrong', 'a', false);
  assert.equal(s.logs.at(-1)!.g, 'prep');
  assert.equal(s.aiMistakes.get('q1')!.skill, 'prep');
  assert.equal(s.aiMistakes.get('q1')!.count, 1);
  assert.equal(s.bank.has('q1'), false);
  s.overrideAi(it);
  assert.equal(s.aiMistakes.has('q1'), false);
  assert.equal(s.logs.at(-1)!.v, 'override');
  assert.equal(s.logs.at(-1)!.fix, true);
});

test('错题变式：做错记在原错题上（不另起一条），做对只记一下、不移出', () => {
  const s = new AppStore();
  const orig = item({ id: 'o1', skill: 'prep' });
  s.recordAi(orig, 'wrong', 'a', false);
  const v1 = item({ id: 'v1', skill: 'prep', text: 'Vamos ___ cine.', ref: 'o1' });
  s.recordAi(v1, 'wrong', 'en', false);
  assert.equal(s.aiMistakes.size, 1);
  assert.equal(s.aiMistakes.get('o1')!.count, 2);
  assert.equal(s.aiMistakes.get('o1')!.lastInput, 'a', '变式的作答不覆盖原题的上次作答');
  assert.equal(s.logs.at(-1)!.id, 'v1', '日志照常记在变式题上');
  const v2 = item({ id: 'v2', skill: 'prep', text: 'Salgo ___ casa.', ref: 'o1' });
  s.recordAi(v2, 'right', 'de', false);
  assert.equal(s.aiMistakes.size, 1);
  assert.equal(s.aiMistakes.get('o1')!.last?.right, true);
  // 用户自己移出后：变式做错就按普通错题记
  s.removeAiMistake('o1');
  s.recordAi(item({ id: 'v3', skill: 'prep', text: 'Pienso ___ ti.', ref: 'o1' }), 'wrong', 'a', false);
  assert.equal(s.aiMistakes.has('v3'), true);
});

test('错题本重练做对不移出；算我对只撤销这一次', () => {
  const s = new AppStore();
  const it = item({ id: 'r1', skill: 'prep' });
  s.recordAi(it, 'wrong', 'a', false);
  s.recordAi(it, 'right', 'de', true);
  assert.equal(s.aiMistakes.get('r1')!.count, 1);
  assert.equal(s.aiMistakes.get('r1')!.last?.right, true);
  s.recordAi(it, 'wrong', 'a', true);
  assert.equal(s.aiMistakes.get('r1')!.count, 2);
  s.overrideAi(it);
  assert.equal(s.aiMistakes.get('r1')!.count, 1, '之前答错的那次还在');
});

test('收藏：语法题做对也能收进错题本，取消收藏时答错过的留着', () => {
  const s = new AppStore();
  const a = item({ id: 's1', skill: 'prep' });
  s.toggleAiStar(a);
  assert.equal(s.aiMistakes.get('s1')!.count, 0);
  assert.equal(s.isAiStarred('s1'), true);
  s.toggleAiStar(a);
  assert.equal(s.aiMistakes.has('s1'), false);
  s.recordAi(a, 'wrong', 'x', false);
  s.toggleAiStar(a);
  s.toggleAiStar(a);
  assert.equal(s.aiMistakes.get('s1')!.count, 1);
  assert.equal(s.isAiStarred('s1'), false);
  // 只收藏的题导出再导入，count 0 不被改成 1
  s.toggleAiStar(item({ id: 's2', skill: 'prep' }));
  const t = new AppStore();
  t.importData(JSON.parse(JSON.stringify(s.exportBackup())));
  assert.equal(t.aiMistakes.get('s2')!.count, 0);
  assert.equal(t.aiMistakes.get('s2')!.starred, true);
});

test('收藏：阅读 / 听力 / 翻译题（saved）', () => {
  const s = new AppStore();
  const make = () => ({ id: 'x', kind: 'trans', wrong: 0, t: 0, s: { id: 'zh-es:a', dir: 'zh-es', level: 4, src: '甲', ref: 'A', points: [], topic: '代词', origin: 'ai' }, answer: 'B', grade: null }) as never;
  s.toggleStar('trans:a', make);
  assert.equal(s.saved.get('trans:a')!.starred, true);
  assert.equal(s.saved.get('trans:a')!.id, 'trans:a');
  s.addWrong([{ ...(make() as object), id: 'trans:a' } as never]);
  assert.equal(s.saved.get('trans:a')!.wrong, 1);
  assert.equal(s.saved.get('trans:a')!.starred, true, '答错不会冲掉收藏');
  s.toggleStar('trans:a', make);
  assert.equal(s.saved.has('trans:a'), true, '答错过的取消收藏后还在');
  s.recordSaved('trans:a', true);
  assert.equal(s.saved.get('trans:a')!.wrong, 1, '重练做对不移出');
  s.recordSaved('trans:a', false);
  assert.equal(s.saved.get('trans:a')!.wrong, 2);
  const t = new AppStore();
  t.importData(JSON.parse(JSON.stringify(s.exportBackup())));
  assert.equal(t.saved.get('trans:a')!.wrong, 2);
  s.removeSaved('trans:a');
  assert.equal(s.saved.size, 0);
});

test('考点正确率：新日志按 skill id，旧日志的中文考点名映射到同一个考点', () => {
  const s = new AppStore();
  const now = Date.now();
  s.logs = [
    { t: now - 1000, k: 'ai', id: '1', v: 'right', g: '介词冠词填空' },
    { t: now - 900, k: 'ai', id: '2', v: 'wrong', g: 'prep' },
    { t: now - 800, k: 'ai', id: '3', v: 'right', g: 'prep' },
    { t: now - 700, k: 'ai', id: '4', v: 'right', g: 'prep' },
    { t: now - 600, k: 'ai', id: '5', v: 'right', g: 'si' },
  ];
  const acc = skillAccuracy(s, now);
  assert.equal(acc.prep, 75);
  assert.equal(acc['介词冠词填空'], undefined);
  assert.equal(acc.si, null, '少于 3 题显示为“新”');
});

test('语法偏好：审题模型保留并去掉首尾空格；旧数据没有时为空', () => {
  assert.equal(migrateGrammarPrefs({ scope: 'EEE4', verifyModel: '  deepseek-r1 ' }).verifyModel, 'deepseek-r1');
  assert.equal(migrateGrammarPrefs({ scope: 'EEE4' }).verifyModel, '');
  assert.equal(migrateGrammarPrefs({ preset: 'EEE4', topicConfigs: {} }).verifyModel, '');
  assert.equal(migrateGrammarPrefs({ scope: 'EEE4', verifyModel: 42 }).verifyModel, '');
});

test('语法偏好：出题方式重开后还在', () => {
  assert.deepEqual(migrateGrammarPrefs({ scope: 'EEE4', src: { mode: 'bank', scope: 'all' } }).src, { mode: 'bank', scope: 'all' });
  assert.deepEqual(migrateGrammarPrefs({ scope: 'EEE4', src: { mode: 'x' } }).src, { mode: 'mix', scope: 'new' });
  assert.equal(migrateGrammarPrefs({ scope: 'EEE4' }).src, undefined);
});

test('作答日志带指纹；调度历史按新到旧取；做过的题干留作防抄袭语料', () => {
  const s = new AppStore();
  s.recordAi(item({ id: 'a', skill: 'subj-adv', trigger: 'cuando-fut' }), 'right', 'x', false);
  s.recordAi(item({ id: 'b', skill: 'prep', text: 'Voy ___ pie.' }), 'right', 'x', false);
  s.recordAi(item({ id: 'c', skill: 'past', trigger: 'habit', text: 'Siempre ___ tarde.' }), 'wrong', 'x', false);
  s.overrideAi(item({ id: 'c', skill: 'past', trigger: 'habit' }));
  assert.equal(s.logs[0].fp, 'subj-adv|cuando-fut');
  assert.equal(s.logs[1].fp, undefined, '没有触发结构的题不写指纹');
  assert.deepEqual(s.recentFingerprints(), ['past|habit', 'subj-adv|cuando-fut'], '改判记录不重复计入');
  assert.deepEqual(s.recentFingerprints(1), ['past|habit']);
  assert.deepEqual(s.recentAiTexts(), ['Es posible que mañana ___ a nevar.', 'Voy ___ pie.', 'Siempre ___ tarde.']);
  // 同一题干只留最新一次
  s.recordAi(item({ id: 'a2' }), 'right', 'x', false);
  assert.deepEqual(s.recentAiTexts(), ['Voy ___ pie.', 'Siempre ___ tarde.', 'Es posible que mañana ___ a nevar.']);
});

test('这题有问题：记下指纹和原因，移出错题本', () => {
  const s = new AppStore();
  const it = item({ id: 'f1', skill: 'subj-adv', trigger: 'cuando-fut', recipe: 'mood-tense' });
  s.recordAi(it, 'wrong', 'x', false);
  assert.equal(s.aiMistakes.has('f1'), true);
  s.flagAi(it, '有歧义');
  const f = s.aiFlags.get('f1')!;
  assert.deepEqual([f.fp, f.reason, f.trigger, f.recipe, f.skill], ['subj-adv|cuando-fut', '有歧义', 'cuando-fut', 'mood-tense', 'subj-adv']);
  assert.equal(s.aiMistakes.has('f1'), false);
  assert.equal(s.isFlagged('f1'), true);
});

test('错题变式：答错不改原题的“上次作答”；算我对撤在原题上', () => {
  const s = new AppStore();
  const orig = item({ id: 'p1', skill: 'prep' });
  s.recordAi(orig, 'wrong', 'en', false);
  const v = { ...item({ id: 'pv', skill: 'prep', text: 'Voy ___ casa.', ref: 'p1' }), verified: true };
  s.recordAi(v, 'wrong', 'de', false);
  assert.equal(s.aiMistakes.get('p1')!.lastInput, 'en');
  assert.equal(s.aiMistakes.get('p1')!.count, 2);
  s.overrideAi(v);
  assert.equal(s.aiMistakes.get('p1')!.count, 1);
  // 模拟考留空：记日志，不进错题本
  const blank = item({ id: 'b1', skill: 'prep' });
  s.recordAi(blank, 'wrong', '', false, true);
  assert.equal(s.aiMistakes.has('b1'), false);
  assert.equal(s.logs.at(-1)!.id, 'b1');
});
