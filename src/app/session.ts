// 当前正在进行的一组单词 / 变位练习。存在 IndexedDB 里（和听力、翻译共用 runs 表，键 quiz）：
// 刷新、关掉页面、中途退出后都能接着做。
import type { Word } from '../lib/spanish/vocab';
import type { TenseId, VerbObj } from '../lib/spanish/verbs';
import type { AxisCue } from '../lib/spanish/tenseAxis';
import type { Session, Verdict } from '../lib/db/types';
import { idbGet, runSaver } from '../lib/listen/storage';

export interface VocabQ {
  kind: 'vocab';
  word: Word;
  libId: string;
  libName: string;
  dir: 'cn_to_es' | 'es_to_cn';
  isNew: boolean;
  /** 选择模式：四个选项和正确项的位置 */
  choice?: { options: string[]; answer: number };
}

export interface VerbQ {
  kind: 'verb';
  libId: string;
  verbObj: VerbObj;
  typeId: TenseId;
  pIndex: number;
  pronoun: string;
  correct: string;
  /** 时间轴练习：给一句话，按主句和时间写出形式 */
  axis?: AxisCue;
}

export interface ActiveSession<Q = VocabQ | VerbQ> {
  id: string;
  kind: 'vocab' | 'verb';
  title: string;
  subtitle: string;
  compareKey: string;
  questions: Q[];
  fromMistakes: boolean;
  /** 练完 / 退出后回到哪里 */
  home: string;
}

/** 做到哪了：答过的题按顺序，下一题就是 verdicts.length */
export interface QuizProgress {
  verdicts: Verdict[];
  items: Session['items'];
  streak: number;
  best: number;
  /** 已经用了多久（毫秒），中断的时间不算 */
  ms: number;
}

let active: ActiveSession | null = null;
let progress: QuizProgress | null = null;
const subs = new Set<() => void>();
const saver = runSaver('quiz', () => (active ? { v: 1, session: active, progress } : null));
const changed = () => {
  subs.forEach((f) => f());
  saver.touch();
};

export const setActiveSession = (s: ActiveSession | null) => {
  active = s;
  progress = null;
  changed();
};
export const getActiveSession = () => active;
export const activeStore = { subscribe: (f: () => void) => (subs.add(f), () => void subs.delete(f)), get: getActiveSession };

export const getProgress = () => progress;
export const setProgress = (p: QuizProgress) => {
  if (!active) return;
  progress = p;
  changed();
};

/** 启动时调用一次：读回没做完的那一组 */
export const loadActiveSession = async () => {
  const saved = await idbGet<{ v: number; session: ActiveSession; progress: QuizProgress | null }>('runs', 'quiz');
  if (active || saved?.v !== 1 || !saved.session?.questions?.length) return;
  active = saved.session;
  progress = saved.progress;
};

export const isMiss = (it: Session['items'][number]) => it.verdict === 'wrong' || it.verdict === 'accent';
/** 一组里没做对的，去掉重复 */
export const missedRefs = (items: Session['items']) => [...new Set(items.filter(isMiss).map((it) => it.ref || ''))].filter(Boolean);

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
