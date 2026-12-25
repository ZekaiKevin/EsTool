// 题库：挑题规则（冷却、错题优先、轮换考点）、旧题补入、入库和作答记录。
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, available, byPriority, coolUntil, passed, sourceOf, spread, statsOf, type BankEntry, type GrammarEntry } from '../../src/lib/bank/model';
import { backfillEntries } from '../../src/lib/bank/backfill';
import { bank } from '../../src/lib/bank/store';
import type { Item } from '../../src/lib/ai/model';
import type { Session } from '../../src/lib/db/types';

const item = (p: Partial<Item> & { id: string }): Item => ({
  skill: 'prep',
  level: 4,
  format: 'choice',
  text: `Voy ___ ${p.id}.`,
  gaps: [{ answer: 'a', alts: [], options: ['a', 'en', 'de', 'con'] }],
  hint: '',
  expl: '',
  trans: '',
  verified: true,
  ...p,
});
const entry = (id: string, t: number, attempts: { t: number; right: number; total?: number; score?: number }[] = [], extra: Partial<GrammarEntry> = {}): GrammarEntry => ({
  id,
  kind: 'grammar',
  t,
  model: 'm',
  source: 'ai',
  review: 'pass',
  attempts: attempts.map((a) => ({ total: 1, ...a })),
  item: item({ id }),
  ...extra,
});

const NOW = 100 * DAY;
const B = 1_700_000_000_000;

test('做对：翻译 ≥ 7 分，其余全对才算；做对后冷却 7 天', () => {
  assert.equal(passed({ t: 0, right: 1, total: 1 }), true);
  assert.equal(passed({ t: 0, right: 4, total: 5 }), false);
  assert.equal(passed({ t: 0, right: 0, total: 1, score: 7 }), true);
  assert.equal(passed({ t: 0, right: 1, total: 1, score: 6.5 }), false);
  const e = entry('a', 0, [{ t: NOW - 2 * DAY, right: 1 }]);
  assert.equal(coolUntil(e), NOW + 5 * DAY);
  assert.equal(available(e, 'all', NOW), false, '冷却中');
  assert.equal(available(e, 'all', NOW + 6 * DAY), true);
  // 最近一次做错：马上能再出
  const w = entry('b', 0, [{ t: NOW - 2 * DAY, right: 1 }, { t: NOW - DAY, right: 0 }]);
  assert.equal(coolUntil(w), 0);
  assert.equal(available(w, 'wrong', NOW), true);
  assert.equal(available(w, 'new', NOW), false);
  assert.equal(available({ ...w, flagged: 1 }, 'all', NOW), false, '报告了问题的不出');
});

test('挑题顺序：上次做错 → 没做过（先出的在前）→ 做对过；同一档轮着取不同考点', () => {
  const list: BankEntry[] = [
    entry('new2', 20),
    entry('ok', 1, [{ t: NOW - 30 * DAY, right: 1 }]),
    entry('new1', 10),
    entry('bad', 30, [{ t: NOW - DAY, right: 0 }]),
  ];
  assert.deepEqual([...list].sort(byPriority).map((e) => e.id), ['bad', 'new1', 'new2', 'ok']);
  const a = entry('a1', 1, [], { item: item({ id: 'a1', skill: 'prep' }) });
  const b = entry('a2', 2, [], { item: item({ id: 'a2', skill: 'prep' }) });
  const c = entry('b1', 3, [], { item: item({ id: 'b1', skill: 'past' }) });
  assert.deepEqual(spread([a, b, c], (e) => e.item.skill, 2).map((e) => e.id), ['a1', 'b1'], '先每个考点各一题');
  assert.deepEqual(spread([a, b, c], (e) => e.item.skill, 3).map((e) => e.id), ['a1', 'b1', 'a2']);
});

