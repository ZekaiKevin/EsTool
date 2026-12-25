// 一组 AI 语法练习的生命周期：
//   1. 按计划拆成出题位（slot）：程序决定每题的考点和题型
//   2. 出题方式不是“AI 出题”时，先从题库挑现成的（马上能做）；“从题库挑”不够也不补
//   3. 剩下的位流式生成：模型每写完一题就解析一题
//   4. 程序过滤（毫秒级）：格式不合格、选项长度泄露、与示范题 / 题库 / 最近做过的题雷同 → 作废
//   5. 开启审题时，每题另起一次请求盲做一遍（最多 3 个并行，可用单独的审题模型）；不通过就作废，该位重出
//   6. 最多 3 轮补题（重出时换一组场景和名词）；结束后不足的按实际题数来；作废数按原因计入 run.rejected
//   7. 出好的题都存进题库（engine.ts），换组也不丢
import { useSyncExternalStore } from 'react';
import { explainAiError } from '../../lib/ai/client';
import { planSlots } from '../../lib/ai/scheduler';
import { type GrammarRun, type Item, type Level, type Plan, type Slot } from '../../lib/ai/model';
import { GEN_TEMPERATURE, VERIFY_TEMPERATURE, cloneCorpus, generateSlots, verifySettingsOf } from './engine';
import { shuffle } from '../../lib/spanish/text';
import { store } from '../../lib/db/store';
import type { AiSettings } from '../../lib/db/types';
import { newId, type QuizProgress } from '../../app/session';
import { idbGet, runSaver } from '../../lib/listen/storage';
import { bank } from '../../lib/bank/store';
import { DEFAULT_SOURCE, type SourcePref } from '../../lib/bank/model';

export type { GrammarRun };

let run: GrammarRun | null = null;
/** 做到哪了（存在 IndexedDB 里，刷新或中途退出后接着做） */
let progress: { id: string; p: QuizProgress } | null = null;
let controller: AbortController | null = null;
let version = 0;
const listeners = new Set<() => void>();
const saver = runSaver('grammar', () => (run ? { v: 1, run, progress } : null));
const emit = () => {
  version++;
  listeners.forEach((l) => l());
  saver.touch();
};

export const grammarProgress = () => (run && progress?.id === run.id ? progress.p : null);
export const setGrammarProgress = (p: QuizProgress) => {
  if (!run) return;
  progress = { id: run.id, p };
  saver.touch();
};

/** 启动时调用一次：读回没做完的那一组。当时还在出题的，出好几题算几题 */
export const loadGrammarRun = async () => {
  const saved = await idbGet<{ v: number; run: GrammarRun; progress: typeof progress }>('runs', 'grammar');
  if (run || saved?.v !== 1 || !saved.run?.items?.length) return;
  const r = saved.run;
  run = r.status === 'generating' ? { ...r, status: 'partial', pending: 0, total: r.items.length, note: '' } : r;
  progress = saved.progress;
};
const patch = (p: Partial<GrammarRun>) => {
  if (!run) return;
  run = { ...run, ...p };
  emit();
};

export const useGrammarRun = () => {
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => version,
  );
  return run;
};

export const getGrammarRun = () => run;

export const cancelGrammarRun = () => {
  controller?.abort();
  controller = null;
};

export const clearGrammarRun = () => {
  cancelGrammarRun();
  run = null;
  emit();
};

const compareKeyOf = (plan: Plan) => {
  if (plan.kind === 'exam') return `ai:exam:${plan.level}`;
  if (plan.kind === 'skills') return `ai:skills:${plan.level}:${[...plan.skills].sort().join(',')}:${[...plan.formats].sort().join(',')}`;
  return `ai:variants:${plan.level}`;
};

export { GEN_TEMPERATURE, VERIFY_TEMPERATURE };

/** 选择题重新打乱选项（题库里的旧题、错题重练都这样，免得记住选项位置） */
const reshuffle = (it: Item): Item => (it.format === 'choice' ? { ...it, gaps: it.gaps.map((g) => (g.options ? { ...g, options: shuffle([...g.options]) } : g)) } : it);

