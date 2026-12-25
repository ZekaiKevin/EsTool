// 句子翻译的一组练习：出题（按出题方式先从题库挑，导入的句库也在题库里 → 语料库真实句子 → AI 现出，边出边能做）→ 逐句提交、AI 批改 → 结束存成绩。
// 一次只有一组；存在 IndexedDB 里，刷新不丢。
import { useSyncExternalStore } from 'react';
import { explainAiError, isFinalError, streamChat } from '../../lib/ai/client';
import { JsonObjectStream, splitThinking } from '../../lib/ai/questions';
import { store } from '../../lib/db/store';
import type { CoursePrefs, Session, TransPrefs } from '../../lib/db/types';

export type CourseStartOpts = Pick<CoursePrefs, 'scope' | 'order' | 'grade' | 'count'> & { sel: CourseSel[] };
import { newId } from '../../app/session';
import { idbDelete, idbGet, idbPut } from '../../lib/listen/storage';
import { GEN_SYSTEM, GRADE_SYSTEM, buildGenPrompt, buildGradePrompt, contradicts, parseGenObject, parseGrade } from '../../lib/translate/prompt';
import { DIR_LABEL, PASS, avgOf, passes, toggleOverride, type TransDir, type TransGrade, type TransItem, type TransResult, type TransSentence } from '../../lib/translate/model';
import { loadBank, markUsed, pickCorpusSentences, sourceOf } from '../../lib/translate/bank';
import { booksOf, courseLabel, courseTitle, pickCourse, toSentence, type CourseSel } from '../../lib/translate/course';
import { bank } from '../../lib/bank/store';
import { bankId, sourceOf as sourcePrefOf, spread, type BankAttempt, type SourcePref } from '../../lib/bank/model';
import { GEN_TEMPERATURE, VERIFY_TEMPERATURE } from '../grammar/engine';
import { makeSavedTrans, saveTransResults, transSavedId } from '../mistakes/saved';

/** reveal = 课内“自己对照”：已经显示课本译文，等自己判 */
export type TState = 'todo' | 'grading' | 'reveal' | 'graded' | 'skipped' | 'error';
export interface TRunItem extends TransItem {
  state: TState;
  error?: string;
}
export interface TransRun {
  id: string;
  prefs: TransPrefs;
  items: TRunItem[];
  current: number;
  startedAt: number;
  gen: 'generating' | 'done' | 'error';
  note: string;
  redo: boolean;
  /** 从题库页挑的 */
  fromBank?: boolean;
  /** 课内翻译 */
  course?: TransResult['course'];
}

const KEY = 'trans-current';
let run: TransRun | null = null;
/** 只读一次；同时来问的等同一次读完 */
let loading: Promise<void> | null = null;
let controller: AbortController | null = null;
const subs = new Set<() => void>();
const emit = () => {
  subs.forEach((f) => f());
  if (run) void idbPut('runs', KEY, run);
};
const patch = (id: string, p: Partial<TransRun> | ((r: TransRun) => Partial<TransRun>)) => {
  if (!run || run.id !== id) return;
  run = { ...run, ...(typeof p === 'function' ? p(run) : p) };
  emit();
};
const patchItem = (id: string, i: number, p: Partial<TRunItem>) => patch(id, (r) => ({ items: r.items.map((x, k) => (k === i ? { ...x, ...p } : x)) }));

/** 异步到来的变化（批改回来、第一句出好）由作答页决定用什么转场；不在作答页时直接更新 */
type Animator = (update: () => void, kind: 'grade' | 'arrive') => void;
let animator: Animator | null = null;
export const setTransAnimator = (a: Animator | null) => {
  animator = a;
};
const animate = (kind: 'grade' | 'arrive', update: () => void) => (animator ? animator(update, kind) : update());

export const useTrans = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => run);
export const transNow = () => run;

export const loadTrans = async () => {
  loading ??= (async () => {
    const saved = await idbGet<TransRun>('runs', KEY);
    if (saved && !run) {
      // 刷新时正在批改 / 出题的，改回可重试的状态
      run = { ...saved, gen: saved.gen === 'generating' ? (saved.items.length ? 'done' : 'error') : saved.gen, items: saved.items.map((x) => (x.state === 'grading' ? { ...x, state: x.grade ? 'graded' : 'todo' } : x)) };
      if (run.gen === 'error' && !run.note) run.note = '生成中断';
      emit();
    }
  })().catch(() => {});
  await loading;
  return run;
};

