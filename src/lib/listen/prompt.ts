// 听力：出题与审题提示词。
// 【听力出题】【听力审题】两个标记是 e2e 模拟接口分流的依据，改名会让 e2e 挂掉。
import { JsonObjectStream, splitThinking } from '../ai/questions';
import { LETTERS, MC_KEYS, VARIETY_HINT, VARIETY_LABEL, plainText, type ListenQ, type TaskContent, type TaskSpec } from './model';
import type { TaskPlan } from './parse';

export const LISTEN_MARKER = '【听力出题】';
export const LISTEN_VERIFY_MARKER = '【听力审题】';

export const LISTEN_SYSTEM =
  '你是塞万提斯学院 DELE 听力（Comprensión auditiva）的资深命题人，为中国的西语专业学生编写练习题。录音稿要像真实的西语口语，题目要像真题。严格按要求只输出一个 JSON 对象。';
export const LISTEN_VERIFY_SYSTEM =
  '你是一名严格的 DELE 听力审题老师。你像考生一样只根据录音稿独立作答，再逐题检查是否只有唯一答案。只输出要求的 JSON。';

const speakersRule = (spec: TaskSpec) =>
  spec.speakers === 1 ? '每段只有一个人说话' : spec.speakers === 2 ? (spec.kind === 'speaker' ? '一男一女两个人对话' : '每段两个人对话（一男一女或同性都可以）') : '大多一个人说，可以有一两段是两人的简短对话';

const SCHEMA: Record<TaskSpec['kind'], (spec: TaskSpec) => string> = {
  mc: (spec) =>
    `{"segments":[{"speakers":[{"name":"…","gender":"m"}${spec.speakers === 2 ? ',{"name":"…","gender":"f"}' : ''}],"turns":[{"s":"说话人名字","text":"台词","zh":"中文翻译"}]}${spec.segments > 1 ? ',…' : ''}],` +
    `"questions":[{"seg":${spec.play === 'each' ? '对应第几段' : '答案在第几段'},"stem":"西语问题","options":["…","…","…"],"answer":"a / b / c","evidence":"…","why":"…"},…]}`,
  speaker: () =>
    '{"segments":[{"speakers":[{"name":"男名","gender":"m"},{"name":"女名","gender":"f"}],"turns":[{"s":"…","text":"…","zh":"…"},…]}],"questions":[{"stem":"西语句子（enunciado）","answer":"A / B / C","evidence":"…","why":"…"},…]}',
  bank: (spec) =>
    `{"statements":["句子 A","句子 B",…共 ${spec.bank} 句],"segments":[{"speakers":[{"name":"…","gender":"f"}],"turns":[{"s":"…","text":"…","zh":"…"}]},…共 ${spec.segments} 段],"questions":[{"seg":1,"answer":"这一段对应的句子字母","evidence":"…","why":"…"},…共 ${spec.questions} 项，第 i 项对应第 i 段]}`,
};

const KIND_RULES: Record<TaskSpec['kind'], string[]> = {
  mc: [
    '三个选项涉及的内容在录音里都要出现：用“先提议后否定”“记错后更正”“条件限制”（al principio…, pero al final…；pensaba que…, pero resulta que…；si…, pero como…）排除两个干扰项，只留一个正确答案。',
    '问题和选项按录音顺序排列；三个选项长短、结构平行，不能凭常识或选项形式猜出答案。',
  ],
  speaker: [
    '6 个句子分别对应 A（男）、B（女）、C（都不是），三种答案都要出现，A、B 各至少 2 句。',
    '设成 C 的句子：两个人都谈到相关话题，但都不符合这句话（例如两人都提到看医生，但谁也没生病）。',
    '句子用第三人称描述（Ha cambiado de trabajo…），不写名字，考生要靠声音分辨是谁。',
  ],
  bank: [
    '每段对应一个句子，是这段内容的同义转述；多出来的句子是干扰句：话题和某段沾边，但说法不符。',
    '段与段之间说话人、场景各不相同；段内只用一个说话人时 speakers 只写一个人。',
  ],
};