test('统计：做过几次、对几次、小题累计', () => {
  const e = entry('x', 0, [{ t: 1, right: 3, total: 5 }, { t: 2, right: 5, total: 5 }]);
  assert.deepEqual({ ...statsOf(e), last: undefined }, { n: 2, right: 1, got: 8, of: 10, last: undefined, lastOk: true });
  assert.deepEqual(sourceOf(undefined), { mode: 'mix', scope: 'new' });
  assert.deepEqual(sourceOf({ mode: 'bank', scope: 'wrong' }), { mode: 'bank', scope: 'wrong' });
  assert.deepEqual(sourceOf({ mode: 'x' }), { mode: 'mix', scope: 'new' });
});

test('补入旧题：错题本 / 余量题库的语法题，作答从做题记录里数（改判替换上一条）；听力、阅读、翻译从成绩里还原', () => {
  const g = item({ id: 'g1' });
  const sessions = [
    {
      id: 'L1',
      t: B + 5000,
      kind: 'listen',
      listen: {
        level: 'B1',
        mode: 'exam',
        accent: 'es',
        right: 1,
        total: 2,
        tasks: [{ id: 'B1-T1', no: 'T1', name: 'n', kind: 'mc', right: 1, total: 2, segments: [{ id: 's1', speakers: [], turns: [{ s: 'A', text: 'Hola', zh: '' }], variety: 'es-ES' }] }],
        qs: [
          { key: 'B1-T1:0', taskId: 'B1-T1', no: 1, kind: 'mc', stem: 'q1', choices: ['a', 'b', 'c'], answer: 0, user: 0, right: true, evidence: '', why: '', seg: 0, segId: 's1', variety: 'es-ES' },
          { key: 'B1-T1:1', taskId: 'B1-T1', no: 2, kind: 'mc', stem: 'q2', choices: ['a', 'b', 'c'], answer: 1, alt: 2, user: 0, right: false, evidence: '', why: '', seg: 0, segId: 's1', variety: 'es-ES' },
        ],
        gen: { rejected: 0, resynth: 0, clips: 1 },
        flagged: ['B1-T1:1'],
      },
    },
    {
      id: 'T1',
      t: B + 7000,
      kind: 'translate',
      translate: {
        dir: 'zh-es',
        level: 4,
        avg: 8,
        items: [
          { s: { id: 's-1', dir: 'zh-es', level: 4, src: '你好', ref: 'Hola', points: [], topic: 't', origin: 'bank' }, answer: 'Hola', grade: { score: 8 } },
          { s: { id: 's-2', dir: 'zh-es', level: 4, src: '再见', ref: 'Adiós', points: [], topic: 't', origin: 'ai' }, answer: '', grade: null, skipped: true },
          { s: { id: 's-3', dir: 'zh-es', level: 4, src: '谢谢', ref: 'Gracias', points: [], topic: 't', origin: 'ai' }, answer: 'x', grade: { score: 2 }, flagged: true },
        ],
      },
    },
  ] as unknown as Session[];
  const list = backfillEntries({
    sessions,
    aiMistakes: [{ id: 'g1', skill: 'prep', item: g, count: 1, lastWrong: B + 3000 } as never],
    legacyBank: [{ id: 'g2', item: item({ id: 'g2', verified: false }), t: B + 2500 }],
    logs: [
      { t: B + 1000, k: 'ai', id: 'g1', v: 'right', g: 'prep' },
      { t: B + 3000, k: 'ai', id: 'g1', v: 'wrong', g: 'prep' },
      { t: B + 3001, k: 'ai', id: 'g1', v: 'override', g: 'prep', fix: true },
      { t: B + 900, k: 'vocab', id: 'g1', v: 'wrong', g: 'x' },
    ],
    flags: [],
  });
  const by = new Map(list.map((e) => [e.id, e]));
  const g1 = by.get('g:g1')!;
  assert.equal(g1.t, B + 1000, '出题时间取最早的记录');
  assert.equal(g1.model, '');
  assert.deepEqual(g1.attempts.map((a) => a.right), [1, 1], '改判后算对');
  const g2 = by.get('g:g2')!;
  assert.equal(g2.review, 'none');
  assert.equal(g2.attempts.length, 0);

  const l = by.get('l:L1:B1-T1')!;
  assert.ok(l && l.kind === 'listen');
  if (l.kind !== 'listen') return;
  assert.equal(l.content.qs.length, 2);
  assert.equal(l.content.qs[1].alt, 2);
  assert.equal(l.review, 'split');
  assert.equal(l.accent, 'es');
  assert.deepEqual(l.attempts, [{ t: B + 5000, right: 1, total: 2, run: 'L1' }]);
  assert.ok(l.flagged, '成绩里报告过问题的部分标上');
  assert.deepEqual(l.runs, ['L1']);

  const t1 = by.get('t:s-1')!;
  assert.equal(t1.source, 'import');
  assert.equal(t1.attempts[0].score, 8);
  assert.equal(by.get('t:s-2')!.attempts[0].right, 0, '跳过的算没过');
  assert.equal(by.get('t:s-3')!.attempts.length, 0, '批改有问题的不算');
});