export const transConfigError = () => {
  const ai = store.settings.ai;
  return !ai.baseUrl.trim() || !ai.model.trim() || !ai.apiKey.trim() ? '未配置 AI 接口' : '';
};

/** 专四 / 专八的翻译记录（课内的另算） */
export const transSessions = () => store.sessions.filter((s) => s.kind === 'translate' && s.translate && !s.translate.course);
export const courseSessions = () => store.sessions.filter((s) => s.kind === 'translate' && s.translate?.course);

/** 最近做过的句子（出新题时避开） */
const recentIds = () => new Set(transSessions().slice(0, 30).flatMap((s) => s.translate!.items.map((x) => x.s.id)));

/** 重练：最近一次没过关（< 7 分或跳过）、之后也没再过关的句子 */
export const redoPool = (): TransSentence[] => {
  const latest = new Map<string, { s: TransSentence; pass: boolean }>();
  for (const sess of transSessions()) {
    // sessions 新的在前：只记每句最近一次
    for (const x of sess.translate!.items) {
      if (latest.has(x.s.id) || x.flagged) continue;
      latest.set(x.s.id, { s: x.s, pass: !!x.grade && x.grade.score >= PASS });
    }
  }
  return [...latest.values()].filter((x) => !x.pass).map((x) => x.s);
};

// ------------------------------------------------------------------ 出题