export const startGrammarRun = (plan: Plan, settings: AiSettings, opts: { verify: boolean; title: string; subtitle: string; verifyModel?: string; source?: SourcePref }): GrammarRun => {
  cancelGrammarRun();
  // 错题变式要按原题现出，不从题库挑
  const src: SourcePref = plan.kind === 'variants' ? { ...DEFAULT_SOURCE, mode: 'ai' } : opts.source ?? DEFAULT_SOURCE;
  const fromBank: Item[] =
    src.mode === 'ai' || plan.kind === 'variants'
      ? []
      : bank
          .pickGrammar({ level: plan.level, skills: plan.kind === 'skills' ? plan.skills : null, formats: plan.kind === 'skills' ? plan.formats : ['choice'], exam: plan.kind === 'exam', n: plan.count }, src.scope)
          .map(reshuffle);
  const need = plan.kind === 'variants' ? -1 : src.mode === 'bank' ? 0 : plan.count - fromBank.length;
  const slots = need === 0 ? [] : planSlots(need > 0 && plan.kind !== 'variants' ? { ...plan, count: need } : plan, { fingerprints: store.recentFingerprints() });
  const verifySettings = verifySettingsOf(settings, opts.verifyModel);
  const brainstorm = (store.settings.grammar as { brainstorm?: boolean })?.brainstorm === true;
  const level: Level = plan.level;
  const myId = newId();
  run = {
    id: myId,
    title: opts.title,
    subtitle: opts.subtitle,
    plan,
    total: fromBank.length + slots.length,
    items: fromBank,
    pending: 0,
    status: 'generating',
    error: '',
    note: '',
    fromMistakes: false,
    compareKey: compareKeyOf(plan),
    rejected: {},
    brainstorm,
  };

  if (!fromBank.length && !slots.length) {
    run = { ...run, status: 'error', error: src.mode === 'bank' ? '题库里没有符合条件的题' : '所选考点和题型没有可出的题' };
    emit();
    return run;
  }

  const open: Slot[] = slots;
  if (!open.length) {
    run = { ...run, status: 'done' };
    emit();
    return run;
  }
  emit();

  const ctrl = new AbortController();
  controller = ctrl;
  const alive = () => !!run && run.id === myId;
  const keyOf = (it: Item) => it.id.toLowerCase();
  const seen = new Set<string>(fromBank.map(keyOf));
  // 变式题不能和原题撞句子
  if (plan.kind === 'variants') plan.from.forEach((it) => seen.add(keyOf(it)));
  const avoid: string[] = [...fromBank.map((it) => it.text), ...(plan.kind === 'variants' ? plan.from.map((it) => it.text) : [])];
  const corpus = cloneCorpus();
  fromBank.forEach((it) => corpus.addItem(it));

  /** 复核模型用不了的原因：练习里一直显示 */
  let unverified = '';
  const noteOf = (...parts: string[]) => [...parts, unverified && `未复核：${unverified}`].filter(Boolean).join('；');
  void (async () => {
    try {
      await generateSlots(
        { slots: open, level, settings, verifySettings, verify: opts.verify, signal: ctrl.signal, variants: plan.kind === 'variants', seen, avoid, corpus, brainstorm },
        {
          alive,
          onStream: (add, pendingAdd) => patch({ items: add.length ? [...run!.items, ...add] : run!.items, pending: run!.pending + pendingAdd, note: '' }),
          onVerified: (item) => patch(item ? { items: [...run!.items, item], pending: Math.max(0, run!.pending - 1) } : { pending: Math.max(0, run!.pending - 1) }),
          onReject: (code) => {
            if (!alive()) return;
            const r = { ...run!.rejected };
            r[code] = (r[code] || 0) + 1;
            patch({ rejected: r });
          },
          onNote: (note) => patch({ note }),
          onVerifierDown: (why) => (unverified = why),
        },
      );
      if (!alive()) return;
      const got = run!.items.length;
      const want = fromBank.length + slots.length;
      patch({
        status: got >= want ? 'done' : got > 0 ? 'partial' : 'error',
        error: got ? '' : 'AI 没有返回可用的题目（格式错误或未通过复核）',
        note: noteOf(got && got < want ? `只生成了 ${got - fromBank.length} 题` : ''),
        total: got >= want ? want : got || want,
        pending: 0,
      });
    } catch (e) {
      if (!alive()) return;
      const got = run!.items.length;
      if ((e as Error)?.name === 'AbortError') {
        patch({ status: got ? 'partial' : 'error', total: got || run!.total, error: got ? '' : '已取消', note: '', pending: 0 });
        return;
      }
      const msg = explainAiError(e);
      patch({ status: got ? 'partial' : 'error', error: got ? '' : msg, note: got ? noteOf(`其余题目生成失败：${msg}`) : '', total: got || run!.total, pending: 0 });
    } finally {
      if (controller === ctrl) controller = null;
    }
  })();
  return run;
};

/** 现成的题重练（错题本 / 题库里挑的）：不调用 AI，选择题重新打乱选项 */
export const startReplay = (items: Item[], o: { title?: string; fromBank?: boolean } = {}): GrammarRun => {
  cancelGrammarRun();
  const list = shuffle([...items]).map(reshuffle);
  run = {
    id: newId(),
    title: o.title || '语法错题重练',
    subtitle: `${list.length} 题`,
    plan: null,
    total: list.length,
    items: list,
    pending: 0,
    status: 'done',
    error: '',
    note: '',
    fromMistakes: !o.fromBank,
    compareKey: o.fromBank ? 'ai:bank' : 'ai:mistakes',
    rejected: {},
  };
  emit();
  return run;
};
