// 模拟考试的卷面结构与判分（纯函数，不碰存储和网络）。
//   专四卷：一、单项选择 10 × 1 分；二、冠词与介词（短文，每空四选一）16 × 0.5 分；三、动词变位（短文填空）30 × 0.5 分
//   专八卷：一、单项选择（专八难度）20 题；二、完形填空（约 400 词，每空四选一）10 空。专八不设分值，按题数算
// 见 docs/grammar-v2.md §9。
import type { Item, Level, Passage, PassageGap } from './model';
import { checkGap, gapToItem, textParts } from './item';

export type PaperId = 4 | 8 | 'final';
export type SectionId = 'single' | 'prep' | 'verb' | 'cloze' | 'mix';

export interface SectionSpec {
  id: SectionId;
  /** 例如 “单项选择” */
  name: string;
  /** 例如 “单句 · 四选一” */
  form: string;
  /** items = 单句单选；passage = 短文 */
  kind: 'items' | 'passage';
  format: 'choice' | 'fill';
  /** 题数 / 空数 */
  count: number;
  /** 短文篇数（items 为 0） */
  passages: number;
  /** 每篇词数要求 */
  words?: string;
  /** 每题分值；null = 不设分值（按题数算） */
  points: number | null;
  /** 短文：考点 → 比例 */
  pool?: Record<string, number>;
}

export interface PaperSpec {
  id: PaperId;
  level: Level;
  name: string;
  sections: SectionSpec[];
}

export const PAPERS: Record<PaperId, PaperSpec> = {
  4: {
    id: 4,
    level: 4,
    name: '专四卷',
    sections: [
      { id: 'single', name: '单项选择', form: '单选', kind: 'items', format: 'choice', count: 10, passages: 0, points: 1 },
      {
        id: 'prep',
        name: '冠词与介词',
        form: '完形',
        kind: 'passage',
        format: 'choice',
        count: 16,
        passages: 1,
        words: '220–300',
        points: 0.5,
        pool: { article: 6, prep: 7, regimen: 3 },
      },
      {
        id: 'verb',
        name: '动词变位',
        form: '填空',
        kind: 'passage',
        format: 'fill',
        count: 30,
        passages: 3,
        words: '150–220',
        points: 0.5,
        pool: { past: 10, 'subj-noun': 6, 'subj-adv': 5, si: 3, 'fut-cond': 2, imper: 2, nonfinite: 2, reported: 2 },
      },
    ],
  },
  8: {
    id: 8,
    level: 8,
    name: '专八卷',
    sections: [
      { id: 'single', name: '单项选择', form: '单选', kind: 'items', format: 'choice', count: 20, passages: 0, points: null },
      {
        id: 'cloze',
        name: '完形填空',
        form: '完形',
        kind: 'passage',
        format: 'choice',
        count: 10,
        passages: 1,
        words: '360–420',
        points: null,
        pool: { connector: 5, synonym: 5, polysemy: 3, regimen: 3, prep: 2, relative: 2, 'subj-noun': 2, 'subj-adv': 2, past: 2, reported: 1, pronominal: 1, se: 1 },
      },
    ],
  },
  // 课程期末：题目从题库来（导入的期末语法，每部分题数以导入的为准），不调 AI。不设分值。
  final: {
    id: 'final',
    level: 4,
    name: '期末卷',
    sections: [
      { id: 'prep', name: '介词', form: '单选', kind: 'items', format: 'choice', count: 10, passages: 0, points: null },
      { id: 'mix', name: '综合', form: '单选', kind: 'items', format: 'choice', count: 30, passages: 0, points: null },
    ],
  },
};

export const ROMAN = ['一', '二', '三', '四', '五'];

/** 每篇短文的空数（把 count 平均分到各篇） */
export const passageSizes = (sec: SectionSpec): number[] => {
  if (sec.kind !== 'passage' || !sec.passages) return [];
  const base = Math.floor(sec.count / sec.passages);
  return Array.from({ length: sec.passages }, (_, i) => base + (i < sec.count % sec.passages ? 1 : 0));
};

/** 卷面总题数、总分（不设分值时 points = null） */
export const paperTotals = (p: PaperSpec) => {
  const count = p.sections.reduce((n, s) => n + s.count, 0);
  const scored = p.sections.every((s) => s.points != null);
  return { count, points: scored ? p.sections.reduce((n, s) => n + s.count * (s.points || 0), 0) : null };
};

// ---------------------------------------------------------------------------
// 作答与判分
// ---------------------------------------------------------------------------

/** 一份卷子的内容：每部分的单句题或短文（还没出好的短文是 null） */
export interface PaperContent {
  paper: PaperId;
  sections: { spec: SectionSpec; items: Item[]; passages: (Passage | null)[] }[];
}

/** 卷面上的一道题（单句题或短文里的一空） */
export interface Question {
  /** 全卷题号，从 1 开始 */
  no: number;
  /** 作答的键：单句 "single:3"；短文 "verb:1:4"（第 2 篇第 5 空） */
  key: string;
  section: SectionId;
  sectionIndex: number;
  skill: string;
  /** 单句题本身，或短文空拆成的单句题（进错题本用） */
  item: Item;
  passage?: Passage;
  gap?: number;
}