beforeEach(() => bank.reset());

test('入库：同一题再入库不动作答记录，只补上缺的出题模型；作答、算我对、报告问题、删除', async () => {
  const it = item({ id: 'q1' });
  bank.addGrammar(it, { model: '' });
  bank.record('g:q1', { t: 1, right: 0, total: 1, input: 'en' });
  bank.addGrammar(it, { model: 'gemini-x', verifier: 'judge' });
  const e = bank.get('g:q1')!;
  assert.equal(e.model, 'gemini-x');
  assert.equal(e.verifier, 'judge');
  assert.equal(e.attempts.length, 1);
  bank.overrideLast('g:q1');
  assert.equal(bank.get('g:q1')!.attempts[0].right, 1);
  bank.flag('g:q1', '有歧义');
  assert.equal(bank.grammarPool({ level: 4 }, 'all', Date.now() + 30 * DAY).length, 0);
  bank.unflag('g:q1');
  assert.equal(bank.grammarPool({ level: 4 }, 'all', Date.now() + 30 * DAY).length, 1);
  await bank.remove(['g:q1']);
  assert.equal(bank.get('g:q1'), undefined);
});

test('挑语法题：专四只要专四题；按考点、题型；考试只要单选', () => {
  bank.addGrammar(item({ id: 'a', level: 4, skill: 'prep', format: 'choice' }), { model: 'm' });
  bank.addGrammar(item({ id: 'b', level: 8, skill: 'prep', format: 'choice' }), { model: 'm' });
  bank.addGrammar(item({ id: 'c', level: 4, skill: 'prep', format: 'fill', gaps: [{ answer: 'a', alts: [] }] }), { model: 'm' });
  assert.deepEqual(bank.pickGrammar({ level: 4, n: 9 }, 'new').map((x) => x.id).sort(), ['a', 'c']);
  assert.deepEqual(bank.pickGrammar({ level: 8, n: 9, skills: ['prep'], formats: ['choice'] }, 'new').map((x) => x.id).sort(), ['a', 'b']);
  assert.deepEqual(bank.pickGrammar({ level: 8, n: 9, exam: true }, 'new').map((x) => x.id).sort(), ['a', 'b']);
  assert.deepEqual(bank.pickGrammar({ level: 4, n: 9, exclude: new Set(['a']) }, 'new').map((x) => x.id), ['c']);
  assert.equal(bank.pickGrammar({ level: 4, n: 1 }, 'new').length, 1);
});

test('导入的翻译句库同步进题库，算没做过；翻译按方向、等级、考点挑', () => {
  const s = (id: string, dir: 'zh-es' | 'es-zh', topic: string) => ({ id, dir, level: 4 as const, src: id, ref: id, points: [], topic, origin: 'bank' as const });
  bank.syncImported([s('1', 'zh-es', '虚拟式'), s('2', 'es-zh', '虚拟式'), s('3', 'zh-es', '时态')]);
  bank.syncImported([s('1', 'zh-es', '虚拟式')]);
  assert.equal(bank.list('trans').length, 3);
  assert.equal(bank.get('t:1')!.source, 'import');
  assert.deepEqual(bank.transPool({ dir: 'zh-es', level: 4, topics: ['虚拟式'] }, 'new').map((e) => e.id), ['t:1']);
  assert.equal(bank.transPool({ dir: 'zh-es', level: 4, topics: [] }, 'new').length, 2);
});

