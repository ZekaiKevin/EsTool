// 词库文件导入 / 导出。
// 旧版导出用 JSON 字符串（window.VocabRawData = "…"），导入却只认反引号（`…`），自己导出的文件导不回来。
// 这里两种都认，另外也接受纯文本（直接是 LECCIÓN 开头的单词表，或 | 分隔的动词表）。旧格式读进来后转成 v2。
import { parseVocabData } from './vocab';
import { parseVerbData } from './verbs';
import { convertLegacy, readLibraryV2 } from './library';
import type { Issue, LibraryV2 } from './libraryV2';
import type { ExampleMap } from './examples';

const readJsString = (text: string, name: string): string | null => {
  const re = new RegExp(`${name}\\s*=\\s*(\`([\\s\\S]*?)\`|"((?:[^"\\\\]|\\\\.)*)"|'((?:[^'\\\\]|\\\\.)*)')`);
  const m = text.match(re);
  if (!m) return null;
  if (m[2] !== undefined) return m[2].replace(/\\$/, '').trim();
  if (m[3] !== undefined) return JSON.parse(`"${m[3]}"`) as string;
  if (m[4] !== undefined) return JSON.parse(`"${m[4].replace(/\\'/g, "'").replace(/"/g, '\\"')}"`) as string;
  return null;
};

export interface LibraryPayload {
  name: string;
  data: LibraryV2;
  /** 转换时拿不准、要看一眼的地方（旧格式才有） */
  issues: Issue[];
}

/** 读词库文件：新格式 .json，或旧格式 .js / .txt（自动转成新格式） */
export const parseLibraryFile = (text: string, filename: string): LibraryPayload => {
  const name = filename.replace(/\.(js|txt|csv|json)$/i, '').trim() || '导入的词库';
  const body = text.replace(/^\uFEFF/, '');
  if (/^\s*\{/.test(body)) {
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      throw new Error('JSON 格式有误');
    }
    const r = readLibraryV2(json);
    return { name: r.data.name || name, data: r.data, issues: r.issues };
  }
  const vocabJs = readJsString(body, 'VocabRawData');
  const verbJs = readJsString(body, 'VerbRawData');
  let vocab = vocabJs ?? '';
  let verb = verbJs ?? '';
  if (vocabJs === null && verbJs === null) {
    if (/^\s*LECCI[OÓ]N\s+\d+/im.test(body)) vocab = body;
    else if (body.split(/\r?\n/).some((l) => l.split('|').length >= 3)) verb = body;
    else throw new Error('没认出词库内容：需要新格式的 JSON，或包含 VocabRawData / VerbRawData 的旧格式文件');
  }
  const words = Object.values(parseVocabData(vocab)).flat().length;
  const verbs = parseVerbData(verb).length;
  if (!words && !verbs) throw new Error('文件中没有单词或动词');
  const r = convertLegacy(vocab.replace(/\r\n/g, '\n'), verb.replace(/\r\n/g, '\n'), name);
  return { name, data: r.library, issues: r.issues };
};

/** 导出新格式 JSON（例句放回各个词的 ex 里） */
export const exportLibraryFile = (lib: { name: string; data: LibraryV2 }, examples: ExampleMap = {}) =>
  JSON.stringify(
    { ...lib.data, name: lib.name, lessons: lib.data.lessons.map((l) => ({ ...l, words: l.words.map((w) => (examples[w.id] ? { ...w, ex: examples[w.id] } : w)) })) },
    null,
    1,
  );

/** 把词库里自带的例句拿出来（单独存），词库本身不再带 ex */
export const splitExamples = (data: LibraryV2): { data: LibraryV2; examples: ExampleMap } => {
  const examples: ExampleMap = {};
  const lessons = data.lessons.map((l) => ({
    ...l,
    words: l.words.map((w) => {
      if (!w.ex) return w;
      examples[w.id] = w.ex;
      const { ex: _ex, ...rest } = w;
      return rest;
    }),
  }));
  return { data: { ...data, lessons }, examples };
};

export const downloadText = (filename: string, text: string, type = 'text/plain') => {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 0);
};
