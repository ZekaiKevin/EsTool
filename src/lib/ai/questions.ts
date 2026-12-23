// AI 语法题：考点定义、题目校验与判分、出题提示词。
// 校验 / 判分逻辑从旧版原样迁移；提示词把输出格式从“一个 JSON 数组”改成“每行一个 JSON 对象”，
// 这样流式返回时每生成完一题就能立刻显示，不用等整批结束。
import { normalizeAnswer, checkStrictMatch, shuffle, type CheckResult } from '../spanish/text';

export const PREP_ARTICLE_TOPIC = '介词冠词填空';
export const VERB_CONTEXT_TOPIC = '动词语境变位';

export interface TopicDef {
  id: string;
  desc: string;
  group: 'verbs' | 'pronouns' | 'prepositions' | 'vocab';
}

export const TOPICS: TopicDef[] = [
  { id: '介词冠词填空', desc: '填介词，必要时填 al / del，不填写 -', group: 'prepositions' },
  { id: '时态辨析', desc: '简过 vs 过未完、虚拟式触发', group: 'verbs' },
  { id: 'ser/estar', desc: '永久属性 vs 临时状态、被动语态', group: 'verbs' },
  { id: '代词使用', desc: '宾格 / 与格 / 利益与格、代词位置', group: 'pronouns' },
  { id: '关系从句', desc: 'que / quien / el cual / donde / cuyo', group: 'pronouns' },
  { id: '固定搭配', desc: 'pensar en, soñar con, contar con', group: 'prepositions' },
  { id: '熟词生义', desc: '常见词的不常见含义', group: 'vocab' },
  { id: '近义词辨析', desc: 'saber / conocer, mirar / ver', group: 'vocab' },
  { id: '动词语境变位', desc: '一段短文 3–5 个空，时态与非谓语综合', group: 'verbs' },
];

export const DEFAULT_AI_TOPIC = '时态辨析';

const AI_TOPIC_ALIASES: Record<string, string> = {
  介词辨析: PREP_ARTICLE_TOPIC,
  冠词: PREP_ARTICLE_TOPIC,
  前置词: PREP_ARTICLE_TOPIC,
  前置词搭配: PREP_ARTICLE_TOPIC,
  介词: PREP_ARTICLE_TOPIC,
  冠词使用: PREP_ARTICLE_TOPIC,
  缩合冠词: PREP_ARTICLE_TOPIC,
  熟词生意: '熟词生义',
};

export type QType = 'mixed' | 'choice' | 'fill';

export interface TopicConfig {
  enabled: boolean;
  count: number;
  type: QType;
}

export const DEFAULT_TOPIC_CONFIG: Record<string, TopicConfig> = {
  介词冠词填空: { enabled: true, count: 3, type: 'fill' },
  时态辨析: { enabled: true, count: 3, type: 'mixed' },
  'ser/estar': { enabled: true, count: 2, type: 'mixed' },
  代词使用: { enabled: true, count: 2, type: 'mixed' },
  关系从句: { enabled: false, count: 2, type: 'choice' },
  固定搭配: { enabled: false, count: 2, type: 'choice' },
  熟词生义: { enabled: false, count: 2, type: 'mixed' },
  近义词辨析: { enabled: false, count: 2, type: 'choice' },
  动词语境变位: { enabled: false, count: 2, type: 'fill' },
};

export const MAX_TOTAL = 30;
export const MAX_PER_TOPIC = 15;

export interface ExamLevel {
  id: 'EEE4' | 'EEE8';
  name: string;
  desc: string;
  topics: string[];
  promptDetail: string;
}

