import type { ListenQResult, ListenResult } from '../listen/grade';
import type { ReadQResult, ReadResult } from '../read/grade';
import type { ListenLevel, Segment, Speaker, TaskKind } from '../listen/model';
import type { ReadKind, ReadPaper, ReadText } from '../read/model';
import type { LibraryV2 } from '../spanish/libraryV2';
import type { TransDirPref, TransGrade, TransLevel, TransResult, TransSentence } from '../translate/model';
import type { SrsState } from '../srs/fsrs';
import type { AiQuestion, QType, TopicConfig } from '../ai/questions';
import type { GrammarPrefs, Item, RejectCode } from '../ai/model';
import type { SourcePref } from '../bank/model';
import type { FinalResult } from '../final/grade';
import type { FinalMode, FinalPart } from '../final/model';
import type { ExamResult } from '../ai/exam';
import type { TenseId } from '../spanish/verbs';
import type { PosCategory } from '../spanish/vocab';

export type ThemePref = 'system' | 'light' | 'dark';
export type AiProtocol = 'openai' | 'anthropic';

export interface AiSettings {
  baseUrl: string;
  protocol: AiProtocol;
  model: string;
  /** 只有 rememberKey 为真时才写进 IndexedDB；否则只放在 sessionStorage。 */
  apiKey: string;
  rememberKey: boolean;
  /** Anthropic 协议的认证头：官方用 x-api-key，部分中转站要求 Authorization: Bearer。 */
  authHeader: 'x-api-key' | 'bearer';
}

/** 听力语音合成（Gemini TTS，走 Google 原生接口，和出题用的中转站分开） */
export interface TtsSettings {
  /** Google AI Studio 的 API Key；只有 rememberKey 为真时才写进 IndexedDB */
  apiKey: string;
  model: string;
  /** 留空 = https://generativelanguage.googleapis.com */
  baseUrl: string;
  rememberKey: boolean;
  /** ai = 用出题的中转站（地址和 Key 取 AI 接口的）；own = 单独填 */
  via?: 'ai' | 'own';
  /** 接口格式；auto = 自动识别 */
  format?: 'auto' | 'gemini' | 'openai-chat' | 'openai-speech';
  /** 自动识别出的格式（换接口后清空） */
  detected?: 'gemini' | 'openai-chat' | 'openai-speech' | '';
  /** 非 Gemini 接口（如 Fish Audio）的声线 ID，逗号隔开；按性别顶替 Gemini 预置声线 */
  voiceIds?: { m: string; f: string };
}

/** DELE 听力的选卷偏好 */
export interface ListenPrefs {
  level: 'A2' | 'B1';
  mode: 'exam' | 'practice';
  /** 只对 B1 有效：es = 只用西班牙，mix = 西班牙 + 拉美混合 */
  accent: 'es' | 'mix';
  /** 整套 / 只练勾选的部分 */
  scope?: 'all' | 'pick';
  /** 每个级别勾选的部分 id */
  pick?: Record<string, string[]>;
  /** 出题方式（AI / 题库 / 混合）和从题库挑的范围 */
  src?: SourcePref;
  /** 听力页显示哪一套：DELE / 期末模拟 */
  view?: 'dele' | 'final';
  /** 期末模拟听力：选的套、方式、整套 / 选部分 */
  final?: { set?: number; mode?: FinalMode; scope?: 'all' | 'pick'; pick?: FinalPart[] };
}

/** 翻译的偏好 */
export interface TransPrefs {
  dir: TransDirPref;
  level: TransLevel;
  topics: string[];
  count: number;
  src?: SourcePref;
  /** 翻译页的分页：专四 / 专八，或课内 */
  tab?: 'exam' | 'course';
  course?: CoursePrefs;
}

/** 课内翻译的选择 */
export interface CoursePrefs {
  /** 选了哪几本课本 */
  books: string[];
  /** 多选课本（和单词默写的词库一样：单选 / 多选） */
  multi: boolean;
  /** 每本课本的课次范围 [起, 止] */
  ranges: Record<string, [number, number]>;
  scope: 'todo' | 'wrong' | 'all';
  order: 'book' | 'shuffle';
  grade: 'ai' | 'self';
  /** 0 = 全部 */
  count: number;
}

/** 阅读的选卷偏好 */

