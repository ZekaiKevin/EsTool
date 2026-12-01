// 出题 / 审题 / 答疑提示词。
// 出题：程序先决定每个出题位的考点、细项和题型，提示词只带上这些考点的要点和典型错误，模型只负责写题。
// 审题：只给裸题和该题触发结构的规则卡，模型盲做 + 为其他选项辩护 + 查选项泄露 + 打地道分（docs/grammar-v2.md §7）。
// e2e 的模拟接口靠两个标记区分请求：出题提示词含 “【出题位】”，审题提示词含 “【审题】”。
import { FORMAT_LABEL, type Answer, type Format, type Item, type Level, type Passage, type RawItem, type Recipe, type Skill, type Slot, type Trigger, type VerifyResult } from './model';
import { answerSummary, answerText, checkGap, checkItem, guessFormat, normField } from './item';
import { skillById, skillName } from './skills';
import { JsonObjectStream, splitThinking } from './questions';

export const GEN_MARKER = '【出题位】';
export const VERIFY_MARKER = '【审题】';
export const PASSAGE_MARKER = '【篇章出题】';
export const PASSAGE_VERIFY_MARKER = '【审篇】';
export const PASSAGE_REPAIR_MARKER = '【返修】';

export const GEN_SYSTEM =
  '你是为中文母语的西班牙语专业学生命题的资深教师，熟悉专四（EEE4）、专八（EEE8）和 DELE 的命题方式。严格按要求输出：每行一个 JSON 对象，不输出任何其他文字。';

const LEVEL_DESC: Record<Level, string> = {
  4: `【难度：专四】本科二年级水平，词汇与语法不超出《现代西班牙语》1–3 册；语境清楚，线索明确，干扰项反映学生最常见的错误。`,
  8: `【难度：专八】对标 DELE B2–C1。难度来自语法判断本身：考点更细（指派里的触发结构）、线索藏在上下文或从句里而不是靠显眼的标志词、干扰项是高年级学生仍会混的那一个（看似合理但在该语境下确实错误）。不要靠生僻词加难度：用词以 B2 常用词为主，语境真实地道，避免教科书腔；答案必须唯一。`,
};

/** 各题型的输出规则（只放本次用到的题型） */
const FORMAT_RULES: Record<Format, string> = {
  choice:
    '单选（choice）：text 里恰好一个 ___；gaps 只有一项，options 正好 4 个且包含 answer 原文；3 个错误选项按该题的干扰项配方来（没有配方时各取一条不同的典型错误），在 distractors 里用一句中文写明每个错误选项错在哪（键是选项原文）。错误选项在该语境中必须确实错误，不能只是“不太常用”。',
  fill: '填空（fill）：text 里恰好一个 ___；需要变位或变形时空后紧跟 (原形)；answer 只写填进去的部分；其他同样正确的写法放进 alts。介词题不需要填时 answer 写 "-"。',
  fix: '改错（fix）：text 是一两句完整的话，不含 ___，只有一处错误（按干扰项配方设置）；gaps[0].wrong 写错误部分的原文（与 text 逐字一致、只出现一次、1–3 个词），answer 写改正后的写法（同样正确的改法放进 alts）。除这一处外句子必须完全正确；不要用“删掉某词”的改法，需要删词时把相邻的词一起放进 wrong。',
  cloze: '篇章（cloze）：一段 3–5 句的连贯短文（对话、日记、新闻、邮件都可以），3–5 个 ___，每个空后紧跟 (原形)；gaps 按空格顺序给出 answer、base（原形）和 why（一句中文解析）；空格分散在不同句子里。',
};

/** 各题型的格式示范（只说明结构，提示词里会写明不要模仿内容） */
export const FORMAT_EXAMPLES: Record<Format, RawItem> = {
  choice: {
    slot: 1,
    sub: '事件推进 vs 背景描写',
    text: 'Ayer, cuando ___ a casa, mis padres ya estaban cenando.',
    gaps: [{ answer: 'llegué', options: ['llegué', 'llegaba', 'he llegado', 'llegara'] }],
    hint: '“到家”是推动叙事的一次性动作',
    expl: 'llegué 表示一次完成的到达，用简单过去；llegaba 会把它变成背景，与 ya estaban cenando 冲突。',
    trans: '昨天我到家时，父母已经在吃晚饭了。',
    distractors: { llegaba: '过去未完成表示背景或习惯，这里是一次完成的事件', 'he llegado': '现在完成时与 ayer 不搭', llegara: 'cuando 叙述过去事实时用陈述式' },
  },
  fill: {
    slot: 2,
    sub: '缩合 al / del 与零介词（不填）',
    text: 'Esta tarde vamos ___ cine con unos compañeros de clase.',
    gaps: [{ answer: 'al' }],
    hint: 'ir 后表示方向的介词遇到 el',
    expl: 'ir a + el cine 要缩合成 al；不能写 a el。',
    trans: '今天下午我们和几个同学去看电影。',
  },
  fix: {
    slot: 3,
    sub: '介词 + que 从句（dequeísmo / queísmo）',
    text: 'Estoy seguro que mañana hará buen tiempo.',
    gaps: [{ wrong: 'seguro que', answer: 'seguro de que' }],
    hint: 'estar seguro 后接名词时要用哪个介词？',
    expl: 'estar seguro de algo，接从句时保留 de：estoy seguro de que…；漏掉 de 叫 queísmo。',
    trans: '我确信明天会是好天气。',
  },
  cloze: {
    slot: 4,
    sub: '事件推进 vs 背景描写',
    text: 'El verano pasado mi novio y yo ___ (viajar) a Perú. Mientras ___ (subir) a Machu Picchu, ___ (empezar) a llover y tuvimos que refugiarnos en una cueva.',
    gaps: [
      { answer: 'viajamos', base: 'viajar', why: '已完成的整段经历，用简单过去' },
      { answer: 'subíamos', base: 'subir', why: 'mientras 引出进行中的背景动作，用过去未完成' },
      { answer: 'empezó', base: 'empezar', why: '打断背景的一次性事件，用简单过去' },
    ],
    hint: '区分背景动作和推进情节的事件',
    expl: '背景用过去未完成，推进情节的事件用简单过去。',
    trans: '去年夏天我和男朋友去了秘鲁。我们正往马丘比丘上爬时下起了雨，只好躲进一个山洞。',
  },
};

