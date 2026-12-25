// 词库格式 v2（JSON）：每个词一个稳定 id，阴性 / 变体 / 地区 / 词性都是单独的字段，动词变位只存一份。
// 这里也负责把旧格式（LECCIÓN 单词表 + | 分隔的动词表）转成 v2，转不准的地方记进 issues 让人确认。
import { parseCsvLine, parseVocabData } from './vocab';
import { buildRegularForms } from './verbs';
import type { Example } from './examples';

export const LIBRARY_FORMAT = 'xiyu-library';

/** 词性代码（显示时再换成中文） */
export const POS_CODES = ['np', 'perif', 'm', 'f', 'm.pl', 'f.pl', 's', 'adj', 'adv', 'tr', 'intr', 'prnl', 'v.cop', 'v.imp', 'pron', 'prep', 'conj', 'interj', 'num', 'art', 'pp', 'loc', 'loc.adv', 'loc.prep', 'loc.conj', 'onom', 'frase'] as const;
export type Pos = (typeof POS_CODES)[number];

export interface WordV2 {
  /** 稳定 id：学习进度跟着它走，改顺序、插词都不影响 */
  id: string;
  /** 标准答案（阳性单数 / 原形） */
  es: string;
  /** 课本上的写法和 es 不一样时才有，如 “alegrar(se)”“despedirse (de)” */
  show?: string;
  /** 阴性形式 */
  fem?: string;
  /** 其他也算对的写法 */
  alt?: string[];
  /** 中文意思（几个义项分开） */
  cn: string[];
  pos: Pos[];
  region?: 'Esp' | 'Amer';
  /** 对应 verbs 里的哪个动词 */
  verb?: string;
  /** 课本“补充词汇” */
  extra?: boolean;
  /** 课本上的附注，如“虚拟式同 sacar” */
  note?: string;
  /** 动词表里没有这个动词时，单词表里写的现在时 */
  present?: (string | null)[];
  /** 例句（导入时移到单独的例句存储里，导出时再放回来） */
  ex?: Example[];
}

/** 变位：每个时态 6 个人称（命令式 5 个），不存在的形式写 null */
export const VERB_TENSES = ['present', 'imperative', 'subjPresent', 'preterite', 'imperfect', 'future'] as const;
export type VerbTenseV2 = (typeof VERB_TENSES)[number];
const TENSE_ZH: Record<VerbTenseV2, string> = { present: '现在时', imperative: '命令式', subjPresent: '虚拟式现在时', preterite: '简单过去时', imperfect: '过去未完成时', future: '将来时' };
export interface VerbV2 {
  cn?: string;
  forms: Partial<Record<VerbTenseV2, (string | null)[]>>;
  /** 副动词、过去分词：不写就由原形和简单过去时推（两种写法都对的用 / 隔开） */
  gerund?: string;
  participle?: string;
}

export interface LibraryV2 {
  format: typeof LIBRARY_FORMAT;
  version: 2;
  name: string;
  lessons: { n: number; words: WordV2[] }[];
  verbs: Record<string, VerbV2>;
}

export type IssueKind = 'fem' | 'pos' | 'dup' | 'conj' | 'verb' | 'skip' | 'headword';
export interface Issue {
  kind: IssueKind;
  /** check：按猜测转换的，要人看一眼；info：只是提示 */
  level?: 'info';
  lesson: number;
  /** 原文这一行 */
  raw: string;
  /** 转成了什么 / 哪里不对 */
  note: string;
}

// ------------------------------------------------------------------ 词性

const POS_ALIAS: Record<string, Pos | Pos[]> = {
  'm.': 'm', 'f.': 'f', 'm.pl.': 'm.pl', 'f.pl.': 'f.pl', 's.': 's', 'adj.': 'adj', 'adv.': 'adv', 'tr.': 'tr', 'intr.': 'intr', 'prnl.': 'prnl',
  'v.cop.': 'v.cop', 'v.imp.': 'v.imp', 'pron.': 'pron', 'prep.': 'prep', 'conj.': 'conj', 'interj.': 'interj', 'num.': 'num', 'art.': 'art',
  'p.p.': 'pp', 'loc.': 'loc', 'loc.adv.': 'loc.adv', 'loc.prep.': 'loc.prep', 'loc.conj.': 'loc.conj', 'onom.': 'onom', 'frase.': 'frase',
  'adj.rel.': 'adj',
  // 动词短语（perífrasis verbal）：darse cuenta、hacer caso
  'perif.verb.': 'perif',
  'perif.': 'perif',
  // 课本里的笔误
  'loc.ado.': 'loc.adv',
};

