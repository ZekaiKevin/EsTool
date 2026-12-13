// 当前正在进行的一组练习（只存在内存里：刷新页面会回到首页）。
import type { Word } from '../lib/spanish/vocab';
import type { TenseId, VerbObj } from '../lib/spanish/verbs';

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

let active: ActiveSession | null = null;

export const setActiveSession = (s: ActiveSession | null) => {
  active = s;
};

export const getActiveSession = () => active;

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