/** 出题提示词：一个任务一次请求 */
export const buildListenPrompt = (spec: TaskSpec, plan: TaskPlan, opts: { avoidNames?: string[] } = {}): string => {
  const segLines = Array.from({ length: spec.segments }, (_, i) => {
    const v = plan.varieties[i] || 'es-ES';
    const topic = plan.topics[i] ? `话题「${plan.topics[i]}」 · ` : '';
    return `段 ${i + 1}：${topic}口音「${VARIETY_LABEL[v]}」：${VARIETY_HINT[v]}`;
  });
  const len = spec.play === 'each' ? `每段 ${spec.words[0]}–${spec.words[1]} 词` : `全篇共 ${spec.words[0]}–${spec.words[1]} 词，分成 ${spec.segments} 段`;
  const avoid = (opts.avoidNames || []).filter(Boolean);
  return `${LISTEN_MARKER}DELE ${spec.level} 听力 · Tarea ${spec.no.slice(1)}（${spec.name}）

【考纲】${spec.textType}。${len}；${speakersRule(spec)}；共 ${spec.questions} 题。
${spec.slow ? '【语速】A2：慢速、吐字清楚；句子短，用 A2 常用词和基本时态。' : '【语速】B1：自然语速；用 B1 常用词，可以有口语省略和插话。'}

【本任务】${spec.guide}
${plan.theme ? `【共同话题】${plan.theme}\n` : ''}
【各段指派】
${segLines.join('\n')}

【命题规则】
- 录音稿是口语，不是朗读书面文章：自然使用话语标记（bueno, pues, mira, oye, es que, vale, claro, la verdad es que…）。
- 正确答案必须是录音原话的同义转述，不能一字不差照抄。
- 只能靠听懂录音来答：不能凭常识猜出。
${KIND_RULES[spec.kind].map((r) => `- ${r}`).join('\n')}

【录音稿写法】（会直接交给语音合成逐字朗读）
- text 只写说出来的话：不写说话人名字前缀，不写括号里的动作说明或注释。
- 数字、钟点、日期、价格、百分比一律写成西语单词（veinticinco euros、a las cinco y media）。
- 需要停顿或笑声时只能用这几个英文尖括号标签：<short pause>、<long pause>、<laugh>、<sigh>。
- 男女名字要一听就能分出性别；gender 写 m 或 f。
${avoid.length ? `- 本套别的任务已经用过这些名字，换别的：${avoid.join('、')}。\n` : ''}- zh：每句台词的中文翻译。

【输出】只输出一个 JSON 对象，不要代码块，不要任何说明：
${SCHEMA[spec.kind](spec)}
- segments 正好 ${spec.segments} 段；questions 正好 ${spec.questions} 项${spec.kind === 'bank' ? `；statements 正好 ${spec.bank} 句` : ''}。
- evidence：从录音稿原文照抄能确定答案的那一句（复盘时高亮）。
- why：一句中文，说明为什么是这个答案、最容易误选的干扰项错在哪。
- 西语正字法准确：重音、ñ、¿ ¡。`;
};

// ------------------------------------------------------------------ 审题

const choiceLine = (spec: TaskSpec, q: ListenQ, i: number) => {
  if (spec.kind === 'mc') return `${i + 1}. ${q.stem}\n   ${q.choices.map((c, k) => `${MC_KEYS[k]}) ${c}`).join('   ')}`;
  if (spec.kind === 'speaker') return `${i + 1}. ${q.stem}`;
  return `${i + 1}. 第 ${i + 1} 段`;
};

