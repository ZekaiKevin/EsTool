// 句子翻译：出题、批改的提示词和结果解析（纯函数）。
import { isYes, readScore } from '../ai/reply';
import { DIR_LABEL, sentenceId, type TransDir, type TransGrade, type TransLevel, type TransPoint, type TransSentence } from './model';

export const GEN_MARKER = '【翻译出题】';
export const GRADE_MARKER = '【翻译批改】';

export const GEN_SYSTEM = '你是为中文母语的西班牙语专业学生命制专四、专八翻译练习的资深教师。句子要自然、像真实语料，每句都有明确的考查要点。严格按要求输出，不要多余文字。';
export const GRADE_SYSTEM = '你是一名严格但公正的西班牙语翻译阅卷老师。逐条核对要点，指出所有语法、用词、拼写和重音错误；只要意思准确、语法正确，和参考译文措辞不同也不扣分。只输出要求的 JSON。';

const LEVEL = { 4: '专四（相当于 B1–B2）', 8: '专八（相当于 C1）' } as const;
const zhLen = (l: TransLevel) => (l === 8 ? [20, 70] : [12, 40]);
const esLen = (l: TransLevel) => (l === 8 ? [15, 45] : [8, 30]);

export const countEs = (s: string) => s.split(/\s+/).filter((w) => /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(w)).length;
export const countZh = (s: string) => (s.match(/[一-鿿]/g) || []).length;

export interface GenAsk {
  dir: TransDir;
  level: TransLevel;
  n: number;
  /** 考点（空 = 不限，按等级常考的分散出） */
  topics: string[];
  /** 最近出过的原句（避免重复） */
  avoid?: string[];
  /** 西译中：语料库里挑好的原句，只要写译文和要点 */
  given?: string[];
}

export const buildGenPrompt = (a: GenAsk): string => {
  const zhes = a.dir === 'zh-es';
  const [lo, hi] = zhes ? zhLen(a.level) : esLen(a.level);
  const topicLine = a.topics.length ? `考点从这几项里选，尽量分散：${a.topics.join('、')}。` : `考点按${a.level === 8 ? '专八' : '专四'}常考的语法结构和表达分散安排。`;
  const avoid = (a.avoid || []).filter(Boolean).slice(-12);
  const head = a.given
    ? `${GEN_MARKER}${DIR_LABEL[a.dir]} · ${a.level === 8 ? '专八' : '专四'} · ${a.given.length} 句\n下面是从真实西语文章里挑出的句子，原句一字不改。请为每句写中文参考译文和考查要点：\n${a.given.map((s, i) => `${i + 1}. ${s}`).join('\n')}`
    : `${GEN_MARKER}${DIR_LABEL[a.dir]} · ${a.level === 8 ? '专八' : '专四'} · ${a.n} 句\n请写 ${a.n} 个${zhes ? '中文' : '西班牙语'}句子，供学生${zhes ? '译成西班牙语' : '译成中文'}。难度：${LEVEL[a.level]}。\n- 每句 ${lo}–${hi} 个${zhes ? '汉字' : '词'}，内容贴近日常、校园、社会、文化话题，自然地道，不要教科书腔。\n- ${topicLine}${zhes ? '\n- 中文句子要逼出目标结构：比如“要不是……”逼出条件句的虚拟式，“即使……也……”逼出 aunque + 虚拟式。' : ''}${avoid.length ? `\n- 不要和这些句子重复或相似：${avoid.map((s) => `“${s.slice(0, 30)}”`).join('、')}` : ''}`;
  return `${head}

【每句】
- ref：${zhes ? '标准西语译文（正字法准确：重音、ñ、¿ ¡）' : '通顺准确的中文译文'}；alt：另一种同样正确的译法（没有就写 ""）。
- points：2–4 个考查要点，每个是 {"k":"要点（含答案，批改时用）","hint":"作答时给学生看的提示（不能泄露答案）"}。
  例：{"k":"si + 虚拟式过去完成：si no me lo hubieras recordado","hint":"“要不是……”的条件句"}
- topic：这句主要考的考点（${zhes ? '如“条件句”“虚拟式”' : '如“长句拆分”“习语与搭配”'}）。

【输出】每句一个 JSON 对象，一行一个，不要代码块，不要编号：
{"src":"原句","ref":"…","alt":"…","points":[{"k":"…","hint":"…"}],"topic":"…"}`;
};

