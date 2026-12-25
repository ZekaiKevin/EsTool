// 导入只有一个入口：按内容认出是哪种文件，交给各自的导入函数，每个文件给一行结果。
// 认不出的、有不合格的都写明原因；problems 给“复制问题”用，粘给整理文件的人（或 AI）去改。
import { bank } from '../bank/store';
import { importBankFiles } from '../bank/io';
import { ImportProblem } from '../ai/finalExam';
import { store } from '../db/store';
import { isLegacyArchive } from '../db/migrate';
import { importDictFiles } from '../dict/storage';
import { importCorpus } from '../read/corpus';
import { readFileText } from '../readFile';

export type ImportKind = 'library' | 'examples' | 'confuse' | 'bank' | 'dict' | 'corpus' | 'backup';
export const KIND_LABEL: Record<ImportKind, string> = { library: '词库', examples: '例句', confuse: '易混词', bank: '题库', dict: '词典', corpus: '文章', backup: '备份' };

export interface Sniffed {
  kind: ImportKind | null;
  json?: unknown;
  error?: string;
  /** 出错的那一行附近的原文，“复制问题”带上 */
  near?: string;
}

const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const BY_FORMAT: Record<string, ImportKind> = { 'xiyu-library': 'library', 'xiyu-examples': 'examples', 'xiyu-confuse': 'confuse', 'xiyu-bank': 'bank' };

