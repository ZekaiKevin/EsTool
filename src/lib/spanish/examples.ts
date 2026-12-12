// 单词例句：每个词几句，复习时轮换着出（看到同一个词的不同意思和用法）。
// 例句单独存（按 词库 id → 词 id），不写进词库本身：内置词库也能挂例句，例句文件可以反复导入、替换。

export interface Example {
  /** 西语例句 */
  es: string;
  /** 中文译文 */
  cn: string;
  /** 目标词在句子里的实际写法（变位、复数后的形式），用来高亮 */
  w?: string;
  /** 体现的是第几个义项（从 0 起） */
  sense?: number;
}

/** 词 id → 例句 */
export type ExampleMap = Record<string, Example[]>;

export const EXAMPLES_FORMAT = 'xiyu-examples';

const str = (v: unknown) => (typeof v === 'string' ? v.normalize('NFC').trim() : '');

const LETTER = 'A-Za-zÁÉÍÓÚÜÑáéíóúüñ';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** w 在句子里的位置（整词匹配，不分大小写）；找不到返回 null */
export const findForm = (es: string, w?: string): [number, number] | null => {
  if (!w) return null;
  const m = new RegExp(`(?<![${LETTER}])${esc(w)}(?![${LETTER}])`, 'i').exec(es);
  return m ? [m.index, m.index + m[0].length] : null;
};

export const isExamplesFile = (json: unknown) => !!json && typeof json === 'object' && (json as Record<string, unknown>).format === EXAMPLES_FORMAT;

/** 读例句文件；格式不对直接报错，个别句子不合格的跳过并计数 */
export const readExamplesFile = (json: unknown): { library: string; items: ExampleMap; sentences: number; skipped: number } => {
  const o = json as Record<string, unknown>;
  if (!isExamplesFile(o)) throw new Error('不是例句文件');
  if (Number(o.version) !== 1) throw new Error(`例句文件版本 ${String(o.version)} 不认识`);
  const raw = o.items;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('缺少 items');
  const items: ExampleMap = {};
  let sentences = 0;
  let skipped = 0;
  for (const [id, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const out: Example[] = [];
    const seen = new Set<string>();
    for (const r of list as Record<string, unknown>[]) {
      const es = str(r?.es);
      const cn = str(r?.cn);
      if (!es || !cn || seen.has(es)) {
        skipped++;
        continue;
      }
      seen.add(es);
      const ex: Example = { es, cn };
      const w = str(r.w);
      // w 在句子里找不到：句子照样留着，只是不高亮
      if (w && findForm(es, w)) ex.w = w;
      if (Number.isInteger(r.sense) && (r.sense as number) >= 0) ex.sense = r.sense as number;
      out.push(ex);
    }
    if (out.length) {
      items[id] = out;
      sentences += out.length;
    }
  }
  if (!sentences) throw new Error('文件中没有例句');
  return { library: str(o.library), items, sentences, skipped };
};

/**
 * 例句文件属于哪个词库：看哪个词库的词 id 对上的最多（至少一半）。
 * 同样多时，名字和文件里写的词库名一致的优先，再按导入时间新的优先。
 */
export const matchLibrary = <L extends { id: string; name: string; createdAt: number }>(
  items: Record<string, unknown>,
  libs: { lib: L; ids: Set<string> }[],
  name = '',
): { lib: L; hit: number } | null => {
  const ids = Object.keys(items);
  let best: { lib: L; hit: number } | null = null;
  const nameScore = (l: L) => (!name ? 0 : l.name === name ? 2 : name.includes(l.name) || l.name.includes(name) ? 1 : 0);
  for (const x of libs) {
    const hit = ids.filter((i) => x.ids.has(i)).length;
    if (!best || hit > best.hit || (hit === best.hit && (nameScore(x.lib) > nameScore(best.lib) || (nameScore(x.lib) === nameScore(best.lib) && x.lib.createdAt > best.lib.createdAt)))) best = { lib: x.lib, hit };
  }
  return best && best.hit >= Math.max(1, ids.length / 2) ? best : null;
};

/** 这次复习出哪一句：按复习次数轮换 */
export const pickExample = (list: Example[] | undefined, reps: number): { ex: Example; index: number } | null => {
  if (!list?.length) return null;
  const index = ((reps % list.length) + list.length) % list.length;
  return { ex: list[index], index };
};
