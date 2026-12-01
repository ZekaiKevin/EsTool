// 阅读：出题、审题、“不看文章盲做”三种提示词。
// 【阅读出题】【阅读审题】【阅读盲做】三个标记是 e2e 模拟接口分流的依据，改名会让 e2e 挂掉。
import { JsonObjectStream, splitThinking } from '../ai/questions';
import { KEYS, LETTERS, QTYPE_LABEL, plainBody, type ReadContent, type ReadTaskSpec } from './model';

export const READ_MARKER = '【阅读出题】';
export const READ_VERIFY_MARKER = '【阅读审题】';
export const READ_BLIND_MARKER = '【阅读盲做】';

export const READ_SYSTEM = '你是西班牙语阅读理解（DELE、专四、专八）的资深命题人，为中国的西语专业学生出题。题目要像真题，答案唯一。严格按要求只输出一个 JSON 对象。';
export const READ_VERIFY_SYSTEM = '你是一名严格的西语阅读审题老师。你像考生一样只根据文章独立作答，再逐题检查是否只有唯一答案。只输出要求的 JSON。';
export const READ_BLIND_SYSTEM = '你在做一个测试：只看题目和选项、看不到文章时，凭常识和选项本身能猜对多少。只输出要求的 JSON。';

const BAND_DESC = { A2: 'A2：常用词、短句、现在时和简单过去时为主', B1: 'B1：日常和一般话题词汇，句子不太长', B2: 'B2：可以有抽象话题和较长复句', C1: 'C1：外刊评论文风，长难句、隐喻、习语' };

/** 选择题的共同规则（STARC 干扰项设计 + 防“不读也能答”“找相同词就能对”） */
const MC_RULES = [
  '正确选项必须是对原文证据句的同义改写或概括，不能照抄原文连续 3 个以上实义词。',
  '每题至少一个干扰项借用证据句里的原词，但偷换因果、时间、主客体、范围或肯否定，使它与原文不符——专门惩罚只靠找相同词的考生。',
  '另一个干扰项可以借用文章别处的真实信息，但答非所问。',
  '每个干扰项单独看都合乎常理，不能违背常识或自相矛盾；不能让人不读文章凭常识就选对。',
  '选项长短、结构平行；题目按文章顺序排列。',
];

const look = '"look":"plain / poster / note / email / ad（卷面样式：普通、海报、便签、邮件、广告）"';

export interface ReadAsk {
  spec: ReadTaskSpec;
  /** 真实文章（来自语料库）；没有时由模型写 */
  article?: { text: string; title?: string };
  topics: string[];
  avoidOpenings?: string[];
}

const shapeOf = (spec: ReadTaskSpec, corpus: boolean): string => {
  const textsField = corpus ? '' : `"texts":[{"title":"标题（可空）",${look},"text":"正文，段落之间空一行"}${spec.texts > 1 ? `,…共 ${spec.texts} 篇` : ''}],`;
  if (spec.kind === 'passage') {
    const marks = spec.refs ? `"marks":[{"n":1,"word":"斜体词原样","context":"原文中包含这个词的 6–10 个连续词，照抄"},…共 ${spec.refs} 个],` : '';
    return `{${textsField}${marks}"questions":[${spec.refs ? `{"type":"referencia","mark":1,"stem":"¿A qué se refiere «…»? / ¿Cuál es el sujeto de «…»?","options":[…${spec.options} 个],"answer":"a","evidence":"…","why":"…"},…先 ${spec.refs} 道指代题，然后` : ''}{"type":"题型","${spec.perText ? 'text":第几篇,"' : ''}stem":"西语题干","options":[…${spec.options} 个],"answer":"${KEYS.slice(0, spec.options).join(' / ')}","evidence":"原文照抄的证据句","why":"一句中文解析"},…]}`;
  }
  if (spec.kind === 'match') return `{${textsField}"statements":[{"text":"西语句子","answer":"这句对应的短文字母","evidence":"那篇短文里的证据句（照抄）","why":"一句中文"},…共 ${spec.questions} 句]}`;
  if (spec.kind === 'gapped')
    return `{${corpus ? '' : '"title":"标题","text":"完整文章，不挖空，段落之间空一行",'}"removed":["要挖掉的句子，从原文一字不差照抄",…共 ${spec.questions} 句，按在文中的先后],"distractors":["干扰片段",…共 ${(spec.fragments || 8) - spec.questions} 句],"why":["每个空一句中文：前后哪个词锁定了这一句",…]}`;
  return `{"title":"标题","text":"信件全文，空写作 (1)___ 到 (${spec.questions})___","gaps":[{"answer":"正确项","options":["…","…","…"],"why":"一句中文"},…共 ${spec.questions} 个]}`;
};

