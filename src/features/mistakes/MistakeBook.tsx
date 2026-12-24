import { useEffect, useRef, useState, type ReactNode } from 'react';
import { navigate } from '../../app/router';
import { useDerived } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { mistakeCounts } from '../../lib/db/stats';
import { tenseById } from '../../lib/spanish/verbs';
import { validateSettings } from '../../lib/ai/client';
import { FORMAT_LABEL, SKILL_IDS, type Item } from '../../lib/ai/model';
import { skillName } from '../../lib/ai/skills';
import { textParts } from '../../lib/ai/item';
import type { AiMistake, SavedItem, SavedListen, SavedRead, SavedTrans, VerbCardMeta, VocabCardMeta } from '../../lib/db/types';
import { plainBody } from '../../lib/read/model';
import { plainText, type Segment } from '../../lib/listen/model';
import { Button, Card, Segmented, confirmDialog, cx, toast } from '../../components/ui';
import { IconChevronDown, IconSpeaker, IconStar, IconTrash } from '../../components/icons';
import { PageHeader } from '../common';
import { startGrammarRun, startReplay } from '../grammar/run';
import { Para, paragraphs } from '../read/parts';
import { clipUrl } from '../listen/run';
import { mayReplace } from '../ResumeStrip';
import { startTranslate, transConfigError } from '../translate/run';
import { Feedback, scoreTone } from '../translate/TranslateQuiz';
import { RedoTags, StarTag, listenChoice, readChoice, startRedo } from './RedoPage';

type Tab = 'vocab' | 'verb' | 'ai' | 'read' | 'listen' | 'trans';
type Filter = 'all' | 'wrong' | 'star';
const TABS: { id: Tab; label: string }[] = [
  { id: 'vocab', label: '单词' },
  { id: 'verb', label: '变位' },
  { id: 'ai', label: '语法' },
  { id: 'read', label: '阅读' },
  { id: 'listen', label: '听力' },
  { id: 'trans', label: '翻译' },
];
/** 一次重练最多几题 */
const REDO_MAX = 20;

/**
 * 把题目连同答案一起显示：
 *   单选 / 填空 / 篇章 —— 空格处填上答案
 *   改错 —— 错误片段划掉，后面跟改正后的写法
 */
export const ItemWithAnswer = ({ item }: { item: Item }) => {
  const ans = (a: string, key: number) => (
    <b key={`a${key}`} className="rounded-[5px] bg-ok-soft px-1 font-semibold text-ok">
      {a === '-' ? '（不填）' : a}
    </b>
  );
  let body: ReactNode;
  if (item.format === 'fix') {
    const g = item.gaps[0];
    const at = g?.wrong ? item.text.indexOf(g.wrong) : -1;
    body =
      at < 0 ? (
        item.text
      ) : (
        <>
          {item.text.slice(0, at)}
          <s className="text-bad decoration-[1.5px]">{g.wrong}</s> {g.answer === '-' ? <b className="font-semibold text-ok">（删去）</b> : ans(g.answer, 0)}
          {item.text.slice(at + g.wrong!.length)}
        </>
      );
  } else {
    // 篇章空后的“(原形)”由答案代替，不再重复（textParts 已把它并入空格）
    body = textParts(item).map((p, i) => (p.type === 'text' ? <span key={i}>{p.text}</span> : ans(item.gaps[p.index]?.answer ?? '', i)));
  }
  return (
    <span lang="es" className="font-display text-lg leading-relaxed font-medium">
      {body}
    </span>
  );
};

const when = (t: number) => {
  // 旧版数据里有些记录的时间戳缺失或无效（会显示成 1/1），这种就不显示日期
  if (!t || t < 946_684_800_000) return '';
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};

const pass = (f: Filter, wrong: number, starred?: boolean) => (f === 'wrong' ? wrong > 0 : f === 'star' ? !!starred : true);

