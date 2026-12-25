// 词库 v2 → 程序里用的单词 / 动词对象。练习、错题本、统计、词典都只认 Word 和 VerbObj，所以换格式只动这一层。
import { groupSynonyms, type VocabData, type Word } from './vocab';
import { parseVerbData, type VerbObj } from './verbs';
import { LIBRARY_FORMAT, POS_CODES, VERB_TENSES, fromLegacy, type Issue, type LibraryV2, type Pos, type WordV2 } from './libraryV2';

const POS_LEGACY: Record<Pos, string> = {
  np: '', perif: 'perif.verb.', m: 'm.', f: 'f.', 'm.pl': 'm.pl.', 'f.pl': 'f.pl.', s: 's.', adj: 'adj.', adv: 'adv.', tr: 'tr.', intr: 'intr.', prnl: 'prnl.',
  'v.cop': 'v.cop.', 'v.imp': 'v.imp.', pron: 'pron.', prep: 'prep.', conj: 'conj.', interj: 'interj.', num: 'num.', art: 'art.', pp: 'p.p.',
  loc: 'loc.', 'loc.adv': 'loc.adv.', 'loc.prep': 'loc.prep.', 'loc.conj': 'loc.conj.', onom: 'onom.', frase: 'frase.',
};

/** 显示用的词头：课本写法优先，否则 “bueno, buena” */
export const headwordOf = (w: Pick<WordV2, 'es' | 'fem' | 'show'>) => w.show || (w.fem ? `${w.es}, ${w.fem}` : w.es);

const presentOf = (d: LibraryV2, w: WordV2) => (w.verb ? d.verbs[w.verb]?.forms.present : undefined) || w.present;

export const toVocab = (d: LibraryV2): VocabData => {
  const out: VocabData = {};
  const all: Word[] = [];
  for (const l of d.lessons) {
    const sense = new Map<string, number>();
    out[l.n] = l.words.map((w, i) => {
      const present = presentOf(d, w);
      const real = present?.filter((x): x is string => !!x) || [];
      // 无人称动词只有一个形式（amanece）：照旧只写这一个
      const conjugationNote = real.length > 1 ? present!.map((x) => x || '-').join(', ') : real[0] || (w.note && !/[㐀-鿿]/.test(w.note) ? w.note : '');
      const posList = w.pos.map((p) => POS_LEGACY[p]).filter(Boolean);
      // 地区标记照旧挂在词性后面（m.(Esp.)），题面上能看到
      if (w.region && posList.length) posList[0] += `(${w.region}.)`;
      const type = posList.join(';').replace('adj.;s.', 'adj.s.') || (conjugationNote ? 'v.' : 'other');
      const k = w.es.toLowerCase();
      const senseIndex = (sense.get(k) || 0) + 1;
      sense.set(k, senseIndex);
      const word: Word = {
        entryId: w.id,
        es: headwordOf(w),
        cn: w.cn.join('；'),
        type,
        conjugationNote,
        lesson: l.n,
        rowInLesson: i + 1,
        senseIndex,
        acceptedEs: [...new Set([w.es, w.fem, ...(w.alt || [])].filter((x): x is string => !!x))],
      };
      all.push(word);
      return word;
    });
  }
  groupSynonyms(all);
  return out;
};

/** 动词：拼回旧的一行格式交给 parseVerbData，推导规则（将来时、复合时态等）和以前完全一样 */
export const toVerbs = (d: LibraryV2): VerbObj[] => {
  const col = (f: (string | null)[] | undefined) => {
    if (!f) return '-';
    const real = f.filter((x): x is string => !!x);
    if (!real.length) return '-';
    return real.length === 1 ? real[0] : f.map((x) => x || '').join(', ');
  };
  const lines = Object.entries(d.verbs).map(([key, v]) => {
    const parts = [key, v.cn || '', ...VERB_TENSES.map((t) => col(v.forms[t]))];
    // 没写的列留空，由原形推导
    if (!v.forms.future) parts[parts.length - 1] = '';
    return [...parts, v.gerund || '', v.participle || ''].join(' | ');
  });
  return parseVerbData(lines.join('\n'));
};

// ------------------------------------------------------------------ 读文件

const str = (v: unknown) => (typeof v === 'string' ? v.normalize('NFC').trim() : '');
const strList = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : str(v) ? [str(v)] : []);

