// 听力 · 期末（听力页里的一个分页）：选套（6 张卡）、卷面（整套 / 选部分）、方式（考试 / 练习）；右侧这一套的往次成绩和开始按钮。
// 题目从题库来（设置 → 题库 → 导入期末听力文件）；录音第一次做时合成，存回题库。
import { useEffect, useRef } from 'react';
import { navigate } from '../../app/router';
import { useDerived, useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { Button, Card, Kbd, Notice, confirmDialog, cx } from '../../components/ui';
import { IconChevronRight } from '../../components/icons';
import { MobileStartBar, PartsCard, type Scope } from '../PartsCard';
import { useEnterToStart } from '../setupParts';
import { Pills } from '../listen/ListenStart';
import { useBank } from '../bank/SourceCard';
import { PARTS, formOf, pointsOf, type FinalMode, type FinalPart } from '../../lib/final/model';
import { fmtScore } from '../../lib/final/grade';
import { answeredOf, discardFinal, finalEntries, finalSessions, loadFinal, missingClips, resynthSet, startFinal, ttsConfigError, useFinal } from './run';

const fmtDate = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${String(d.getDate()).padStart(2, '0')}`;
};

const MODE_NOTE: Record<FinalMode, string> = { exam: '按卷面播放 · 不能重听', practice: '可重听 · 0.85×' };

export const FinalStart = () => {
  const s = useSettings();
  const pref = s.listen.final || {};
  const running = useFinal();
  const aside = useRef<HTMLElement>(null);
  useBank();
  useEffect(() => {
    void loadFinal();
  }, []);
  const sets = finalEntries();
  const all = useDerived(() => finalSessions(), []);
  const setP = (patch: NonNullable<typeof s.listen.final>) => store.updateSettings({ listen: { final: patch } });

  const cur = sets.find((e) => e.set === pref.set) || sets.find((e) => !e.spare) || sets[0];
  const mode: FinalMode = pref.mode || 'exam';
  const scope: Scope = pref.scope || 'all';
  const picked: FinalPart[] = pref.pick?.length ? pref.pick : ['mc', 'ty', 'dc'];
  const parts: FinalPart[] = scope === 'pick' ? PARTS.map((p) => p.id).filter((id) => picked.includes(id)) : ['mc', 'ty', 'dc'];
  const ongoing = running && cur && running.entryId === cur.id ? running : null;
  const configErr = cur && missingClips(cur, parts).length ? ttsConfigError() : '';
  const history = cur ? all.filter((x) => x.final!.entryId === cur.id) : [];
  const full = history.filter((x) => x.final!.parts.length === 3);
  const best = full.length ? Math.max(...full.map((x) => x.final!.score)) : null;
  const max = cur ? parts.reduce((n, p) => n + pointsOf(cur.content, p), 0) : 0;
  const lastOf = (setNo: number) => all.find((x) => x.final!.set === setNo && x.final!.parts.length === 3)?.final;

  const toggle = (id: string) => {
    const next = picked.includes(id as FinalPart) ? picked.filter((x) => x !== id) : PARTS.map((p) => p.id).filter((x) => x === id || picked.includes(x));
    setP({ pick: next });
  };
  const blocked = !cur || !parts.length || !!configErr;
  const start = async () => {
    if (ongoing) return navigate('/listen/final/exam');
    if (blocked || !cur) return;
    if (running && answeredOf(running) && !(await confirmDialog({ title: `放弃未完成的第 ${running.set} 套？`, confirmText: '放弃' }))) return;
    startFinal({ entryId: cur.id, mode, parts });
    navigate('/listen/final/exam');
  };
  const restart = async () => {
    if (ongoing && answeredOf(ongoing) && !(await confirmDialog({ title: '放弃这一套？', body: `已答的 ${answeredOf(ongoing)} 题不会保存。`, confirmText: '放弃' }))) return;
    await discardFinal();
  };
  useEnterToStart(() => void start(), !blocked || !!ongoing);
  const partName = (p: FinalPart) => PARTS.find((x) => x.id === p)!.name;
  const startLabel = ongoing
    ? `继续作答 · 已答 ${answeredOf(ongoing)}`
    : !parts.length
      ? '选择部分'
      : scope === 'pick' && parts.length < 3
        ? `开始 ${parts.map(partName).join(' + ')}`
        : `开始第 ${cur?.set ?? ''} 套`;

  if (!sets.length) {
    return (
      <Card className="intro flex flex-col items-start gap-3 p-6">
        <h2 className="text-lg font-bold">题库里没有期末听力</h2>
        <p className="text-sm text-ink-2">导入「期末听力-6套.json」</p>
        <Button onClick={() => navigate('/settings')}>去导入</Button>
      </Card>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
          <div role="radiogroup" aria-label="套" className="intro grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-3">
            {sets.map((e) => {
              const on = e.id === cur?.id;
              const last = lastOf(e.set);
              return (
                <button
                  key={e.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={`第 ${e.set} 套${e.spare ? '，备用' : ''}`}
                  onClick={() => setP({ set: e.set })}
                  className={cx(
                    'press flex min-h-[160px] cursor-pointer flex-col justify-between gap-3.5 rounded-[20px] border-[1.5px] p-5 text-left',
                    on ? 'border-hero bg-hero text-hero-ink' : 'border-line bg-surface hover:border-line-strong',
                  )}
                >
                  <span className="flex items-start justify-between gap-3">
                    <span className="flex items-baseline gap-2">
                      <span className="tabular font-display text-[40px] leading-none font-extrabold tracking-[-0.02em]">{e.set}</span>
                      <span className="text-sm font-bold">第 {e.set} 套</span>
                      {e.spare && <span className={cx('rounded-md px-1.5 py-0.5 text-xs font-bold', on ? 'bg-hero-track text-hero-ink' : 'bg-surface-2 text-ink-2')}>备用</span>}
                    </span>
                    <span aria-hidden className={cx('grid size-[22px] shrink-0 place-items-center rounded-full border-2', on ? 'border-hero-ink' : 'border-line-strong')}>
                      <span className={cx('size-2.5 rounded-full transition-transform duration-(--dur-glide) ease-(--spring-glide)', on ? 'scale-100 bg-hero-ink' : 'scale-0')} />
                    </span>
                  </span>
                  <span lang="es" className={cx('flex flex-col gap-0.5 font-display text-[15px] leading-snug', on ? 'text-hero-ink-2' : 'text-ink-3')}>
                    {e.content.mc.segments.map((sg, i) => (
                      <span key={sg.id} className="truncate">
                        {e.content.titles?.[i] || `Audio ${i + 1}`}
                      </span>
                    ))}
                  </span>
                  <span className="flex items-center justify-between gap-2.5">
                    <span aria-label={`难度 ${e.level} / 3`} className="flex gap-1">
                      {[1, 2, 3].map((k) => (
                        <span key={k} className={cx('h-1.5 w-[18px] rounded-full', k <= e.level ? (on ? 'bg-hero-accent' : 'bg-accent') : on ? 'bg-hero-track' : 'bg-surface-2')} />
                      ))}
                    </span>
                    <span className={cx('tabular font-mono text-[13px] font-semibold', on ? 'text-hero-ink-2' : 'text-ink-3')}>{last ? fmtScore(last.score) : '未做'}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {cur && (
            <PartsCard
              key={cur.id}
              headingId="fparts-h"
              parts={PARTS.map((p) => ({ id: p.id, no: p.no, name: p.name, form: formOf(cur.content, p.id), questions: pointsOf(cur.content, p.id) }))}
              scope={scope}
              onScope={(sc) => setP({ scope: sc })}
              picked={picked}
              onToggle={toggle}
              last={{}}
              unit="分"
            />
          )}

          <Card as="section" aria-label="方式" className="intro flex flex-col p-0 [animation-delay:100ms]">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4.5 sm:px-6">
              <span className="w-16 shrink-0 text-[15px] font-bold">方式</span>
              <Pills
                label="方式"
                value={mode}
                onChange={(m) => setP({ mode: m })}
                options={[
                  { value: 'exam', label: '考试' },
                  { value: 'practice', label: '练习' },
                ]}
              />
              <span key={mode} className="animate-rise text-[13px] text-ink-3">
                {MODE_NOTE[mode]}
              </span>
            </div>
          </Card>

          {configErr && !ongoing && (
            <Notice tone="warn" action={<Button size="sm" variant="secondary" onClick={() => navigate('/settings')}>去设置</Button>}>
              {configErr}
            </Notice>
          )}
        </div>

        <aside ref={aside} className="intro flex min-w-0 flex-[1_1_300px] flex-col gap-5 rounded-[22px] bg-hero p-6 text-hero-ink [animation-delay:60ms] lg:sticky lg:top-8">
          <div className="flex flex-col gap-1">
            <span className="text-[13px] text-hero-ink-2">第 {cur?.set} 套 · 往次成绩</span>
            {best != null ? (
              <div className="flex items-baseline gap-2">
                <span className="tabular font-display text-[60px] leading-none font-bold tracking-[-0.04em]">{fmtScore(best)}</span>
                <span className="text-[15px] text-hero-ink-2">最高 · 满分 {cur ? pointsOf(cur.content, 'mc') + pointsOf(cur.content, 'ty') + pointsOf(cur.content, 'dc') : 26}</span>
              </div>
            ) : (
              <span className="py-3 text-[15px] text-hero-ink-2">暂无记录</span>
            )}
          </div>
          {history.length > 0 && (
            <ul className="-mt-2 flex flex-col">
              {history.slice(0, 3).map((h) => (
                <li key={h.id}>
                  <a
                    href={`#/result/${h.id}`}
                    onClick={(ev) => {
                      ev.preventDefault();
                      navigate(`/result/${h.id}`);
                    }}
                    className="press flex min-h-11 items-center gap-3 border-t border-hero-track text-sm"
                  >
                    <span className="tabular w-14 font-mono text-[13px] text-hero-ink-2">{fmtDate(h.t)}</span>
                    <span className="flex-1">
                      {h.final!.mode === 'exam' ? '考试' : '练习'}
                      {h.final!.parts.length < 3 ? ` · ${h.final!.parts.map(partName).join(' + ')}` : ''}
                    </span>
                    <span className="tabular font-mono font-semibold">
                      {fmtScore(h.final!.score)} / {h.final!.max}
                    </span>
                    <IconChevronRight size={15} className="text-hero-ink-2" />
                  </a>
                </li>
              ))}
            </ul>
          )}
          {cur && (
            <span className="flex items-center gap-2 text-[13px] text-hero-ink-2">
              <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                <path d="M11 5 6 9H2v6h4l5 4V5Z" />
                <path d="M15.5 8.5a5 5 0 0 1 0 7" />
              </svg>
              {missingClips(cur, parts).length ? '首次需合成录音' : '录音已合成'}
              {Object.keys(cur.audio).length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    if (await confirmDialog({ title: `重新合成第 ${cur.set} 套的录音？`, body: '已合成的录音会删除。', confirmText: '重新合成' })) await resynthSet(cur.id);
                  }}
                  className="press ml-auto cursor-pointer rounded-md px-1.5 py-0.5 font-semibold text-hero-ink underline-offset-2 hover:underline"
                >
                  重新合成
                </button>
              )}
            </span>
          )}
          <button
            type="button"
            disabled={!ongoing && blocked}
            onClick={() => void start()}
            className="press flex min-h-[54px] cursor-pointer items-center justify-center gap-2.5 rounded-[14px] bg-hero-ink text-base font-bold text-hero hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {startLabel}
            <Kbd tone="inverse">Enter</Kbd>
          </button>
          {ongoing && (
            <button type="button" onClick={() => void restart()} className="press -mt-2 min-h-10 cursor-pointer rounded-xl text-[13px] font-semibold text-hero-ink-2 hover:text-hero-ink">
              放弃这一套
            </button>
          )}
        </aside>
      </div>
      <MobileStartBar watch={aside} label={startLabel} disabled={!ongoing && blocked} onClick={() => void start()} big={ongoing ? undefined : max} sub={ongoing ? `第 ${ongoing.set} 套` : `分 · ${parts.length} 部分`} />
    </>
  );
};