const kindRules = (spec: ReadTaskSpec): string[] => {
  if (spec.kind === 'passage') {
    const r = [...MC_RULES];
    if (spec.qtypes?.length) r.unshift(`非指代题的题型依次为：${spec.qtypes.map((q) => `${q}（${QTYPE_LABEL[q]}）`).join('、')}。type 写这个英文/西语标签。`);
    if (spec.refs)
      r.unshift(
        `先在文中选 ${spec.refs} 个要标成斜体的词：宾格 / 与格代词（lo, la, le, les）、物主词（su）、关系词（que, lo cual, el cual, donde）、指示词（éste, ello）或省略主语的变位动词。分散在全文，按先后编号 1–${spec.refs}。每个都出一道四选一：选项是文中出现过的名词短语或不定式短语，只有一个是它真正指代的（动词问主语）。`,
      );
    if (spec.perText) r.unshift('每篇短文各出一题，text 写这题对应第几篇。');
    return r;
  }
  if (spec.kind === 'match')
    return spec.reuse
      ? ['每个句子只对应一篇短文；每篇至少对应一句。', '句子是对短文信息的同义改写，不能照抄；干扰在于几篇短文话题相近、细节不同。']
      : [`${spec.questions} 个句子各对应一篇不同的短文；多出来的 ${spec.texts - spec.questions} 篇是干扰：话题沾边但条件不符。`, '句子用第一人称描述需求（Busco…, Me gustaría…），是同义改写，不能照抄短文。'];
  if (spec.kind === 'gapped')
    return [
      '挖掉的句子必须带衔接线索：前面句子里的名词被它用代词或指示词指代（Gracias a ella…, Este sistema…），或者它以连接词开头（Sin embargo, Por eso, Además…），保证只能放在一个位置。',
      '挖掉的句子从原文一字不差照抄，不能改动；按在文中的先后排列。相邻两个空之间至少隔一句。',
      '干扰片段谈同一话题、文风一致，但放进任何一个空都接不上（指代对象不在、逻辑方向相反）。不要只靠阴阳性、单复数不一致来排除——考生要读懂才能排除。',
    ];
  return ['每空考一个语法或搭配点：介词、连接词、时态语式、代词、冠词、固定搭配。', '三个选项同一词类、形式平行，只有一个在语境中正确。', '信件格式完整：称呼、正文、结尾。'];
};

export const buildReadPrompt = (a: ReadAsk): string => {
  const { spec } = a;
  const corpus = !!a.article;
  const len = spec.texts > 1 ? `${spec.texts} 篇，每篇 ${spec.words[0]}–${spec.words[1]} 词` : `${spec.words[0]}–${spec.words[1]} 词`;
  const source = corpus
    ? `【原文】下面是一篇真实文章（${a.article!.title || '无标题'}）。文章本身不能改动一个字；题目、证据句都从它出。\n<<<\n${a.article!.text}\n>>>`
    : `【文章】由你来写：${spec.textType}；${len}；${BAND_DESC[spec.band]}。${a.topics.length ? `话题：${a.topics.join('；')}。` : ''}${a.avoidOpenings?.length ? `\n本卷别的任务已经写过：${a.avoidOpenings.map((x) => `“${x}”`).join('、')}，换完全不同的内容。` : ''}`;
  return `${READ_MARKER}${spec.paper === 'EEE4' ? '专四' : spec.paper === 'EEE8' ? '专八' : `DELE ${spec.paper}`} 阅读 · ${spec.no}（${spec.name}）

【题型】${spec.form}；${spec.guide}
【难度】${BAND_DESC[spec.band]}

${source}

【命题规则】
${kindRules(spec)
  .map((r) => `- ${r}`)
  .join('\n')}
- evidence 必须从文章里一字不差地照抄（复盘时要在原文中高亮）。
- 西语正字法准确：重音、ñ、¿ ¡。

【输出】只输出一个 JSON 对象，不要代码块：
${shapeOf(spec, corpus)}`;
};

// ------------------------------------------------------------------ 审题

const renderBody = (body: string) =>
  body.replace(/⟦m:(\d+):([^⟧]*)⟧/g, (_m, n, w) => `*${w}*(${n})`).replace(/⟦g:(\d+)⟧/g, (_m, n) => `[${n}] ______`);

export const renderForVerify = (spec: ReadTaskSpec, c: ReadContent) =>
  c.texts.map((t, i) => `${c.texts.length > 1 ? `【${spec.kind === 'match' ? LETTERS[i] : `短文 ${i + 1}`}】${t.title ? ` ${t.title}` : ''}\n` : t.title ? `${t.title}\n` : ''}${renderBody(t.body)}`).join('\n\n');

const qLines = (spec: ReadTaskSpec, c: ReadContent) => {
  if (spec.kind === 'gapped') return `片段：\n${c.qs[0].choices.map((x, k) => `${LETTERS[k]}) ${x}`).join('\n')}\n每个空选一个片段，一个片段最多用一次。\n题目：${c.qs.map((_, i) => `[${i + 1}]`).join(' ')}`;
  if (spec.kind === 'match') return `每句选一篇短文（${LETTERS.slice(0, c.texts.length).split('').join(' / ')}）${spec.reuse ? '' : '，一篇最多用一次'}：\n${c.qs.map((q, i) => `${i + 1}. ${q.stem}`).join('\n')}`;
  if (spec.kind === 'cloze') return c.qs.map((q, i) => `[${i + 1}] ${q.choices.map((x, k) => `${KEYS[k]}) ${x}`).join('   ')}`).join('\n');
  return c.qs.map((q, i) => `${i + 1}. ${q.stem}\n   ${q.choices.map((x, k) => `${KEYS[k]}) ${x}`).join('   ')}`).join('\n');
};

