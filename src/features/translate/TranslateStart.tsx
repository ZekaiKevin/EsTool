// 句子翻译 · 开始：方向、难度、考点、句数；右侧往次平均分、重练没过关的句子、开始按钮。
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { navigate } from '../../app/router';
import { useDerived, useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { Button, Card, Kbd, Notice, confirmDialog } from '../../components/ui';
import { IconChevronRight } from '../../components/icons';
import { CheckChip, useEnterToStart } from '../setupParts';
import { Pills } from '../listen/ListenStart';
import { Spark } from '../read/ReadStart';
import { MobileStartBar } from '../PartsCard';
import { TOPICS, type TransLevel } from '../../lib/translate/model';
import { bankStats, bankStore, loadBank } from '../../lib/translate/bank';
import { loadCorpus } from '../../lib/read/corpus';
import { discardTrans, loadTrans, pickTransFromBank, redoPool, startTranslate, syncImportedSentences, transConfigError, transSessions, useTrans } from './run';
import { sourceOf } from '../../lib/bank/model';
import type { TransDir } from '../../lib/translate/model';
import { bank as qbank } from '../../lib/bank/store';
import { SourceCard, sourceLine, useBank } from '../bank/SourceCard';

const fmtDate = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${String(d.getDate()).padStart(2, '0')}`;
};

export const TranslateStart = () => {
  const p = useSettings().translate;
  const active = useTrans();
  // 另一个分页的练习不在这里“继续”，开始新的时一样要确认
  const running = !!active && !active.course ? active : null;
  const aside = useRef<HTMLElement>(null);
  useSyncExternalStore(bankStore.subscribe, bankStore.version);
  useEffect(() => {
    void loadTrans();
    void loadBank().then(syncImportedSentences);
    void loadCorpus();
  }, []);
  useBank();
  const set = (patch: Partial<typeof p>) => store.updateSettings({ translate: patch });
  const history = useDerived(() => transSessions(), []);
  const redo = useDerived(() => redoPool(), []);
  const bank = bankStats();
  const configErr = transConfigError();
  const src = sourceOf(p.src);
  const take = pickTransFromBank(p, src).length;
  const dirs: TransDir[] = p.dir === 'mix' ? ['zh-es', 'es-zh'] : [p.dir];
  const pool = src.mode === 'ai' ? 0 : dirs.reduce((k, d) => k + qbank.transPool({ dir: d, level: p.level, topics: p.topics }, src.scope).length, 0);
  const line = sourceLine(src.mode, pool, take, p.count);
  const n = src.mode === 'bank' ? take : p.count;
  const empty = src.mode === 'bank' && !take;
  const doneN = running ? running.items.filter((x) => x.state === 'graded' || x.state === 'skipped').length : 0;
  const activeDone = active ? active.items.filter((x) => x.state === 'graded' || x.state === 'skipped').length : 0;

  const go = async (useRedo: boolean) => {
    if (configErr || (!useRedo && empty)) return;
    if (active && activeDone && !(await confirmDialog({ title: '放弃这组练习？', body: `已做的 ${activeDone} 题不会保存。`, confirmText: '放弃' }))) return;
    await discardTrans();
    startTranslate(p, useRedo ? redo : undefined);
    navigate('/translate/quiz');
  };
  const start = () => (running ? navigate('/translate/quiz') : void go(false));
  useEnterToStart(start, (!configErr && !empty) || !!running);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
          <Card as="section" aria-label="方向" className="intro flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4.5 sm:px-6">
            <span className="w-16 shrink-0 text-[15px] font-bold">方向</span>
            <Pills
              label="方向"
              value={p.dir}
              onChange={(dir) => set({ dir })}
              options={[
                { value: 'zh-es', label: '中译西' },
                { value: 'es-zh', label: '西译中' },
                { value: 'mix', label: '混合' },
              ]}
            />
          </Card>

          <Card as="section" aria-label="难度和题量" className="intro flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4.5 [animation-delay:40ms] sm:px-6">
            <span className="w-16 shrink-0 text-[15px] font-bold">难度</span>
            <Pills
              label="难度"
              value={String(p.level) as '4' | '8'}
              onChange={(v) => set({ level: Number(v) as TransLevel })}
              options={[
                { value: '4', label: '专四' },
                { value: '8', label: '专八' },
              ]}
            />
            <span className="ml-auto flex items-center gap-3">
              <span className="text-[15px] font-bold">题量</span>
              <Pills
                label="题量"
                value={String(p.count) as '5' | '10' | '15'}
                onChange={(v) => set({ count: Number(v) })}
                options={[
                  { value: '5', label: '5' },
                  { value: '10', label: '10' },
                  { value: '15', label: '15' },
                ]}
              />
            </span>
          </Card>

          <Card as="section" aria-labelledby="topics-h" className="intro flex flex-col gap-3.5 px-5 py-4.5 [animation-delay:80ms] sm:px-6">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="topics-h" className="text-[15px] font-bold">
                考点
              </h2>
              <span className="text-[13px] text-ink-3">{p.topics.length ? `已选 ${p.topics.length} 项` : '不限'}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {TOPICS.map((t) => (
                <CheckChip key={t} on={p.topics.includes(t)} onClick={() => set({ topics: p.topics.includes(t) ? p.topics.filter((x) => x !== t) : [...p.topics, t] })}>
                  {t}
                </CheckChip>
              ))}
            </div>
          </Card>

          <SourceCard value={src} onChange={(v) => set({ src: v })} line={line} className="[animation-delay:120ms]" />

          {configErr && !running && (
            <Notice tone="warn" action={<Button size="sm" variant="secondary" onClick={() => navigate('/settings')}>去设置</Button>}>
              {configErr}
            </Notice>
          )}
        </div>

        <aside ref={aside} className="intro flex min-w-0 flex-[1_1_300px] flex-col gap-5 rounded-[22px] bg-hero p-6 text-hero-ink [animation-delay:60ms] lg:sticky lg:top-8">
          <div className="flex flex-col gap-1">
            <span className="text-[13px] text-hero-ink-2">最近平均</span>
            {history.length ? (
              <div className="flex items-baseline gap-2">
                <span className="tabular font-display text-[60px] leading-none font-bold tracking-[-0.04em]">{history[0].translate!.avg}</span>
                <span className="text-[15px] text-hero-ink-2">/ 10 分</span>
              </div>
            ) : (
              <span className="py-3 text-[15px] text-hero-ink-2">暂无记录</span>
            )}
          </div>
          <Spark values={history.slice(0, 8).map((h) => h.translate!.avg).reverse()} max={10} />
          {history.length > 0 && (
            <ul className="-mt-2 flex flex-col">
              {history.slice(0, 3).map((h) => (
                <li key={h.id}>
                  <a
                    href={`#/result/${h.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(`/result/${h.id}`);
                    }}
                    className="press flex min-h-11 items-center gap-3 border-t border-hero-track text-sm"
                  >
                    <span className="tabular w-14 font-mono text-[13px] text-hero-ink-2">{fmtDate(h.t)}</span>
                    <span className="flex-1 truncate">{h.title.replace('句子翻译 · ', '')}</span>
                    <span className="tabular font-mono font-semibold">{h.translate!.avg}</span>
                    <IconChevronRight size={15} className="text-hero-ink-2" />
                  </a>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={() => navigate('/settings')}
            className="press flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-hero-track px-3.5 text-left text-[13px] text-hero-ink-2 hover:text-hero-ink"
          >
            <span className="flex-1">{bank?.total ? `翻译题库 ${bank.total} 句 · 未做 ${bank.unused} 句` : '未导入翻译题库'}</span>
            <IconChevronRight size={15} />
          </button>
          {redo.length > 0 && !running && (
            <button type="button" disabled={!!configErr} onClick={() => void go(true)} className="press flex min-h-11 cursor-pointer items-center justify-center rounded-[14px] border border-hero-track text-sm font-semibold text-hero-ink hover:bg-hero-track/40 disabled:opacity-45">
              重练未过关的 {redo.length} 题
            </button>
          )}
          <button
            type="button"
            disabled={(!!configErr || empty) && !running}
            onClick={start}
            className="press flex min-h-[54px] cursor-pointer items-center justify-center gap-2.5 rounded-[14px] bg-hero-ink text-base font-bold text-hero hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {running ? `继续 · 已做 ${doneN} 题` : empty ? '题库里没有' : `开始 ${n} 题`}
            <Kbd tone="inverse">Enter</Kbd>
          </button>
          {running && (
            <button type="button" onClick={() => void go(false)} className="press -mt-2 min-h-10 cursor-pointer rounded-xl text-[13px] font-semibold text-hero-ink-2 hover:text-hero-ink">
              重新开始
            </button>
          )}
        </aside>
      </div>
      <MobileStartBar watch={aside} label={running ? `继续 · 已做 ${doneN} 题` : empty ? '题库里没有' : `开始 ${n} 题`} disabled={(!!configErr || empty) && !running} onClick={start} big={running ? undefined : n} sub={running ? '' : `题 · ${p.level === 8 ? '专八' : '专四'}`} />
    </div>
  );
};