export const EXAM_LEVELS: ExamLevel[] = [
  {
    id: 'EEE4',
    name: '专四 EEE4',
    desc: '《现代西语》1–3 册范围，基础语法均衡',
    topics: ['介词冠词填空', '时态辨析', '代词使用', 'ser/estar', '近义词辨析', '固定搭配'],
    promptDetail: `【EEE4 考点覆盖（均衡分布，约对标真题难度）】
1. 介词冠词填空：在横线中填合适介词，必要时填冠词缩合形式 al/del；若不填用 - 表示。重点是 a / en / de / por / para / con / sin / hasta / hacia / sobre / entre / desde，以及动词+前置词的固定搭配（如 acordarse de, casarse con, depender de）
2. 零填空判断：某些表达不需要介词或缩合冠词时，答案必须为 -；不要单独考 el/la/los/las 纯冠词填空
3. 动词时态变位：陈述式现在时 / 简单过去时 / 过去未完成时 / 简单将来时 / 现在完成时；命令式（含否定命令的虚拟式形式）；虚拟式现在时（在 querer que / espero que / cuando + 将来 等触发后）
4. 代词使用：宾格/普通与格/利益与格/感情与格/自复代词的位置；与格 le/les 接宾格 lo/la/los/las 时变 se；辨析 se lo、se me、me lo、No te me vayas 等结构
5. 阴阳性、单复数一致（包括以 -ma 结尾的阳性名词、形容词的性数变化）
6. 形容词位置（bueno/grande 前置变形）
7. 词汇辨析：近义动词（saber/conocer, ser/estar, ir/venir, llevar/traer, oir/escuchar, ver/mirar 等）

【难度定位】
- 词汇与语法不超出《现代西班牙语》1-3 册范围
- 干扰项应当反映学生常见错误（如阴阳性混淆、时态混淆、相似前置词混淆）`,
  },
  {
    id: 'EEE8',
    name: '专八 EEE8',
    desc: '对标 DELE B2–C1，虚拟式与时态占三成',
    topics: ['时态辨析', '代词使用', '关系从句', '介词冠词填空', '近义词辨析', 'ser/estar', '固定搭配'],
    promptDetail: `【EEE8 考点覆盖（均衡分布，对标真题难度）】
1. 时态/语式辨析（重点！至少占 25%）：
   - 虚拟式 vs 陈述式：在 querer que / dudar que / es posible que / cuando + 未来动作 / aunque + 已确认 vs 假设 / antes de que / para que / con tal de que 等触发场景
   - 简单过去时 vs 过去未完成时：叙事推进 vs 背景描述/习惯
   - 现在完成时 vs 简单过去时：与今天/这周/已经 hace ... que 等时间标记的搭配
   - 条件式：礼貌请求、过去将来、与 si 从句的配合
   - 虚拟式过去时（imperfecto de subjuntivo）：si + 虚拟过去时 (estuviera, fuera) + 条件式
2. 自复/代词式动词与代词系统：me arrepiento de / se queja de / se trata de / se atreve a / acordarse de；宾格、普通与格、利益与格/感情与格、受影响者与格的区分
3. 定语从句 (oraciones de relativo)：que / quien / el que / el cual / cuyo / donde 的选择；有/无介词前置时的不同选择
4. 前置词搭配：动词+介词（consistir en, depender de, soñar con, pensar en, casarse con, contar con）；介词+不定式 vs 介词+que+虚拟式
5. 形容词与副词辨析：bien/bueno, mal/malo, mucho/muy, demasiado, tan/tanto, así pues / sin embargo / por lo tanto
6. 过去分词与变位：不规则过去分词（roto, escrito, dicho, visto, vuelto, puesto, abierto, hecho, muerto）；ser + 过去分词 = 被动；estar + 过去分词 = 状态
7. 介词冠词填空高级用法：介词支配、前置词短语、al/del 缩合、零介词/零填空判断；不要单独考纯冠词变形
8. 高级结构：como si + 虚拟过去时；ojalá + 虚拟时态；ni siquiera, no sólo... sino también

【难度定位】
- 对标 DELE B2-C1 真题
- 题目语境真实、地道，避免教科书化
- 干扰项必须具迷惑性（看似合理但语法上不对）
- 至少 30% 题目涉及虚拟式 / 时态辨析`,
  },
];

// ---------------------------------------------------------------------------
// 题目结构与校验（原样迁移）
// ---------------------------------------------------------------------------

export interface Blank {
  index: number;
  infinitive: string;
  answer: string;
  hint: string;
  expl: string;
}

export interface AiQuestion {
  type: 'choice' | 'fill' | 'verb_context';
  topic: string;
  text: string;
  options?: string[];
  answer?: string;
  blanks?: Blank[];
  hint: string;
  expl: string;
  trans: string;
}

export const normalizeAiField = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim();
export const normalizeAiQuestionText = (value: unknown): string => normalizeAiField(value).replace(/\s*_{2,}\s*/g, ' ___ ');
const countAiBlanks = (text: string): number => (String(text || '').match(/_{2,}/g) || []).length;

export const normalizeAiTopic = (topic: unknown, fallback = DEFAULT_AI_TOPIC): string => {
  const raw = normalizeAiField(topic);
  const alias = AI_TOPIC_ALIASES[raw];
  if (alias) return alias;
  const exact = TOPICS.find((t) => t.id === raw);
  if (exact) return exact.id;
  const fuzzy = TOPICS.find((t) => raw.includes(t.id) || t.id.includes(raw));
  if (fuzzy) return fuzzy.id;
  const legacyAlias = Object.entries(AI_TOPIC_ALIASES)
    .filter(([k]) => k.length > 2)
    .find(([k]) => raw.includes(k))?.[1];
  return legacyAlias || fallback;
};