export const buildListenVerifyPrompt = (spec: TaskSpec, c: TaskContent): string => {
  const script = c.segments
    .map((s, i) => `段 ${i + 1}（${s.speakers.map((p) => `${p.name}，${p.gender === 'f' ? '女' : '男'}`).join(' / ')}）：\n${s.turns.map((t) => `${t.s}: ${plainText(t.text)}`).join('\n')}`)
    .join('\n\n');
  const head =
    spec.kind === 'speaker'
      ? `选项：A = 男（${c.pair?.[0].name}），B = 女（${c.pair?.[1].name}），C = 两个人都不是。\n`
      : spec.kind === 'bank'
        ? `句子：\n${c.qs[0].choices.map((x, k) => `${LETTERS[k]}) ${x}`).join('\n')}\n每段选一个句子，一个句子最多用一次，有 ${c.qs[0].choices.length - c.qs.length} 句用不上。\n`
        : '';
  const fmt = spec.kind === 'mc' ? 'a / b / c' : spec.kind === 'speaker' ? 'A / B / C' : '句子字母';
  return `${LISTEN_VERIFY_MARKER}DELE ${spec.level} 听力 · Tarea ${spec.no.slice(1)}（${spec.name}）
下面是录音稿（考生只能听，看不到）。请像考生一样只根据录音作答。

【录音稿】
${script}

【题目】
${head}${c.qs.map((q, i) => choiceLine(spec, q, i)).join('\n')}

【要求】
- 每题给出你的答案（${fmt}）。
- also：按录音别的选项也说得通时，列出它的字母；没有就写 []。
- note：有问题时一句中文说明（例如“录音里没有依据”“正确项和录音原话一模一样”“不听录音也能猜出”）；没问题写 ""。
- natural：录音稿作为西语口语是否地道，1–5 分。

【输出】只输出一个 JSON 对象：
{"answers":[{"q":1,"answer":"…","also":[],"note":""},…共 ${c.qs.length} 项],"natural":4}`;
};

export interface VerifyProblem {
  /** 题目下标 */
  q: number;
  /** 审题给出的另一个答案 */
  alt?: number;
  note: string;
}
export interface ListenVerdict {
  problems: VerifyProblem[];
  natural: number | null;
}

const idx = (v: unknown, choices: string[]): number => {
  const s = String(v ?? '').trim().replace(/[).]$/, '');
  const byText = choices.findIndex((c) => c.toLowerCase() === s.toLowerCase());
  if (byText >= 0) return byText;
  if (/^[A-Ja-j]$/.test(s)) {
    const i = s.toUpperCase().charCodeAt(0) - 65;
    return i < choices.length ? i : -1;
  }
  return -1;
};

/** 解析审题结果；解析不出来返回 null（运行时当成审题出错，重试一次） */
export const parseListenVerify = (text: string, c: TaskContent): ListenVerdict | null => {
  const { answer } = splitThinking(text);
  const objs = new JsonObjectStream().push(answer.replace(/```(?:json)?/gi, ''));
  const obj = [...objs].reverse().find((o) => !!o && typeof o === 'object' && Array.isArray((o as { answers?: unknown }).answers)) as { answers: unknown[]; natural?: unknown } | undefined;
  if (!obj) return null;
  const problems: VerifyProblem[] = [];
  c.qs.forEach((q, i) => {
    const a = (obj.answers.find((x) => Number((x as { q?: unknown })?.q) === i + 1) ?? obj.answers[i]) as { answer?: unknown; also?: unknown; note?: unknown } | undefined;
    const note = String(a?.note ?? '').trim();
    if (!a) return problems.push({ q: i, note: '审题漏了这一题' });
    const got = idx(a.answer, q.choices);
    const also = (Array.isArray(a.also) ? a.also : []).map((x) => idx(x, q.choices)).filter((x) => x >= 0 && x !== q.answer);
    if (got !== q.answer) return problems.push(got >= 0 ? { q: i, alt: got, note: note || '审题选了别的答案' } : { q: i, note: note || '审题没有给出答案' });
    if (also.length) return problems.push({ q: i, alt: also[0], note: note || '别的选项也说得通' });
  });
  const n = Number(obj.natural);
  return { problems, natural: Number.isFinite(n) ? n : null };
};