/** 单词 / 变位 / 语法 / 阅读 / 听力 / 翻译：一行放下（手机上数字缩小） */
const KindTabs = ({ value, onChange, counts }: { value: Tab; onChange: (t: Tab) => void; counts: Record<Tab, number> }) => {
  const box = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ x: number; w: number; h: number; y: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const b = el.querySelector<HTMLElement>('[aria-selected="true"]');
      if (b) setPill({ x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [value]);
  return (
    <div ref={box} role="tablist" aria-label="错题类型" className="relative isolate grid w-full grid-cols-6 gap-0.5 rounded-xl bg-surface-2 p-[3px] sm:inline-flex sm:w-fit">
      {pill && <span aria-hidden className="absolute top-0 left-0 -z-10 rounded-[9px] bg-surface shadow-card transition-[transform,width] duration-(--dur-glide) ease-(--spring-glide)" style={{ transform: `translate(${pill.x}px, ${pill.y}px)`, width: pill.w, height: pill.h }} />}
      {TABS.map((t) => {
        const on = t.id === value;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(t.id)}
            className={cx('press flex min-h-10 cursor-pointer items-center justify-center gap-0.5 rounded-[9px] px-1 text-sm font-medium transition-colors duration-200 sm:gap-1.5 sm:px-3.5', on ? 'font-bold text-ink' : 'text-ink-3 hover:text-ink')}
          >
            {t.label}
            <span className={cx('tabular -mt-2 font-mono text-[10px] font-semibold sm:mt-0 sm:text-xs', on ? 'text-accent' : 'text-ink-3')}>{counts[t.id]}</span>
          </button>
        );
      })}
    </div>
  );
};

