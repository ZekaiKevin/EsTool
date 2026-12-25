// 题库的导出 / 导入。题库不进每天的备份（会越来越大），单独存：
//   存档文件夹里的 题库/语法.json、听力.json、阅读.json、翻译.json、期末听力.json、期末语法.json，录音在 题库/录音/<条目>/<段>.ogg
//   资料库页“导出”下载一个 JSON（不含录音）
// 导入时认这两种：选 JSON 文件，或者选整个“题库”文件夹（连录音一起）。
import { bank, BankSaveError, type MergeResult } from './store';
import type { BankClip } from './storage';
import { setLabel, type BankEntry, type BankKind } from './model';
import { clipsOf, normalizeFinalContent, type FinalContent } from '../final/model';
import { ImportProblem, normalizeFinalGrammar } from '../ai/finalExam';
import { normalizeCourseFile } from '../translate/course';
import { importBank, loadBank, parseBankFile } from '../translate/bank';
import { readFileText } from '../readFile';

const finalClipIds = (c: FinalContent) => [...clipsOf(c, 'mc'), ...clipsOf(c, 'ty'), ...clipsOf(c, 'dc')];

export interface BankFile {
  format: 'xiyu-bank';
  version: 1;
  kind: 'all' | 'grammar' | 'listen' | 'read' | 'trans' | 'final' | 'fgram' | 'course';
  exportedAt: string;
  /** 修正过的题库：比已导入的新，内容就换成这份的 */
  rev?: number;
  /** 作废的题：导入时从题库里删掉 */
  removed?: string[];
  entries: BankEntry[];
}

/** 存档里按类型分文件（语法单题和短文放一起） */
export const BANK_FILES: { name: string; kind: BankFile['kind']; kinds: BankKind[] }[] = [
  { name: '语法.json', kind: 'grammar', kinds: ['grammar', 'passage'] },
  { name: '听力.json', kind: 'listen', kinds: ['listen'] },
  { name: '阅读.json', kind: 'read', kinds: ['read'] },
  { name: '翻译.json', kind: 'trans', kinds: ['trans'] },
  { name: '期末听力.json', kind: 'final', kinds: ['final'] },
  { name: '期末语法.json', kind: 'fgram', kinds: ['fgram'] },
  { name: '课内翻译.json', kind: 'course', kinds: ['course'] },
];

export const bankFile = (kind: BankFile['kind'], entries: BankEntry[]): BankFile => ({ format: 'xiyu-bank', version: 1, kind, exportedAt: new Date().toISOString(), entries });

/** 录音文件夹名：条目 id 里的冒号 Windows 不认 */
export const audioDirOf = (id: string) => id.replace(/[^\w.-]/g, '_');

export const isBankFile = (x: unknown): x is BankFile => !!x && typeof x === 'object' && (x as BankFile).format === 'xiyu-bank' && Array.isArray((x as BankFile).entries);

const UNITS = ['题', '套'] as const;
/** 期末听力、期末语法一条就是一套，按“套”报数 */
const unitOf = (e: BankEntry) => (e.kind === 'final' || e.kind === 'fgram' ? '套' : '题');

export interface BankReport {
  /** 给用户看的一句话；有不合格的会写明跳过了几条、为什么 */
  text: string;
  /** 每一处不合格的地方，给整理文件的人改 */
  problems: string[];
}