export interface ReadPrefs {
  paper: 'A2' | 'B1' | 'EEE4' | 'EEE8';
  mode: 'exam' | 'practice';
  scope?: 'all' | 'pick';
  /** 每张卷勾选的部分 id */
  pick?: Record<string, string[]>;
  src?: SourcePref;
}

/** 语法练习偏好（新版，定义在 ai/model.ts） */
export type { GrammarPrefs };

/** 旧版语法练习偏好：只用于迁移已保存的设置 */
export type GrammarPreset = 'EEE4' | 'EEE8' | 'weak' | 'custom' | 'verbDrill';
export interface LegacyGrammarPrefs {
  preset?: GrammarPreset;
  topicConfigs?: Record<string, TopicConfig>;
  difficulty?: string;
  examType?: QType;
  examCount?: number;
  verbDrillCount?: number;
  verbDrillDifficulty?: string;
}

export type VocabDirection = 'cn_to_es' | 'es_to_cn' | 'mixed';
/** 默写：写出答案；选择：四选一 */
export type VocabMode = 'type' | 'choice';

export interface VocabPrefs {
  scope: 'lessons' | 'mistakes' | 'review';
  lessonFrom: number;
  lessonTo: number;
  direction: VocabDirection;
  mode: VocabMode;
  count: number | 'all';
  pos: Record<PosCategory, boolean>;
  weighted: boolean;
  /** 旧版的“加练词库”，读到时转成多选 */
  extraLibraryId: string;
  /** 多选词库 */
  multiLib: boolean;
  /** 多选时选中的词库 */
  libIds: string[];
  /** 每本词库各自的课次范围 */
  ranges: Record<string, [number, number]>;
}

export interface VerbPrefs {
  scope: 'mixed' | 'irregular' | 'mistakes';
  tenses: Record<TenseId, boolean>;
  count: number | 'all';
  weighted: boolean;
  libraryIds: string[];
  /** 变位页停在哪个分页：特训 / 时间轴 */
  view?: 'drill' | 'axis';
  axis?: AxisPrefs;
}

export interface AxisPrefs {
  verb?: string;
  p?: number;
  base?: 'now' | 'past';
  stop?: string;
  count?: number;
  mood?: 'mix' | 'sub';
  /** 只练轴上选中的位置 */
  only?: boolean;
}

/** 选择题何时给出对错：点选项就判 / 确认后判 / 整组做完再看 */
export type ChoiceJudge = 'pick' | 'confirm' | 'end';

export interface Settings {
  theme: ThemePref;
  sound: boolean;
  autoSpeak: boolean;
  /** 朗读声音的 voiceURI，空 = 自动挑 */
  voice: string;
  accentDoubleTap: boolean;
  choiceJudge: ChoiceJudge;
  currentLibraryId: string;
  newPerDay: number;
  ai: AiSettings;
  tts: TtsSettings;
  listen: ListenPrefs;
  read: ReadPrefs;
  translate: TransPrefs;
  grammar: GrammarPrefs;
  vocab: VocabPrefs;
  verb: VerbPrefs;
}

export interface Library {
  id: string;
  name: string;
  createdAt: number;
  builtin?: boolean;
  /** 词库内容（v2 格式） */
  data: LibraryV2;
  /** 旧格式的文本：只在旧备份 / 旧数据里出现，读进来时转成 data */
  vocab?: string;
  verb?: string;
  /** 从旧格式转来的词库：旧编号（L01-R0005-S01）→ 新 id，旧备份里的学习记录靠它对上 */
  legacyIds?: Record<string, string>;
}

export interface VocabCardMeta {
  es: string;
  cn: string;
  type: string;
  lesson: number;
  entryId: string;
}

export interface VerbCardMeta {
  verb: string;
  typeId: TenseId;
  pIndex: number;
}

export interface Card {
  id: string;
  kind: 'vocab' | 'verb';
  libId: string;
  srs: SrsState;
  /** 错题本计数：答错 +1，答对 −1，归零即移出错题本（与旧版一致）。 */
  wrong: number;
  lastWrong: number;
  lastInput?: string;
  /** 最近几次写错 / 选错的内容（新的在后），选择题拿来当干扰项 */
  confused?: string[];
  /** 点过“算我对”的写法：以后这样写直接算对 */
  ok?: string[];
  meta: VocabCardMeta | VerbCardMeta;
}

