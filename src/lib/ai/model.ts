// AI 语法练习的数据契约（重构后）。
// 三个部分分工实现：
//   skills.ts —— 21 个考点的定义（名称、细项、干扰项来源、出题要点、示范题、真题比例）
//   item.ts   —— 统一题目格式的校验、判分、旧题转换
//   prompt.ts —— 出题 / 审题 / 答疑提示词
//   features/grammar/run.ts —— 出题流水线（流式生成 → 审题 → 题库）
// 这里只放类型和不依赖实现的小工具，改动需要三方同步。
import type { TextSource } from '../read/model';

/** 4 = 专四范围；8 = 专八新增 */
export type Level = 4 | 8;

/** 单选 / 填空 / 改错 / 篇章（一段短文多个空） */
export type Format = 'choice' | 'fill' | 'fix' | 'cloze';
export const FORMATS: Format[] = ['choice', 'fill', 'fix', 'cloze'];
export const FORMAT_LABEL: Record<Format, string> = { choice: '单选', fill: '填空', fix: '改错', cloze: '篇章' };

export type GroupId = 'verb' | 'pron' | 'link' | 'lex';

export interface SkillGroup {
  id: GroupId;
  name: string;
  es: string;
}

/** 一个考点。出题时由程序指定考点（slot），不再让模型自己贴标签。 */
export interface Skill {
  /** 稳定的英文短 id，例如 'past'、'subj-noun'；写进日志和错题本，发布后不能改 */
  id: string;
  name: string;
  /** 西语术语，界面上的小字 */
  es: string;
  group: GroupId;
  level: Level;
  /** 细项：界面展开时显示；出题时轮换覆盖 */
  subs: string[];
  /** 干扰项 / 典型错误的来源：写进提示词，决定选择题的错误选项和改错题的错误 */
  traps: string[];
  /** 该考点的出题要点（中文，写给模型看），只在选中该考点时进入提示词 */
  guide: string;
  /** 该考点适合的题型 */
  formats: Format[];
  /** 考试特训中的出题比例权重（0 = 该级别不考） */
  weight: { 4: number; 8: number };
  /** 1–2 道示范题：模型应输出的原始 JSON 对象（与 RawItem 同结构，不含 slot） */
  examples: RawItem[];
  /** 触发结构（考点指纹的最细一层）：每个细项下的具体结构，附审题用的一句话规则卡 */
  triggers: Trigger[];
  /** 干扰项配方：每题由程序抽一种，写进出题指派 */
  recipes: Recipe[];
  /** “不要这样出”：语式两可、无唯一解的结构（写进出题提示词的红线） */
  avoid: string[];
}

/** 触发结构：例如 “antes de que + 过去时域”。id 在考点内唯一、发布后不改（写进日志做指纹）。 */
export interface Trigger {
  id: string;
  /** 所属细项（必须是 skill.subs 之一） */
  sub: string;
  /** 简短名称，例如 “antes de que + 过去时域” */
  name: string;
  /** 4 = 专四即可出；8 = 只在专八难度出 */
  level: Level;
  /** 审题规则卡：一句话（≤ 60 字）讲清判断依据，不含任何具体题目的答案 */
  rule: string;
}

/** 干扰项配方：三个错误选项（或改错题的那处错误）怎么来 */
export interface Recipe {
  id: string;
  name: string;
  /** 写给模型的具体做法，例如 “同一动词：1 个陈述式简单过去 + 1 个虚拟式现在 + 1 个陈述式过去未完成” */
  desc: string;
  /** 适用题型（choice / fix …） */
  formats: Format[];
  /** 只适用于这些细项（不写 = 该考点所有细项都适用）。例如 “por / para” 配方只配 “por vs para” 细项 */
  subs?: string[];
}

/** 考点指纹：判断两道题“考的是不是同一个东西” */
export const fingerprintOf = (x: { skill: string; trigger?: string }) => `${x.skill}|${x.trigger || '-'}`;

/** 模型输出的一行（宽松结构，经 normalizeItem 校验后才变成 Item） */
export interface RawItem {
  slot?: number;
  sub?: string;
  text: string;
  /** choice / fill / fix：一个元素；cloze：3–5 个 */
  gaps: {
    answer: string;
    alts?: string[];
    options?: string[];
    base?: string;
    wrong?: string;
    why?: string;
  }[];
  hint?: string;
  expl?: string;
  trans?: string;
  /** choice：每个错误选项 → 为什么错（一句中文） */
  distractors?: Record<string, string>;
}

