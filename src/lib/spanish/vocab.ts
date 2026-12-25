// 词库解析。逻辑从旧版原样迁移（parseVocabData 等），由 tests/parity.test.ts 对拍保证一致。
import { normalizeAnswer } from './text';

export interface Word {
  entryId: string;
  es: string;
  cn: string;
  type: string;
  conjugationNote: string;
  lesson: number;
  rowInLesson: number;
  senseIndex: number;
  acceptedEs: string[];
}

export type VocabData = Record<number, Word[]>;

export const cleanCsvField = (value: unknown): string =>
  String(value || '')
    .replace(/^﻿/, '')
    .replace(/^\s*"|"\s*$/g, '')
    .replace(/""/g, '"')
    .trim();

export const parseCsvLine = (line: string): string[] => {
  const fields: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < String(line || '').length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      fields.push(cleanCsvField(field));
      field = '';
    } else {
      field += char;
    }
  }
  fields.push(cleanCsvField(field));
  return fields;
};

const buildFeminineForm = (masculine: string, ending: string): string => {
  const base = cleanCsvField(masculine);
  const suffix = cleanCsvField(ending);
  if (!base || !suffix) return '';
  // 课本使用“jefe, fa”这类“差异词尾”写法。
  if (base === 'tigre' && suffix === 'gresa') return 'tigresa';
  if (base === 'alcalde' && suffix === 'desa') return 'alcaldesa';
  if (suffix.length <= base.length) return base.slice(0, -suffix.length) + suffix;
  return '';
};

export const splitSpanishHeadwordVariants = (headword: string): string[] => {
  const variants: string[] = [];
  String(headword || '')
    .split(/\s*[,，/]\s*/)
    .forEach((rawItem) => {
      const item = cleanCsvField(rawItem);
      if (!item) return;
      if (/\(se\)/i.test(item)) {
        variants.push(item.replace(/\(se\)/gi, ''), item.replace(/\(se\)/gi, 'se'));
        return;
      }
      const parenthetical = item.match(/^(.*?)\s+\((.+)\)$/);
      if (!parenthetical) {
        variants.push(item);
        return;
      }
      const base = parenthetical[1].trim();
      const detail = parenthetical[2].trim();
      if (/^(?:a|en|de|con|por|para|sin)\b/i.test(detail)) {
        variants.push(`${base} ${detail}`);
      } else if (/^(?:el|la|los|las)$/i.test(detail)) {
        variants.push(base, `${detail} ${base}`);
      } else {
        variants.push(base, detail);
      }
    });
  return [...new Set(variants.map(cleanCsvField).filter(Boolean))];
};

