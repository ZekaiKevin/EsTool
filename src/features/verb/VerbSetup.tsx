import { useMemo, useState } from 'react';
import { navigate } from '../../app/router';
import { useDerived, useSettings } from '../../app/hooks';
import { setActiveSession } from '../../app/session';
import { store } from '../../lib/db/store';
import { mistakeCounts } from '../../lib/db/stats';
import { TENSES, classifyVerbRegularity, type TenseId, type VerbObj } from '../../lib/spanish/verbs';
import { normalizeAnswer, stripAccents } from '../../lib/spanish/text';
import type { VerbPrefs } from '../../lib/db/types';
import { Card, Segmented, Switch, cx, toast } from '../../components/ui';
import { Reveal, SmoothHeight } from '../../components/motion';
import { RecentSessions } from '../shared/common';
import { mayReplace } from '../shared/ResumeStrip';
import { CheckChip, RadioCards, SummaryPanel, useEnterToStart } from '../shared/setupParts';
import { buildVerbSession, trainableVerbs } from './build';
import { ConjugationTable } from './ConjugationTable';

const GROUPS: { name: string; items: { id: TenseId; name: string; ex: string }[] }[] = [
  {
    name: '陈述式 · 简单',
    items: [
      { id: 'indicative', name: '现在时', ex: 'hablo' },
      { id: 'preterite', name: '简单过去时', ex: 'hablé' },
      { id: 'imperfect', name: '过去未完成时', ex: 'hablaba' },
      { id: 'futureImperfect', name: '将来时', ex: 'hablaré' },
      { id: 'conditional', name: '条件式', ex: 'hablaría' },
    ],
  },
  {
    name: '陈述式 · 复合',
    items: [
      { id: 'perfect', name: '现在完成时', ex: 'he hablado' },
      { id: 'pluperfect', name: '过去完成时', ex: 'había hablado' },
      { id: 'futurePerfect', name: '将来完成时', ex: 'habré hablado' },
      { id: 'conditionalPerfect', name: '复合条件式', ex: 'habría hablado' },
      { id: 'pastAnterior', name: '先过去时', ex: 'hube hablado' },
    ],
  },
  {
    name: '虚拟式',
    items: [
      { id: 'subjunctive', name: '现在时', ex: 'hable' },
      { id: 'subjImperfect', name: '过去时', ex: 'hablara / -se' },
      { id: 'subjPerfect', name: '现在完成时', ex: 'haya hablado' },
      { id: 'subjPluperfect', name: '过去完成时', ex: 'hubiera hablado' },
      { id: 'subjFuture', name: '将来时', ex: 'hablare' },
    ],
  },
  {
    name: '命令式',
    items: [
      { id: 'imperative', name: '肯定', ex: '¡habla!' },
      { id: 'imperativeNeg', name: '否定', ex: '¡no hables!' },
    ],
  },
  {
    name: '非谓语',
    items: [
      { id: 'gerund', name: '副动词', ex: 'hablando' },
      { id: 'participle', name: '过去分词', ex: 'hablado' },
    ],
  },
];

const PRESETS: { name: string; ids: TenseId[] }[] = [
  { name: '两种过去时', ids: ['preterite', 'imperfect'] },
  { name: '虚拟式', ids: ['subjunctive', 'subjImperfect', 'subjPerfect', 'subjPluperfect'] },
  { name: '复合时态', ids: ['perfect', 'pluperfect', 'futurePerfect', 'conditionalPerfect', 'subjPerfect', 'subjPluperfect'] },
  { name: '专四常考', ids: ['indicative', 'preterite', 'imperfect', 'futureImperfect', 'conditional', 'subjunctive', 'subjImperfect', 'perfect', 'pluperfect', 'imperative'] },
  { name: `全部 ${TENSES.length} 种`, ids: TENSES.map((t) => t.id) },
];