export interface Gap {
  /** 标准答案（介词题“不填”写作 "-"） */
  answer: string;
  /** 其他可接受的写法 */
  alts: string[];
  /** choice：4 个选项（含答案，已打乱） */
  options?: string[];
  /** 动词空：括号里的原形 */
  base?: string;
  /** fix：句子里那段错误的原文（在 text 中逐字出现一次） */
  wrong?: string;
  /** 这一空的解析（cloze 每空一条） */
  why?: string;
}

/** 统一题目格式：一段文字 + 若干空。choice / fill 一个空，cloze 3–5 个空，fix 没有空格而是一处错误。 */
export interface Item {
  /** itemId(format, text) */
  id: string;
  skill: string;
  sub?: string;
  level: Level;
  format: Format;
  /** choice / fill / cloze：每个空写作 ___（cloze 空后保留 "(原形)"）；fix：完整句子，含 gaps[0].wrong */
  text: string;
  gaps: Gap[];
  hint: string;
  expl: string;
  trans: string;
  distractors?: Record<string, string>;
  trigger?: string;
  recipe?: string;
  /** 审题通过；false = 审题请求出错、没审过 */
  verified?: boolean;
  /** 错题变式：原错题的 id（做对销掉原错题，做错记在原错题上） */
  ref?: string;
}

/** 篇章题的一空：比 Gap 多了考点信息（每空单独计分、单独进错题本） */
export interface PassageGap extends Gap {
  skill: string;
  sub?: string;
  trigger?: string;
  recipe?: string;
  /** 对应的空位指派编号（从 1 开始，返修时保持不变） */
  slot?: number;
  /** 返修后审题仍给出的另一种答案：这一空两种答案都给分 */
  disputed?: string;
  /** 返修后审题仍有疑问（没有给出另一种答案）：成绩单上标“审题存疑” */
  unsure?: boolean;
}

/** 一篇短文（模拟考试用）：choice = 每空四选一；fill = 按括号里的原形填空 */
export interface Passage {
  id: string;
  format: 'choice' | 'fill';
  level: Level;
  /** 每个空写作 ___（fill 空后保留 "(原形)"） */
  text: string;
  gaps: PassageGap[];
  /** 审题通过（disputed 的空除外） */
  verified?: boolean;
  /** 真实文章挖空：出处 */
  src?: TextSource;
}

/** 一次出题的计划 */
export type Plan =
  /** 考试特训：单选，按该级别各考点的 weight 分配 */
  | { kind: 'exam'; level: Level; count: number }
  /** 按考点练：选中的考点 × 选中的题型，平均分配 */
  | { kind: 'skills'; level: Level; skills: string[]; formats: Format[]; count: number }
  /** 错题变式：同一考点、同一细项、同一陷阱的新句子 */
  | { kind: 'variants'; level: Level; from: Item[] };

/** 一个出题位：程序决定考点和题型，模型只负责写题 */
export interface Slot {
  skill: string;
  format: Format;
  sub?: string;
  /** variants：参考的原题（模型据此出“同考点同陷阱”的新题，不得复用原句） */
  ref?: Item;
  /** 触发结构 id（skill.triggers） */
  trigger?: string;
  /** 干扰项配方 id（skill.recipes） */
  recipe?: string;
  /** 场景种子，例如 “旅行与交通” */
  scene?: string;
  /** 背景名词种子，例如 “la aduana（海关）”：自然融入语境，不挖空 */
  anchor?: string;
}

/** 出题位分配的历史：最近出过的指纹（新的在前），用于“最近最少考过的优先” */
export interface SlotHistory {
  fingerprints: string[];
}

/** 用户的作答：choice / fill / cloze 每空一个字符串；fix 是 [选中的错误片段, 改正后的写法] */
export type Answer = string[];