export const buildReadVerifyPrompt = (spec: ReadTaskSpec, c: ReadContent) => `${READ_VERIFY_MARKER}${spec.no}（${spec.name}）
请像考生一样只根据文章作答。

【文章】
${renderForVerify(spec, c)}

【题目】
${qLines(spec, c)}

【要求】
- 每题给出你的答案。
- also：按文章别的选项也说得通时，列出它的字母；没有就写 []。
- note：有问题时一句中文（例如“文中没有依据”“正确项照抄原文”“两个片段都能放进这个空”）；没问题写 ""。
- natural：${c.origin === 'ai' ? '文章作为西语是否地道，1–5 分' : '题目是否像真题，1–5 分'}。

【输出】只输出一个 JSON 对象：
{"answers":[{"q":1,"answer":"…","also":[],"note":""},…共 ${c.qs.length} 项],"natural":4}`;

/** 不给文章，只给题目：测“不读也能答对”（只用于普通选择题） */
export const buildReadBlindPrompt = (spec: ReadTaskSpec, c: ReadContent, idx: number[]) => `${READ_BLIND_MARKER}${spec.no}
下面几道阅读题的文章被遮住了。请只凭题目、选项和常识，选出你认为最可能正确的一项（必须选）。

${idx.map((i, k) => `${k + 1}. ${c.qs[i].stem}\n   ${c.qs[i].choices.map((x, j) => `${KEYS[j]}) ${x}`).join('   ')}`).join('\n')}

【输出】只输出一个 JSON 对象：{"answers":[{"q":1,"answer":"a"},…共 ${idx.length} 项]}`;

// ------------------------------------------------------------------ 解析审题结果

export interface ReadProblem {
  q: number;
  alt?: number;
  note: string;
}

const objectWith = (text: string, key: string) => {
  const { answer } = splitThinking(text);
  const objs = new JsonObjectStream().push(answer.replace(/```(?:json)?/gi, ''));
  return [...objs].reverse().find((o) => !!o && typeof o === 'object' && Array.isArray((o as Record<string, unknown>)[key])) as Record<string, unknown> | undefined;
};

export const choiceIndex = (v: unknown, choices: string[]): number => {
  const s = String(v ?? '').trim().replace(/[).]$/, '');
  const byText = choices.findIndex((c) => c.toLowerCase() === s.toLowerCase());
  if (byText >= 0) return byText;
  if (/^[A-Ja-j]$/.test(s)) {
    const i = s.toUpperCase().charCodeAt(0) - 65;
    return i < choices.length ? i : -1;
  }
  if (/^\d+$/.test(s)) {
    const i = Number(s) - 1;
    return i >= 0 && i < choices.length ? i : -1;
  }
  return -1;
};

export const parseReadVerify = (text: string, c: ReadContent): { problems: ReadProblem[]; natural: number | null } | null => {
  const obj = objectWith(text, 'answers');
  if (!obj) return null;
  const answers = obj.answers as { q?: unknown; answer?: unknown; also?: unknown; note?: unknown }[];
  const problems: ReadProblem[] = [];
  c.qs.forEach((q, i) => {
    const a = answers.find((x) => Number(x?.q) === i + 1) ?? answers[i];
    const note = String(a?.note ?? '').trim();
    if (!a) return problems.push({ q: i, note: '审题漏了这一题' });
    const got = choiceIndex(a.answer, q.choices);
    const also = (Array.isArray(a.also) ? a.also : []).map((x) => choiceIndex(x, q.choices)).filter((x) => x >= 0 && x !== q.answer);
    if (got !== q.answer) return problems.push(got >= 0 ? { q: i, alt: got, note: note || '审题选了别的答案' } : { q: i, note: note || '审题没有给出答案' });
    if (also.length) problems.push({ q: i, alt: also[0], note: note || '别的选项也说得通' });
  });
  const n = Number(obj.natural);
  return { problems, natural: Number.isFinite(n) ? n : null };
};

/** 盲做答对了几题 */
export const parseReadBlind = (text: string, c: ReadContent, idx: number[]): number | null => {
  const obj = objectWith(text, 'answers');
  if (!obj) return null;
  const answers = obj.answers as { q?: unknown; answer?: unknown }[];
  return idx.filter((qi, k) => {
    const a = answers.find((x) => Number(x?.q) === k + 1) ?? answers[k];
    return a && choiceIndex(a.answer, c.qs[qi].choices) === c.qs[qi].answer;
  }).length;
};

/** 盲做答对这么多就算“不读也能答”：n 题里至少 ceil(5n/6) 题（纯靠运气的概率很低） */
export const blindThreshold = (n: number) => Math.ceil((5 * n) / 6);

export { plainBody };