/** JSON 从第几个字符起不对：浏览器的报错不一定带位置，自己走一遍 */
export const jsonBreak = (s: string): number => {
  let i = 0;
  const eat = (re: RegExp) => {
    re.lastIndex = i;
    const m = re.exec(s);
    if (m) i += m[0].length;
    return !!m;
  };
  const ws = () => eat(/\s*/y);
  const str = () => eat(/"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y);
  const list = (close: string, one: () => boolean): boolean => {
    i++;
    ws();
    if (s[i] === close) return !!++i;
    for (;;) {
      ws();
      if (!one()) return false;
      ws();
      if (s[i] === close) return !!++i;
      if (s[i] !== ',') return false;
      i++;
    }
  };
  const value = (): boolean => {
    ws();
    if (s[i] === '{') return list('}', () => str() && ws() && s[i] === ':' && !!++i && value());
    if (s[i] === '[') return list(']', value);
    return str() || eat(/-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y) || eat(/true|false|null/y);
  };
  if (value()) ws();
  return i;
};

/** 坏在第几行、那一行写的什么：文件多半是 AI 生成的，指给它看 */
const jsonError = (text: string): Pick<Sniffed, 'error' | 'near'> => {
  const at = jsonBreak(text);
  if (at >= text.trimEnd().length) return { error: 'JSON 不完整（后半截没有）' };
  const line = text.slice(0, at).split('\n').length;
  const from = Math.max(text.lastIndexOf('\n', at - 1) + 1, at - 40);
  return { error: `JSON 有误（第 ${line} 行）`, near: `第 ${line} 行，“${text.slice(at, at + 1)}”这里：${text.slice(from, at + 40).split('\n')[0].trim()}` };
};

/** { 变形: "原形" } 这种写法至少这么多条才认：真的变形表有几万条，几条的多半是别的软件的配置 */
const MIN_FORMS = 100;

/** 看内容认文件，不看文件名 */
export const sniff = (text: string): Sniffed => {
  const body = text.replace(/^\uFEFF/, '');
  if (!body.trim()) return { kind: null, error: '文件是空的' };
  if (!/^\s*[[{]/.test(body)) {
    // 旧格式词库：LECCIÓN 单词表、| 分隔的动词表、window.VocabRawData = …
    const old = /LECCI[OÓ]N\s+\d+/i.test(body) || /V(?:ocab|erb)RawData/.test(body) || body.split(/\r?\n/, 50).some((l) => l.split('|').length >= 3);
    return old ? { kind: 'library' } : { kind: null, error: '认不出文件内容' };
  }
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { kind: null, ...jsonError(body) };
  }
  if (obj(json)) {
    const format = typeof json.format === 'string' ? json.format : '';
    if (BY_FORMAT[format]) return { kind: BY_FORMAT[format], json };
    if (json.app === 'xiyu-assistant' || isLegacyArchive(json)) return { kind: 'backup', json };
    if (format.startsWith('xiyu-')) return { kind: null, error: `格式“${format}”不能导入` };
    if (Array.isArray(json.lessons)) return { kind: 'library', json };
    if (obj(json.d)) return { kind: 'dict', json };
  }
  const list = Array.isArray(json) ? json : obj(json) ? (json.sentences ?? json.articles) : null;
  if (Array.isArray(list)) {
    const first = list.find(obj);
    if (first?.dir && first.src) return { kind: 'bank', json };
    if (first && [first.text, first.content, first.body].some((x) => typeof x === 'string')) return { kind: 'corpus', json };
    return { kind: null, error: list.length ? '认不出文件内容' : '文件里没有内容' };
  }
  // 词典的变形表：{ 变形: 原形 | 原形[] }。导入会换掉整张表，所以两边都得是西语单词，别的扁平 JSON 不能算
  if (obj(json)) {
    const rows = Object.entries(obj(json.forms) ? json.forms : json).filter(([k]) => k !== 'meta');
    const word = (x: unknown) => typeof x === 'string' && /^[a-záéíóúüñ]+(?:[ -][a-záéíóúüñ]+)*$/i.test(x);
    const good = rows.filter(([k, v]) => word(k) && (Array.isArray(v) ? v.length > 0 && v.every((x) => word(x) || (obj(x) && word(x.l ?? x.lemma))) : word(v)));
    if (good.length && good.length >= rows.length * 0.95 && (obj(json.forms) || good.length >= MIN_FORMS || good.every(([, v]) => Array.isArray(v)))) return { kind: 'dict', json };
  }
  return { kind: null, error: '认不出文件内容' };
};

export interface ImportResult {
  name: string;
  kind: ImportKind | null;
  /** ok 全部导入；part 有跳过的；bad 没导入 */
  state: 'ok' | 'part' | 'bad';
  text: string;
  problems: string[];
}

/** 词库要问人（有拿不准的词、同名的已经有了），由页面给；取消返回 null */
export type ImportLibrary = (file: File, text: string) => Promise<string | null>;

/** 先词库，后面的例句、易混词才有地方挂；备份最后 */
const ORDER: ImportKind[] = ['library', 'examples', 'confuse', 'bank', 'dict', 'corpus', 'backup'];

const pathOf = (f: File) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || '';

/**
 * 选了整个文件夹（多半是存档）：只留能导入的。每天一份的备份取最新的一份，里面已经有设置；
 * 名字带时间的（…-HHMM.json）是存档时特意留下的，里面有别的备份没有的记录，都要。
 * 听力录音只是给人听的，不导入；题库的录音在 题库/录音/
 */
export const pickFromFolder = (files: File[]): File[] => {
  const backups = files.filter((f) => /(^|\/)备份\/[^/]+\.json$/.test(pathOf(f)));
  const kept = backups.filter((f) => /-\d{4}-\d{2}-\d{2}-\d{4}(?:-\d+)?\.json$/.test(f.name));
  const daily = backups.filter((f) => !kept.includes(f)).sort((a, b) => (a.name < b.name ? 1 : -1));
  return files.filter((f) => {
    const path = pathOf(f);
    if (!path) return true;
    if (/(^|\/)\./.test(path) || /(^|\/)听力录音\//.test(path) || !/\.(json|gz|js|txt|csv|ogg|wav)$/i.test(path)) return false;
    if (daily.includes(f)) return f === daily[0];
    return !(backups.length && f.name === '设置.json');
  });
};

export const importFiles = async (all: File[], library: ImportLibrary): Promise<ImportResult[]> => {
  const files = pickFromFolder(all);
  const audio = files.filter((f) => /\.(ogg|wav)$/i.test(f.name));
  const rest = files.filter((f) => !audio.includes(f));
  const found: { file: File; text: string; s: Sniffed }[] = [];
  for (const file of rest) {
    try {
      const text = await readFileText(file);
      found.push({ file, text, s: sniff(text) });
    } catch (e) {
      found.push({ file, text: '', s: { kind: null, error: (e as Error).message } });
    }
  }
  const out: ImportResult[] = [];
  const add = (name: string, kind: ImportKind | null, text: string, problems: string[] = [], state: ImportResult['state'] = problems.length ? 'part' : 'ok') => out.push({ name, kind, state, text, problems });
  const run = async (name: string, kind: ImportKind, job: () => Promise<void>) => {
    try {
      await job();
    } catch (e) {
      const m = (e as Error).message;
      add(name, kind, m, e instanceof ImportProblem ? e.problems.slice(1) : [], 'bad');
    }
  };
  const names = (l: { file: File }[]) => (l.length > 2 ? `${l[0].file.name} 等 ${l.length} 个文件` : l.map((x) => x.file.name).join('、'));
  for (const kind of ORDER) {
    const mine = found.filter((x) => x.s.kind === kind);
    if (kind === 'bank' && (mine.length || audio.length)) {
      await bank.load();
      // 带录音的（存档里的题库文件夹）要放在一起导；没有录音就一个文件一行结果
      const groups = audio.length ? [mine] : mine.map((x) => [x]);
      for (const g of groups)
        await run(g.length ? names(g) : `${audio.length} 段录音`, kind, async () => {
          const r = await importBankFiles([...g.map((x) => x.file), ...audio]);
          const part = /跳过|不是题库/.test(r.text);
          add(g.length ? names(g) : `${audio.length} 段录音`, kind, r.text, r.problems, part ? 'part' : 'ok');
        });
      continue;
    }
    // 词典和变形表是一套，放在一起存。各只能有一份：同一种选了两份，用后一份
    if (kind === 'dict' && mine.length) {
      const isDict = (x: (typeof mine)[number]) => obj(x.s.json) && obj(x.s.json.d);
      const use = [mine.filter(isDict).pop(), mine.filter((x) => !isDict(x)).pop()].filter((x) => !!x);
      for (const x of mine) if (!use.includes(x)) add(x.file.name, kind, `未导入（同时选了两份${isDict(x) ? '词典' : '变形表'}，用的是${use.find((y) => isDict(y) === isDict(x))!.file.name}）`, [], 'bad');
      await run(names(use), kind, async () => void add(names(use), kind, await importDictFiles(use.map((x) => x.file))));
      continue;
    }
    for (const x of mine)
      await run(x.file.name, kind, async () => {
        if (kind === 'library') {
          add(x.file.name, kind, (await library(x.file, x.text)) ?? '已取消');
        } else if (kind === 'examples') add(x.file.name, kind, store.importExamples(x.s.json));
        else if (kind === 'confuse') add(x.file.name, kind, store.importConfusables(x.s.json));
        else if (kind === 'corpus') add(x.file.name, kind, await importCorpus([x.file]));
        else {
          add(x.file.name, kind, store.importData(x.s.json));
          // 备份里的旧成绩：能补进题库的补进去
          void bank.load().then(() => bank.backfill());
        }
      });
  }
  // 整个文件夹里认不出的合成一行，不刷屏
  const lost = found.filter((y) => !y.s.kind);
  const loose = lost.filter((y) => !pathOf(y.file));
  for (const x of loose) add(x.file.name, null, x.s.error || '认不出文件内容', x.s.near ? [x.s.near] : [], 'bad');
  const packed = lost.filter((y) => pathOf(y.file));
  if (packed.length) add(names(packed), null, packed[0].s.error || '认不出文件内容', packed.length > 1 ? packed.map((x) => `${x.file.name}：${x.s.error}`) : [], 'bad');
  if (!out.length) add(all.length === 1 ? all[0].name : `${all.length} 个文件`, null, '没有能导入的文件', [], 'bad');
  return out;
};

/** “复制问题”：一段话，直接粘给整理文件的 AI */
export const problemText = (r: ImportResult) => [`《${r.name}》导入西语助手时有问题，请改好后给我完整的新文件：`, ...(r.problems.length ? r.problems : [r.text]).map((p) => `- ${p}`)].join('\n');