/** 设置里的语法练习偏好 */
export interface GrammarPrefs {
  /** 语法练习页上次打开的是模拟考试、专项练习还是期末模拟 */
  mode: 'exam' | 'practice' | 'final';
  /** 期末模拟上次选的那一套（套号） */
  finalSet?: number;
  /** 模拟考试上次选的卷子 */
  paper: 4 | 8;
  /** 专项练习的难度（'ALL' 是旧版的“全部”，按专八处理） */
  scope: 'EEE4' | 'EEE8' | 'ALL';
  skills: string[];
  formats: Format[];
  count: number;
  examCount: { 4: number; 8: number };
  /** 出题后审题（另起一次请求盲做一遍，答案对不上或有歧义就作废重出） */
  verify: boolean;
  /** 审题模型：空 = 和出题用同一个模型 */
  verifyModel: string;
  /** 实验：出题前先列 3 个情节、去掉最常见的再写（单题出题有效） */
  brainstorm: boolean;
  /** 模拟考试的短文：AI 原创，或从阅读语料库取真实文章挖空 */
  passageSource: 'ai' | 'corpus';
  /** 出题方式（AI / 题库 / 混合）和从题库挑的范围；模拟考试和专项练习共用 */
  src?: { mode: 'ai' | 'bank' | 'mix'; scope: 'new' | 'wrong' | 'all' };
}

export const DEFAULT_GRAMMAR_PREFS: GrammarPrefs = {
  mode: 'exam',
  paper: 4,
  scope: 'EEE4',
  skills: ['past', 'subj-noun', 'obj-pron', 'prep'] as string[],
  formats: ['choice', 'fill'],
  count: 15,
  examCount: { 4: 20, 8: 20 },
  verify: true,
  verifyModel: '',
  brainstorm: false,
  passageSource: 'ai',
};

export const MAX_ITEMS = 30;

/** 23 个考点的 id（顺序 = 界面顺序）。skills.ts 必须逐一实现，id 不得更改。 */
export const SKILL_IDS = [
  // 动词
  'past', // 过去时辨析
  'fut-cond', // 将来时与条件式
  'subj-noun', // 虚拟式 · 名词性从句
  'subj-adv', // 虚拟式 · 状语从句
  'subj-rel', // 虚拟式 · 关系从句
  'si', // 条件句与时态呼应
  'imper', // 命令式
  'nonfinite', // 非谓语与动词短语
  'ser-estar', // ser / estar / haber
  'se', // 被动、无人称与 se
  // 代词与名词短语
  'obj-pron', // 宾格与与格代词
  'pronominal', // 代词式动词与特殊与格
  'article', // 冠词
  'agreement', // 性数一致与形容词（含 gustar 类动词的主谓一致）
  'comparison', // 比较与数量词（专四）
  // 介词、连接与从句
  'prep', // 介词
  'regimen', // 动词支配介词
  'relative', // 关系词
  'connector', // 连接词与语篇
  'reported', // 转述与时态呼应
  'formal-syntax', // 分裂句与绝对分句（专八）
  // 词汇
  'synonym', // 近义词辨析
  'polysemy', // 熟词生义与习语
] as const;
export type SkillId = (typeof SKILL_IDS)[number];

/** 旧版考点名 → 新考点（迁移旧错题本、旧日志统计用） */
export const LEGACY_TOPIC_TO_SKILL: Record<string, SkillId> = {
  介词冠词填空: 'prep',
  时态辨析: 'past',
  'ser/estar': 'ser-estar',
  代词使用: 'obj-pron',
  关系从句: 'relative',
  固定搭配: 'regimen',
  熟词生义: 'polysemy',
  近义词辨析: 'synonym',
  动词语境变位: 'past',
};

/** 判分结果 */
export interface ItemCheck {
  verdict: 'right' | 'accent' | 'wrong';
  /** 每空（fix 只有一项）：是否正确、是否只差重音、用户写的、标准答案 */
  gaps: { isCorrect: boolean; isFuzzy: boolean; user: string; answer: string }[];
}

/** 一组 AI 练习的运行状态（run.ts 实现，界面只读） */
export interface GrammarRun {
  id: string;
  title: string;
  subtitle: string;
  plan: Plan | null;
  /** 计划题数（生成不足时会下调为实际数） */
  total: number;
  /** 已通过校验（开启审题时：已通过审题）的题，按出题顺序 */
  items: Item[];
  /** 已生成、正在审题的题数 */
  pending: number;
  status: 'generating' | 'done' | 'partial' | 'error';
  error: string;
  /** 进度提示，如“有 2 题没通过审题，正在补题…” */
  note: string;
  fromMistakes: boolean;
  compareKey: string;
  /** 本组作废的题数，按原因：校验不合格 / 疑似抄袭 / 选项长度泄露 / 审题答案不一致 / 有歧义 / 选项形式泄露 / 不地道 / 审题结果无法解析 */
  rejected: Partial<Record<RejectCode, number>>;
  /** 这组是否开着“先构思再出题”实验 */
  brainstorm?: boolean;
}