test('nada / ninguno / ninguna 是正常答案，不当成“不填”', async () => {
  const { normalizeItem } = await import('../../src/lib/ai/item');
  const it = normalizeItem(
    { text: 'No tengo ___ problema en ayudarte.', gaps: [{ answer: 'ningún', options: ['ningún', 'ninguno', 'ninguna', 'ningunos'] }], hint: 'h', expl: 'e', trans: 't' },
    { skill: 'comparison', format: 'choice' },
    4,
  );
  assert.ok(it);
  assert.deepEqual([...it!.gaps[0].options!].sort(), ['ninguna', 'ninguno', 'ningunos', 'ningún']);
  const f = normalizeItem({ text: 'No he leído ___ de sus novelas.', gaps: [{ answer: 'ninguna' }], hint: 'h', expl: 'e', trans: 't' }, { skill: 'comparison', format: 'fill' }, 4);
  assert.equal(f?.gaps[0].answer, 'ninguna');
});

test('导入：一次合并很多条，已有的合并作答记录', async () => {
  bank.addGrammar(item({ id: 'm1' }), { model: '' });
  bank.record('g:m1', { t: 5, right: 1, total: 1 });
  const e = { ...(bank.get('g:m1') as GrammarEntry), model: 'x', attempts: [{ t: 5, right: 1, total: 1 }, { t: 9, right: 0, total: 1 }] };
  const fresh = entry('g:m2', 1);
  const r = await bank.merge([e, fresh]);
  assert.deepEqual([r.added, r.merged, r.updated, r.removed].map((x) => x.length), [1, 1, 0, 0]);
  assert.equal(bank.get('g:m1')!.attempts.length, 2);
  assert.equal(bank.get('g:m1')!.model, 'x');
  assert.ok(bank.get('g:m2'));
});

test('导入修正过的题库：内容换成新的，作答照留，报告标记去掉，作废的题删掉，错题本一起换', async () => {
  const { importBankFiles, bankFile } = await import('../../src/lib/bank/io');
  const { store } = await import('../../src/lib/db/store');
  const file = (data: unknown) => new File([JSON.stringify(data)], 'x.json');
  const e = (id: string, answer: string) => ({ id: `g:${id}`, kind: 'grammar', t: 1, model: 'm', source: 'ai', attempts: [], item: item({ id, gaps: [{ answer, alts: [], options: ['sino', 'sino que', 'pero', 'mas'] }] }) }) as unknown as BankEntry;
  assert.equal((await importBankFiles([file(bankFile('grammar', [e('a', 'sino'), e('b', 'pero'), e('c', 'mas')]))])).text, '已导入 3 题');
  bank.record('g:a', { t: 5, right: 0, total: 1 });
  store.recordAi(item({ id: 'a' }), 'wrong', 'sino que', false);
  store.recordAi(item({ id: 'c' }), 'wrong', 'x', false);
  bank.flag('g:a', '答案不对');
  // 没有 rev 的旧文件：只合并作答记录
  await importBankFiles([file(bankFile('grammar', [e('a', 'pero')]))]);
  const itemOf = (id: string) => (bank.get(id) as GrammarEntry).item;
  assert.equal(itemOf('g:a').gaps[0].answer, 'sino');
  const fixed = { ...bankFile('grammar', [e('a', 'sino que'), e('b', 'pero'), e('d', 'mas')]), rev: 2, removed: ['g:c', 'g:没有这题'] };
  assert.equal((await importBankFiles([file(fixed)])).text, '已导入 1 题，更新 1 题，删除 1 题，合并 1 题的作答记录');
  assert.equal(itemOf('g:a').gaps[0].answer, 'sino que');
  assert.deepEqual([bank.get('g:a')!.attempts.length, bank.get('g:a')!.flagged, bank.get('g:c')], [1, undefined, undefined]);
  assert.equal(store.aiMistakes.get('a')!.item.gaps[0].answer, 'sino que');
  assert.equal(store.aiMistakes.has('c'), false);
  // 再导一次、导入更旧的：不再动
  assert.equal((await importBankFiles([file(fixed)])).text, '已导入 0 题，合并 3 题的作答记录');
  await importBankFiles([file({ ...bankFile('grammar', [e('a', 'pero')]), rev: 1 })]);
  assert.equal(itemOf('g:a').gaps[0].answer, 'sino que');
});