/** 所有题都要守的红线（出题、篇章都带上） */
export const RED_LINES = [
  '省略主语时，用前文、代词、称呼或其他动词锁死唯一人称：过去未完成、虚拟式现在 / 过去、条件式的 yo 与 él / ella / usted 同形，不能换个默认主语就让另一个选项也成立。',
  '虚拟式过去时的 -ra 和 -se 两种写法是等价的，不能同时出现在选项里；需要时统一用 -ra。',
  '四个选项要平行：同为单词，或同一结构的短语，长短相近；不能只有正确项多出从句、副词或标点。',
];

const exampleFor = (skill: Skill, format: Format): RawItem | undefined =>
  skill.examples.find((e) => guessFormat(e) === format) || skill.examples[0];

const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n)}…` : s);
/** 写进一行指派里的文字：去掉换行和会打断格式的书名号 */
const inline = (s: string) => normField(s).replace(/[「」]/g, '');

const triggerOf = (slot: Pick<Slot, 'skill' | 'trigger'> | Pick<Item, 'skill' | 'trigger'>): Trigger | undefined =>
  slot.trigger ? (skillById(slot.skill)?.triggers ?? []).find((t) => t.id === slot.trigger) : undefined;
const recipeOf = (slot: Slot): Recipe | undefined => (slot.recipe ? (skillById(slot.skill)?.recipes ?? []).find((r) => r.id === slot.recipe) : undefined);

/** 专八卷里出到专四的基础触发结构：要求在判断层面加难，而不是换生僻词 */
export const HARDEN_NOTE = '（基础结构，按专八加难：线索不放显眼的标志词，要读懂上下文或从句才能判断；干扰项取高年级仍会错的那个）';
const hardenFor = (trigger: Trigger | undefined, level: Level | undefined) => (level === 8 && trigger && trigger.level !== 8 ? HARDEN_NOTE : '');

const slotLine = (level?: Level) => (slot: Slot, i: number): string => {
  const trigger = triggerOf(slot);
  const recipe = recipeOf(slot);
  const parts = [
    `考点「${inline(skillName(slot.skill))}」`,
    slot.sub ? `细项「${inline(slot.sub)}」` : '',
    trigger ? `触发结构「${inline(trigger.name)}」${hardenFor(trigger, level)}` : '',
    recipe ? `干扰项配方「${inline(recipe.name)}：${inline(recipe.desc)}」` : '',
    `题型「${FORMAT_LABEL[slot.format]}」`,
    slot.scene ? `场景「${inline(slot.scene)}」` : '',
    slot.anchor ? `背景名词「${inline(slot.anchor)}」` : '',
  ].filter(Boolean);
  let line = `slot ${i + 1}：${parts.join(' · ')}`;
  if (slot.ref) {
    line += `\n  参照原题：${clip(slot.ref.text, 160)}（答案：${clip(answerSummary(slot.ref), 60)}）\n  要求：考同一个点、用同一种干扰方式，但换成全新的情节和人物，不得沿用原句的词汇骨架。`;
  }
  return line;
};

/**
 * 出题提示词（docs/grammar-v2.md §5）。slots 的顺序就是输出顺序；每行 JSON 带 "slot"（从 1 开始）。
 * 只带本组涉及考点的 guide / traps / avoid 和每考点 1 道示范题；avoid：本组已出过的题干（只防本组撞句）。
 */
export const buildGenPrompt = (slots: Slot[], level: Level, avoid: string[], opts: { brainstorm?: boolean } = {}): string => {
  const skills: Skill[] = [];
  for (const s of slots) {
    const sk = skillById(s.skill);
    if (sk && !skills.includes(sk)) skills.push(sk);
  }
  const formats = [...new Set(slots.map((s) => s.format))];
  const hasRecipe = slots.some((s) => s.recipe);
  const hasSeed = slots.some((s) => s.anchor || s.scene);

  const skillBlocks = skills
    .map((sk) => {
      const fmt = slots.find((s) => s.skill === sk.id)!.format;
      const ex = exampleFor(sk, fmt);
      const avoidList = (sk.avoid ?? []).filter(Boolean);
      return [
        `◆ ${sk.name}（${sk.es}）`,
        sk.guide,
        `典型错误：${sk.traps.join('；')}`,
        avoidList.length ? `不要这样出：${avoidList.join('；')}` : '',
        ex ? `示范（只示意结构，不要模仿内容）：${JSON.stringify(ex)}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n');

  const avoidList = avoid.filter(Boolean).slice(-12);
  const avoidBlock = avoidList.length ? `\n【本组已有，换别的情节】\n${avoidList.map((t) => `- ${clip(normField(t), 70)}`).join('\n')}\n` : '';

  return `请按下面的${GEN_MARKER}逐个出题，共 ${slots.length} 道。

${LEVEL_DESC[level]}

【考点要求】
${skillBlocks}

${GEN_MARKER}
${slots.map(slotLine(level)).join('\n')}

【题型规则】
${formats.map((f) => `- ${FORMAT_RULES[f]}`).join('\n')}

【格式示范】（只说明 JSON 结构，不要模仿内容）
${formats.map((f) => JSON.stringify(FORMAT_EXAMPLES[f])).join('\n')}

【写法】
- 每题严格按指派：考指定的触发结构${hasRecipe ? '，错误选项（改错题的那处错误）按指定的干扰项配方来；配方和触发结构实在搭不上时，以触发结构为准，从典型错误里取' : ''}。
${hasSeed ? '- 情节放在指定场景里，背景里自然用到背景名词（只作背景，不要挖空它；用不自然就换成同场景的相近名词）。\n' : ''}- 先有真实的交际目的，再把语法点藏进语境；句子要像母语者会说的话。
${RED_LINES.map((r) => `- ${r}`).join('\n')}
${avoidBlock}
【输出】
- 正好 ${slots.length} 行，按 slot 顺序，每行一个 JSON 对象：{"slot":编号,${opts.brainstorm ? '"ideas":[…],' : ''}"sub":"细项","text":"…","gaps":[…],"hint":"…","expl":"…","trans":"…"}，单选另加 "distractors"。${
    opts.brainstorm
      ? `
