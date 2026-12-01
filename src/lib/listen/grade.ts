// 听力判分与成绩记录的数据结构（纯函数）。
import { TASKS, VARIETY_LABEL, type Accent, type ListenLevel, type ListenMode, type ListenQ, type Segment, type Speaker, type TaskContent, type TaskKind, type Variety } from './model';

/** 作答：题目键（taskId:题号下标）→ 选项下标 */
export type ListenAnswers = Record<string, number>;
export const qKey = (taskId: string, qi: number) => `${taskId}:${qi}`;

export interface ListenQResult {
  key: string;
  taskId: string;
  /** 全卷题号 */
  no: number;
  kind: TaskKind;
  stem: string;
  choices: string[];
  answer: number;
  alt?: number;
  unsure?: boolean;
  user: number | null;
  right: boolean;
  evidence: string;
  why: string;
  seg: number;
  segId: string;
  variety: Variety;
}

export interface ListenTaskResult {
  id: string;
  no: string;
  name: string;
  kind: TaskKind;
  right: number;
  total: number;
  /** 复盘用：录音稿 */
  segments: Segment[];
  pair?: [Speaker, Speaker];
  /** 题库里的条目 */
  bankId?: string;
}

export interface ListenResult {
  level: ListenLevel;
  mode: ListenMode;
  accent: Accent;
  right: number;
  total: number;
  tasks: ListenTaskResult[];
  qs: ListenQResult[];
  /** 出卷统计 */
  gen: { rejected: number; resynth: number; clips: number };
  /** 复盘时标了“这题有问题”的题（键），不计分 */
  flagged?: string[];
}

/** 去掉标记有问题的题之后的得分 */
export const scoreOf = (r: ListenResult) => {
  const f = new Set(r.flagged || []);
  const qs = r.qs.filter((q) => !f.has(q.key));
  return { right: qs.filter((q) => q.right).length, total: qs.length };
};

export interface GradeInput {
  level: ListenLevel;
  mode: ListenMode;
  accent: Accent;
  /** 参加的任务（专练时只有一个）；没出好的是 null，不计分 */
  tasks: { id: string; content: TaskContent | null }[];
  answers: ListenAnswers;
  gen: ListenResult['gen'];
}

export const isRight = (q: Pick<ListenQ, 'answer' | 'alt'>, user: number | null | undefined) => user != null && (user === q.answer || (q.alt != null && user === q.alt));

export const gradeListen = (g: GradeInput): ListenResult => {
  const tasks: ListenTaskResult[] = [];
  const qs: ListenQResult[] = [];
  let no = 0;
  for (const t of g.tasks) {
    const spec = TASKS[g.level].find((x) => x.id === t.id);
    if (!spec) continue;
    if (!t.content) {
      no += spec.questions;
      continue;
    }
    let right = 0;
    t.content.qs.forEach((q, qi) => {
      no++;
      const key = qKey(t.id, qi);
      const user = g.answers[key] ?? null;
      const ok = isRight(q, user);
      if (ok) right++;
      const seg = t.content!.segments[q.seg] || t.content!.segments[0];
      const r: ListenQResult = { key, taskId: t.id, no, kind: spec.kind, stem: q.stem, choices: q.choices, answer: q.answer, user, right: ok, evidence: q.evidence, why: q.why, seg: q.seg, segId: seg.id, variety: seg.variety };
      if (q.alt != null) r.alt = q.alt;
      if (q.unsure) r.unsure = true;
      qs.push(r);
    });
    const tr: ListenTaskResult = { id: t.id, no: spec.no, name: spec.name, kind: spec.kind, right, total: t.content.qs.length, segments: t.content.segments };
    if (t.content.pair) tr.pair = t.content.pair;
    tasks.push(tr);
  }
  return { level: g.level, mode: g.mode, accent: g.accent, right: qs.filter((q) => q.right).length, total: qs.length, tasks, qs, gen: g.gen };
};

/** 按口音统计（B1 拉美混合时有意义） */
export const byVariety = (r: ListenResult) => {
  const m = new Map<Variety, { right: number; n: number }>();
  for (const q of r.qs) {
    const x = m.get(q.variety) || { right: 0, n: 0 };
    x.n++;
    if (q.right) x.right++;
    m.set(q.variety, x);
  }
  return [...m].map(([v, x]) => ({ variety: v, name: VARIETY_LABEL[v], ...x }));
};