const str = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

/** 一句出题结果 → TransSentence；不合格返回 null */
export const parseGenObject = (raw: unknown, dir: TransDir, level: TransLevel, origin: TransSentence['origin']): TransSentence | null => {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const src = str(r.src);
  const ref = str(r.ref);
  if (!src || !ref) return null;
  const points: TransPoint[] = (Array.isArray(r.points) ? r.points : [])
    .map((p) => (p && typeof p === 'object' ? { k: str((p as Record<string, unknown>).k), hint: str((p as Record<string, unknown>).hint) } : null))
    .filter((p): p is TransPoint => !!p && !!p.k);
  if (points.length < 1 || points.length > 5) return null;
  // 长度：原句在要求范围的一半到 1.5 倍之间
  const [lo, hi] = dir === 'zh-es' ? zhLen(level) : esLen(level);
  const n = dir === 'zh-es' ? countZh(src) : countEs(src);
  if (origin === 'ai' && (n < lo * 0.5 || n > hi * 1.5)) return null;
  for (const p of points) if (!p.hint) p.hint = p.k.split(/[：:]/)[0];
  const alt = str(r.alt);
  const s: TransSentence = { id: sentenceId(dir, src), dir, level, src, ref, points, topic: str(r.topic) || '其他', origin };
  if (alt && alt !== ref) s.alt = alt;
  return s;
};

/** 课内翻译：课本 / 老师的译文是期末的标准答案；AI 翻的只当参考 */
const buildCourseGradePrompt = (s: TransSentence, answer: string): string => {
  const c = s.course!;
  const std = c.from !== 'ai';
  return `${GRADE_MARKER}课内翻译 · 中译西（${c.book} 第 ${c.lesson} 课课后第 ${c.no} 句${std ? '，期末会考课本原句' : ''}）
原文：${s.src}
${std ? `${c.from === 'teacher' ? '老师给的' : '课本'}译文（标准答案）` : '参考译文（课本没有，由 AI 翻译，只作参考）'}：${s.ref}${s.alt ? `\n也算对的译法：${s.alt}` : ''}${s.points.length ? `\n要点：\n${s.points.map((p, i) => `${i + 1}. ${p.k}`).join('\n')}` : ''}
学生译文：${answer}

【批改】
- points：${s.points.length ? '按上面的顺序逐条判断学生是否做到（ok），note 一句中文说明。' : '没有要点，输出 []。'}
- errors：真正的错误（语法、变位、用词、搭配、拼写、重音、标点），每个 {"wrong":"学生原文里的那段","right":"改成","why":"一句中文"}；没有就 []。
- variants：${std ? '学生用了和标准答案不同、但本身正确的说法（同义词、语序、另一种结构），每个 {"yours":"学生的说法","book":"标准答案里的说法"}；不算错误，不要放进 errors；没有就 []。' : '输出 []。'}
- corrected：在学生译文基础上做最小改动得到的正确译文（只改 errors，不改 variants）。
- score：0–10 分，可以有 .5。意思准确、语法无误${std ? '、用了标准答案的关键结构' : ''} = 9–10；${std ? '没用标准答案里要考的关键结构（要点或明显的课文句型）扣 1–2 分；只是同义替换不扣分；' : ''}其他错误每处扣 0.5–1 分；意思错了不超过 4 分；没写或答非所问 0 分。
- comment：一句中文总评，点出最该注意的一处。

只输出一个 JSON 对象，不要代码块：
{"points":[],"errors":[{"wrong":"…","right":"…","why":"…"}],"variants":[{"yours":"…","book":"…"}],"corrected":"…","score":0,"comment":"…"}`;
};