export type RejectCode = 'invalid' | 'clone' | 'length' | 'twoRight' | 'mismatch' | 'ambiguous' | 'leak' | 'unnatural' | 'unparsable' | 'altered';
export const REJECT_LABEL: Record<RejectCode, string> = {
  invalid: '格式不合格',
  clone: '与旧题雷同',
  length: '选项形式泄露答案',
  twoRight: '两个选项都对',
  mismatch: '复核答案不一致',
  ambiguous: '有歧义',
  leak: '选项泄露答案',
  unnatural: '句子不地道',
  unparsable: '复核结果无法解析',
  altered: '改动了原文',
};

/** 审题结果 */
export interface VerifyResult {
  pass: boolean;
  code?: RejectCode;
  reason: string;
}

/*
 * 各模块导出（签名约定）：
 *
 * skills.ts
 *   export const GROUPS: SkillGroup[]
 *   export const SKILLS: Skill[]                     // 与 SKILL_IDS 一一对应、同顺序
 *   export const skillById: (id: string) => Skill | undefined
 *   export const skillName: (id: string) => string   // 未知 id 原样返回
 *   export const planSlots: (plan: Plan, history?: SlotHistory) => Slot[]   // 见 docs/grammar-v2.md「指纹调度」：每个 slot 带 trigger / recipe / scene / anchor   // exam 按 weight 分配；skills 按考点 × 题型轮流平均分配（跳过考点不支持的题型）；variants 每道原题一个 slot（ref = 原题）
 *
 * item.ts
 *   export const itemId: (format: Format, text: string) => string
 *   export const normalizeItem: (raw: unknown, slot: Slot, level: Level, minOptions?: number) => Item | null   // 校验结构；choice 去重并打乱 4 个选项；fix 校验 wrong 在 text 中出现
 *   export const checkItem: (item: Item, answer: Answer) => ItemCheck                    // 西语答案按重音宽松比较：只差重音 → accent
 *   export const legacyToItem: (q: unknown) => Item | null                               // 旧版 AiQuestion（choice / fill / verb_context）→ Item
 *
 * prompt.ts
 *   export const GEN_SYSTEM: string
 *   export const buildGenPrompt: (slots: Slot[], level: Level, avoid: string[]) => string   // 只包含这些 slot 涉及考点的 guide / traps / 示范；要求每行一个 JSON，带 "slot" 字段
 *   export const VERIFY_SYSTEM: string
 *   export const buildVerifyPrompt: (item: Item) => string                                   // 不给答案，让模型盲做并判断是否有歧义
 *   export const parseVerify: (text: string, item: Item) => VerifyResult   // 单轮审题：盲做 + 反方辩护 + 形式泄露 + 地道性
 *   export const buildVerifyPrompt 附该题触发结构的规则卡（不给答案）
 *   export const buildCoachPrompt: (item: Item, answer: Answer, question: string) => string
 *
 * features/grammar/run.ts
 *   export const startGrammarRun: (plan: Plan, settings: AiSettings, opts: { verify: boolean; title: string; subtitle: string }) => GrammarRun
 *   export const startReplay: (items: Item[]) => GrammarRun          // 错题原题重练，不调用 AI
 *   export const useGrammarRun: () => GrammarRun | null
 *   export const getGrammarRun: () => GrammarRun | null
 *   export const cancelGrammarRun: () => void
 *   export const clearGrammarRun: () => void
 *
 * lib/db/store.ts（AiMistake 改为 { id, skill, item: Item, count, lastWrong, lastInput? }）
 *   store.recordAi(item: Item, v: Verdict, input: string, fromMistakeBook: boolean)   // 日志 g = item.skill
 *   store.overrideAi(item: Item)
 *   store.aiMistakes: Map<string, AiMistake>
 *   bank.pickGrammar(...) / bank.addGrammar(...)   // 题库（lib/bank）：出过的题都在这里
 *
 * lib/db/stats.ts
 *   export const skillAccuracy: (store) => Record<string, number | null>   // 按 skill id；旧日志的中文考点名经 LEGACY_TOPIC_TO_SKILL 映射
 */