const normalizeMeaningKey = (value: string): string =>
  String(value || '')
    .toLowerCase()
    .replace(/[\s"'“”‘’。！？!?.]/g, '')
    .trim();

/** 词性大类：同义词只在同一类里认 */
export const typeFamily = (type: string): string => {
  const t = String(type || '').toLowerCase();
  if (t.includes('loc.') || t.includes('adv.')) return 'adverbial';
  if (t.includes('adj.') || t.includes('p.p.')) return 'adjective';
  if (t.includes('tr.') || t.includes('intr.') || t.includes('prnl.') || /(^|;)v\./.test(t)) return 'verb';
  if (t.includes('m.') || t.includes('f.') || t.includes('amb.')) return 'noun';
  return t || 'other';
};

/** 中文提示完全一致且词性大类相同时，把同组词列为明确候选（ordenador / computadora） */
export const groupSynonyms = (allWords: Word[]) => {
  const synonymGroups = new Map<string, Word[]>();
  allWords.forEach((word) => {
    const key = `${normalizeMeaningKey(word.cn)}::${typeFamily(word.type)}`;
    if (!synonymGroups.has(key)) synonymGroups.set(key, []);
    synonymGroups.get(key)!.push(word);
  });
  synonymGroups.forEach((group) => {
    const accepted = [...new Set(group.flatMap((word) => word.acceptedEs))];
    if (accepted.length < 2) return;
    group.forEach((word) => {
      word.acceptedEs = accepted;
    });
  });
};

export const parseVocabData = (raw: string): VocabData => {
  if (!raw) return {};
  const lessons: VocabData = {};
  const allWords: Word[] = [];
  const senseCounts = new Map<string, number>();
  let currentLesson: number | null = null;
  let rowInLesson = 0;

  String(raw)
    .split(/\r?\n/)
    .forEach((rawLine) => {
      const line = rawLine.trim();
      const lessonMatch = line.match(/^LECCIÓN\s+(\d+)/i);
      if (lessonMatch) {
        currentLesson = parseInt(lessonMatch[1], 10);
        rowInLesson = 0;
        if (!lessons[currentLesson]) lessons[currentLesson] = [];
        return;
      }
      if (!currentLesson || !line || line.startsWith('//') || line.startsWith('单词,')) return;

      const fields = parseCsvLine(line);
      if (fields.length < 2 || !fields[0]) return;
      rowInLesson++;

      const hasShiftedFeminineEnding =
        fields.length >= 3 && /^[a-záéíóúüñ]{1,6}$/i.test(fields[1]) && /[㐀-鿿]/.test(fields[2]);
      const feminineEnding = hasShiftedFeminineEnding ? fields[1] : '';
      const cnIndex = hasShiftedFeminineEnding ? 2 : 1;
      const es = cleanCsvField(fields[0]);
      const cn = cleanCsvField(fields[cnIndex]);
      const metadata = fields.slice(cnIndex + 1).map(cleanCsvField).filter(Boolean);
      const posParts: string[] = [];
      let conjugationNote = '';

      metadata.forEach((item) => {
        const cleanItem = item.trim().replace(/^"+|"+$/g, '').trim();
        if (!cleanItem || cleanItem === '-' || cleanItem === '—') return;
        const isParenthesized = /^\(.*\)$/.test(cleanItem);
        const inner = isParenthesized ? cleanItem.slice(1, -1).trim() : cleanItem;
        const hasMultipleWords = inner.includes(',') || inner.split(/\s+/).length >= 3;
        const looksLikeConjugation = /^(me|te|se|nos|os)\s+[a-záéíóúüñ]/i.test(inner) || inner.includes(',');
        if (isParenthesized || hasMultipleWords || looksLikeConjugation) {
          if (!conjugationNote) conjugationNote = inner;
        } else {
          posParts.push(cleanItem);
        }
      });

      let type = posParts.join(';').replace(/;+/g, ';');
      if (!type) type = conjugationNote ? 'v.' : 'other';
      if (!es || !cn) return;

      const lesson = currentLesson;
      const lemmaKey = `${lesson}::${normalizeAnswer(es)}`;
      const senseIndex = (senseCounts.get(lemmaKey) || 0) + 1;
      senseCounts.set(lemmaKey, senseIndex);
      const entryId = `L${String(lesson).padStart(2, '0')}-R${String(rowInLesson).padStart(4, '0')}-S${String(senseIndex).padStart(2, '0')}`;
      const feminineForm = buildFeminineForm(es, feminineEnding);
      const headwordVariants = splitSpanishHeadwordVariants(es);
      const word: Word = {
        entryId,
        es,
        cn,
        type,
        conjugationNote,
        lesson,
        rowInLesson,
        senseIndex,
        acceptedEs: [...new Set([...headwordVariants, feminineForm].filter(Boolean))],
      };
      lessons[lesson].push(word);
      allWords.push(word);
    });

  groupSynonyms(allWords);

  Object.keys(lessons).forEach((lesson) => {
    if (lessons[Number(lesson)].length === 0) delete lessons[Number(lesson)];
  });
  return lessons;
};

export type PosCategory = 'verb' | 'noun' | 'adj' | 'adv' | 'phrase' | 'other';

export const getVocabCategory = (typeStr: string): PosCategory => {
  if (!typeStr) return 'other';
  const t = typeStr.toLowerCase();
  if (t.includes('loc.') || t.includes('phr') || t.includes('perif')) return 'phrase';
  if (t.includes('adv.')) return 'adv';
  if ((t.includes('v.') || t.includes('tr.') || t.includes('intr.') || t.includes('prnl.')) && !t.includes('adv')) return 'verb';
  if (t.includes('adj.') || t.includes('p.p.')) return 'adj';
  if (t.includes('m.') || t.includes('f.') || t.includes('amb.')) return 'noun';
  return 'other';
};

export const POS_LABELS: Record<PosCategory, string> = {
  verb: '动词',
  noun: '名词',
  adj: '形容词',
  adv: '副词',
  phrase: '短语',
  other: '其他',
};

/** 题面上展示的词性：只保留短标记，绝不泄露变位内容。 */
export const displayPos = (type: string): string => {
  if (!type) return 'v.';
  const parts = type
    .split(';')
    .map((s) => s.trim())
    .filter((p) => p && !p.includes(',') && p.length <= 15);
  return parts.length ? parts.join('; ') : 'v.';
};

/** 中文词性说明，用于题面第二个标签。 */
export const describePos = (type: string): string => {
  const t = (type || '').toLowerCase();
  if (t.includes('prnl.')) return '自复动词';
  if (t.includes('loc.adv')) return '副词短语';
  if (t.includes('perif')) return '动词短语';
  if (t.includes('loc.')) return '短语';
  if (t.includes('tr.') && t.includes('intr.')) return '及物 / 不及物动词';
  if (t.includes('intr.')) return '不及物动词';
  if (t.includes('tr.')) return '及物动词';
  if (/(^|;)v\./.test(t)) return '动词';
  if (t.includes('p.p.')) return '过去分词';
  if (t.includes('adj.')) return '形容词';
  if (t.includes('adv.')) return '副词';
  if (t.includes('interj.')) return '感叹词';
  if (t.includes('prep.')) return '前置词';
  if (t.includes('conj.')) return '连词';
  if (t.includes('pron.')) return '代词';
  if (t.includes('num.')) return '数词';
  if (/(^|;)m\.;\s*f\.|m\.;f\./.test(t) || (t.includes('m.') && t.includes('f.'))) return '阴阳性名词';
  if (t.includes('f.pl')) return '阴性复数名词';
  if (t.includes('m.pl')) return '阳性复数名词';
  if (/(^|;)f\./.test(t)) return '阴性名词';
  if (/(^|;)m\./.test(t)) return '阳性名词';
  if (t.includes('amb.')) return '阴阳同形名词';
  return '词条';
};