export const splitAiAnswerVariants = (answer: unknown): string[] =>
  normalizeAiField(answer)
    .split(/\s*(?:\/|；|;|\|)\s*/)
    .map((v) => v.trim())
    .filter(Boolean);

const normalizeAiNoFillAnswer = (value: unknown): string => {
  const raw = normalizeAiField(value).toLowerCase();
  return ['-', '—', '－', '不填', '无', '不用填', '无需填写', '空', 'ø', '∅'].includes(raw) ? '-' : normalizeAiField(value);
};

const sameAiAnswer = (a: unknown, b: unknown): boolean => {
  const na = normalizeAiNoFillAnswer(a);
  const nb = normalizeAiNoFillAnswer(b);
  return (na === '-' && nb === '-') || checkStrictMatch(na, nb).isCorrect;
};

export const checkAiAnswer = (user: unknown, answer: unknown): CheckResult => {
  const variants = splitAiAnswerVariants(answer);
  if (variants.length === 0) return { isCorrect: false };
  return variants.reduce<CheckResult>(
    (best, variant) => {
      if (best.isCorrect) return best;
      const nu = normalizeAiNoFillAnswer(user);
      const nv = normalizeAiNoFillAnswer(variant);
      if (nu === '-' && nv === '-') return { isCorrect: true, isFuzzy: false };
      return checkStrictMatch(nu, nv);
    },
    { isCorrect: false },
  );
};

export interface BlankCheck extends CheckResult {
  user: string;
  answer: string;
  blank: Blank;
}