/** 导入一批文件（JSON 和录音混在一起也行） */
export const importBankFiles = async (files: File[]): Promise<BankReport> => {
  const problems: string[] = [];
  const done: MergeResult = { added: [], updated: [], removed: [], merged: [] };
  const note = (r: MergeResult) => {
    for (const k of Object.keys(done) as (keyof MergeResult)[]) done[k] = done[k].concat(r[k]);
  };
  const skipped: Record<(typeof UNITS)[number], string[]> = { 题: [], 套: [] };
  const skipCourse = (n: number) => skipped.题.push(...Array<string>(n).fill('格式不对'));
  let bad = 0;
  const audio: File[] = [];
  /** 翻译句子的单独格式：交给翻译题库 */
  const sentences: File[] = [];
  const seconds = new Map<string, Record<string, number>>();
  for (const f of files) {
    if (/\.(ogg|wav)$/i.test(f.name)) {
      audio.push(f);
      continue;
    }
    if (!/\.(json|txt|gz)$/i.test(f.name)) continue;
    try {
      const data = JSON.parse(await readFileText(f));
      if (!isBankFile(data)) {
        if (parseBankFile(data).sentences.length) sentences.push(f);
        else bad++;
        continue;
      }
      // 课内翻译：Antigravity 整理的简单格式（或题库导出的完整条目）
      if (data.kind === 'course') {
        const c = normalizeCourseFile(data as unknown as { book?: unknown; entries?: unknown[] });
        skipCourse(c.bad);
        note(await bank.merge(c.entries));
        continue;
      }
      // 期末听力、期末语法：内容不对的整条跳过。AI 整理的文件常常只写题目，出题信息在这里补上
      const entries = data.entries.filter((e) => {
        if (!e || typeof e !== 'object') {
          skipped.题.push('格式不对');
          return false;
        }
        if (!e.kind && (data.kind === 'final' || data.kind === 'fgram')) (e as BankEntry).kind = data.kind;
        if (e.kind === 'final' || e.kind === 'fgram') {
          e.id ||= `${e.kind === 'final' ? 'f' : 'fg'}:${e.course || ''}-${e.set}`;
          e.t ||= Date.now();
          e.model ||= '';
          e.source ||= 'import';
          e.attempts ||= [];
          if (e.kind === 'final') {
            e.audio ||= {};
            e.level ||= 2;
          }
        }
        if (e.kind === 'course') {
          const c = normalizeCourseFile({ entries: [e] });
          if (c.entries.length) {
            Object.assign(e, c.entries[0]);
            return true;
          }
          skipCourse(1);
          return false;
        }
        if (e.kind !== 'final' && e.kind !== 'fgram') {
          if (e.id && e.kind && Array.isArray(e.attempts)) return true;
          skipped.题.push('格式不对');
          return false;
        }
        try {
          if (!(e.kind === 'final' ? /^f:/ : /^fg:/).test(e.id)) throw new Error('id 不对');
          if (!Number.isFinite(e.set)) throw new Error('没有套号');
          if (e.kind === 'final') e.content = normalizeFinalContent(e.content);
          else e.content = normalizeFinalGrammar(e.content);
          return true;
        } catch (x) {
          const label = Number.isFinite(e.set) ? setLabel(e.set) : String(e.id);
          skipped.套.push(`${label}：${(x as Error).message}`);
          problems.push(...(x instanceof ImportProblem ? x.problems : [(x as Error).message]).map((p) => `${label}：${p}`));
          return false;
        }
      });
      // 录音要跟着文件进来才算有：先清空，导入录音时再按原来的秒数补上
      for (const e of entries) if (e.kind === 'listen' || e.kind === 'final') seconds.set(e.id, e.audio || {});
      note(
        await bank.merge(
          entries.map((e) => ({ ...e, ...(data.rev && !e.rev ? { rev: data.rev } : {}), ...(e.kind === 'listen' || e.kind === 'final' ? { audio: {} } : {}) })),
          Array.isArray(data.removed) ? data.removed.filter((x) => typeof x === 'string') : [],
        ),
      );
    } catch (e) {
      if (e instanceof BankSaveError) throw e;
      bad++;
    }
  }
  // 录音：…/录音/<条目文件夹>/<段 id>.ogg
  const byDir = new Map<string, BankEntry>();
  for (const e of [...bank.list('listen'), ...bank.list('final')]) byDir.set(audioDirOf(e.id), e);
  let clips = 0;
  for (const f of audio) {
    const path = ((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name).split('/');
    if (path.length < 2) continue;
    const e = byDir.get(path[path.length - 2]);
    if (!e || (e.kind !== 'listen' && e.kind !== 'final')) continue;
    const seg = path[path.length - 1].replace(/\.(ogg|wav)$/i, '');
    if (e.kind === 'listen' ? !e.content.segments.some((g) => g.id === seg) : !finalClipIds(e.content).includes(seg)) continue;
    const data = new Uint8Array(await f.arrayBuffer());
    const sec = seconds.get(e.id)?.[seg] ?? e.audio[seg] ?? 0;
    const clip: BankClip = /\.ogg$/i.test(f.name) ? { ogg: data, seconds: sec } : { wav: data, seconds: sec };
    await bank.putClip(e.id, seg, clip);
    clips++;
  }
  const lines: string[] = [];
  for (const unit of UNITS) {
    const n = (k: keyof MergeResult) => done[k].filter((e) => unitOf(e) === unit).length;
    const [added, updated, removed, merged] = [n('added'), n('updated'), n('removed'), n('merged')];
    if (added || updated || removed || merged)
      lines.push([`已导入 ${added} ${unit}`, updated && `更新 ${updated} ${unit}`, removed && `删除 ${removed} ${unit}`, merged && `合并 ${merged} ${unit}的作答记录`].filter(Boolean).join('，'));
  }
  if (clips) lines.push(`已导入 ${clips} 段录音`);
  if (sentences.length) {
    lines.push(await importBank(sentences));
    bank.syncImported((await loadBank()).sentences);
  }
  const skips = UNITS.filter((u) => skipped[u].length).map((u) => `跳过 ${skipped[u].length} ${u}（${skipped[u][0]}${skipped[u].length > 1 ? ' 等' : ''}）`);
  if (!lines.length) throw new ImportProblem([skips.join('；') || (bad ? '不是题库文件' : '没有找到题库文件'), ...problems]);
  if (bad) skips.push(`${bad} 个文件不是题库`);
  return { text: [...lines, ...skips].join('；'), problems };
};

/** 下载一个 JSON（全部题，不含录音） */
export const downloadBank = () => {
  const data = bankFile('all', [...bank.entries.values()]);
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = document.createElement('a');
  const d = new Date();
  a.href = URL.createObjectURL(blob);
  a.download = `西语助手题库-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  return data.entries.length;
};