/** “tr.;prnl.”“m./f.”“adj.-s.”“tr.: prnl.”“m.(Esp.)” → 词性列表 + 地区 */
export const parsePos = (raw: string): { pos: Pos[]; region?: 'Esp' | 'Amer'; unknown: string[]; fixed: boolean } => {
  let s = raw.trim();
  let region: 'Esp' | 'Amer' | undefined;
  const r = /\((Esp|Amer)\.?\)/i.exec(s);
  if (r) {
    region = r[1].toLowerCase() === 'esp' ? 'Esp' : 'Amer';
    s = s.replace(r[0], '');
  }
  const pos: Pos[] = [];
  const unknown: string[] = [];
  let fixed = false;
  // 先按分隔符拆，再把粘在一起的（“m.f.”“tr.intr.”“adv.adj.”）按已知代码切开
  for (const part of s.split(/[;:/,\s]+|-(?=[a-z])/i).filter((x) => x && x !== '-')) {
    let rest = part.toLowerCase().replace(/\.{2,}/g, '.');
    if (rest !== part.toLowerCase()) fixed = true;
    while (rest) {
      const hit = Object.keys(POS_ALIAS)
        .filter((k) => rest.startsWith(k))
        .sort((a, b) => b.length - a.length)[0];
      if (!hit) {
        unknown.push(rest);
        break;
      }
      if (hit === 'loc.ado.') fixed = true;
      for (const p of ([] as Pos[]).concat(POS_ALIAS[hit])) if (!pos.includes(p)) pos.push(p);
      rest = rest.slice(hit.length);
    }
  }
  return { pos, region, unknown, fixed };
};

// ------------------------------------------------------------------ 词头

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** 去掉最后一个音节的重音（加 -a 后重音规则变了：alemán → alemana、inglés → inglesa） */
const unaccentLast = (s: string) => s.replace(/([áéíóú])([ns])$/, (_m, v: string, c: string) => fold(v) + c);

/**
 * “lleno, na”“tigre, gresa”“mío, a”：从词尾找重合的位置拼出阴性。
 * 返回 [阴性, 是否需要确认]（重音和阳性对不上时要确认，如 literario, ría）。
 */
const mergeEnding = (masc: string, end: string): [string, boolean] => {
  const e = fold(end);
  // emperador, triz → emperatriz
  if (e === 'triz' && /dor$/.test(masc)) return [masc.slice(0, -3) + 'triz', false];
  // 只写了一个 a：把结尾的 o 换掉（europeo, a → europea；mío, a → mía），辅音结尾直接加（español, a）
  if (e === 'a') return /[oó]$/.test(masc) ? [masc.slice(0, -1) + 'a', false] : [unaccentLast(masc) + 'a', /[áéíóú][ns]$/.test(masc)];
  for (let i = Math.max(0, masc.length - end.length - 1); i < masc.length; i++) {
    if (fold(masc[i]) === e[0]) {
      // león, na → leona：加了一个音节，原来最后一个音节的重音要去掉
      const out = (/[áéíóú][ns]$/.test(masc) ? unaccentLast(masc) : masc).slice(0, i) + end;
      const accentClash = /[áéíóú]/.test(end) && !/[áéíóú]/.test(masc.slice(i));
      // 词尾里多出来的重音（extraordinario, ría）是课本常见写法，按阳性的写法拼，不用确认
      return accentClash ? [masc.slice(0, i) + fold(end), false] : [out, false];
    }
  }
  // héroe, ína → heroína；poeta, isa → poetisa：去掉阳性的词尾元音再接
  if (/^[aeiouáéíóú]/.test(end) && /[aeiou]$/.test(masc)) return [(/[áéíóú]/.test(end) ? fold(masc) : masc).slice(0, -1) + end, false];
  return [masc + end, true];
};