const SAMPLES: Record<TenseId, { verb: string; who: string; ans: string }> = {
  indicative: { verb: 'pedir', who: 'nosotros', ans: 'pedimos' },
  preterite: { verb: 'advertir', who: 'él', ans: 'advirtió' },
  imperfect: { verb: 'ir', who: 'nosotros', ans: 'íbamos' },
  futureImperfect: { verb: 'poner', who: 'yo', ans: 'pondré' },
  conditional: { verb: 'decir', who: 'tú', ans: 'dirías' },
  perfect: { verb: 'volver', who: 'ellos', ans: 'han vuelto' },
  pluperfect: { verb: 'despertarse', who: 'yo', ans: 'me había despertado' },
  futurePerfect: { verb: 'hacer', who: 'vosotros', ans: 'habréis hecho' },
  conditionalPerfect: { verb: 'escribir', who: 'él', ans: 'habría escrito' },
  pastAnterior: { verb: 'terminar', who: 'nosotros', ans: 'hubimos terminado' },
  subjunctive: { verb: 'advertir', who: 'nosotros', ans: 'advirtamos' },
  subjImperfect: { verb: 'tener', who: 'nosotros', ans: 'tuviéramos / tuviésemos' },
  subjPerfect: { verb: 'abrir', who: 'tú', ans: 'hayas abierto' },
  subjPluperfect: { verb: 'saber', who: 'yo', ans: 'hubiera sabido' },
  subjFuture: { verb: 'querer', who: 'él', ans: 'quisiere' },
  imperative: { verb: 'vestirse', who: 'tú', ans: 'vístete' },
  imperativeNeg: { verb: 'vestirse', who: 'tú', ans: 'no te vistas' },
  gerund: { verb: 'dormir', who: '副动词', ans: 'durmiendo' },
  participle: { verb: 'volver', who: '过去分词', ans: 'vuelto' },
};

const tenseName = (id: TenseId) => GROUPS.flatMap((g) => g.items).find((t) => t.id === id)!.name;

const VerbLookup = () => {
  const [q, setQ] = useState('');
  const all = useDerived(() => {
    const seen = new Map<string, VerbObj>();
    for (const l of store.libraries) for (const v of store.parsedLibrary(l).verbs) if (!v.isVerbPhrase && !seen.has(v.verb)) seen.set(v.verb, v);
    return [...seen.values()];
  });
  const key = stripAccents(normalizeAnswer(q));
  const hit = key ? all.find((v) => stripAccents(normalizeAnswer(v.verb)) === key) || all.find((v) => stripAccents(v.verb).startsWith(key)) : null;
  return (
    <Card className="intro flex flex-col gap-4 p-6">
      <label htmlFor="verb-lookup" className="text-[13px] text-ink-3">
        查变位
      </label>
      <input
        id="verb-lookup"
        list="verb-list"
        lang="es"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="动词原形，如 pedir"
        autoComplete="off"
        className="min-h-11 rounded-[10px] border border-line-strong bg-bg px-3.5 font-display text-[17px] font-semibold outline-none focus:border-accent"
      />
      <datalist id="verb-list">
        {all.map((v) => (
          <option key={v.verb} value={v.verb} />
        ))}
      </datalist>
      <Reveal open={!!hit}>
        {hit && (
          <div className="flex flex-col gap-3">
            <div className="flex items-baseline gap-2">
              <span lang="es" className="font-display text-2xl font-bold">
                {hit.verb}
              </span>
              <span className="text-sm text-ink-3">{hit.meaning}</span>
            </div>
            <div className="-mx-2">
              <ConjugationTable verbObj={hit} />
            </div>
          </div>
        )}
      </Reveal>
      {q && !hit && <span className="text-sm text-ink-3">词库中没有该动词</span>}
    </Card>
  );
};