- 先构思再写：ideas 放在最前面，列 3 个能用在这个出题位的情节，每个写成 {"idea":"一句中文","p":0.4}，p 是这种情节在同类练习题里出现的大致概率。去掉 p 最高的那个，在剩下两个里挑写出来最自然的一个出题。少见不是目的，句子必须地道。`
      : ''
  }
- 不要 JSON 数组的方括号，不要 Markdown 代码块，不要任何说明文字；写完一题立即换行写下一题。
- 西语正字法必须准确：重音符号、ñ、¿ ¡、大小写。
- 答案必须唯一：写完每题自己再做一遍；若有第二个答案也说得通，改写题干直到唯一，或把同样正确的写法放进 alts（单选题不允许两个选项都对）。
- 单选的四个选项长短、形式要相近，不能让正确选项一眼看出来。
- hint：中文，指出判断的入口但不泄露答案；expl：1–2 句中文，说清触发点，并指出一个常见误选为什么错；trans：整段中文翻译。`;
};

// ---------------------------------------------------------------------------
// 审题
// ---------------------------------------------------------------------------

export const VERIFY_SYSTEM =
  '你是一名严格的西班牙语考试审题老师。你会像考生一样独立作答，再站在反方逐一检验其他选项，判断题目是否只有唯一答案、是否地道。只输出要求的 JSON。';

const LETTERS = ['A', 'B', 'C', 'D'];