/** “amigo/a”“profesor/a”“esos/as”“los/las”“quién/es” */
const slashForm = (left: string, right: string): { fem?: string; alt?: string; sure: boolean } => {
  if (right === 'a' && /o$/.test(left)) return { fem: left.slice(0, -1) + 'a', sure: true };
  if (right === 'as' && /os$/.test(left)) return { fem: left.slice(0, -2) + 'as', sure: true };
  if (right === 'a') return { fem: unaccentLast(left) + 'a', sure: !/[áéíóú][ns]$/.test(left) };
  if (right === 'es') return { alt: left + 'es', sure: true }; // quién/es：复数
  if (right.length > 3 || fold(right.slice(0, 2)) === fold(left.slice(0, 2))) return { fem: right, sure: true }; // ellos/ellas：两个完整的词
  // ese/sa、lo/la：词尾
  const [fem, unsure] = mergeEnding(left, right);
  return { fem, sure: !unsure };
};

interface Head {
  es: string;
  show?: string;
  fem?: string;
  alt: string[];
  region?: 'Esp' | 'Amer';
  /** 需要人确认的说明 */
  check?: string;
}

/** 解析课本写法的词头。femEnding：CSV 没加引号时被挤到第二列的阴性词尾（“jefe, fa”里的 fa） */
export const parseHeadword = (raw: string, femEnding = ''): Head => {
  let s = raw.trim();
  const out: Head = { es: s, alt: [] };
  const checks: string[] = [];
  const reg = /\s*\((Esp|Amer)\.?\)\s*$/i.exec(s);
  if (reg) {
    out.region = reg[1].toLowerCase() === 'esp' ? 'Esp' : 'Amer';
    s = s.slice(0, reg.index).trim();
  }
  // 引号里的 “jefe, jefa”“blanco, ca” 和挤出来的词尾是一回事
  const comma = /^([^,]+),\s*([^,]+)$/.exec(s);
  if (comma) {
    s = comma[1].trim();
    femEnding = comma[2].trim();
  }
  if (femEnding) {
    const full = femEnding.length > 3 && fold(femEnding.slice(0, 2)) === fold(s.slice(0, 2));
    const [fem, unsure] = full ? [femEnding, false] : mergeEnding(s, femEnding);
    out.fem = fem;
    if (unsure) checks.push(`阴性拼成 ${fem}`);
  }
  const slash = /^(\S+)\/(\S+)$/.exec(s);
  if (slash) {
    s = slash[1];
    const f = slashForm(slash[1], slash[2]);
    if (f.fem) out.fem = f.fem;
    if (f.alt) out.alt.push(f.alt);
    if (!f.sure) checks.push(`“${slash[0]}”拆成 ${slash[1]} + ${f.fem || f.alt}`);
  }
  // 可选的 se：alegrar(se) → alegrar，也接受 alegrarse
  if (/\(se\)/i.test(s)) {
    out.show = raw.trim();
    out.alt.push(s.replace(/\(se\)/gi, 'se'));
    s = s.replace(/\(se\)/gi, '');
  }
  const paren = /^(.*?)\s+\((.+)\)$/.exec(s);
  if (paren) {
    out.show = raw.trim();
    const [base, detail] = [paren[1].trim(), paren[2].trim()];
    s = base;
    // despedirse (de)、consistir (en)：动词后面的介词；en lugar de (en vez de)：另一种说法
    const verbBase = /(r|rse|rle|rsele|rles)$/i.test(base.split(/\s+/).pop() || '');
    if (/^(a|en|de|con|por|para|sin)\b/i.test(detail) && (verbBase || !/\s/.test(detail))) out.alt.push(`${base} ${detail}`);
    else if (/^(a|en|de|con|por|para|sin)\b/i.test(detail)) out.alt.push(detail);
    else if (/^(el|la|los|las)$/i.test(detail)) out.alt.push(`${detail} ${base}`);
    else if (/\.$/.test(detail) || /\s/.test(detail) || base.split(/\s+/).length < 3) out.alt.push(detail); // etcétera (etc.)、ONU (Organización …)
    else {
      // quedarle a uno bien (mal)：括号里的词替换最后一个词
      const words = base.split(/\s+/);
      out.alt.push([...words.slice(0, -1), detail].join(' '));
      checks.push(`括号理解成替换：${out.alt.at(-1)}`);
    }
  }
  out.es = s.trim();
  if (out.es !== raw.trim() && !out.show && !out.fem && !out.region && !out.alt.length) out.show = raw.trim();
  out.alt = [...new Set(out.alt)].filter((a) => a !== out.es);
  if (checks.length) out.check = checks.join('；');
  return out;
};