export const VerbSetup = () => {
  const s = useSettings();
  const p = s.verb;
  const counts = useDerived(() => mistakeCounts(store));
  const set = (patch: Partial<VerbPrefs>) => store.updateSettings({ verb: patch });
  const libs = useDerived(() => store.libraries.map((l) => store.parsedLibrary(l)));
  const libIds = p.libraryIds.filter((id) => libs.some((x) => x.lib.id === id));
  const selected = libIds.length ? libs.filter((x) => libIds.includes(x.lib.id)) : libs.filter((x) => x.lib.id === s.currentLibraryId);
  const stats = useMemo(
    () =>
      new Map(
        libs.map((x) => {
          const verbs = x.verbs.filter((v) => !v.isVerbPhrase);
          return [x.lib.id, { all: verbs.length, irregular: verbs.filter((v) => classifyVerbRegularity(v).isIrregular).length }];
        }),
      ),
    [libs],
  );
  const sel = (scope: 'mixed' | 'irregular') => selected.reduce((n, x) => n + trainableVerbs(x, scope).length, 0);
  const verbTotal = p.scope === 'mistakes' ? counts.verb : sel(p.scope);
  const onTenses = TENSES.filter((t) => p.tenses[t.id]).map((t) => t.id);
  const isMistakes = p.scope === 'mistakes';
  const total = isMistakes ? (p.count === 'all' ? counts.verb : Math.min(p.count, counts.verb)) : verbTotal ? (p.count === 'all' ? verbTotal : p.count) : 0;

  const disabledReason = isMistakes
    ? counts.verb
      ? ''
      : '没有错题'
    : !onTenses.length
      ? '至少选一种时态'
      : !verbTotal
        ? p.scope === 'irregular'
          ? '所选词库中没有不规则动词'
          : '所选词库中没有动词'
        : '';

  const toggleLib = (id: string) => {
    const current = selected.map((x) => x.lib.id);
    const next = current.includes(id) ? (current.length > 1 ? current.filter((x) => x !== id) : current) : [...current, id];
    set({ libraryIds: next });
  };
  const setTenses = (ids: TenseId[]) => set({ tenses: Object.fromEntries(TENSES.map((t) => [t.id, ids.includes(t.id)])) as Record<TenseId, boolean> });
  const toggleTense = (id: TenseId) => set({ tenses: { ...p.tenses, [id]: !p.tenses[id] } });

  const start = async () => {
    if (disabledReason) return toast(disabledReason);
    const sess = buildVerbSession(p, selected);
    if (typeof sess === 'string') return toast(sess);
    if (!(await mayReplace('verb'))) return;
    setActiveSession(sess);
    navigate('/verb/quiz');
  };
  useEnterToStart(() => void start(), !disabledReason);

  const samples = (onTenses.length ? onTenses : (['indicative'] as TenseId[])).slice(0, 3).map((id) => ({ id, ...SAMPLES[id] }));
  const tenseSummary =
    onTenses.length === TENSES.length ? `全部 ${TENSES.length} 种` : PRESETS.find((x) => x.ids.length === onTenses.length && x.ids.every((id) => p.tenses[id]))?.name || (onTenses.length ? `${onTenses.length} 种` : '未选');
  // 错题模式的题量受错题数限制；普通模式会按“时态 × 人称”交叉补满，不受动词数限制
  const countOpts = [10, 20, 30, 50].map((n, i) => ({ value: n as VerbPrefs['count'], label: <span className={cx('tabular font-mono', isMistakes && i > 0 && n > counts.verb && 'opacity-35')}>{n}</span> }));

  return (
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-5">
          <section aria-label="范围" className="intro flex flex-col gap-3">
            <h2 className="text-[15px] font-bold">范围</h2>
            <RadioCards
              label="范围"
              value={p.scope}
              onChange={(scope) => set({ scope })}
              options={[
                { value: 'mixed', name: '全部动词', badge: sel('mixed') },
                { value: 'irregular', name: '不规则动词', badge: sel('irregular') },
                { value: 'mistakes', name: '错题本', badge: counts.verb, badgeTone: counts.verb ? 'bad' : 'neutral' },
              ]}
            />
          </section>

          <Card className="intro flex flex-col gap-7 p-5 sm:p-6">
            <SmoothHeight>
            {isMistakes ? (
              <div key="mistakes" className="animate-rise flex items-baseline gap-3 rounded-[14px] bg-bad-soft px-5 py-4">
                <span className="tabular font-display text-[32px] leading-none font-bold text-bad">{counts.verb}</span>
                <span className="text-sm font-semibold">道错题</span>
              </div>
            ) : (
              <div key="tenses" className="animate-rise flex flex-col gap-7">
                <div className="flex flex-col gap-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
                    <h2 className="text-[15px] font-bold">时态</h2>
                    <div className="flex flex-wrap gap-1.5">
                      {PRESETS.map((x) => {
                        const on = x.ids.length === onTenses.length && x.ids.every((id) => p.tenses[id]);
                        return (
                          <button
                            key={x.name}
                            type="button"
                            aria-pressed={on}
                            onClick={() => setTenses(x.ids)}
                            className={cx('press min-h-8 cursor-pointer rounded-full border px-3 text-[13px] font-medium', on ? 'border-accent bg-accent-soft text-accent-strong' : 'border-line-strong bg-surface text-ink-2 hover:text-ink')}
                          >
                            {x.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="flex flex-col gap-4">
                    {GROUPS.map((g) => {
                      const n = g.items.filter((t) => p.tenses[t.id]).length;
                      const all = n === g.items.length;
                      return (
                        <div key={g.name} className="flex flex-col gap-2">
                          <button
                            type="button"
                            aria-pressed={all}
                            onClick={() => set({ tenses: { ...p.tenses, ...Object.fromEntries(g.items.map((t) => [t.id, !all])) } })}
                            className="press flex w-fit cursor-pointer items-center gap-2 rounded-md text-[12.5px] font-semibold tracking-wide text-ink-3 hover:text-ink"
                          >
                            <span aria-hidden className={cx('grid size-3.5 place-items-center rounded-[4px] border-[1.5px]', n ? 'border-accent bg-accent' : 'border-line-strong')}>
                              {all ? <span className="text-[9px] leading-none font-black text-accent-ink">✓</span> : n > 0 && <span className="block h-[1.5px] w-1.5 rounded-[1px] bg-accent-ink" />}
                            </span>
                            {g.name}
                            <span className="tabular font-mono font-normal">
                              {n}/{g.items.length}
                            </span>
                          </button>
                          <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">
                            {g.items.map((t) => {
                              const on = p.tenses[t.id];
                              return (
                                <button
                                  key={t.id}
                                  type="button"
                                  aria-pressed={on}
                                  onClick={() => toggleTense(t.id)}
                                  className={cx(
                                    'press flex min-h-[58px] cursor-pointer items-center gap-2.5 rounded-xl border-[1.5px] px-3 py-2 text-left',
                                    on ? 'border-accent bg-accent-soft/60' : 'border-line bg-surface hover:border-line-strong',
                                  )}
                                >
                                  <span aria-hidden className={cx('grid size-4 shrink-0 place-items-center rounded-[5px] border-[1.5px] text-[10px] font-black', on ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong bg-surface')}>
                                    {on ? '✓' : ''}
                                  </span>
                                  <span className="flex min-w-0 flex-col">
                                    <span className={cx('text-sm font-semibold', on ? 'text-ink' : 'text-ink-2')}>{t.name}</span>
                                    <span lang="es" className="font-display text-[13px] text-ink-3">
                                      {t.ex}
                                    </span>
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col gap-3">
                  <h2 className="text-[15px] font-bold">词库</h2>
                  <div className="flex flex-wrap gap-2">
                    {libs.map((x) => {
                      const st = stats.get(x.lib.id)!;
                      return (
                        <CheckChip key={x.lib.id} on={selected.some((y) => y.lib.id === x.lib.id)} onClick={() => toggleLib(x.lib.id)} count={p.scope === 'irregular' ? st.irregular : st.all}>
                          {x.lib.name}
                        </CheckChip>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
            </SmoothHeight>

            <div className="flex flex-wrap gap-x-10 gap-y-6 border-t border-surface-2 pt-6">
              <div className="flex flex-col gap-3">
                <h2 className="text-[15px] font-bold">题量</h2>
                <Segmented
                  label="题量"
                  value={p.count}
                  onChange={(count) => set({ count })}
                  options={[...countOpts, { value: 'all' as const, label: <span className="tabular font-mono">全部 {verbTotal}</span> }]}
                />
              </div>
              {!isMistakes && (
                <div className="flex min-w-0 flex-[1_1_260px] flex-col justify-end gap-1">
                  <Switch checked={p.weighted} onChange={(weighted) => set({ weighted })} label="错题优先" />
                </div>
              )}
            </div>
          </Card>
        </div>

        <aside className="flex min-w-0 flex-[1_1_300px] flex-col gap-5 lg:sticky lg:top-8">
          <SummaryPanel
            total={total}
            minutes={Math.max(1, Math.round((total * 12) / 60))}
            rows={
              isMistakes
                ? [['范围', '错题本']]
                : [
                    ['范围', p.scope === 'irregular' ? '不规则动词' : '全部动词'],
                    ['时态', tenseSummary],
                    ['词库', selected.map((x) => x.lib.name).join('、')],
                    ['可选动词', <span className="tabular font-mono">{verbTotal}</span>],
                  ]
            }
            startLabel="开始特训"
            onStart={start}
            disabledReason={disabledReason}
          >
            {!isMistakes && (
              <div className="flex flex-col gap-2 border-t border-hero-track pt-4">
                <span className="text-xs text-hero-ink-2">示例</span>
                {samples.map((x) => (
                  <div key={x.id} className="flex items-baseline justify-between gap-3 text-[13.5px]">
                    <span className="min-w-0 truncate">
                      <b lang="es" className="font-display">
                        {x.verb}
                      </b>
                      <span className="text-hero-ink-2">
                        {' '}
                        · {tenseName(x.id)}
                        {x.id === 'gerund' || x.id === 'participle' ? '' : ` · ${x.who}`}
                      </span>
                    </span>
                    <span lang="es" className="shrink-0 font-display font-semibold text-hero-accent">
                      {x.ans}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </SummaryPanel>
          <VerbLookup />
          <RecentSessions kind="verb" except="verb:axis" />
        </aside>
      </div>
  );
};