/**
 * 全卷题号。还没出好的短文按计划的空数占位（ready = false），保证后面的题号不变。
 */
export const numberQuestions = (c: PaperContent): { ready: Question[]; slots: { no: number; key: string; section: SectionId; ready: boolean }[] } => {
  const ready: Question[] = [];
  const slots: { no: number; key: string; section: SectionId; ready: boolean }[] = [];
  let no = 0;
  c.sections.forEach((sec, si) => {
    if (sec.spec.kind === 'items') {
      for (let i = 0; i < sec.spec.count; i++) {
        no++;
        const it = sec.items[i];
        const key = `${sec.spec.id}:${i}`;
        slots.push({ no, key, section: sec.spec.id, ready: !!it });
        if (it) ready.push({ no, key, section: sec.spec.id, sectionIndex: si, skill: it.skill, item: it });
      }
      return;
    }
    passageSizes(sec.spec).forEach((size, pi) => {
      const p = sec.passages[pi];
      for (let g = 0; g < size; g++) {
        no++;
        const key = `${sec.spec.id}:${pi}:${g}`;
        const gap = p?.gaps[g];
        slots.push({ no, key, section: sec.spec.id, ready: !!gap });
        if (p && gap) ready.push({ no, key, section: sec.spec.id, sectionIndex: si, skill: gap.skill, item: gapToItem(p, g), passage: p, gap: g });
      }
    });
  });
  return { ready, slots };
};

export interface GradedQuestion {
  no: number;
  key: string;
  section: SectionId;
  skill: string;
  /** 单句（短文空所在的那句话），空写作 ___ */
  prompt: string;
  user: string;
  answer: string;
  verdict: 'right' | 'accent' | 'wrong';
  why: string;
  itemId: string;
  /** 审题有分歧、两种答案都给分的空 */
  disputed?: boolean;
  /** 留空的题：它不进错题本，题目存在这里，成绩页才能报告问题 */
  item?: Item;
}

export interface ExamResult {
  paper: PaperId;
  /** 期末卷：题库条目 id 和第几套 */
  entryId?: string;
  set?: number;
  /** 从题库页挑短文练的（不算一套完整的模拟，不进往次成绩） */
  bank?: boolean;
  /** 得分（不设分值的卷子 = 答对题数） */
  score: number;
  max: number;
  unit: '分' | '题';
  right: number;
  total: number;
  parts: { id: SectionId; name: string; got: number; max: number }[];
  /** 按考点：答对 / 题数 */
  skills: { id: string; got: number; n: number }[];
  qs: GradedQuestion[];
}

const showAns = (a: string) => (a === '-' ? '（不填）' : a);

/** 交卷判分。没作答的题算错；只差重音不给分（verdict 记 accent，界面单独提示）。 */
export const gradeExam = (c: PaperContent, answers: Record<string, string>): ExamResult => {
  const { ready } = numberQuestions(c);
  const scored = c.sections.every((s) => s.spec.points != null);
  const parts = c.sections.map((s) => ({ id: s.spec.id, name: s.spec.name, got: 0, max: 0 }));
  const bySkill = new Map<string, { got: number; n: number }>();
  const qs: GradedQuestion[] = ready.map((q) => {
    const user = (answers[q.key] || '').trim();
    let verdict: GradedQuestion['verdict'];
    let answer: string;
    let why: string;
    let disputed = false;
    if (q.passage && q.gap != null) {
      const gap: PassageGap = q.passage.gaps[q.gap];
      verdict = user ? checkGap(gap, user, q.passage.format) : 'wrong';
      answer = gap.answer;
      why = gap.why || '';
      disputed = !!(gap.disputed || gap.unsure);
    } else {
      const g = q.item.gaps[0];
      verdict = user ? checkGap(g, user, 'choice') : 'wrong';
      answer = g.answer;
      why = q.item.expl;
    }
    const sec = c.sections[q.sectionIndex].spec;
    const pts = scored ? sec.points || 0 : 1;
    parts[q.sectionIndex].max += pts;
    if (verdict === 'right') parts[q.sectionIndex].got += pts;
    const sk = bySkill.get(q.skill) || { got: 0, n: 0 };
    sk.n++;
    if (verdict === 'right') sk.got++;
    bySkill.set(q.skill, sk);
    const prompt = textParts(q.item)
      .map((p) => (p.type === 'text' ? p.text : p.base ? `___ (${p.base})` : '___'))
      .join('');
    const out: GradedQuestion = { no: q.no, key: q.key, section: q.section, skill: q.skill, prompt, user, answer: showAns(answer), verdict, why, itemId: q.item.id };
    if (disputed) out.disputed = true;
    return out;
  });
  const score = parts.reduce((n, p) => n + p.got, 0);
  const max = parts.reduce((n, p) => n + p.max, 0);
  return {
    paper: c.paper,
    score,
    max,
    unit: scored ? '分' : '题',
    right: qs.filter((q) => q.verdict === 'right').length,
    total: qs.length,
    parts,
    skills: [...bySkill.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => a.got / a.n - b.got / b.n || b.n - a.n),
    qs,
  };
};