// ------------------------------------------------------------------ 中文

/** 义项按 ；分开（括号里的不拆；“他/她/它的”里的斜杠不是分义项） */
export const splitMeanings = (cn: string): string[] => {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of cn) {
    if ('（('.includes(ch)) depth++;
    if ('）)'.includes(ch)) depth = Math.max(0, depth - 1);
    if (!depth && '；;'.includes(ch)) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
};

// ------------------------------------------------------------------ 转换

const slug = (s: string) =>
  fold(s)
    .replace(/ñ/g, 'n')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'x';

const forms = (raw: string | undefined, n: number): (string | null)[] | undefined => {
  const t = (raw || '').trim().replace(/^\(|\)$/g, '');
  if (!t || t === '-' || t === '—') return undefined;
  const list = t.split(',').map((x) => x.trim());
  if (list.length === 1 && n > 1) {
    // 无人称动词（amanecer）只写了第三人称单数
    const out: (string | null)[] = Array(n).fill(null);
    out[n === 5 ? 1 : 2] = list[0];
    return out;
  }
  return list.map((x) => (x && x !== '-' ? x : null));
};

const sameForms = (a: (string | null)[] | undefined, b: (string | null)[] | undefined) => !!a && !!b && a.length === b.length && a.every((x, i) => fold(x || '') === fold(b[i] || ''));


export interface Converted {
  library: LibraryV2;
  issues: Issue[];
  /** 旧编号（L01-R0005-S01）→ 新 id，迁移学习进度用 */
  legacyIds: Record<string, string>;
}