/** 读 v2 JSON，缺字段的补上、认不出的报出来；结构不对直接报错 */
export const readLibraryV2 = (json: unknown): { data: LibraryV2; issues: Issue[] } => {
  const o = json as Record<string, unknown>;
  if (!o || typeof o !== 'object' || o.format !== LIBRARY_FORMAT) throw new Error('不是西语助手的词库文件');
  if (Number(o.version) !== 2) throw new Error(`词库格式版本 ${String(o.version)} 不认识`);
  if (!Array.isArray(o.lessons)) throw new Error('缺少 lessons');
  const issues: Issue[] = [];
  const ids = new Set<string>();
  const lessons: LibraryV2['lessons'] = [];
  for (const rawL of o.lessons as Record<string, unknown>[]) {
    const n = Number(rawL?.n);
    if (!Number.isInteger(n) || n < 1) throw new Error(`课号不对：${String(rawL?.n)}`);
    const words: WordV2[] = [];
    for (const rw of (Array.isArray(rawL.words) ? rawL.words : []) as Record<string, unknown>[]) {
      const es = str(rw?.es);
      const cn = strList(rw?.cn);
      if (!es || !cn.length) {
        issues.push({ kind: 'skip', lesson: n, raw: JSON.stringify(rw).slice(0, 80), note: '缺西语或中文，跳过' });
        continue;
      }
      let id = str(rw.id) || `${n}-${es}`;
      if (ids.has(id)) {
        let k = 2;
        while (ids.has(`${id}-${k}`)) k++;
        issues.push({ kind: 'dup', lesson: n, raw: id, note: `id 重复，改成 ${id}-${k}` });
        id = `${id}-${k}`;
      }
      ids.add(id);
      const pos = strList(rw.pos).filter((p): p is Pos => {
        const ok = (POS_CODES as readonly string[]).includes(p);
        if (!ok) issues.push({ kind: 'pos', lesson: n, raw: es, note: `词性 ${p} 不认识，去掉` });
        return ok;
      });
      const w: WordV2 = { id, es, cn, pos };
      if (str(rw.show)) w.show = str(rw.show);
      if (str(rw.fem)) w.fem = str(rw.fem);
      if (strList(rw.alt).length) w.alt = strList(rw.alt);
      if (rw.region === 'Esp' || rw.region === 'Amer') w.region = rw.region;
      if (str(rw.verb)) w.verb = str(rw.verb);
      if (rw.extra === true) w.extra = true;
      if (str(rw.note)) w.note = str(rw.note);
      if (Array.isArray(rw.present)) w.present = (rw.present as unknown[]).map((x) => str(x) || null);
      if (Array.isArray(rw.ex)) {
        const ex = (rw.ex as Record<string, unknown>[]).flatMap((e) => {
          const es = str(e?.es);
          const cn = str(e?.cn);
          if (!es || !cn) return [];
          return [{ es, cn, ...(str(e.w) ? { w: str(e.w) } : {}), ...(Number.isInteger(e.sense) ? { sense: e.sense as number } : {}) }];
        });
        if (ex.length) w.ex = ex;
      }
      words.push(w);
    }
    if (words.length) lessons.push({ n, words });
  }
  const verbs: LibraryV2['verbs'] = {};
  for (const [k, rv] of Object.entries((o.verbs || {}) as Record<string, Record<string, unknown>>)) {
    const forms: LibraryV2['verbs'][string]['forms'] = {};
    for (const t of VERB_TENSES) {
      const f = (rv?.forms as Record<string, unknown> | undefined)?.[t];
      if (Array.isArray(f)) forms[t] = f.map((x) => str(x) || null);
    }
    verbs[k] = { forms, ...(str(rv?.cn) ? { cn: str(rv.cn) } : {}), ...(str(rv?.gerund) ? { gerund: str(rv.gerund) } : {}), ...(str(rv?.participle) ? { participle: str(rv.participle) } : {}) };
  }
  for (const l of lessons) for (const w of l.words) if (w.verb && !verbs[w.verb]) {
    issues.push({ kind: 'verb', lesson: l.n, raw: w.es, note: `动词表里没有 ${w.verb}` });
    delete w.verb;
  }
  if (!lessons.length && !Object.keys(verbs).length) throw new Error('文件中没有单词或动词');
  return { data: { format: LIBRARY_FORMAT, version: 2, name: str(o.name), lessons, verbs }, issues };
};

/** 旧格式文本 → v2（导入旧文件、读旧备份、升级时都用这个） */
export const convertLegacy = (vocab: string, verb: string, name: string) => fromLegacy(vocab || '', verb || '', { name });