const lastObject = (text: string, key: string): Record<string, unknown> | null => {
  const objs = new JsonObjectStream().push(splitThinking(text).answer.replace(/```(?:json)?/gi, ''));
  const hit = objs.filter((o) => o && typeof o === 'object' && key in (o as object));
  return (hit[hit.length - 1] as Record<string, unknown>) || null;
};

const wordsOf = (s: string) => new Set(s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z]+/g));
/** 两句有多像（一样的词占几成） */
const likeness = (a: string, b: string) => {
  const x = wordsOf(a);
  const y = wordsOf(b);
  return [...x].filter((w) => y.has(w)).length / Math.max(x.size, y.size, 1);
};
/** 模型抄回来的是哪一句：取最像的，允许改几个词；都不像返回 undefined */
export const closestSentence = <T extends { text: string }>(list: T[], src: string): T | undefined => {
  const best = list.map((x) => ({ x, k: likeness(x.text, src) })).sort((a, b) => b.k - a.k)[0];
  return best && best.k >= 0.7 ? best.x : undefined;
};

const genAI = async (id: string, dir: TransDir, n: number, given: { text: string; source?: TransSentence['source'] }[] | null, exclude: Set<string>, signal: AbortSignal) => {
  const p = run!.prefs;
  let got = 0;
  const doneGiven = new Set<string>();
  for (let round = 0; round < 2 && got < n && run?.id === id; round++) {
    const need = n - got;
    const giv = given ? given.filter((g) => !doneGiven.has(g.text)).slice(0, need) : null;
    if (given && !giv?.length) break;
    const parser = new JsonObjectStream('src');
    const before = got;
    const broke: unknown = await streamChat({
      settings: store.settings.ai,
      system: GEN_SYSTEM,
      messages: [{ role: 'user', content: buildGenPrompt({ dir, level: p.level, n: need, topics: p.topics, avoid: [...exclude].slice(-12).map((x) => x.split(':').slice(1).join(':')), given: giv?.map((g) => g.text) }) }],
      signal,
      temperature: GEN_TEMPERATURE,
      maxTokens: 600 + need * 450,
      onRetry: (a, wait, why) => patch(id, { note: `第 ${a} 次请求${why}，${Math.round(wait / 1000)} 秒后重试…` }),
      onText: (delta) => {
        if (run?.id !== id) return;
        for (const obj of parser.push(delta)) {
          if (!obj || typeof obj !== 'object' || !('ref' in (obj as object))) continue;
          // 按原句对应，不按顺序：漏译一句时后面的不会错位
          const g = giv && closestSentence(giv.filter((x) => !doneGiven.has(x.text)), String((obj as { src?: unknown }).src || ''));
          if (giv && !g) continue;
          // 真实句子：原句以挑出来的为准（模型可能改动）
          const s = parseGenObject(g ? { ...(obj as object), src: g.text } : obj, dir, p.level, g ? 'corpus' : 'ai');
          if (!s || exclude.has(s.id) || run.items.some((x) => x.s.id === s.id)) continue;
          if (g?.source) s.source = g.source;
          if (g) doneGiven.add(g.text);
          exclude.add(s.id);
          bank.addTrans(s, store.settings.ai.model);
          got++;
          const add = () => patch(id, (r) => ({ items: [...r.items, { s, answer: '', grade: null, state: 'todo' as const }], note: '' }));
          // 第一句：占位骨架换成真内容，走换题转场；后面的句子在后台追加
          if (run.items.length === 0) animate('arrive', add);
          else add();
        }
      },
    }).then(
      () => null,
      (e) => e,
    );
    // 断流、截断：出过句子就再补一轮，没出过就报错
    if (broke && ((broke as Error).name === 'AbortError' || got === before || round === 1)) throw broke;
  }
  return got;
};

/** 导入的句库同步进题库 */
export const syncImportedSentences = async () => {
  const c = await loadBank().catch(() => null);
  if (c) bank.syncImported(c.sentences);
};

/** 按方向分配题数（中西混合时两边各一半） */
const perDir = (prefs: TransPrefs) => {
  const dirs: TransDir[] = prefs.dir === 'mix' ? ['zh-es', 'es-zh'] : [prefs.dir];
  return dirs.map((d, i) => ({ d, n: Math.floor(prefs.count / dirs.length) + (i < prefs.count % dirs.length ? 1 : 0) }));
};

/** 从题库能挑到的句子（开始页显示数量、出题时用同一套规则） */
export const pickTransFromBank = (prefs: TransPrefs, src: SourcePref) =>
  src.mode === 'ai' ? [] : perDir(prefs).flatMap(({ d, n }) => spread(bank.transPool({ dir: d, level: prefs.level, topics: prefs.topics }, src.scope), (e) => e.s.topic, n).map((e) => e.s));

export const startTranslate = (prefs: TransPrefs, redo?: TransSentence[], o: { fromBank?: boolean } = {}) => {
  controller?.abort();
  const ctrl = new AbortController();
  controller = ctrl;
  const id = newId();
  run = { id, prefs: { ...prefs }, items: [], current: 0, startedAt: Date.now(), gen: 'generating', note: '', redo: !!redo && !o.fromBank, ...(o.fromBank ? { fromBank: true } : {}) };
  if (redo) {
    run.items = redo.slice(0, Math.max(prefs.count, 5)).map((s) => ({ s, answer: '', grade: null, state: 'todo' as const }));
    run.gen = 'done';
    emit();
    return;
  }
  emit();
  void (async () => {
    const src = sourcePrefOf((prefs as { src?: SourcePref }).src);
    await syncImportedSentences();
    const exclude = recentIds();
    const n = prefs.count;
    const per = perDir(prefs);
    // 1) 题库（含导入的句库）
    const fromBank = pickTransFromBank(prefs, src);
    for (const s of fromBank) exclude.add(s.id);
    if (fromBank.length) animate('arrive', () => patch(id, { items: fromBank.map((s) => ({ s, answer: '', grade: null, state: 'todo' as const })) }));
    // 2) 不够的：西译中先用语料库真实句子（没选考点时），其余 AI 现出；两个方向并行
    const jobs = per.map(async ({ d, n: k }) => {
      const need = src.mode === 'bank' ? 0 : k - fromBank.filter((s) => s.dir === d).length;
      if (need <= 0) return;
      let got = 0;
      if (d === 'es-zh' && !prefs.topics.length) {
        const real = await pickCorpusSentences(prefs.level, need, exclude);
        if (real.length) got += await genAI(id, d, real.length, real.map((x) => ({ text: x.text, source: sourceOf(x.article) })), exclude, ctrl.signal);
      }
      if (need - got > 0) await genAI(id, d, need - got, null, exclude, ctrl.signal);
    });
    try {
      await Promise.all(jobs);
      if (run?.id !== id) return;
      const total = run.items.length;
      patch(id, { gen: total ? 'done' : 'error', note: total ? (total < n ? (src.mode === 'bank' ? `题库只有 ${total} 题` : `仅生成 ${total} 题`) : '') : src.mode === 'bank' ? '题库里没有符合条件的句子' : '生成失败：AI 未返回可用的句子' });
    } catch (e) {
      if (ctrl.signal.aborted || run?.id !== id) return;
      patch(id, { gen: run.items.length ? 'done' : 'error', note: explainAiError(e) });
    }
  })();
};

/** 课内翻译：按课次、范围从题库挑；n = 0 全部。挑不到返回 false */
export const startCourse = (c: CourseStartOpts, prefs: TransPrefs, ids?: string[]) => {
  const all = bank.list('course');
  const list = ids ? ids.map((id) => all.find((e) => e.id === id)).filter((e): e is NonNullable<typeof e> => !!e) : pickCourse(all, { sel: c.sel, scope: c.scope, order: c.order, n: c.count });
  if (!list.length) return false;
  controller?.abort();
  controller = new AbortController();
  run = {
    id: newId(),
    prefs: { ...prefs, dir: 'zh-es', count: list.length },
    items: list.map((e) => ({ s: toSentence(e), answer: '', grade: null, state: 'todo' as const })),
    current: 0,
    startedAt: Date.now(),
    gen: 'done',
    note: '',
    redo: false,
    course: { label: courseLabel(list, booksOf(all).length > 1), grade: c.grade },
  };
  emit();
  return true;
};

/** 自己对照：先显示课本译文（没写也能看） */
export const revealTrans = (i: number) => run && patchItem(run.id, i, { state: 'reveal' });
/** 自己对照：记住了 / 没记住 */
export const selfGrade = (i: number, ok: boolean) => {
  if (!run) return;
  const it = run.items[i];
  const grade: TransGrade = { score: ok ? 10 : 0, points: it.s.points.map(() => ({ ok, note: '' })), errors: [], corrected: it.s.ref, comment: '', self: true };
  animate('grade', () => patchItem(run!.id, i, { grade, state: 'graded' }));
};

// ------------------------------------------------------------------ 作答

export const setTransAnswer = (i: number, answer: string) => {
  if (!run) return;
  const id = run.id;
  patchItem(id, i, { answer });
};

export const gradeTrans = async (i: number) => {
  if (!run) return;
  const id = run.id;
  const it = run.items[i];
  if (!it || !it.answer.trim()) return;
  // 重新批改没成：原来的分数留着
  const failed = (error: string) => patchItem(id, i, { state: it.grade ? 'graded' : 'error', error });
  patchItem(id, i, { state: 'grading', error: '' });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const text = await streamChat({
        settings: store.settings.ai,
        system: GRADE_SYSTEM,
        messages: [{ role: 'user', content: buildGradePrompt(it.s, it.answer) }],
        signal: controller?.signal,
        temperature: VERIFY_TEMPERATURE,
        maxTokens: 2500,
      });
      if (run?.id !== id) return;
      const grade = parseGrade(lastObject(text, 'points'), it.s, it.answer);
      if (grade && attempt === 0 && contradicts(grade, it.answer)) continue;
      if (grade) return animate('grade', () => patchItem(id, i, { grade, state: 'graded' }));
    } catch (e) {
      if (run?.id !== id) return;
      if (attempt === 1 || isFinalError(e) || (e as Error)?.name === 'AbortError') return failed(explainAiError(e));
    }
  }
  failed('批改失败：无法解析结果');
};

/** 算我对 / 撤销改判 */
export const overrideTrans = (i: number) => {
  const g = run?.items[i]?.grade;
  if (g) patchItem(run!.id, i, { grade: toggleOverride(g) });
};

export const skipTrans = (i: number) => run && patchItem(run.id, i, { state: 'skipped', answer: '' });
export const flagTrans = (i: number) => run && patchItem(run.id, i, { flagged: !run.items[i].flagged });
export const gotoTrans = (i: number) => run && patch(run.id, { current: i });

export const discardTrans = async () => {
  controller?.abort();
  run = null;
  subs.forEach((f) => f());
  await idbDelete('runs', KEY);
};

const entryIdOf = (x: TransItem) => (x.s.course ? x.s.id : bankId.trans(x.s.id));
/** 记进题库的一次作答；报告了“批改有问题”的不算 */
const attemptOf = (x: TransItem, run: string, t: number): BankAttempt | null => (x.flagged ? null : { t, right: passes(x) ? 1 : 0, total: 1, score: x.grade?.score ?? 0, input: x.answer, run });

/** 成绩记录里按结果算出来的几项：报告了问题的不计 */
const tallyOf = (r: TransResult): Pick<Session, 'subtitle' | 'total' | 'right' | 'items'> => {
  const counted = r.items.filter((x) => !x.flagged);
  const right = counted.filter(passes).length;
  return {
    subtitle: r.course?.grade === 'self' ? `自己对照 · 记住 ${right}/${counted.length}` : `${r.course ? '' : r.level === 8 ? '专八 · ' : '专四 · '}${counted.length ? `平均 ${r.avg} 分` : '未计分'}`,
    total: counted.length,
    right,
    items: r.items.map((x) => ({
      prompt: `${DIR_LABEL[x.s.dir]}：${x.s.src}`,
      answer: x.s.ref,
      user: x.answer,
      verdict: x.grade?.was != null ? 'override' : passes(x) ? 'right' : 'wrong',
      tag: x.s.topic,
      note: x.grade ? (x.grade.self ? (passes(x) ? '记住了' : '没记住') : `${x.grade.score} 分 · ${x.grade.comment}`) : '跳过',
    })),
  };
};

/** 成绩页改判、报告问题：成绩记录、题库里的这次作答、错题本一起改 */
export const amendTrans = (s: Session, k: number, patch: Pick<Partial<TransItem>, 'grade' | 'flagged'>) => {
  const r = s.translate!;
  const before = r.items[k];
  const after: TransItem = { ...before, ...patch };
  const items = r.items.map((x, i) => (i === k ? after : x));
  const translate: TransResult = { ...r, items, avg: avgOf(items) };
  store.patchSession(s.id, { translate, ...tallyOf(translate) });
  bank.amend(entryIdOf(after), s.id, attemptOf(after, s.id, s.t));
  const missed = (x: TransItem) => !!x.grade && !x.flagged && !passes(x);
  if (missed(before) && !missed(after)) store.undoWrong(transSavedId(after.s.id));
  else if (!missed(before) && missed(after)) store.addWrong([makeSavedTrans(after)]);
};

/** 结束这一组：只存做过（批改完或跳过）的句子 */
export const finishTrans = async (): Promise<string | null> => {
  if (!run) return null;
  controller?.abort();
  const r = run;
  const done = r.items.filter((x) => x.state === 'graded' || x.state === 'skipped');
  if (!done.length) {
    await discardTrans();
    return null;
  }
  const items: TransItem[] = done.map(({ s, answer, grade, flagged, state }) => ({ s, answer, grade, ...(flagged ? { flagged } : {}), ...(state === 'skipped' ? { skipped: true } : {}) }));
  const avg = avgOf(items);
  const result: TransResult = { dir: r.prefs.dir, level: r.prefs.level, items, avg, ...(r.course ? { course: r.course } : {}) };
  const dirLabel = r.prefs.dir === 'mix' ? '中西混合' : DIR_LABEL[r.prefs.dir];
  const rec: Session = {
    id: r.id,
    t: Date.now(),
    kind: 'translate',
    title: r.course ? `课内翻译 · ${courseTitle(r.course)}` : `句子翻译 · ${dirLabel}${r.redo ? ' · 重练' : r.fromBank ? ' · 题库' : ''}`,
    ...tallyOf(result),
    accent: 0,
    durationMs: Date.now() - r.startedAt,
    bestStreak: 0,
    compareKey: r.course ? 'translate:course' : `translate:${r.prefs.dir}:${r.prefs.level}`,
    translate: result,
  };
  for (const x of items) {
    if (!x.s.course) bank.addTrans(x.s, '');
    const a = attemptOf(x, r.id, rec.t);
    if (a) bank.record(entryIdOf(x), a);
  }
  store.addSession(rec);
  saveTransResults(items, !!r.redo);
  void markUsed(items.filter((x) => x.s.origin === 'bank' && !x.s.course).map((x) => x.s.id)).catch(() => {});
  run = null;
  subs.forEach((f) => f());
  await idbDelete('runs', KEY);
  return rec.id;
};