const Remove = ({ onClick, label }: { onClick: () => void; label: string }) => (
  <button type="button" aria-label={label} onClick={onClick} className="press min-h-9 cursor-pointer rounded-lg px-2.5 text-[13px] text-ink-3 hover:bg-surface-2 hover:text-bad">
    移出
  </button>
);
const Redo = ({ onClick }: { onClick: () => void }) => (
  <button type="button" onClick={onClick} className="press min-h-9 cursor-pointer rounded-lg border border-line px-3 text-[13px] font-semibold text-ink-2 hover:bg-surface-2 hover:text-ink">
    重练
  </button>
);
const Toggle = ({ open, onClick, children }: { open: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" aria-expanded={open} onClick={onClick} className="press flex min-h-9 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-sm font-semibold text-accent hover:bg-accent-soft">
    {children}
    <IconChevronDown size={14} className={cx('transition-transform duration-200', open && 'rotate-180')} />
  </button>
);

/** 你选 / 正确（只是收藏、当时做对的题只显示一个绿色的“你选”） */
const Answers = ({ user, answer, right, toggle }: { user: string | null; answer: string; right: boolean; toggle?: ReactNode }) => (
  <div className="flex flex-wrap items-center gap-2 text-sm">
    {right ? (
      <span className="flex items-baseline gap-2 rounded-lg bg-ok-soft px-2.5 py-1.5">
        <span className="text-xs font-bold text-ok">你选</span>
        <span lang="es" className="font-display">
          {answer}
        </span>
      </span>
    ) : (
      <>
        <span className="flex items-baseline gap-2 rounded-lg bg-bad-soft px-2.5 py-1.5">
          <span className="text-xs font-bold text-bad">你选</span>
          <span lang="es" className={cx('font-display', user && 'line-through decoration-bad/60')}>
            {user ?? '未答'}
          </span>
        </span>
        <span className="flex items-baseline gap-2 rounded-lg bg-ok-soft px-2.5 py-1.5">
          <span className="text-xs font-bold text-ok">正确</span>
          <span lang="es" className="font-display">
            {answer}
          </span>
        </span>
      </>
    )}
    {toggle && <span className="ml-auto">{toggle}</span>}
  </div>
);

const ReadRow = ({ x, open, onToggle }: { x: SavedRead; open: boolean; onToggle: () => void }) => {
  const q = x.q;
  const t = x.texts[q.text] || x.texts[0];
  const ev = q.evidence.trim();
  const ps = t ? paragraphs(t.body) : [];
  const para = ps.find((p) => ev && plainBody(p).includes(ev)) || ps.find((p) => ev && plainBody(p).includes(ev.slice(0, 40)));
  const found = !!para && plainBody(para).includes(ev);
  return (
    <>
      <p lang="es" className="font-display text-[17px] leading-normal">
        {q.stem || `第 ${q.no} 题`}
      </p>
      <Answers user={q.user == null ? null : readChoice(x, q.user)} answer={readChoice(x, q.answer)} right={q.right} toggle={(para || ps[0]) && <Toggle open={open} onClick={onToggle}>原文</Toggle>} />
      {open && (para || ps[0]) && (
        <blockquote lang="es" className="animate-rise rounded-xl bg-surface-2/70 px-4 py-3 font-display text-[15.5px] leading-relaxed text-ink-2">
          <Para text={para || ps[0]} mark={(_n, w) => <i>{w}</i>} gap={() => <span className="text-ink-3">_____</span>} highlight={found ? ev : undefined} />
        </blockquote>
      )}
      {q.why && <p className="text-sm leading-relaxed text-ink-2">{q.why}</p>}
    </>
  );
};

/** 证据句前后各一句台词 */
const around = (seg: Segment, evidence: string) => {
  const norm = (s: string) => plainText(s).toLowerCase();
  const e = norm(evidence);
  const at = seg.turns.findIndex((t) => e && norm(t.text).includes(e));
  const from = Math.max(0, (at < 0 ? 0 : at) - 1);
  return seg.turns.slice(from, Math.min(seg.turns.length, at < 0 ? 3 : at + 2)).map((t, k) => ({ ...t, hit: from + k === at }));
};

let player: HTMLAudioElement | null = null;
let stopPlayer: () => void = () => {};

const ListenRow = ({ x, open, onToggle }: { x: SavedListen; open: boolean; onToggle: () => void }) => {
  const q = x.q;
  const [playing, setPlaying] = useState(false);
  const [missing, setMissing] = useState(false);
  useEffect(() => () => (playing ? stopPlayer() : undefined), [playing]);
  const play = async () => {
    if (playing) return stopPlayer();
    stopPlayer();
    const clip = await clipUrl(x.runId, q.segId);
    if (!clip) return setMissing(true);
    player ??= new Audio();
    const a = player;
    a.src = clip.url;
    const end = () => setPlaying(false);
    a.onended = end;
    stopPlayer = () => {
      a.pause();
      end();
    };
    setPlaying(true);
    void a.play().catch(end);
  };
  const two = x.segment.speakers.length > 1;
  const ev = plainText(q.evidence);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          aria-label={playing ? '暂停' : '播放这段'}
          aria-pressed={playing}
          disabled={missing}
          onClick={() => void play()}
          className={cx('press grid size-10 shrink-0 cursor-pointer place-items-center rounded-full disabled:cursor-default disabled:opacity-40', playing ? 'bg-ink text-bg' : 'bg-accent-soft text-accent-strong hover:bg-accent hover:text-accent-ink')}
        >
          {playing ? (
            <span aria-hidden className="flex h-4 items-center gap-[2px]">
              {[60, 100, 70].map((h, k) => (
                <span key={k} className="lwave on w-[3px] rounded-sm bg-current" style={{ height: `${h}%`, animationDelay: `${k * 0.12}s` }} />
              ))}
            </span>
          ) : (
            <IconSpeaker size={17} />
          )}
        </button>
        <p lang="es" className="min-w-0 flex-1 font-display text-[17px] leading-normal">
          {q.stem || `第 ${q.no} 题`}
        </p>
        {missing && <span className="text-xs text-ink-3">音频已清理</span>}
      </div>
      <Answers user={q.user == null ? null : listenChoice(x, q.user)} answer={listenChoice(x, q.answer)} right={q.right} toggle={<Toggle open={open} onClick={onToggle}>录音稿</Toggle>} />
      {open && (
        <blockquote lang="es" className="animate-rise flex flex-col gap-1.5 rounded-xl bg-surface-2/70 px-4 py-3 font-display text-[15.5px] leading-relaxed text-ink-2">
          {around(x.segment, ev).map((t, k) => {
            const line = plainText(t.text);
            const at = t.hit ? line.toLowerCase().indexOf(ev.toLowerCase()) : -1;
            return (
              <span key={k}>
                {two && <b className="mr-1.5 font-sans text-[13px] font-bold text-ink-3">{t.s}</b>}
                {at < 0 ? (
                  line
                ) : (
                  <>
                    {line.slice(0, at)}
                    <mark className="rounded bg-warn-soft px-0.5 text-ink">{line.slice(at, at + ev.length)}</mark>
                    {line.slice(at + ev.length)}
                  </>
                )}
              </span>
            );
          })}
        </blockquote>
      )}
      {q.why && <p className="text-sm leading-relaxed text-ink-2">{q.why}</p>}
    </>
  );
};