export const checkAiBlankAnswers = (users: string[], blanks: Blank[]) => {
  const details: BlankCheck[] = (blanks || []).map((blank, idx) => {
    const user = normalizeAiField(users?.[idx] || '');
    return { ...checkAiAnswer(user, blank.answer), user, answer: blank.answer, blank };
  });
  return { isCorrect: details.length > 0 && details.every((d) => d.isCorrect), details };
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const normalizeAiQuestion = (q: any, fallbackTopic: string): AiQuestion | null => {
  if (!q || !q.text) return null;
  if (String(q.type || '').toLowerCase() === 'verb_context') {
    const text = normalizeAiQuestionText(q.text);
    const blankCount = countAiBlanks(text);
    if (blankCount < 3 || blankCount > 5 || !Array.isArray(q.blanks) || q.blanks.length !== blankCount) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const blanks = q.blanks.map((blank: any, idx: number): Blank | null => {
      const answer = normalizeAiField(blank?.answer);
      if (!answer || splitAiAnswerVariants(answer).length === 0) return null;
      return {
        index: idx + 1,
        infinitive: normalizeAiField(blank?.infinitive),
        answer,
        hint: normalizeAiField(blank?.hint),
        expl: normalizeAiField(blank?.expl),
      };
    });
    if (blanks.some((blank: Blank | null) => !blank)) return null;
    return {
      type: 'verb_context',
      topic: VERB_CONTEXT_TOPIC,
      text,
      blanks,
      hint: normalizeAiField(q.hint),
      expl: normalizeAiField(q.expl),
      trans: normalizeAiField(q.trans),
    };
  }
  if (q.answer == null) return null;
  let type: 'choice' | 'fill' = String(q.type || '').toLowerCase() === 'choice' ? 'choice' : 'fill';
  const text = normalizeAiQuestionText(q.text);
  if (countAiBlanks(text) !== 1) return null;
  const answer = normalizeAiField(q.answer);
  const variants = splitAiAnswerVariants(answer);
  if (!answer || variants.length === 0) return null;
  let options: string[] | undefined = Array.isArray(q.options) ? q.options.map(normalizeAiField).filter(Boolean) : [];
  if (type === 'choice') {
    const canonicalAnswer = options!.find((opt) => variants.some((v) => sameAiAnswer(opt, v))) || variants[0];
    const unique: string[] = [];
    [canonicalAnswer, ...options!].forEach((opt) => {
      if (!unique.some((x) => sameAiAnswer(x, opt))) unique.push(opt);
    });
    options = unique.slice(0, 4);
    if (options.length !== 4) {
      type = 'fill';
      options = undefined;
    } else {
      return {
        type,
        topic: normalizeAiTopic(q.topic, fallbackTopic),
        text,
        options: shuffle([...options]),
        answer: canonicalAnswer,
        hint: normalizeAiField(q.hint),
        expl: normalizeAiField(q.expl),
        trans: normalizeAiField(q.trans),
      };
    }
  }
  return {
    type,
    topic: normalizeAiTopic(q.topic, fallbackTopic),
    text,
    answer,
    hint: normalizeAiField(q.hint),
    expl: normalizeAiField(q.expl),
    trans: normalizeAiField(q.trans),
  };
};

export const aiQuestionId = (q: Pick<AiQuestion, 'type' | 'text'>): string =>
  `${q?.type || 'fill'}::${normalizeAiQuestionText(q?.text || '')}`;

export const aiMistakeTopic = (q: Pick<AiQuestion, 'type' | 'topic'>): string =>
  q?.type === 'verb_context' ? VERB_CONTEXT_TOPIC : normalizeAiTopic(q?.topic, DEFAULT_AI_TOPIC);

// ---------------------------------------------------------------------------
// 流式解析：每行一个 JSON 对象（兼容模型仍输出数组 / 代码块的情况）
// ---------------------------------------------------------------------------

/**
 * 增量解析器：喂入模型输出的文本片段，吐出已完整的 JSON 对象。
 * 用括号深度扫描而不是按换行切，所以模型把一个对象写成多行、或输出成数组也能解析。
 * lineKey：一行一个对象时每行的第一个键。某行少了括号或引号，看到下一行开头就重新对齐，只丢坏的那行。
 * 正文里的 <think>…</think> 整段跳过，思考中的草稿不算数。
 */
export class JsonObjectStream {
  private buf = '';
  private pos = 0;
  private depth = 0;
  private inString = false;
  private escape = false;
  private start = -1;
  private thinking = false;

  constructor(private lineKey = '') {}

  private reset() {
    this.depth = 0;
    this.inString = this.escape = false;
    this.start = -1;
  }

  push(chunk: string): unknown[] {
    this.buf += chunk;
    const out: unknown[] = [];
    for (; this.pos < this.buf.length; this.pos++) {
      if (this.thinking) {
        const end = this.buf.indexOf('</think>', this.pos);
        this.pos = end < 0 ? Math.max(this.pos, this.buf.length - 7) : end + 7;
        if (end < 0) break;
        this.thinking = false;
        continue;
      }
      const ch = this.buf[this.pos];
      if (ch === '<' && this.depth === 0) {
        const tag = this.buf.slice(this.pos, this.pos + 7);
        if (tag === '<think>') this.thinking = true;
        else if ('<think>'.startsWith(tag)) break; // 标签还没收全
        continue;
      }
      if (ch === '\n' && this.depth > 0 && this.lineKey) {
        const head = `{"${this.lineKey}"`;
        const next = this.buf.slice(this.pos + 1, this.pos + 41).trimStart().replace(/^\{\s+/, '{');
        if (next.startsWith(head)) {
          this.reset();
          continue;
        }
        if (head.startsWith(next)) break; // 下一行的开头还没收全
      }
      if (this.inString) {
        if (this.escape) this.escape = false;
        else if (ch === '\\') this.escape = true;
        else if (ch === '"') this.inString = false;
        continue;
      }
      if (ch === '"') {
        if (this.depth > 0) this.inString = true;
        continue;
      }
      if (ch === '{') {
        if (this.depth === 0) this.start = this.pos;
        this.depth++;
      } else if (ch === '}') {
        if (this.depth === 0) continue;
        this.depth--;
        if (this.depth === 0 && this.start >= 0) {
          const candidate = this.buf.slice(this.start, this.pos + 1);
          try {
            out.push(JSON.parse(candidate));
          } catch {
            /* 不是合法 JSON：跳过这一段 */
          }
          this.start = -1;
        }
      }
    }
    // 释放已消费的部分，避免长文本反复扫描
    if (this.depth === 0) {
      this.buf = this.buf.slice(this.pos);
      this.pos = 0;
    }
    return out;
  }
}

/** 把 <think>…</think> 推理块从模型回复里分离出来（AI 私教回复用）。 */
export const splitThinking = (text: string): { thinking: string; answer: string } => {
  const raw = String(text || '');
  const thinking: string[] = [];
  let answer = raw.replace(/<think>([\s\S]*?)<\/think>/gi, (_m, inner: string) => {
    thinking.push(inner.trim());
    return '';
  });
  // 流式中途可能只有开标签
  const open = answer.indexOf('<think>');
  if (open >= 0) {
    thinking.push(answer.slice(open + 7).trim());
    answer = answer.slice(0, open);
  }
  return { thinking: thinking.join('\n\n'), answer: answer.trim() };
};

// ---------------------------------------------------------------------------
// 提示词
// ---------------------------------------------------------------------------

const PROMPT_SCENES = [
  '大学课堂与小组讨论', '旅行、交通与住宿', '邮件、通知与正式申请', '家庭、朋友与日常计划', '工作会议与实习场景',
  '新闻报道与社会议题', '文化活动、展览与演出', '购物、餐厅与服务沟通', '健康、预约与建议', '文学叙事与回忆片段',
];
const PROMPT_TRAP_STYLES = [
  '相似介词在语义侧重点上的差别', '同一动词不同时态造成的叙事功能差别', '代词位置、合并、重音符号与利益与格的功能差别',
  '冠词有无导致的泛指/特指差别', 'ser/estar 与形容词意义变化', '关系词是否需要前置介词', '固定搭配中不能直译的介词', '近义词在搭配对象上的限制',
];
const PROMPT_GENRES = [
  '群聊记录：几个人连续发言，语气自然但信息量足', '投诉邮件：礼貌但带情绪，包含事实、要求和让步', '语音转写：有插入语、犹豫、补充说明，但句法仍清楚',
  '日记片段：回忆与当下判断交织', '新闻短讯：客观叙述中夹带背景信息', '课堂争论：学生反驳、补充或修正老师/同学的说法', '求助帖：说明处境、提出条件、请求建议',
  '面试或实习反馈：正式语气中包含个人经历', '旅行事故复盘：时间线、原因和结果交错', '社交媒体短帖：口语化但不低俗，包含态度转折',
];
const PROMPT_INTENTS = [
  '解释原因而不是单纯陈述事实', '反驳一个看似合理但实际错误的判断', '道歉并补充一个限制条件', '隐瞒或委婉表达真实动机', '催促对方完成某事',
  '回忆过去并评价当时的背景状态', '根据线索推测现在或未来', '提出条件或假设', '纠正误会并给出证据', '表达愿望、担忧或不确定',
];
const PROMPT_SENTENCE_SHAPES = [
  '让步从句：aunque / por mucho que / a pesar de que', '时间从句：cuando / mientras / en cuanto / antes de que', '原因结果：como / porque / por eso / de modo que',
  '转折结构：sin embargo / aun así / en cambio', '插入语：la verdad es que / según me dijeron / por cierto', '间接引语或转述：me dijo que / nos preguntaron si',
  '条件结构：si / siempre que / con tal de que', '评价结构：es raro que / me sorprende que / no creo que', '关系从句：lo que / quien / cuyo / en el que',
  '非谓语结构：al + infinitivo / seguir + gerundio / acabar de + infinitivo',
];
const PROMPT_VERB_TRAPS = [
  '简单过去表示事件推进，过去未完成表示背景、习惯或未完成状态', '虚拟式由愿望、否定判断、目的或不确定先行词触发', '副动词强调动作进行、方式或与主句动作同步',
  '过去分词用于完成时、被动或形容词化状态时要区分', '宾格/普通与格/利益与格/自复代词的位置随限定动词、命令式、动名词或不定式变化',
  '复合时态的助动词 haber 与过去分词性数不配合，避免类比错误', '将来未完成时可表示未来动作，也可表达对现在的推测', '条件句中时态呼应决定答案，不要只看中文“如果”',
  'ser/estar 与分词或形容词搭配时意义不同', '动词短语和固定搭配限制介词与非谓语形式',
];

const PRONOUN_TOPIC_GUIDE = `【代词使用专项要求】
- “利益与格/感情与格/受影响者与格”（dativo de interés / dativo ético / dativo posesivo-afectivo）必须并入 topic="代词使用"，不要新增“利益与格”主题。
- 可考宾格代词 lo/la/los/las、普通与格 le/les、代词合并 le/les + lo/la/los/las -> se lo/se la/se los/se las、自复 se、利益与格/感情与格/受影响者与格。
- 典型结构可参考：Se me rompió el móvil, Me leí todo el informe, No te me vayas, A Juan se le perdió la llave, Se nos acabó el tiempo。
- 命题重点是区分“谁是直接宾语、谁是间接受益/受损者、谁只是情感卷入或受影响者、哪个 se 是自复/代词式/替代 le”。
- 不要把所有代词题都写成 se lo/me lo；要让一部分题考“这个 me/te/le 是利益与格还是普通宾语/与格”。`;

const PREP_ARTICLE_PROMPT_GUIDE = `【介词冠词填空专项要求】
- 题目指令必须体现：在下列横线中填入合适介词，必要时填入冠词的缩合形式，若不填用 - 表示。
- 若题型是 fill，答案重点为 a/en/de/por/para/con/sin/al/del/-；若题型是 choice，4 个选项也必须围绕介词、al/del 或 - 的判断，不要变成纯冠词选择题。
- 可按语境使用常见介词，但不要单独考 el/la/los/las 这类纯冠词填空。
- 如果答案为不填，answer 必须写 "-"，不要写空字符串、ninguna 或中文解释。
- expl 要说明为什么需要该介词、为什么要缩合成 al/del，或为什么这里不需要填写。`;

const AI_FEEDBACK_GUIDE = `【hint/expl 质量要求】
- hint：中文短线索，只指出判断入口，不直接泄露完整答案；不要写“根据上下文”“注意语境”这种空话。
- expl：1-2 句中文，必须说清关键语法触发点，并说明一个常见误选为什么不成立。
- 代词题的 expl 必须点明代词功能：宾格、普通与格、利益与格/感情与格/受影响者与格、自复代词或代词合并。
- 禁止用“这是固定搭配”糊弄；除非同时说明固定搭配限制了哪个介词、代词位置或变位形式。`;

const ANSWER_CHECK_GUIDE = `【答案自检（非常重要）】
- 写完每一题后，在心里重新做一遍：确认 answer 是唯一最佳答案，其余选项在该语境下确实错误。
- 若发现两个选项都说得通，改写题干让线索更明确，而不是硬选一个。
- 重音符号、ñ、代词位置必须准确；answer 必须与 options 中的写法逐字一致。`;

const typeDescZh = (t: QType) =>
  t === 'choice' ? '全部为选择题 (4 选 1)' : t === 'fill' ? '全部为填空题（需写出答案）' : '混合：约 60% 选择题 + 40% 填空题';

export type GrammarPlan =
  | { mode: 'exam'; examLevel: 'EEE4' | 'EEE8'; count: number; type: QType }
  | { mode: 'custom'; topicConfigs: Record<string, TopicConfig>; difficulty: string }
  | { mode: 'verbDrill'; count: number; difficulty: '标准' | '挑战' };

export const planTotal = (plan: GrammarPlan): number => {
  if (plan.mode === 'exam' || plan.mode === 'verbDrill') return plan.count;
  return Object.values(plan.topicConfigs)
    .filter((c) => c.enabled)
    .reduce((s, c) => s + c.count, 0);
};

export const planFallbackTopic = (plan: GrammarPlan): string => {
  if (plan.mode === 'verbDrill') return VERB_CONTEXT_TOPIC;
  if (plan.mode === 'exam') return (EXAM_LEVELS.find((l) => l.id === plan.examLevel) || EXAM_LEVELS[0]).topics[0];
  const enabled = Object.entries(plan.topicConfigs).filter(([, c]) => c.enabled);
  return enabled.length === 1 ? enabled[0][0] : DEFAULT_AI_TOPIC;
};

const pick = (list: string[], n: number) => shuffle([...list]).slice(0, n);

const OUTPUT_FORMAT_NDJSON = (example: string) => `【输出格式】每行输出一个完整的 JSON 对象（JSON Lines），一题一行，题与题之间换行。
不要输出 JSON 数组的方括号，不要 Markdown 代码块，不要任何说明文字。每写完一题就立刻换行写下一题。
示例（结构说明，不是可照抄的题目）：
${example}`;

/** avoid：已经出过的题干，补题时传入，避免重复。 */
export const buildPrompt = (plan: GrammarPlan, count: number, avoid: string[] = []): string => {
  const seed = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const blueprint = `【本批蓝图素材：生成前用于内部规划，不要输出】
- 语篇体裁：
- ${pick(PROMPT_GENRES, 6).join('\n- ')}
- 交际意图：
- ${pick(PROMPT_INTENTS, 6).join('\n- ')}
- 句法结构：
- ${pick(PROMPT_SENTENCE_SHAPES, 6).join('\n- ')}
- 错误陷阱：
- ${pick(PROMPT_TRAP_STYLES, 5).join('、')}

【好题标准】
- 每道题先有一个真实交际目的，再把语法点藏进语境；不要先写语法模板再套场景。
- 空格前后的线索必须足够判断唯一最佳答案，但不要把答案用中文直译出来。
- 干扰项或易错点要来自真实学习者错误：母语直译、时态功能误判、搭配限制、代词位置、语气触发等。
- 同一批题中，开头方式、人物关系、时间副词、触发结构、解析句式都要明显轮换。
- 题目可以鲜活，但不要为了猎奇牺牲语法判断；考试可用性优先于段子感。`;
  const avoidBlock = avoid.length
    ? `\n【本组已出过以下题干，不要重复或换皮】\n${avoid.slice(0, 30).map((t) => `- ${t}`).join('\n')}\n`
    : '';

  if (plan.mode === 'verbDrill') {
    const challenge = plan.difficulty === '挑战';
    const scope = challenge
      ? `【挑战难度范围】
- 不限制时态和语式：可包含陈述式/虚拟式/条件式/命令式、简单时态与复合时态
- 必须包含高级辨析：虚拟式过去/完成、条件式、过去将来、si 从句、como si、ojalá、cuando/antes de que/para que 等触发结构
- 加入隐含触发：条件、让步、愿望、未完成计划、转述、反事实语境、对现在/过去的推测
- 可包含自复动词、代词式动词、动词短语、宾格/普通与格/利益与格代词位置、过去分词、副动词、不定式结构
- 语境要隐含但仍可推出唯一最佳答案，难度尽量高`
      : `【标准难度范围】
- 只考：陈述式现在时、现在进行时、简单过去时、过去未完成时、陈述式将来未完成时/一般将来、虚拟式现在时、副动词、过去分词
- 本批所有空格中至少 40% 必须考“简单过去 vs 过去未完成”的辨析
- 必须混入至少 1 个副动词或过去分词空格
- 每篇不要只围绕同一个时态套路；简过/过未完是重点，但必须与其他目标时态或非谓语交错
- 语境难度尽可能拔高，但答案必须唯一且适合期末考试`;
    return `你是一名为中文母语者命题的资深西班牙语教师。请生成 ${count} 篇“动词语境变位”多空题。
本次生成批次 ID：${seed}。把它当作随机种子，优先改变语篇体裁、人物关系、时间线和语法触发方式。

${scope}

${blueprint}

【动词题专用陷阱池】
- ${pick(PROMPT_VERB_TRAPS, 6).join('\n- ')}

${PRONOUN_TOPIC_GUIDE}

${AI_FEEDBACK_GUIDE}

${ANSWER_CHECK_GUIDE}
${avoidBlock}
【命题要求】
- 每道题是一小段连贯西语短文或对话，3-5 个挖空
- 每个空格必须写成 ___ (动词原形)，例如：Ayer, cuando ___ (llegar) a casa...
- 括号中必须给出需要变位的动词原形，可以是自复动词或动词短语
- 学生需要依据上下文线索填写正确变位；必要时答案可以包含代词，如 me di cuenta, se lo había dicho, se me cayó
- 空格要分散在段落中，不要连续堆在一句话里
- 参考场景：${pick(PROMPT_SCENES, 6).join('、')}
- 每个空都必须有唯一最佳答案，并给出中文 hint 和 expl

${OUTPUT_FORMAT_NDJSON(`{"type":"verb_context","topic":"动词语境变位","text":"Ayer, cuando ___ (llegar) a casa, mi madre ___ (preparar) la cena y mi hermano seguía ___ (estudiar).","blanks":[{"infinitive":"llegar","answer":"llegué","hint":"到家是推动叙事的新动作","expl":"llegar 表示已完成的到达事件，用简单过去；不是过去未完成，因为这里不是背景状态。"},{"infinitive":"preparar","answer":"preparaba","hint":"到家时晚饭准备正在进行","expl":"preparar 是到家时的背景动作，用过去未完成；不是简单过去，因为句子没有把它当作完成事件推进。"},{"infinitive":"estudiar","answer":"estudiando","hint":"seguir 后面表达动作持续","expl":"seguir + 副动词表示动作仍在继续；不能用过去分词，因为这里不是完成状态。"}],"trans":"中文翻译"}`)}

【严格要求】
- 正好输出 ${count} 行，每行一篇
- 每题 text 中的 ___ 数量必须与 blanks 数量完全一致，且为 3-5 个
- blanks 按 text 中空格出现顺序排列；answer 只写一个答案
- expl、hint、trans 必须用中文；text 保持西语原文，每个空格后保留括号原形
- 不得输出 choice 或普通 fill 题`;
  }

  let assignment: string;
  let difficultyBlock: string;
  if (plan.mode === 'exam') {
    const level = EXAM_LEVELS.find((l) => l.id === plan.examLevel) || EXAM_LEVELS[0];
    assignment = `按【全国高校西班牙语专业${level.id === 'EEE4' ? '四' : '八'}级考试 (${level.id})】的真实命题风格出 ${count} 道语法题。
题型要求：${typeDescZh(plan.type)}
出题人身份：你是为${level.id === 'EEE4' ? '本科二年级西语专业学生' : '本科四年级西语专业学生'}命题的资深考试出题人。`;
    difficultyBlock = `【难度与考点】对标真题水平
${level.promptDetail}

【topic 字段】每道题的 topic 必须从以下列表中选最贴近的一个：
${level.topics.map((t) => `- ${t}`).join('\n')}`;
  } else {
    const active = Object.entries(plan.topicConfigs).filter(([, c]) => c.enabled && c.count > 0);
    const full = active.reduce((s, [, c]) => s + c.count, 0);
    // 补题时 count 小于完整题量：按比例缩减各考点题数
    const scaled = active.map(([topic, c]) => [topic, Math.max(1, Math.round((c.count * count) / Math.max(1, full))), c.type] as const);
    assignment = `严格按以下分配出题，总共 ${scaled.reduce((s, [, n]) => s + n, 0)} 道：
${scaled.map(([topic, n, type]) => `- 「${topic}」: ${n} 道（${typeDescZh(type)}）`).join('\n')}`;
    difficultyBlock = `【难度】${plan.difficulty}
- 标准：语境明确、词汇常用、干扰项易排除
- 进阶：需要语法判断，干扰项较合理
- 挑战：细微辨析、地道用法、易错陷阱

【各主题出题要点】
- 介词冠词填空：围绕介词、al/del 缩合和不填判断出题；填空题需说明“若不填用 - 表示”
- 时态辨析：给同一动词的 4 个不同时态变位
- ser/estar：包含两者变位上的对比
- 代词使用：考宾格、普通与格、利益与格/感情与格、自复代词、se lo/me lo 等代词合并；解析必须说明该代词承担什么功能
- 关系从句：que/quien/el cual/donde/cuyo 的选择
- 固定搭配：考验介词或固定搭配词
- 熟词生义：常见词在特殊语境下的不常见含义
- 近义词辨析：saber/conocer, mirar/ver 等近义词区分
- 动词语境变位：type 写 "verb_context"，一段短文 3-5 个空，每空写成 ___ (动词原形)，用 blanks 数组给出每空答案`;
  }

  return `你是一名为中文母语者授课的资深西班牙语教师。请按要求生成西语语法题。
本次生成批次 ID：${seed}。把它当作随机种子，优先改变语篇体裁、人物关系、句法结构和误区设计。

【出题分配】
${assignment}

${difficultyBlock}

${blueprint}

${PREP_ARTICLE_PROMPT_GUIDE}

${PRONOUN_TOPIC_GUIDE}

${AI_FEEDBACK_GUIDE}

${ANSWER_CHECK_GUIDE}
${avoidBlock}
【多样化命题要求】
- 本批题的语境优先参考：${pick(PROMPT_SCENES, 6).join('、')}
- 相邻题不得使用同一开头、同一人物关系、同一时间副词或同一触发结构
- 严禁反复使用 Madrid, tren, María, libro, ayer, Voy ___ 这类老梗素材
- 如果考动词时态/变位填空，必须在空格后保留括号原形，例如 ___ (venir)
- choice 题的 3 个错误选项要分别对应不同误区，不要只是同一词的随意变形

${OUTPUT_FORMAT_NDJSON(`{"type":"choice","topic":"必须是真实考点名称","text":"西语题干，空格写成 ___","options":["选项1","选项2","选项3","选项4"],"answer":"正确选项原文","hint":"指出判断线索，不泄露答案","expl":"说明正确理由，并指出一个常见误选为什么不成立","trans":"中文翻译"}
{"type":"fill","topic":"必须是真实考点名称","text":"西语题干，空格写成 ___","answer":"唯一最佳答案","hint":"指出判断线索，不泄露答案","expl":"说明正确理由，并指出一个常见误填为什么不成立","trans":"中文翻译"}`)}

【严格要求】
- 正好输出 ${count} 行，每行一题
- text 中待填空格用 ___ 表示（动词语境变位题除外，每题恰好一个空格）
- expl、hint、trans 必须用中文；text 保持西语原文
- choice 题：options 正好 4 项，answer 必须是 options 之一；fill 题不需要 options
- topic 必须与该题实际考察的语法点严格一致
- 同一批题中不得出现完全相同的题干、答案或解析句式`;
};

export const buildCoachPrompt = (q: AiQuestion, userAnswer: string, question: string): string => {
  const answerSummary =
    q.type === 'verb_context'
      ? (q.blanks || []).map((b, i) => `${i + 1}. ${b.infinitive || '动词'} → ${b.answer}`).join('\n')
      : q.answer;
  return `你是一名为中文学习者授课的西语老师，正在给学生答疑。
题目："${q.text}"
考点：${q.topic}
${q.options ? `选项：${q.options.join(' / ')}\n` : ''}正确答案："${answerSummary}"
学生的作答：${userAnswer || '（未作答）'}
已有解析：${q.expl || '（无）'}

学生的问题：${question || '请再讲讲这道题。'}

请用中文回答，控制在 200 字以内：先直接回答学生的问题，再给出一个能帮助区分的对比例句（西语 + 中文）。
如果考点是“代词使用”，必须区分宾格、普通与格、利益与格/感情与格/受影响者与格、自复代词或代词合并。
不要只写“根据上下文”“固定搭配”“注意语境”这类空话。`;
};

export { normalizeAnswer };
