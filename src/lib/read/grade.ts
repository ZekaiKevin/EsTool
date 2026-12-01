// 阅读判分与成绩记录（纯函数）。
import { PAPERS, QTYPE_LABEL, type QType, type ReadContent, type ReadKind, type ReadMode, type ReadPaper, type ReadQ, type ReadText } from './model';

export type ReadAnswers = Record<string, number>;
export const rKey = (taskId: string, qi: number) => `${taskId}:${qi}`;
export const isRight = (q: Pick<ReadQ, 'answer' | 'alt'>, user: number | null | undefined) => user != null && (user === q.answer || (q.alt != null && user === q.alt));

export interface ReadQResult {
  key: string;
  taskId: string;
  no: number;
  kind: ReadKind;
  type: QType;
  stem: string;
  choices: string[];
  answer: number;
  alt?: number;
  unsure?: boolean;
  user: number | null;
  right: boolean;
  points: number;
  evidence: string;
  why: string;
  text: number;
}
export interface ReadTaskResult {
  id: string;
  no: string;
  name: string;
  kind: ReadKind;
  right: number;
  total: number;
  got: number;
  max: number;
  origin: ReadContent['origin'];
  texts: ReadText[];
  /** 题库里的条目 */
  bankId?: string;
}
export interface ReadResult {
  paper: ReadPaper;
  mode: ReadMode;
  unit: '题' | '分';
  right: number;
  total: number;
  got: number;
  max: number;
  tasks: ReadTaskResult[];
  qs: ReadQResult[];
  gen: { rejected: number; corpus: number; ai: number };
  flagged?: string[];
}

export const gradeRead = (g: { paper: ReadPaper; mode: ReadMode; tasks: { id: string; content: ReadContent | null }[]; answers: ReadAnswers; rejected: number }): ReadResult => {
  const spec = PAPERS[g.paper];
  const tasks: ReadTaskResult[] = [];
  const qs: ReadQResult[] = [];
  let no = 0;
  for (const t of g.tasks) {
    const ts = spec.tasks.find((x) => x.id === t.id);
    if (!ts) continue;
    if (!t.content) {
      no += ts.questions;
      continue;
    }
    let right = 0;
    let got = 0;
    let max = 0;
    t.content.qs.forEach((q, qi) => {
      no++;
      const key = rKey(t.id, qi);
      const user = g.answers[key] ?? null;
      const ok = isRight(q, user);
      if (ok) {
        right++;
        got += q.points;
      }
      max += q.points;
      const r: ReadQResult = { key, taskId: t.id, no, kind: ts.kind, type: q.type, stem: q.stem, choices: q.choices, answer: q.answer, user, right: ok, points: q.points, evidence: q.evidence, why: q.why, text: q.text };
      if (q.alt != null) r.alt = q.alt;
      if (q.unsure) r.unsure = true;
      qs.push(r);
    });
    tasks.push({ id: t.id, no: ts.no, name: ts.name, kind: ts.kind, right, total: t.content.qs.length, got, max, origin: t.content.origin, texts: t.content.texts });
  }
  const sum = (f: (x: ReadTaskResult) => number) => tasks.reduce((n, x) => n + f(x), 0);
  return {
    paper: g.paper,
    mode: g.mode,
    unit: spec.unit,
    right: sum((x) => x.right),
    total: sum((x) => x.total),
    got: sum((x) => x.got),
    max: sum((x) => x.max),
    tasks,
    qs,
    gen: { rejected: g.rejected, corpus: tasks.filter((x) => x.origin === 'corpus').length, ai: tasks.filter((x) => x.origin === 'ai').length },
  };
};

/** 去掉标记有问题的题之后的得分 */
export const readScore = (r: ReadResult) => {
  const f = new Set(r.flagged || []);
  const qs = r.qs.filter((q) => !f.has(q.key));
  const got = qs.filter((q) => q.right).reduce((n, q) => n + q.points, 0);
  const max = qs.reduce((n, q) => n + q.points, 0);
  return { right: qs.filter((q) => q.right).length, total: qs.length, got, max, shown: r.unit === '分' ? got : qs.filter((q) => q.right).length, of: r.unit === '分' ? max : qs.length };
};

/** 按题型统计 */
export const byType = (r: ReadResult) => {
  const f = new Set(r.flagged || []);
  const m = new Map<QType, { right: number; n: number }>();
  for (const q of r.qs) {
    if (f.has(q.key)) continue;
    const x = m.get(q.type) || { right: 0, n: 0 };
    x.n++;
    if (q.right) x.right++;
    m.set(q.type, x);
  }
  return [...m].map(([type, x]) => ({ type, name: QTYPE_LABEL[type], ...x })).sort((a, b) => a.right / a.n - b.right / b.n);
};