export const buildGradePrompt = (s: TransSentence, answer: string): string => {
  if (s.course) return buildCourseGradePrompt(s, answer);
  const zhes = s.dir === 'zh-es';
  return `${GRADE_MARKER}${DIR_LABEL[s.dir]} · ${s.level === 8 ? '专八' : '专四'}
原文：${s.src}
参考译文：${s.ref}${s.alt ? `\n另一种译法：${s.alt}` : ''}
要点：
${s.points.map((p, i) => `${i + 1}. ${p.k}`).join('\n')}
学生译文：${answer}

【批改】
- points：按上面的顺序逐条判断学生是否做到（ok），note 一句中文说明（做到了也简单说一句）。用了别的正确说法也算做到。
- errors：要点以外的所有错误（${zhes ? '语法、用词、搭配、拼写、重音、标点' : '误译、漏译、用词不当、不通顺'}），每个 {"wrong":"学生原文里的那段","right":"改成","why":"一句中文"}；没有就 []。
- corrected：在学生译文基础上做最小改动得到的正确译文（不要换成参考译文；学生译文完全不对时才可以重写）。
- score：0–10 分，可以有 .5。意思基本对、语法无误、要点全做到 = 9–10；每漏一个要点至少扣 2 分；其他错误每处扣 0.5–1 分；意思错了不超过 4 分；没写或答非所问 0 分。
- comment：一句中文总评，点出最该注意的一处。

只输出一个 JSON 对象，不要代码块：
{"points":[{"ok":true,"note":"…"}],"errors":[{"wrong":"…","right":"…","why":"…"}],"corrected":"…","score":0,"comment":"…"}`;
};

const bare = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** 批改结果 → TransGrade；分数受要点约束：每漏一个要点上限降 2 分 */
export const parseGrade = (raw: unknown, s: TransSentence, answer: string): TransGrade | null => {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const pts = Array.isArray(r.points) ? r.points : [];
  if (pts.length < s.points.length) return null;
  const points = s.points.map((_, i) => {
    const p = (pts[i] || {}) as Record<string, unknown>;
    return { ok: isYes(p.ok), note: str(p.note) };
  });
  // 指出的错误要真的在学生的译文里（西语有得比；中文多是描述，不比）
  const written = bare(answer);
  const invented = (wrong: string) => s.dir === 'zh-es' && /[a-z]{2}/i.test(wrong) && !/[\u4e00-\u9fff]/.test(wrong) && !wrong.split(/…|\.{3}/).every((part) => written.includes(bare(part)));
  const errors = (Array.isArray(r.errors) ? r.errors : [])
    .map((e) => (e && typeof e === 'object' ? { wrong: str((e as Record<string, unknown>).wrong), right: str((e as Record<string, unknown>).right), why: str((e as Record<string, unknown>).why) } : null))
    .filter((e): e is { wrong: string; right: string; why: string } => !!e && (!!e.wrong || !!e.right) && e.wrong !== e.right && !invented(e.wrong));
  let score = readScore(r.score, 10);
  if (score == null) return null;
  const missed = points.filter((p) => !p.ok).length;
  const cap = Math.max(0, 10 - 2 * missed);
  score = Math.min(cap, score);
  if (!answer.trim()) score = 0;
  score = Math.round(score * 2) / 2;
  const g: TransGrade = { score, points, errors, corrected: str(r.corrected) || answer, comment: str(r.comment) };
  if (s.course) {
    const variants = (Array.isArray(r.variants) ? r.variants : [])
      .map((v) => (v && typeof v === 'object' ? { yours: str((v as Record<string, unknown>).yours), book: str((v as Record<string, unknown>).book) } : null))
      .filter((v): v is { yours: string; book: string } => !!v && !!v.yours && !!v.book && v.yours !== v.book);
    if (variants.length) g.variants = variants;
  }
  return g;
};

/** 分数和批语对不上：挑不出错却给低分，或者一字没改却不及格。再批一次 */
export const contradicts = (g: TransGrade, answer: string) => (!g.errors.length && g.points.every((p) => p.ok) && g.score < 8) || (g.score < 6 && !!answer.trim() && g.corrected.trim() === answer.trim());