export const fromLegacy = (vocabText: string, verbText: string, opts: { name: string; prefix?: string }): Converted => {
  // 有的文件里重音是分解写法（u + 组合重音符），统一成一个字符，否则比对和变形都会出错
  vocabText = vocabText.normalize('NFC');
  verbText = verbText.normalize('NFC');
  const issues: Issue[] = [];
  const lessons: LibraryV2['lessons'] = [];
  const verbs: Record<string, VerbV2> = {};
  const legacyIds: Record<string, string> = {};
  const used = new Set<string>();

  // 动词表
  for (const line of verbText.split(/\r?\n/)) {
    if (!line.includes('|')) continue;
    const p = line.split('|').map((x) => x.trim());
    if (p.length < 3 || !p[0]) continue;
    const v: VerbV2 = { forms: {} };
    if (p[1]) v.cn = p[1];
    VERB_TENSES.forEach((t, i) => {
      const f = forms(p[2 + i], t === 'imperative' ? 5 : 6);
      if (f) v.forms[t] = f;
    });
    // 旧文件的第 9、10 列
    const word = (x: string | undefined) => (x && !/^[-—"]*$/.test(x) ? x.replace(/\s*,\s*/g, ' / ') : '');
    if (word(p[8])) v.gerund = word(p[8]);
    if (word(p[9])) v.participle = word(p[9]);
    if (verbs[p[0]]) issues.push({ kind: 'dup', lesson: 0, raw: p[0], note: '动词表里重复，用后一条' });
    verbs[p[0]] = v;
  }

  // 变位表里的笔误：某个时态只有一个人称和规则变位不一样（yo 的现在时 / 简单过去时常常本来就不规则，不算）
  const REG: [VerbTenseV2, string][] = [['present', 'indicative'], ['subjPresent', 'subjunctive'], ['preterite', 'preterite'], ['imperfect', 'imperfect'], ['future', 'futureImperfect']];
  for (const [k, v] of Object.entries(verbs)) {
    if (/\s|\(/.test(k.replace(/\(se\)$/, ''))) continue;
    const lemma = k.replace(/\(se\)$/, '');
    for (const [t, legacyT] of REG) {
      const got = v.forms[t];
      const reg = buildRegularForms(lemma, legacyT);
      // 无人称动词（llover）只写了第三人称，不比
      if (!got || reg.length !== got.length || got.filter(Boolean).length < 4) continue;
      const bare = (x: string | null) => (x || '').replace(/^(me|te|se|nos|os)\s+/, '');
      const off = got.map((x, i) => (x && bare(x) !== bare(reg[i]) ? i : -1)).filter((i) => i >= 0);
      if (off.length === 1 && !(off[0] === 0 && (t === 'present' || t === 'preterite')))
        issues.push({ kind: 'conj', lesson: 0, raw: k, note: `${TENSE_ZH[t]}第 ${off[0] + 1} 人称写成 ${got[off[0]]}，规则形式是 ${reg[off[0]]}` });
    }
  }

  // 旧解析器给的编号（和旧版完全一样的计数方式），按 课-行 对应
  const legacy = new Map<string, string>();
  for (const ws of Object.values(parseVocabData(vocabText))) for (const w of ws) legacy.set(`${w.lesson}:${w.rowInLesson}`, w.entryId);

  let lesson: { n: number; words: WordV2[] } | null = null;
  let row = 0;
  let extra = false;
  for (const rawLine of vocabText.split(/\r?\n/)) {
    const line = rawLine.trim();
    const lm = /^LECCI[OÓ]N\s+(\d+)/i.exec(line);
    if (lm) {
      lesson = { n: Number(lm[1]), words: [] };
      lessons.push(lesson);
      row = 0;
      extra = false;
      continue;
    }
    if (!lesson || !line || line.startsWith('//') || line.startsWith('单词,')) continue;
    const f = parseCsvLine(line);
    if (f.length < 2 || !f[0]) continue;
    row++;
    if (/补充词汇/.test(f[0])) {
      extra = true;
      continue;
    }
    // “jefe, fa,头儿，长,m.,f.,”：没加引号，阴性词尾被挤到第二列
    const shifted = f.length >= 3 && /^[a-záéíóúüñ]{1,6}$/i.test(f[1]) && /[㐀-鿿]/.test(f[2]);
    const cnRaw = f[shifted ? 2 : 1] || '';
    const meta = f.slice(shifted ? 3 : 2).filter(Boolean);
    if (!cnRaw.trim()) {
      issues.push({ kind: 'skip', level: 'info', lesson: lesson.n, raw: line, note: '没有中文意思，跳过' });
      continue;
    }
    const head = parseHeadword(f[0], shifted ? f[1] : '');
    // 剩下的列：词性（可能被拆成 “m.” “f.” 两列）和现在时变位
    let conj = '';
    const posRaw: string[] = [];
    for (const m of meta) {
      const t = m.trim();
      if (!t || t === '-' || t === '—') continue;
      const asPos = parsePos(t);
      if (asPos.pos.length && !asPos.unknown.length) posRaw.push(t);
      else if (/^\(.*\)$/.test(t) || t.includes(',') || /^(me|te|se|nos|os)\s/i.test(t) || t.split(/\s+/).length >= 3) conj ||= t;
      else posRaw.push(t);
    }
    const pp = parsePos(posRaw.join(';'));
    // 人名地名（Paco、Alemania）没写词性：记成专有名词
    if (!pp.pos.length && !posRaw.length && /^[A-ZÁÉÍÓÚÑ]/.test(f[0])) pp.pos.push('np');
    if (!pp.pos.length) issues.push({ kind: 'pos', ...(posRaw.length ? {} : { level: 'info' as const }), lesson: lesson.n, raw: line, note: posRaw.length ? `词性认不出：${posRaw.join(' ')}` : '没写词性' });
    else if (pp.unknown.length) issues.push({ kind: 'pos', lesson: lesson.n, raw: line, note: `词性里认不出的部分：${pp.unknown.join(' ')}` });
    else if (pp.fixed) issues.push({ kind: 'pos', lesson: lesson.n, raw: line, note: `词性笔误，按 ${pp.pos.join(';')}` });
    if (head.check) issues.push({ kind: head.fem ? 'fem' : 'headword', lesson: lesson.n, raw: line, note: head.check });

    let id = `${opts.prefix ? `${opts.prefix}-` : ''}${lesson.n}-${slug(head.es)}`;
    if (used.has(id)) {
      let k = 2;
      while (used.has(`${id}-${k}`)) k++;
      issues.push({ kind: 'dup', level: 'info', lesson: lesson.n, raw: line, note: `同一课里重复，id 加后缀 -${k}` });
      id = `${id}-${k}`;
    }
    used.add(id);
    const w: WordV2 = { id, es: head.es, cn: splitMeanings(cnRaw), pos: pp.pos };
    if (head.show) w.show = head.show;
    if (head.fem) w.fem = head.fem;
    if (head.alt.length) w.alt = head.alt;
    const region = head.region || pp.region;
    if (region) w.region = region;
    if (extra) w.extra = true;

    // 动词：连到动词表；单词表里的现在时和动词表比对，只留一份
    // 变位后面的中文附注（“（虚拟式同sacar）”）单独存
    const noteM = /[（(]([^（）()]*[\u3400-\u9fff][^（）()]*)[）)]?\s*$/.exec(conj);
    if (noteM) {
      w.note = noteM[1].trim();
      conj = conj.slice(0, noteM.index).trim();
    }
    const isVerb = pp.pos.some((p) => p === 'tr' || p === 'intr' || p === 'prnl' || p.startsWith('v.')) || !!conj;
    if (isVerb) {
      const key = [f[0].trim(), head.es, ...head.alt].find((k) => verbs[k]);
      // 只写了一个形式或带省略号（“(hay)”“(se trata de...)”）的是提示，不当变位
      const full = conj.split(',').length >= 6 && !conj.includes('...');
      const present = full ? forms(conj, 6) : undefined;
      if (!full && conj && !w.note) w.note = conj.replace(/^\(|\)$/g, '');
      if (key) {
        w.verb = key;
        // 去掉 me/te/se 再比（acercar 和 acercarse 共用一条）
        const bare = (l?: (string | null)[]) => l?.map((x) => (x || '').replace(/^(me|te|se|nos|os)\s+/, ''));
        if (present && verbs[key].forms.present && !sameForms(bare(present), bare(verbs[key].forms.present)))
          issues.push({ kind: 'conj', lesson: lesson.n, raw: line, note: `单词表的现在时和动词表不一样（动词表：${verbs[key].forms.present!.join(', ')}）` });
      } else if (present) w.present = present;
      // 变位和词头对不上（solar 写成了 soler 的变位）
      // 变位和词头对不上（soler 的变位挂在 solar 下面）：看 nosotros 的现在时，它几乎总是规则的
      const p3 = (present || (w.verb ? verbs[w.verb].forms.present : undefined))?.[3];
      const inf = fold(head.es.split(/\s+/)[0]).replace(/se$/, '');
      const cls = /(ar|er|ir)$/.exec(inf.replace(/ír$/, 'ir'))?.[1];
      if (p3 && cls && !/^(ser|ir|haber)$/.test(inf)) {
        const nos = fold(p3.replace(/^nos\s+/, '').split(/\s+/)[0]);
        const want = inf.replace(/ir$|er$|ar$/, '') + { ar: 'amos', er: 'emos', ir: 'imos' }[cls];
        if (nos !== want) issues.push({ kind: 'verb', lesson: lesson.n, raw: line, note: `nosotros 是 ${p3}，按词头 ${head.es} 应该是 ${want}，词头或变位可能写错了` });
      }
    }
    lesson.words.push(w);
    const old = legacy.get(`${lesson.n}:${row}`);
    if (old) legacyIds[old] = id;
  }

  // 同一个词在不同课出现（义项可能不同）：只提示一下
  const seen = new Map<string, number>();
  for (const l of lessons)
    for (const w of l.words) {
      const k = `${w.es}`;
      if (seen.has(k) && seen.get(k) !== l.n) issues.push({ kind: 'dup', level: 'info', lesson: l.n, raw: w.es, note: `第 ${seen.get(k)} 课也有（${w.cn.join('；')}）` });
      else seen.set(k, l.n);
    }
  // 动词表里有、单词表里没提到的动词
  const linked = new Set(lessons.flatMap((l) => l.words.map((w) => w.verb)).filter(Boolean));
  for (const k of Object.keys(verbs)) if (!linked.has(k)) issues.push({ kind: 'verb', level: 'info', lesson: 0, raw: k, note: '动词表里有，单词表里没找到对应的词' });

  return { library: { format: LIBRARY_FORMAT, version: 2, name: opts.name, lessons: lessons.filter((l) => l.words.length), verbs }, issues, legacyIds };
};