/** 语法错题（新版：统一题目格式）。收藏的题也放这里：count = 0 表示只是收藏、没答错过 */
export interface AiMistake {
  id: string;
  skill: string;
  item: Item;
  count: number;
  lastWrong: number;
  lastInput?: string;
  starred?: boolean;
  /** 最近一次重练 */
  last?: { t: number; right: boolean };
}

/** 错题本里的阅读 / 听力 / 翻译题（答错自动加入，或手动收藏）。wrong = 0 表示只是收藏 */
interface SavedBase {
  id: string;
  wrong: number;
  starred?: boolean;
  /** 加入 / 最近答错的时间（排序用） */
  t: number;
  last?: { t: number; right: boolean; score?: number };
}
export interface SavedRead extends SavedBase {
  kind: 'read';
  paper: ReadPaper;
  task: { id: string; no: string; name: string; kind: ReadKind };
  q: ReadQResult;
  /** 这一部分的全部文章（重练时左边显示） */
  texts: ReadText[];
}
export interface SavedListen extends SavedBase {
  kind: 'listen';
  level: ListenLevel;
  task: { id: string; no: string; name: string; kind: TaskKind };
  q: ListenQResult;
  segment: Segment;
  pair?: [Speaker, Speaker];
  /** 音频在 xiyu-listen/audio 里的位置 */
  runId: string;
}
export interface SavedTrans extends SavedBase {
  kind: 'trans';
  s: TransSentence;
  answer: string;
  grade: TransGrade | null;
}
export type SavedItem = SavedRead | SavedListen | SavedTrans;

/** 旧版语法错题（旧版 localStorage 迁移、旧备份导入时出现，读入后转换成 AiMistake） */
export interface LegacyAiMistake {
  id: string;
  topic: string;
  q: AiQuestion;
  count: number;
  lastWrong: number;
  lastInput?: string;
}

/** 本地题库：审过但还没做的题 */
export interface BankEntry {
  id: string;
  item: Item;
  t: number;
}

/** “这题有问题”的标记：题目不再出现；指纹留着，回头调整对应考点的出题要点 */
export interface AiFlag {
  id: string;
  t: number;
  skill: string;
  fp: string;
  trigger?: string;
  recipe?: string;
  reason?: string;
  text: string;
}

export type Verdict = 'right' | 'accent' | 'wrong' | 'override';

export interface LogEntry {
  t: number;
  k: 'vocab' | 'verb' | 'ai';
  /** 卡片 id 或 AI 题 id */
  id: string;
  v: Verdict;
  /** 统计分组：词性 / 时态 / 考点 */
  g: string;
  lib?: string;
  lesson?: number;
  /** 新词首次出现 */
  isNew?: boolean;
  /** 改判记录：替换同一 id 的上一条 */
  fix?: boolean;
  /** AI 题的考点指纹（skill|trigger），出题调度按它挑“最近最少考过的” */
  fp?: string;
}

export interface SessionItem {
  prompt: string;
  answer: string;
  user: string;
  verdict: Verdict;
  tag: string;
  note?: string;
  /** 是哪一题：单词 / 变位的卡片 id，语法题的题目 id。成绩页“重练”用 */
  ref?: string;
}

export interface Session {
  id: string;
  t: number;
  kind: 'vocab' | 'verb' | 'ai' | 'listen' | 'read' | 'translate' | 'final';
  title: string;
  subtitle: string;
  total: number;
  right: number;
  accent: number;
  durationMs: number;
  bestStreak: number;
  items: SessionItem[];
  /** 同类上一组对比用的键，如 "vocab:default:L1-1" */
  compareKey: string;
  /** 语法：原来要出几题（没出够时比 total 多），“再来一组”用 */
  asked?: number;
  /** AI 练习：本组出题时作废的题数，按原因 */
  rejected?: Partial<Record<RejectCode, number>>;
  /** 模拟考试：分部分、分考点的成绩和每道题 */
  exam?: ExamResult;
  /** AI 出题时是否开着“先构思再出题”实验（对比用） */
  brainstorm?: boolean;
  /** 选择题做完才给对错：错题列表里要带解析 */
  late?: boolean;
  /** DELE 听力：分任务成绩、每道题和录音稿 */
  listen?: ListenResult;
  /** 阅读理解：分任务成绩、每道题和文章 */
  read?: ReadResult;
  /** 句子翻译：每句原文、作答和批改 */
  translate?: TransResult;
  /** 期末模拟听力：各部分作答、判分和听写对比 */
  final?: FinalResult;
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends (infer U)[] ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K] };
