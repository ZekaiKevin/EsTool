// 补入旧题：题库上线前出过的题，能找回来的都补进题库（出题模型记“未记录”）。
//   语法单题：错题本里的题、余量回收的题、模拟考留空的题；作答次数从做题记录里数
//   听力 / 阅读：每套成绩里都存着完整的录音稿 / 文章、题目和作答，每部分补成一条
//   翻译：每组成绩里的句子、译文和分数
// 做对的单题没留下题目本身，补不回来。
import type { AiFlag, AiMistake, LogEntry, Session } from '../db/types';
import type { Item } from '../ai/model';
import type { ListenQ, Segment } from '../listen/model';
import type { ReadQ } from '../read/model';
import { PASS } from '../translate/model';
import { MAX_ATTEMPTS, bankId, reviewOfQs, type BankAttempt, type BankEntry, type BankSource, type GrammarEntry, type ListenEntry, type ReadEntry, type TransEntry } from './model';

export interface BackfillInput {
  sessions: Session[];
  aiMistakes: AiMistake[];
  /** 旧的余量回收题库 */
  legacyBank: { id: string; item: Item; t: number }[];
  logs: LogEntry[];
  flags: AiFlag[];
  /** 不补的语法题 id（题库里已有的短文拆出来的空） */
  skip?: Set<string>;
}

const accentOf = (segs: Segment[]) => (segs.every((s) => s.variety === 'es-ES') ? 'es' : 'mix');

/** 做题记录 → 每道语法题的作答（改判记录替换上一条） */
const grammarAttempts = (logs: LogEntry[]) => {
  const by = new Map<string, BankAttempt[]>();
  for (const l of [...logs].sort((a, b) => a.t - b.t)) {
    if (l.k !== 'ai') continue;
    const list = by.get(l.id) ?? by.set(l.id, []).get(l.id)!;
    const right = l.v === 'right' || l.v === 'override' ? 1 : 0;
    if (l.fix && list.length) list[list.length - 1] = { ...list[list.length - 1], right };
    else list.push({ t: l.t, right, total: 1 });
  }
  return by;
};

export const backfillEntries = (x: BackfillInput): BankEntry[] => {
  const out = new Map<string, BankEntry>();
  const flagged = new Map(x.flags.map((f) => [f.id, f]));
  const attempts = grammarAttempts(x.logs);

  /** 旧版数据里有些时间戳缺失或无效（2000 年以前），不用 */
  const valid = (t: number | undefined) => (t && t > 946_684_800_000 ? t : Infinity);
  const addItem = (item: Item | undefined, t: number) => {
    if (!item?.id || !item.text || x.skip?.has(item.id)) return;
    const id = bankId.grammar(item.id);
    const prev = out.get(id) as GrammarEntry | undefined;
    const tries = attempts.get(item.id) || [];
    const first = Math.min(valid(t), valid(tries[0]?.t), prev?.t ?? Infinity);
    if (prev) return void (prev.t = first);
    const { ref: _ref, ...clean } = item;
    const e: GrammarEntry = { id, kind: 'grammar', t: Number.isFinite(first) ? first : Date.now(), model: '', source: 'ai', review: item.verified ? 'pass' : 'none', attempts: tries.slice(-MAX_ATTEMPTS), old: true, item: clean };
    const f = flagged.get(item.id);
    if (f) {
      e.flagged = f.t;
      if (f.reason) e.flagReason = f.reason;
    }
    out.set(id, e);
  };
  for (const b of x.legacyBank) addItem(b.item, b.t);
  for (const m of x.aiMistakes) addItem(m.item as Item, m.lastWrong);
  for (const s of x.sessions) for (const q of s.exam?.qs || []) addItem(q.item, s.t);

  for (const s of x.sessions) {
    const r = s.listen;
    if (r) {
      const bad = new Set(r.flagged || []);
      for (const task of r.tasks) {
        if ((task as { bankId?: string }).bankId || !task.segments?.length) continue;
        const rq = r.qs.filter((q) => q.taskId === task.id);
        if (!rq.length) continue;
        const qs: ListenQ[] = rq.map((q, k) => {
          const o: ListenQ = { id: `${task.id}-q${k + 1}`, seg: q.seg, stem: q.stem, choices: q.choices, answer: q.answer, evidence: q.evidence, why: q.why };
          if (q.alt != null) o.alt = q.alt;
          if (q.unsure) o.unsure = true;
          return o;
        });
        const e: ListenEntry = {
          id: `l:${s.id}:${task.id}`,
          kind: 'listen',
          t: s.t,
          model: '',
          source: 'ai',
          review: reviewOfQs(qs, false, true),
          attempts: [{ t: s.t, right: task.right, total: task.total, run: s.id }],
          old: true,
          level: r.level,
          task: task.id,
          accent: accentOf(task.segments),
          content: { segments: task.segments, qs, ...(task.pair ? { pair: task.pair } : {}) },
          audio: {},
          runs: [s.id],
        };
        if (rq.some((q) => bad.has(q.key))) e.flagged = s.t;
        out.set(e.id, e);
      }
    }
    const rd = s.read;
    if (rd) {
      const bad = new Set(rd.flagged || []);
      for (const task of rd.tasks) {
        if ((task as { bankId?: string }).bankId || !task.texts?.length) continue;
        const rq = rd.qs.filter((q) => q.taskId === task.id);
        if (!rq.length) continue;
        const qs: ReadQ[] = rq.map((q, k) => {
          const o: ReadQ = { id: `${task.id}-q${k + 1}`, type: q.type, stem: q.stem, choices: q.choices, answer: q.answer, evidence: q.evidence, why: q.why, text: q.text, points: q.points };
          if (q.alt != null) o.alt = q.alt;
          if (q.unsure) o.unsure = true;
          return o;
        });
        const e: ReadEntry = {
          id: `r:${s.id}:${task.id}`,
          kind: 'read',
          t: s.t,
          model: '',
          source: task.origin === 'corpus' ? 'article' : 'ai',
          review: reviewOfQs(qs, false, true),
          attempts: [{ t: s.t, right: task.right, total: task.total, run: s.id }],
          old: true,
          paper: rd.paper,
          task: task.id,
          content: { texts: task.texts, qs, origin: task.origin },
        };
        if (rq.some((q) => bad.has(q.key))) e.flagged = s.t;
        out.set(e.id, e);
      }
    }
    const tr = s.translate;
    if (tr) {
      for (const it of tr.items) {
        const id = bankId.trans(it.s.id);
        let e = out.get(id) as TransEntry | undefined;
        if (!e) {
          const source: BankSource = it.s.origin === 'corpus' ? 'article' : it.s.origin === 'bank' ? 'import' : 'ai';
          e = { id, kind: 'trans', t: s.t, model: '', source, attempts: [], old: true, s: it.s };
          out.set(id, e);
        }
        e.t = Math.min(e.t, s.t);
        // 报告了“批改有问题”的不算一次作答
        if (it.flagged) continue;
        const score = it.grade ? it.grade.score : 0;
        e.attempts.push({ t: s.t, right: it.grade && score >= PASS ? 1 : 0, total: 1, score, input: it.answer || '', run: s.id });
      }
    }
  }
  for (const e of out.values()) e.attempts.sort((a, b) => a.t - b.t);
  return [...out.values()];
};
