import { buildRegularForms, formAt, irregularSpan, tenseById, PRONOUNS_DISPLAY, EXPERIENCER_PRONOUNS, type TenseId, type VerbObj } from '../../lib/spanish/verbs';
import { cx } from '../../components/ui';

const COLS: { id: TenseId; label: string }[] = [
  { id: 'indicative', label: '现在时' },
  { id: 'preterite', label: '简单过去时' },
  { id: 'imperfect', label: '过去未完成时' },
  { id: 'futureImperfect', label: '将来时' },
  { id: 'subjunctive', label: '虚拟式现在时' },
  { id: 'imperative', label: '命令式' },
];

/** 把形式里和规则变位不同的那段标黄（词根变音、不规则词干）。 */
export const MarkedForm = ({ form, regular }: { form: string; regular?: string }) => {
  // 两种写法都给的（frito / freído）不标
  const span = regular && !form.includes('/') ? irregularSpan(form, regular) : null;
  if (!form) return <span className="text-ink-3">—</span>;
  if (!span) return <>{form}</>;
  // irregularSpan 基于去重音后的字符串，长度与原串一致（NFD 去掉的是组合符，á 等是预组合字符）
  return (
    <>
      {form.slice(0, span[0])}
      <span className="rounded-[3px] bg-stem px-px text-stem-ink">{form.slice(span[0], span[1])}</span>
      {form.slice(span[1])}
    </>
  );
};

export const ConjugationTable = ({ verbObj, highlight }: { verbObj: VerbObj; highlight?: { typeId: TenseId; pIndex: number } }) => {
  const pronouns = verbObj.verb.trim().toLowerCase() === 'ocurrirse' ? EXPERIENCER_PRONOUNS : PRONOUNS_DISPLAY;
  const regular = Object.fromEntries(COLS.map((c) => [c.id, buildRegularForms(verbObj.verb, c.id)])) as Record<TenseId, string[]>;
  // 被考的时态排在最前面，窄屏时也不会被横向滚动藏起来
  // 考的是这 6 列以外的时态（条件式、复合时态……）时，把它加成第一列
  const extra = highlight && !COLS.some((c) => c.id === highlight.typeId) && tenseById(highlight.typeId)?.nonFinite !== true ? [{ id: highlight.typeId, label: tenseById(highlight.typeId)!.fullLabel }] : [];
  const cols = [...extra, ...COLS].filter((c) => (verbObj[c.id] || []).length > 0).sort((a, b) => Number(b.id === highlight?.typeId) - Number(a.id === highlight?.typeId));
  // 命令式只有 5 个形式（tú, usted, nosotros, vosotros, ustedes），第一行 yo 空着
  const cell = (t: TenseId, row: number) => {
    if (t === 'imperative' || t === 'imperativeNeg') return row === 0 ? '' : verbObj[t]?.[row - 1] || '';
    return formAt(verbObj, t, row);
  };
  const isHl = (t: TenseId, row: number) => {
    if (!highlight || highlight.typeId !== t) return false;
    if (t === 'imperative' || t === 'imperativeNeg') return row - 1 === highlight.pIndex;
    if ((verbObj[t] || []).length === 1) return row === 2;
    return row === highlight.pIndex;
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-x-auto">
        <table lang="es" className="w-full min-w-[560px] border-separate border-spacing-0 text-[14.5px]">
          <thead>
            <tr className="text-left text-[13px] text-ink-3" lang="zh-CN">
              <th scope="col" className="px-2.5 py-2.5 font-medium" />
              {cols.map((c) => (
                <th
                  key={c.id}
                  scope="col"
                  className={cx('px-2.5 py-2.5 font-medium whitespace-nowrap', highlight?.typeId === c.id && 'rounded-t-[10px] bg-accent-soft font-bold text-accent-strong')}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pronouns.map((p, row) => (
              <tr key={p}>
                <th scope="row" className={cx('border-t border-surface-2 px-2.5 py-2.5 text-left font-medium whitespace-nowrap', highlight && !['gerund', 'participle'].includes(highlight.typeId) && row === (highlight.typeId === 'imperative' || highlight.typeId === 'imperativeNeg' ? highlight.pIndex + 1 : highlight.pIndex) ? 'text-ink' : 'text-ink-3')}>
                  {p}
                </th>
                {cols.map((c) => {
                  const hl = isHl(c.id, row);
                  const inCol = highlight?.typeId === c.id;
                  const form = cell(c.id, row);
                  const reg = c.id === 'imperative' ? undefined : regular[c.id]?.[row];
                  return (
                    <td
                      key={c.id}
                      className={cx(
                        'border-t px-2.5 py-2.5 whitespace-nowrap',
                        inCol ? 'border-accent-soft bg-accent-soft/70' : 'border-surface-2',
                        hl && 'animate-ring rounded-lg bg-surface font-bold outline-2 -outline-offset-2 outline-bad',
                      )}
                    >
                      <MarkedForm form={form} regular={reg} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2 border-t border-surface-2 pt-3.5 text-[13px] text-ink-3">
        <span>
          副动词{' '}
          <b lang="es" className={cx('font-semibold text-ink', highlight?.typeId === 'gerund' && 'rounded bg-accent-soft px-1')}>
            <MarkedForm form={verbObj.gerund[0] || ''} regular={buildRegularForms(verbObj.verb, 'gerund')[0]} />
          </b>
        </span>
        <span>
          过去分词{' '}
          <b lang="es" className={cx('font-semibold text-ink', highlight?.typeId === 'participle' && 'rounded bg-accent-soft px-1')}>
            <MarkedForm form={verbObj.participle[0] || ''} regular={buildRegularForms(verbObj.verb, 'participle')[0]} />
          </b>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="rounded-[3px] bg-stem px-1 font-bold text-stem-ink">ie</span> 不规则
        </span>
      </div>
    </div>
  );
};