test('更新听力题：念的内容没变的录音留着，变了的作废（期末听力也一样）', async () => {
  const fs = await import('node:fs');
  const { importBankFiles } = await import('../../src/lib/bank/io');
  const read = (f: string) => JSON.parse(fs.readFileSync(new URL(`../../data/${f}`, import.meta.url), 'utf8')).entries[0];
  const listen = read('听力题库-270份.json');
  const final = read('期末听力-12套.json');
  const load = (rev: number, ...entries: unknown[]) => importBankFiles([new File([JSON.stringify({ format: 'xiyu-bank', version: 1, kind: 'all', rev, entries })], 'x.json')]);
  await load(0, listen, final);
  const clip = { ogg: new Uint8Array([1]), seconds: 3 };
  const segs: string[] = listen.content.segments.map((x: { id: string }) => x.id);
  const ty: number[] = final.content.ty.map((x: { n: number }) => x.n);
  for (const x of segs) await bank.putClip(listen.id, x, clip);
  for (const x of [final.content.mc.segments[0].id, `ty-${ty[0]}`, `ty-${ty[1]}`, 'dc-full', 'dc-1']) await bank.putClip(final.id, x, clip);
  const audio = (id: string) => Object.keys((bank.get(id) as unknown as { audio: Record<string, number> }).audio).sort();
  const had = audio(final.id);
  // 只改译文、解析和参考答案：录音都还能用
  const l2 = structuredClone(listen);
  l2.content.segments[0].turns[0].zh = '改过的译文';
  const f2 = structuredClone(final);
  f2.content.mc.qs[0].why = '改过的解析';
  await load(1, l2, f2);
  assert.deepEqual(audio(listen.id), [...segs].sort());
  assert.deepEqual(audio(final.id), had);
  // 改了一段台词、一句听译：只有这两段作废
  const l3 = structuredClone(l2);
  l3.content.segments[0].turns[0].text = 'Texto nuevo.';
  const f3 = structuredClone(f2);
  f3.content.ty[0].zh = '换了一句。';
  await load(2, l3, f3);
  assert.deepEqual(audio(listen.id), segs.slice(1).sort());
  assert.deepEqual(audio(final.id), had.filter((x) => x !== `ty-${ty[0]}`));
  assert.equal(await bank.getClip(listen.id, segs[0]), undefined);
  assert.equal(await bank.getClip(final.id, `ty-${ty[0]}`), undefined);
  assert.ok(await bank.getClip(final.id, `ty-${ty[1]}`));
});

test('模拟卷：专四题不管考点都能抽到；按考点权重分名额；整份导入的题随机抽', () => {
  const add = (id: string, skill: string, level: 4 | 8 = 4) => bank.addGrammar(item({ id, skill, level, format: 'choice', trigger: id }), { model: 'm', t: 1 });
  for (let i = 0; i < 40; i++) {
    add(`art${i}`, 'article');
    add(`past${i}`, 'past');
    add(`si${i}`, 'si');
    add(`x${i}`, 'si', 8);
  }
  const runs = Array.from({ length: 30 }, () => bank.pickGrammar({ level: 4, exam: true, n: 10 }, 'new'));
  const count = (skill: string) => runs.flat().filter((x) => x.skill === skill).length / runs.length;
  assert.ok(runs.every((r) => r.length === 10 && new Set(r.map((x) => x.id)).size === 10 && r.every((x) => x.level === 4)));
  assert.ok(count('past') > count('article') && count('article') > count('si') && count('si') > 0, `${count('past')} ${count('article')} ${count('si')}`);
  assert.ok(new Set(runs.flat().map((x) => x.id)).size > 40, '不会每次都是同样几题');
});
