// 易混词文件（tools/banks/confuse 生成）：和例句文件一样单独导入，按词 id 挂到对应的词库。选择题优先拿它出干扰项。
export const CONFUSE_FORMAT = 'xiyu-confuse';

/** confuse：容易混的词（词 id）；avoid：意思太近、不能当错误选项的词 */
export interface ConfuseEntry {
  confuse: string[];
  avoid?: string[];
}
export type ConfuseMap = Record<string, ConfuseEntry>;

export const isConfuseFile = (json: unknown) => !!json && typeof json === 'object' && (json as Record<string, unknown>).format === CONFUSE_FORMAT;

const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()))] : []);

export const readConfuseFile = (json: unknown): { library: string; items: ConfuseMap } => {
  const o = json as Record<string, unknown>;
  if (!isConfuseFile(o)) throw new Error('不是易混词文件');
  if (Number(o.version) !== 1) throw new Error(`易混词文件版本 ${String(o.version)} 不认识`);
  const raw = o.items;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('缺少 items');
  const items: ConfuseMap = {};
  for (const [id, e] of Object.entries(raw as Record<string, unknown>)) {
    const r = (e || {}) as Record<string, unknown>;
    const confuse = ids(r.confuse).filter((x) => x !== id);
    const avoid = ids(r.avoid).filter((x) => x !== id && !confuse.includes(x));
    if (!confuse.length && !avoid.length) continue;
    items[id] = avoid.length ? { confuse, avoid } : { confuse };
  }
  if (!Object.keys(items).length) throw new Error('文件中没有易混词');
  return { library: typeof o.library === 'string' ? o.library.trim() : '', items };
};