const TransRow = ({ x, open, onToggle }: { x: SavedTrans; open: boolean; onToggle: () => void }) => {
  const zh = x.s.dir === 'zh-es';
  return (
    <>
      <p lang={zh ? 'zh-CN' : 'es'} className={cx('text-[16px] leading-snug font-semibold', !zh && 'font-display')}>
        {x.s.src}
      </p>
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="shrink-0 text-xs text-ink-3">你写</span>
        <span lang={zh ? 'es' : 'zh-CN'} className={cx('min-w-0 flex-1 text-sm text-ink-2', !open && 'truncate', zh && 'font-display')}>
          {x.answer || (x.grade ? '没写' : '已跳过')}
        </span>
        {x.grade && (
          <Toggle open={open} onClick={onToggle}>
            批改
          </Toggle>
        )}
      </div>
      {open && x.grade && (
        <div className="animate-rise">
          <Feedback it={{ s: x.s, answer: x.answer, grade: x.grade }} compact />
        </div>
      )}
    </>
  );
};

const last: { tab: Tab | null; filter: Filter } = { tab: null, filter: 'all' };

export const MistakeBook = () => {
  const counts = useDerived(() => mistakeCounts(store));
  // 从重练回来时停在原来的标签和筛选上
  const [tab, setTabState] = useState<Tab>(() => (last.tab && counts[last.tab] ? last.tab : TABS.find((t) => counts[t.id])?.id || 'vocab'));
  const [filter, setFilterState] = useState<Filter>(last.filter);
  const setTab = (t: Tab) => setTabState((last.tab = t));
  const setFilter = (f: Filter) => setFilterState((last.filter = f));
  const [aiSkill, setAiSkill] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const libName = (id: string) => store.libraries.find((l) => l.id === id)?.name || '已删除的词库';
  const toggle = (id: string) => setOpen((o) => ({ ...o, [id]: !o[id] }));

  const vocab = useDerived(() => [...store.cards.values()].filter((c) => c.kind === 'vocab' && c.wrong > 0).sort((a, b) => b.wrong - a.wrong || b.lastWrong - a.lastWrong));
  const verb = useDerived(() => [...store.cards.values()].filter((c) => c.kind === 'verb' && c.wrong > 0).sort((a, b) => b.wrong - a.wrong || b.lastWrong - a.lastWrong));
  const aiAll = useDerived(() => [...store.aiMistakes.values()].sort((a, b) => b.lastWrong - a.lastWrong));
  const saved = useDerived(() => [...store.saved.values()].sort((a, b) => b.t - a.t));
  const ai = aiAll.filter((m) => pass(filter, m.count, m.starred));
  // 按考点顺序列出有错题的考点（旧数据里的未知考点排在最后）
  const order = (id: string) => {
    const i = (SKILL_IDS as readonly string[]).indexOf(id);
    return i < 0 ? 999 : i;
  };
  const aiSkills = [...new Set(ai.map((m) => m.skill))].sort((a, b) => order(a) - order(b));
  const aiCount = (id: string) => ai.filter((m) => m.skill === id).length;
  const aiShown = aiSkill && aiSkills.includes(aiSkill) ? ai.filter((m) => m.skill === aiSkill) : ai;
  const kindOf = (t: Tab) => (t === 'read' || t === 'listen' || t === 'trans' ? t : null);
  const savedShown = saved.filter((x) => x.kind === kindOf(tab) && pass(filter, x.wrong, x.starred));
  const filterable = tab !== 'vocab' && tab !== 'verb';

  const replayOriginals = async () => {
    if (!aiShown.length || !(await mayReplace('grammar'))) return;
    startReplay(aiShown.slice(0, REDO_MAX).map((m) => m.item));
    navigate('/grammar/quiz');
  };

  /** 变式重练：同考点、同细项、同陷阱的新句子（需要 AI） */
  const replayVariants = async () => {
    if (!aiShown.length) return;
    const s = store.settings;
    const err = validateSettings(s.ai);
    if (err) {
      toast(`AI 未配置：${err}`, 'bad');
      navigate('/grammar');
      return;
    }
    if (!(await mayReplace('grammar'))) return;
    const from = aiShown.slice(0, 10).map((m) => m.item);
    const level = from.some((it) => it.level === 8) ? 8 : 4;
    startGrammarRun({ kind: 'variants', level, from }, s.ai, {
      verify: s.grammar.verify,
      title: '语法 · 错题变式',
      subtitle: aiSkill ? `${skillName(aiSkill)} · ${from.length} 题` : `${from.length} 题`,
    });
    navigate('/grammar/quiz');
  };

  const redoSaved = (list: SavedItem[]) => {
    if (!list.length) return;
    if (list[0].kind === 'trans') {
      const err = transConfigError();
      if (err) return toast(err, 'bad');
      const ss = (list as SavedTrans[]).slice(0, REDO_MAX).map((x) => x.s);
      startTranslate({ ...store.settings.translate, count: ss.length }, ss);
      navigate('/translate/quiz');
      return;
    }
    startRedo(list.slice(0, REDO_MAX).map((x) => x.id));
  };

  const practice = () => {
    if (tab === 'vocab') {
      store.updateSettings({ vocab: { scope: 'mistakes' } });
      navigate('/vocab');
    } else if (tab === 'verb') {
      store.updateSettings({ verb: { scope: 'mistakes' } });
      navigate('/verb');
    } else if (tab === 'ai') void replayOriginals();
    else redoSaved(savedShown);
  };

  const n = tab === 'vocab' ? vocab.length : tab === 'verb' ? verb.length : tab === 'ai' ? aiShown.length : savedShown.length;

  const clearTab = async () => {
    if (!n || !(await confirmDialog({ title: `清空 ${n} 题？`, body: '此操作无法撤销。', confirmText: '清空', danger: true }))) return;
    if (tab === 'ai') aiShown.forEach((m) => store.removeAiMistake(m.id));
    else if (kindOf(tab)) savedShown.forEach((x) => store.removeSaved(x.id));
    else (tab === 'vocab' ? vocab : verb).forEach((c) => store.removeFromBook(c.id));
    toast('已清空', 'ok');
  };

  const tags = (m: AiMistake) => (
    <>
      {m.count > 0 && <span className="rounded-md bg-bad-soft px-2 py-0.5 text-xs font-bold text-bad">答错</span>}
      {m.starred && <StarTag />}
    </>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="错题本"
        aside={
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={clearTab} disabled={!n}>
              清空
            </Button>
            {tab === 'ai' ? (
              <>
                <Button variant="secondary" onClick={replayOriginals} disabled={!n}>
                  重练原题
                </Button>
                <Button variant="primary" onClick={replayVariants} disabled={!n}>
                  变式重练
                </Button>
              </>
            ) : (
              <Button variant="primary" onClick={practice} disabled={!n}>
                {filterable ? `练这些题${n ? ` (${Math.min(n, REDO_MAX)})` : ''}` : '练这些错题'}
              </Button>
            )}
          </div>
        }
      />
      <div className="intro flex flex-wrap items-center justify-between gap-3">
        <KindTabs
          value={tab}
          onChange={(t) => {
            setTab(t);
            setAiSkill('');
          }}
          counts={{ vocab: counts.vocab, verb: counts.verb, ai: counts.ai, read: counts.read, listen: counts.listen, trans: counts.trans }}
        />
        {filterable && (
          <Segmented
            label="筛选"
            value={filter}
            onChange={setFilter}
            className="w-full sm:w-fit [&>button]:flex-1 sm:[&>button]:flex-none"
            options={[
              { value: 'all', label: '全部' },
              { value: 'wrong', label: '答错' },
              {
                value: 'star',
                label: (
                  <span className="flex items-center justify-center gap-1.5">
                    <IconStar size={13} filled={filter === 'star'} className={filter === 'star' ? 'text-accent' : undefined} />
                    收藏
                  </span>
                ),
              },
            ]}
          />
        )}
      </div>

      {tab === 'ai' && aiSkills.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {['', ...aiSkills].map((id) => {
            const on = (aiSkill && aiSkills.includes(aiSkill) ? aiSkill : '') === id;
            return (
              <button
                key={id || 'all'}
                type="button"
                aria-pressed={on}
                onClick={() => setAiSkill(id)}
                className={cx('press flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium', on ? 'border-accent bg-accent-soft text-accent-strong' : 'border-line-strong bg-surface text-ink-2 hover:text-ink')}
              >
                {id ? skillName(id) : '全部'}
                <span className="tabular font-mono text-xs opacity-70">{id ? aiCount(id) : ai.length}</span>
              </button>
            );
          })}
        </div>
      )}

      <Card key={`${tab}-${filter}`} className="intro overflow-hidden">
        {n === 0 ? (
          <p className="px-6 py-14 text-center text-[15px] text-ink-3">{filter === 'star' && filterable ? '没有收藏' : '没有错题'}</p>
        ) : (
          <ul className="divide-y divide-surface-2">
            {tab === 'vocab' &&
              vocab.map((c) => {
                const m = c.meta as VocabCardMeta;
                return (
                  <li key={c.id} className="flex flex-wrap items-center gap-x-5 gap-y-1 px-5 py-3.5 sm:px-6">
                    <span lang="es" className="min-w-[140px] flex-[1_1_160px] font-display text-xl font-bold">
                      {m.es}
                    </span>
                    <span className="flex-[1_1_160px] text-[15px]">{m.cn}</span>
                    <span className="flex-[1_1_120px] text-[13px] text-ink-3">
                      {libName(c.libId)} · 第 {m.lesson} 课{c.lastInput ? ` · 上次写成 ${c.lastInput}` : ''}
                    </span>
                    <span className="tabular rounded-md bg-bad-soft px-2 py-0.5 font-mono text-xs font-semibold text-bad">×{c.wrong}</span>
                    <button type="button" aria-label={`把 ${m.es} 移出错题本`} onClick={() => store.removeFromBook(c.id)} className="press grid size-10 cursor-pointer place-items-center rounded-[10px] text-ink-3 hover:bg-surface-2 hover:text-bad">
                      <IconTrash size={16} />
                    </button>
                  </li>
                );
              })}
            {tab === 'verb' &&
              verb.map((c) => {
                const m = c.meta as VerbCardMeta;
                const t = tenseById(m.typeId);
                const p = store.parsedLibrary(store.libraries.find((l) => l.id === c.libId) || store.currentLibrary).verbs.find((v) => v.verb === m.verb);
                const correct = p?.[m.typeId]?.[m.pIndex];
                return (
                  <li key={c.id} className="flex flex-wrap items-center gap-x-5 gap-y-1 px-5 py-3.5 sm:px-6">
                    <span lang="es" className="min-w-[120px] flex-[1_1_140px] font-display text-xl font-bold">
                      {m.verb}
                    </span>
                    <span className="flex-[1_1_180px] text-[15px]">
                      {t?.fullLabel}
                      {!t?.nonFinite && <span className="text-ink-3"> · {t?.pronouns[m.pIndex]}</span>}
                    </span>
                    <span lang="es" className="flex-[1_1_120px] font-display font-semibold text-ok">
                      {correct}
                    </span>
                    <span className="text-xs text-ink-3">{when(c.lastWrong)}</span>
                    <span className="tabular rounded-md bg-bad-soft px-2 py-0.5 font-mono text-xs font-semibold text-bad">×{c.wrong}</span>
                    <button type="button" aria-label={`把 ${m.verb} 移出错题本`} onClick={() => store.removeFromBook(c.id)} className="press grid size-10 cursor-pointer place-items-center rounded-[10px] text-ink-3 hover:bg-surface-2 hover:text-bad">
                      <IconTrash size={16} />
                    </button>
                  </li>
                );
              })}
            {tab === 'ai' &&
              aiShown.map((m) => (
                <li key={m.id} className="flex flex-col gap-2 px-5 py-4 sm:px-6">
                  <div className="flex items-start justify-between gap-3">
                    <ItemWithAnswer item={m.item} />
                    <button type="button" aria-label="移出错题本" onClick={() => store.removeAiMistake(m.id)} className="press -mt-1 grid size-10 shrink-0 cursor-pointer place-items-center rounded-[10px] text-ink-3 hover:bg-surface-2 hover:text-bad">
                      <IconTrash size={16} />
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-3">
                    {tags(m)}
                    <span className="rounded-md bg-accent-soft px-2 py-0.5 font-semibold text-accent-strong">{skillName(m.skill)}</span>
                    <span className="rounded-md bg-surface-2 px-2 py-0.5 text-ink-2">{FORMAT_LABEL[m.item.format]}</span>
                    {m.lastInput && (
                      <span>
                        你写：<span lang="es" className="text-bad line-through decoration-1">{m.lastInput === '-' ? '不填' : m.lastInput}</span>
                      </span>
                    )}
                    {m.count > 0 && <span className="tabular font-mono">×{m.count}</span>}
                    <span>{when(m.lastWrong)}</span>
                  </div>
                  {m.item.expl && <p className="text-sm leading-relaxed text-ink-2">{m.item.expl}</p>}
                </li>
              ))}
            {kindOf(tab) &&
              savedShown.map((x) => (
                <li key={x.id} className="flex flex-col gap-3 px-5 py-4 sm:px-6">
                  <div className="flex flex-wrap items-center gap-2">
                    <RedoTags x={x} />
                    {x.kind === 'trans' && x.grade && (
                      <span className="flex items-baseline gap-1">
                        <span className={cx('tabular font-display text-[20px] leading-none font-bold', scoreTone(x.grade.score))}>{x.grade.score}</span>
                        <span className="text-xs text-ink-3">/ 10</span>
                      </span>
                    )}
                    <span className="ml-auto flex items-center gap-1">
                      <span className="tabular mr-1 hidden font-mono text-xs text-ink-3 sm:inline">{when(x.t)}</span>
                      <Redo onClick={() => redoSaved([x])} />
                      <Remove label="移出错题本" onClick={() => store.removeSaved(x.id)} />
                    </span>
                  </div>
                  {x.kind === 'read' && <ReadRow x={x} open={!!open[x.id]} onToggle={() => toggle(x.id)} />}
                  {x.kind === 'listen' && <ListenRow x={x} open={!!open[x.id]} onToggle={() => toggle(x.id)} />}
                  {x.kind === 'trans' && <TransRow x={x} open={!!open[x.id]} onToggle={() => toggle(x.id)} />}
                </li>
              ))}
          </ul>
        )}
      </Card>
    </div>
  );
};