/** 审题提示词（§7）：只给裸题 + 该题触发结构的规则卡；不给答案、解析、翻译 */
export const buildVerifyPrompt = (item: Item): string => {
  const sk = skillById(item.skill);
  const trigger = triggerOf(item);
  const head = `${VERIFY_MARKER}请像考生一样独立完成下面这道西语题，然后判断它是否合格。
考点：${sk ? sk.name : item.skill}　题型：${FORMAT_LABEL[item.format]}　难度：${item.level === 8 ? '专八' : '专四'}${trigger ? `\n判断依据：${trigger.rule}` : ''}`;
  let body: string;
  let answerRule: string;
  const isChoice = item.format === 'choice';
  if (isChoice) {
    body = `题目：${item.text}\n选项：\n${(item.gaps[0].options || []).map((o, i) => `${LETTERS[i]}. ${o}`).join('\n')}`;
    answerRule = 'answers 只写一项：你选的选项原文（不要只写字母）。';
  } else if (item.format === 'fill') {
    body = `题目：${item.text}\n（在 ___ 处填入合适的形式；如果这里不需要填任何词，写 "-"）`;
    answerRule = 'answers 只写一项：填进 ___ 的内容。';
  } else if (item.format === 'cloze') {
    body = `短文：${item.text}\n（共 ${item.gaps.length} 个空，括号里是需要变形的原形）`;
    answerRule = `answers 按空格顺序写 ${item.gaps.length} 项，每项只写填进去的内容。`;
  } else {
    body = `句子：${item.text}\n（这句话里恰好有一处语法或用词错误，涉及 1–3 个词）`;
    answerRule = 'answers 写两项：["错误部分的原文", "改正后的写法"]。';
  }
  const shape = isChoice
    ? '{"answers":[…],"defense":{"另一个选项原文":{"valid":false,"why":"…"}},"ambiguous":false,"leak":false,"natural":5,"reason":"一句中文"}'
    : '{"answers":[…],"ambiguous":false,"natural":5,"reason":"一句中文"}';
  return `${head}

${body}

只输出一个 JSON：${shape}
- ${answerRule}${
    isChoice
      ? `
- defense：你没选的三个选项逐个尽力为它辩护：放进这句话里有没有说得通的读法？valid 只在确实也成立时写 true，why 写一句中文。`
      : ''
  }
- ambiguous：有任何其他选项或其他写法也站得住、题目本身还有别的错误、或没有正确答案，写 true。${
    isChoice
      ? `
- leak：只看选项形式（长短、拼写、与题干的搭配痕迹）就能猜出答案时写 true。考不规则变位拼写、三个错误选项是规则化假词的题不算泄露。`
      : ''
  }
- natural：1–5 分，填入正确答案后整句是否地道自然（5 = 母语者会这样说）。
- reason：一句中文，说明主要问题；没有问题就写“无”。`;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
const extractVerdictObject = (text: string): any | null => {
  const { answer } = splitThinking(text);
  const cleaned = answer.replace(/```(?:json)?/gi, '');
  const parser = new JsonObjectStream();
  const objs = parser.push(cleaned).filter((o): o is Record<string, unknown> => !!o && typeof o === 'object');
  const withAnswers = objs.filter((o) => 'answers' in o || 'answer' in o || 'ambiguous' in o);
  return withAnswers.length ? withAnswers[withAnswers.length - 1] : null;
};

const fold = (s: string) => normField(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * 在选项里找审题写的那一项：先比原文（不分大小写），再比去掉重音的写法（审题常把 salió 写成 salio）。
 * 去重音后有两项撞车（tu / tú、si / sí）就不认，免得认错。
 */
const matchOption = (options: string[], s: string): string | undefined => {
  const lower = normField(s).toLowerCase();
  const exact = options.find((o) => normField(o).toLowerCase() === lower);
  if (exact) return exact;
  const f = fold(s);
  const hits = options.filter((o) => fold(o) === f);
  return hits.length === 1 ? hits[0] : undefined;
};

/** 把审题模型写的选项（可能是 “B”、“B. llegaba”、“llegaba”、没写重音的 “llego”）还原成选项原文 */
const resolveChoice = (raw: string, item: Pick<Item, 'gaps'>): string => {
  const options = item.gaps[0].options || [];
  const t = normField(raw);
  // 选项原文优先：介词 “a” 本身就是一个选项，不能当成字母 A
  const exact = options.find((o) => o === t);
  if (exact) return exact;
  const only = /^([A-Da-d])[.)、:：]?$/.exec(t);
  if (only) return options[LETTERS.indexOf(only[1].toUpperCase())] ?? t;
  const prefixed = /^([A-Da-d])[.)、:：]\s*(.+)$/.exec(t);
  if (prefixed) return matchOption(options, prefixed[2]) ?? options[LETTERS.indexOf(prefixed[1].toUpperCase())] ?? prefixed[2];
  return matchOption(options, t) ?? t;
};

/** 一个空的反方辩护，统一成 [选项, 判断] 列表。兼容 {opt: false}、[{opt: false}, …]、[{option, valid}, …] */
const defenseEntries = (d: unknown): [string, unknown][] => {
  if (!d || typeof d !== 'object') return [];
  if (!Array.isArray(d)) return Object.entries(d as Record<string, unknown>);
  const out: [string, unknown][] = [];
  for (const x of d) {
    if (!x || typeof x !== 'object') continue;
    const r = x as Record<string, unknown>;
    if ('option' in r || 'opcion' in r || 'key' in r) out.push([String(r.option ?? r.opcion ?? r.key ?? ''), r]);
    else out.push(...Object.entries(r));
  }
  return out;
};

const truthy = (v: unknown) => v === true || /^(true|yes|是)$/i.test(String(v ?? '').trim());

/** 反方辩护里被判“也成立”的选项（不算标准答案本身） */
const validDefenses = (defense: unknown, item: Item, picked: string): string[] => {
  if (!defense || typeof defense !== 'object') return [];
  const options = item.gaps[0].options || [];
  const out: string[] = [];
  for (const [key, val] of defenseEntries(defense)) {
    const ok = val && typeof val === 'object' ? truthy((val as any).valid) : truthy(val);
    if (!ok) continue;
    const opt = resolveChoice(key, item);
    const known = matchOption(options, opt) ?? opt;
    if (checkItem(item, [known]).verdict === 'right' || known === picked) continue;
    out.push(known);
  }
  return out;
};

/** 反方辩护覆盖了几个“没选的选项”（审题必须逐个检查，漏写视为审题不合格） */
const defendedCount = (defense: unknown, item: Item, picked: string): number => {
  if (!defense || typeof defense !== 'object') return 0;
  const options = item.gaps[0].options || [];
  const hit = new Set<string>();
  for (const [k] of defenseEntries(defense)) {
    const opt = resolveChoice(k, item);
    const known = matchOption(options, opt);
    if (known && known !== picked) hit.add(known);
  }
  return hit.size;
};

/**
 * 解析审题结果 → VerifyResult。判定顺序：无法解析 → 答案不一致 → 有歧义（ambiguous 或 defense 里有 valid）
 * → 选项泄露 → 不地道（natural < 4）→ 通过。只差重音的作答（非单选）算一致，常见于模型笔误。
 */
export const parseVerify = (text: string, item: Item): VerifyResult => {
  const obj = extractVerdictObject(text);
  if (!obj) return { pass: false, code: 'unparsable', reason: '审题结果无法解析' };
  let answers: string[] = Array.isArray(obj.answers) ? obj.answers.map((a: unknown) => normField(a)) : obj.answers != null ? [normField(obj.answers)] : obj.answer != null ? [normField(obj.answer)] : [];
  if (item.format === 'fix' && answers.length === 1) {
    const parts = answers[0].split(/\s*(?:→|->|=>)\s*/);
    if (parts.length === 2) answers = parts;
  }
  if (item.format === 'choice' && answers.length) answers = [resolveChoice(answers[0], item)];
  const reason = normField(obj.reason).replace(/^无[。.]?$/, '');
  if (!answers.length || answers.every((a) => !a)) {
    if (truthy(obj.ambiguous)) return { pass: false, code: 'ambiguous', reason: reason || '审题认为有歧义' };
    return { pass: false, code: 'unparsable', reason: '审题没有给出答案' };
  }
  const check = checkItem(item, answers);
  const same = check.verdict === 'right' || (check.verdict === 'accent' && item.format !== 'choice');
  if (!same) return { pass: false, code: 'mismatch', reason: `审题作答「${answers.join(' / ')}」与标准答案「${answerSummary(item)}」不一致` };
  if (truthy(obj.ambiguous)) return { pass: false, code: 'ambiguous', reason: reason || '审题认为有歧义' };
  if (item.format === 'choice') {
    const also = validDefenses(obj.defense, item, answers[0]);
    if (also.length) return { pass: false, code: 'ambiguous', reason: `「${also.join(' / ')}」也说得通` };
    // 审题必须逐个为没选的选项辩护；偷懒漏写等于没审
    if (defendedCount(obj.defense, item, answers[0]) < (item.gaps[0].options || []).length - 1) return { pass: false, code: 'unparsable', reason: '审题没有逐个检查其他选项' };
    if (truthy(obj.leak)) return { pass: false, code: 'leak', reason: reason || '看选项形式就能猜出答案' };
  }
  const natural = Number(obj.natural);
  if (Number.isFinite(natural) && natural >= 1 && natural <= 5 && natural < 4) return { pass: false, code: 'unnatural', reason: reason || `地道程度 ${natural} 分` };
  return { pass: true, reason };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

// ---------------------------------------------------------------------------
// 篇章（模拟考试）
// ---------------------------------------------------------------------------

export const PASSAGE_SYSTEM =
  '你是为中文母语的西班牙语专业学生命制专四（EEE4）、专八（EEE8）试卷的资深教师。你写的短文要像真题：内容真实连贯，空格考点明确、答案唯一。严格按要求只输出一个 JSON 对象。';

export const PASSAGE_VERIFY_SYSTEM =
  '你是一名严格的西班牙语考试审题老师。你会像考生一样独立做完整篇短文，再逐空检查是否只有唯一答案。只输出要求的 JSON。';

export interface PassageAsk {
  /** 卷面上这一部分的名字，例如 “冠词与介词” */
  section: string;
  format: 'choice' | 'fill';
  level: Level;
  slots: Slot[];
  /** 词数要求，例如 “220–300” */
  words: string;
  scene?: string;
  anchor?: string;
  /** 本卷已有的短文开头（换情节用） */
  avoid?: string[];
  /** 真实文章节选：在原文上挖空，不另写短文 */
  original?: string;
}

const passageSlotLine = (level: Level) => (slot: Slot, i: number): string => {
  const trigger = triggerOf(slot);
  const recipe = recipeOf(slot);
  return `${i + 1}. ${[
    `考点「${inline(skillName(slot.skill))}」`,
    slot.sub ? `细项「${inline(slot.sub)}」` : '',
    trigger ? `触发结构「${inline(trigger.name)}」${hardenFor(trigger, level)}` : '',
    recipe ? `干扰项配方「${inline(recipe.name)}：${inline(recipe.desc)}」` : '',
  ]
    .filter(Boolean)
    .join(' · ')}`;
};

/** 篇章出题提示词：一篇短文，空数 = 指派数；每个空在 JSON 里用 "slot" 指明考的是哪条指派 */
export const buildPassagePrompt = (ask: PassageAsk): string => {
  const n = ask.slots.length;
  const skills: Skill[] = [];
  for (const s of ask.slots) {
    const sk = skillById(s.skill);
    if (sk && !skills.includes(sk)) skills.push(sk);
  }
  const skillBlocks = skills
    .map((sk) => {
      const avoidList = (sk.avoid ?? []).filter(Boolean);
      return [`◆ ${sk.name}（${sk.es}）`, sk.guide, `典型错误：${sk.traps.join('；')}`, avoidList.length ? `不要这样出：${avoidList.join('；')}` : ''].filter(Boolean).join('\n');
    })
    .join('\n\n');
  const isChoice = ask.format === 'choice';
  const gapRule = isChoice
    ? `- 每个空四选一：options 正好 4 个且包含 answer 原文；3 个错误选项按该空的干扰项配方来，放进这个语境里必须确实错误。不需要填词的空 answer 写 "-"（"-" 也可以作为别的空的干扰项）。`
    : `- 每个空后紧跟 (原形)，例如 ___ (llegar)；answer 只写这个动词变位后的形式（复合时态写完整，如 había llegado；代词式动词带上代词，如 se levantó）；同样正确的其他写法放进 alts。`;
  const shape = isChoice ? '{"slot":指派编号,"answer":"…","options":["…","…","…","…"],"why":"…"}' : '{"slot":指派编号,"answer":"…","base":"原形","alts":[],"why":"…"}';
  const avoid = (ask.avoid || []).filter(Boolean);
  if (ask.original) return buildOriginalPassagePrompt(ask, n, skillBlocks, gapRule, shape);
  return `${PASSAGE_MARKER}请写一篇西语短文，用作${ask.level === 8 ? '专八' : '专四'}模拟考试「${ask.section}」部分的试题。

${LEVEL_DESC[ask.level]}

【短文】
- 体裁从叙事、日记、书信或邮件、对话、新闻报道、说明文里选一种，内容连贯有起承转合，不要写成互不相关的句子。
${ask.scene ? `- 场景：${inline(ask.scene)}${ask.anchor ? `；背景里自然用到 ${inline(ask.anchor)}（只作背景，不要挖空它）` : ''}。\n` : ''}- 长度 ${ask.words} 个词；正好 ${n} 个空，空写作 ___；空分散在全文，一句里最多两个空。
${avoid.length ? `- 本卷别的短文已经写过：${avoid.map((t) => `“${clip(normField(t), 40)}”`).join('、')}，换一个完全不同的情节。\n` : ''}
【空位指派】共 ${n} 条，每条恰好用一次，在文中的先后按情节自由安排：
${ask.slots.map(passageSlotLine(ask.level)).join('\n')}

【考点要求】
${skillBlocks}

【每个空】
${gapRule}
- why：一句中文，点明这个空的判断依据。
- 写完后自己从头做一遍：每个空只能有一个正确答案；有第二个说得通的答案就改写上下文。
${RED_LINES.map((r) => `- ${r}`).join('\n')}

【输出】只输出一个 JSON 对象，不要代码块，不要任何说明：
{"text":"整篇短文","gaps":[${shape},…]}
- gaps 按空在文中出现的顺序排列，正好 ${n} 项；slot 写这个空对应的指派编号。
- 西语正字法必须准确：重音符号、ñ、¿ ¡、大小写。`;
};

/** 真实文章挖空：原文一字不改，只把词换成 ___；程序会把答案填回去逐字比对 */
const buildOriginalPassagePrompt = (ask: PassageAsk, n: number, skillBlocks: string, gapRule: string, shape: string): string => {
  const isChoice = ask.format === 'choice';
  return `${PASSAGE_MARKER}下面是一篇真实西语文章的节选。请直接在原文上挖空，用作${ask.level === 8 ? '专八' : '专四'}模拟考试「${ask.section}」部分的试题。不要另写短文。

${LEVEL_DESC[ask.level]}

【原文】
<<<
${ask.original}
>>>

【挖空规则】
- 原文一字不改：除了挖掉的词换成 ___${isChoice ? '' : ' (原形)'} 以外，其他所有字符（用词、标点、大小写）都必须和原文完全一样。程序会把 answer 填回去和原文逐字比对，对不上整篇作废。
${
  isChoice
    ? `- 每个空挖掉原文里的一个词，或一个固定短语（如 a pesar de）；answer 写被挖掉的原文。也可以在原文没有词的地方留一个空、answer 写 "-"（考“这里不需要冠词 / 介词”），这种空最多 2 个。`
    : `- 每个空挖掉原文里的一个变位动词：复合时态整个挖掉（如 había llegado），代词式动词连同代词（如 se levantó）；空后紧跟 (原形)；answer 写原文里的形式。`
}
- 正好 ${n} 个空，分散在全文，一句里最多两个空；不挖人名、地名、数字。

【空位指派】共 ${n} 条，每条恰好用一次。按指派在原文里找合适的位置；原文里实在找不到的指派，改挖下面考点要求范围内的别的词，slot 仍写这条指派的编号：
${ask.slots.map(passageSlotLine(ask.level)).join('\n')}

【考点要求】
${skillBlocks}

【每个空】
${gapRule}
- why：一句中文，点明这个空的判断依据。
- 挖完后自己从头做一遍：每个空只能有一个正确答案；有第二个说得通的答案，就换一个位置挖（不能改原文）。
${RED_LINES.map((r) => `- ${r}（原文改不了，就挑能做到这一点的位置）`).join('\n')}

【输出】只输出一个 JSON 对象，不要代码块，不要任何说明：
{"text":"挖好空的全文","gaps":[${shape},…]}
- gaps 按空在文中出现的顺序排列，正好 ${n} 项；slot 写这个空对应的指派编号。`;
};

/** 篇章审题：只给短文和选项，不给答案 */
/** 短文里的空依次编号：___ → (1)___ */
const numberGaps = (text: string) => {
  let i = 0;
  return text.replace(/___/g, () => `(${++i})___`);
};

const optionLines = (p: Passage) => p.gaps.map((g, k) => `${k + 1}. ${(g.options || []).map((o, j) => `${LETTERS[j]}. ${o === '-' ? '（不填）' : o}`).join('  ')}`).join('\n');

/** 每个空的判断依据（触发结构的规则卡，不含答案） */
const ruleLines = (p: Passage) =>
  p.gaps
    .map((g, k) => {
      const t = triggerOf(g);
      return t ? `${k + 1}. ${t.rule}` : '';
    })
    .filter(Boolean)
    .join('\n');

/** 篇章审题：只给短文、选项和每空的规则卡，不给答案。选择空要逐个为没选的选项辩护。 */
export const buildPassageVerifyPrompt = (p: Passage, section: string): string => {
  const isChoice = p.format === 'choice';
  const rules = ruleLines(p);
  const shape = isChoice
    ? '{"answers":["…",…],"defense":[{"没选的选项原文":false,…},…],"ambiguous":[空号],"natural":5,"reason":"一句中文"}'
    : '{"answers":["…",…],"ambiguous":[空号],"natural":5,"reason":"一句中文"}';
  return `${PASSAGE_VERIFY_MARKER}请像考生一样独立做完下面这篇短文的 ${p.gaps.length} 个空，然后逐空判断是否只有唯一答案。
考试：${p.level === 8 ? '专八' : '专四'} · ${section}

短文：${numberGaps(p.text)}${isChoice ? `\n选项：\n${optionLines(p)}` : ''}${rules ? `\n\n判断依据（每空一条，只讲规则）：\n${rules}` : ''}

只输出一个 JSON：${shape}
- answers：按空号顺序写 ${p.gaps.length} 项，${isChoice ? '写你选的选项原文（不填写 "-"）' : '写填进去的形式'}。${
    isChoice
      ? `
- defense：按空号顺序写 ${p.gaps.length} 个对象；每个对象的键是这一空你没选的三个选项原文，值写 true（放进去也说得通）或 false。每一空都要写全三个。`
      : ''
  }
- ambiguous：其他${isChoice ? '选项' : '写法'}也说得通、或没有正确答案的空号（数字），没有就写 []。
- natural：1–5 分，填好后整篇是否地道自然。
- reason：一句中文，说明主要问题；没有问题写“无”。`;
};

export interface PassageVerdict {
  parsed: boolean;
  /** 没通过的空（从 0 开始） */
  failed: number[];
  /** 审题给出的不同答案：空 → 答案 */
  alt: Record<number, string>;
  /** 每个没通过的空的原因（返修时告诉出题模型） */
  notes: Record<number, string>;
  natural: number | null;
  reason: string;
}

export const parsePassageVerify = (text: string, p: Passage): PassageVerdict => {
  const obj = extractVerdictObject(text);
  const all = p.gaps.map((_, i) => i);
  if (!obj || !Array.isArray(obj.answers)) return { parsed: false, failed: all, alt: {}, notes: {}, natural: null, reason: '审题结果无法解析' };
  const answers: string[] = obj.answers.map((a: unknown) => normField(a));
  const failed = new Set<number>();
  const alt: Record<number, string> = {};
  const notes: Record<number, string> = {};
  const note = (i: number, why: string) => {
    failed.add(i);
    if (!notes[i]) notes[i] = why;
  };
  // defense 可能是按空排的数组，也可能是按题号（从 1 或 0 起）作键的对象
  const rawDef = obj.defense;
  const defenseOf = (i: number): unknown => {
    if (Array.isArray(rawDef)) return rawDef[i];
    if (!rawDef || typeof rawDef !== 'object') return undefined;
    const o = rawDef as Record<string, unknown>;
    return o[String(i + 1)] ?? o[String(i)];
  };
  p.gaps.forEach((g, i) => {
    let a = answers[i] ?? '';
    if (p.format === 'choice') a = resolveChoice(a, { gaps: [g] });
    const v = a ? checkGap(g, a, p.format) : 'wrong';
    if (v === 'wrong') {
      if (a) alt[i] = a;
      note(i, a ? `审题选了「${a === '-' ? '不填' : a}」` : '审题没有作答');
      return;
    }
    if (p.format !== 'choice') return;
    // 反方辩护：三个没选的选项都要检查到；有一个“也成立”就是歧义
    const opts = (g.options || []).filter((o) => o !== g.answer);
    const seen = new Set<string>();
    const also: string[] = [];
    for (const [k, val] of defenseEntries(defenseOf(i))) {
      const r = resolveChoice(k, { gaps: [g] });
      const o = opts.find((x) => x === r || (x === '-' && /不填/.test(r))) ?? matchOption(opts, r);
      if (!o) continue;
      seen.add(o);
      if (val === true || (val && typeof val === 'object' && truthy((val as { valid?: unknown }).valid)) || /^(true|是)$/i.test(String(val))) also.push(o);
    }
    if (also.length) note(i, `「${also.map((o) => (o === '-' ? '不填' : o)).join(' / ')}」也说得通`);
    else if (seen.size < opts.length) note(i, '审题没有逐个检查其他选项');
  });
  const amb: unknown[] = Array.isArray(obj.ambiguous) ? obj.ambiguous : [];
  for (const k of amb) {
    const n = Number(k);
    if (Number.isInteger(n) && n >= 1 && n <= p.gaps.length) note(n - 1, '审题认为有歧义');
  }
  const natural = Number(obj.natural);
  return {
    parsed: true,
    failed: [...failed].sort((a, b) => a - b),
    alt,
    notes,
    natural: Number.isFinite(natural) && natural >= 1 && natural <= 5 ? natural : null,
    reason: normField(obj.reason).replace(/^无[。.]?$/, ''),
  };
};

/**
 * 篇章返修：只改有问题的空所在的句子，其他句子、空的顺序和 slot 不变。
 * problems：空（从 0 开始）→ 问题。
 */
export const buildPassageRepairPrompt = (p: Passage, section: string, problems: Record<number, string>): string => {
  const isChoice = p.format === 'choice';
  const gaps = p.gaps.map((g) => {
    const o: Record<string, unknown> = { slot: g.slot, answer: g.answer };
    if (isChoice) o.options = g.options;
    else {
      o.base = g.base;
      if (g.alts.length) o.alts = g.alts;
    }
    if (g.why) o.why = g.why;
    return o;
  });
  const list = Object.entries(problems)
    .map(([i, why]) => `- 第 ${Number(i) + 1} 空：${why}`)
    .join('\n');
  return `${PASSAGE_REPAIR_MARKER}下面这篇${p.level === 8 ? '专八' : '专四'}模拟考试「${section}」短文，审题发现有几个空不止一个答案或有别的问题。请只返修这几个空：
${list}

返修方法：改写这几个空所在的句子（换说法、补上能锁定唯一答案的线索，或者换掉站得住的那个错误选项），让答案唯一；其他句子一字不改。空的总数、先后顺序和每个空的 slot 都不变。
${RED_LINES.map((r) => `- ${r}`).join('\n')}

原文（空号只为对照，输出时空仍写作 ___）：
${numberGaps(p.text)}

原来的 gaps：${JSON.stringify(gaps)}

【输出】只输出一个 JSON 对象，结构与原来相同：{"text":"整篇短文","gaps":[…]}，不要代码块，不要说明。`;
};

// ---------------------------------------------------------------------------
// 答疑
// ---------------------------------------------------------------------------

const PRONOUN_NOTE = '这道题涉及代词：回答时必须点明代词的功能（宾格、普通与格、利益与格 / 感情与格 / 受影响者与格、自复代词或代词合并）。';

export const buildCoachPrompt = (item: Item, answer: Answer, question: string): string => {
  const sk = skillById(item.skill);
  const options = item.format === 'choice' && item.gaps[0].options ? `选项：${item.gaps[0].options.join(' / ')}\n` : '';
  const userAnswer = answer.some((a) => normField(a)) ? answerText(item, answer) : '（未作答）';
  const pronoun = item.skill === 'obj-pron' || item.skill === 'pronominal' || item.skill === 'se' ? `\n${PRONOUN_NOTE}` : '';
  const chosenNote = item.format === 'choice' && item.distractors?.[normField(answer[0])] ? `\n这个错误选项的已知问题：${item.distractors[normField(answer[0])]}` : '';
  return `你是一名为中文学习者授课的西语老师，正在给学生答疑。
考点：${sk ? sk.name : item.skill}${item.sub ? ` · ${item.sub}` : ''}　题型：${FORMAT_LABEL[item.format]}
题目："${item.text}"
${options}正确答案：${answerSummary(item)}
学生的作答：${userAnswer}
已有解析：${item.expl || '（无）'}${chosenNote}

学生的问题：${normField(question) || '请再讲讲这道题。'}

请用中文回答，控制在 200 字以内：先直接回答学生的问题，再给出一个能帮助区分的对比例句（西语 + 中文）。
不要只写“根据上下文”“固定搭配”“注意语境”这类空话。${pronoun}`;
};
