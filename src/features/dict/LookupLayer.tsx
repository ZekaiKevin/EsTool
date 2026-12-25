// 查词：双击（手机上长按选中）任何标了 lang="es" 的西语单词，弹出释义卡。
// 模拟考试、单词默写答题时关闭（会泄露答案）。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { navigate } from '../../app/router';
import { speak } from '../../app/feedback';
import { cx } from '../../components/ui';
import { useLeaving } from '../../components/motion';
import { IconSpeaker, IconX } from '../../components/icons';
import { genderLabel, lookup, raeUrl, tagTone, type LookupCandidate } from '../../lib/dict/dict';
import { dictStore, initDict, loadDict, lookupSources } from '../../lib/dict/storage';

/** 这些页面不能查词 */
const DISABLED = [/^\/grammar\/exam/, /^\/vocab\/quiz/];
/** 页面也可以临时关掉查词（听力考试模式） */
let blocked = false;
const blockSubs = new Set<() => void>();
export const setLookupBlocked = (b: boolean) => {
  if (blocked === b) return;
  blocked = b;
  blockSubs.forEach((f) => f());
};
const useBlocked = () =>
  useSyncExternalStore(
    (f) => {
      blockSubs.add(f);
      return () => blockSubs.delete(f);
    },
    () => blocked,
  );
export const lookupAllowed = (route: string) => !blocked && !DISABLED.some((re) => re.test(route));

const LETTER = /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/;
const ONE_WORD = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+$/;
const HL = 'xiyu-lookup';

type HighlightApi = { highlights?: Map<string, unknown> };
type HighlightCtor = new (...r: Range[]) => unknown;
const setHighlight = (range: Range | null) => {
  const css = (globalThis as unknown as { CSS?: HighlightApi }).CSS;
  const H = (globalThis as unknown as { Highlight?: HighlightCtor }).Highlight;
  if (!css?.highlights || !H) return false;
  if (range) css.highlights.set(HL, new H(range));
  else css.highlights.delete(HL);
  return true;
};

/** 点击位置所在的单词 */
const rangeAtPoint = (x: number, y: number): Range | null => {
  const d = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  let node: Node | null = null;
  let offset = 0;
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    if (p) [node, offset] = [p.offsetNode, p.offset];
  } else if (d.caretRangeFromPoint) {
    const r = d.caretRangeFromPoint(x, y);
    if (r) [node, offset] = [r.startContainer, r.startOffset];
  }
  if (!node || node.nodeType !== Node.TEXT_NODE) return null;
  const text = node.textContent || '';
  let s = offset;
  let e = offset;
  while (s > 0 && LETTER.test(text[s - 1])) s--;
  while (e < text.length && LETTER.test(text[e])) e++;
  if (s === e) return null;
  const r = document.createRange();
  r.setStart(node, s);
  r.setEnd(node, e);
  return r;
};

/** 这个元素里的单词能不能查 */
const eligible = (el: Element | null): boolean => {
  if (!el) return false;
  if (el.closest('[data-lookup-card], [data-no-lookup]')) return false;
  if (!el.closest('[lang="es"], [lang^="es-"]')) return false;
  if (el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return false;
  const act = el.closest('button, a, [role="button"], [role="radio"], [role="option"], [role="checkbox"], label');
  // 还能点的按钮（比如没作答的选项）不查，免得双击变成作答；判完分变成禁用后可以查
  if (act && !(act as HTMLButtonElement).disabled && act.getAttribute('aria-disabled') !== 'true') return false;
  return true;
};

interface Open {
  query: string;
  range: Range;
  /** 自增：同一个词再查一次也重新播放出现动画 */
  n: number;
}

export const LookupLayer = ({ route }: { route: string }) => {
  const [open, setOpen] = useState<Open | null>(null);
  const isBlocked = useBlocked();
  const allowed = !isBlocked && lookupAllowed(route);
  const seq = useRef(0);

  useEffect(() => {
    void initDict();
  }, []);
  useEffect(() => setOpen(null), [route]);

  useEffect(() => {
    if (!allowed) return;
    const show = (range: Range) => {
      const q = range.toString().trim();
      if (!ONE_WORD.test(q)) return;
      window.getSelection()?.removeAllRanges();
      if (!setHighlight(range)) {
        // 不支持 Highlight API：用原生选区标出来
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
      seq.current++;
      setOpen({ query: q, range, n: seq.current });
      void loadDict();
    };
    const onDbl = (e: MouseEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (!eligible(t)) return;
      const r = rangeAtPoint(e.clientX, e.clientY);
      if (r) show(r);
    };
    // 手机：长按选中一个词
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    let timer: number | undefined;
    const onSel = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) return;
        const range = sel.getRangeAt(0);
        const host = range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer.parentElement : (range.startContainer as Element);
        if (!eligible(host) || !ONE_WORD.test(sel.toString().trim())) return;
        show(range.cloneRange());
      }, 450);
    };
    document.addEventListener('dblclick', onDbl);
    if (coarse) document.addEventListener('selectionchange', onSel);
    return () => {
      document.removeEventListener('dblclick', onDbl);
      document.removeEventListener('selectionchange', onSel);
      window.clearTimeout(timer);
    };
  }, [allowed]);

  useEffect(() => {
    if (!open) setHighlight(null);
  }, [open]);

  const close = useCallback(() => setOpen(null), []);
  const last = useRef<Open | null>(null);
  if (open) last.current = open;
  const { shown, leaving } = useLeaving(!!open && allowed);
  if (!shown || !last.current) return null;
  return <LookupCard key={last.current.n} open={last.current} leaving={leaving} onClose={close} />;
};

const W = 380;

const LookupCard = ({ open, leaving, onClose }: { open: Open; leaving: boolean; onClose: () => void }) => {
  const ds = useSyncExternalStore(dictStore.subscribe, dictStore.get);
  const result = useMemo(() => lookup(open.query, lookupSources()), [open.query, ds.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tab, setTab] = useState(0);
  const card = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean; arrow: number } | null>(null);

  const cands = result?.candidates || [];
  const cur: LookupCandidate | undefined = cands[Math.min(tab, cands.length - 1)];
  const hasDict = !!ds.summary;
  const loading = hasDict && ds.status !== 'ready';

  useLayoutEffect(() => {
    const place = () => {
      const r = open.range.getBoundingClientRect();
      const el = card.current;
      if (!el) return;
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      if (r.bottom < 0 || r.top > vh) return onClose();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const gap = 10;
      const below = vh - r.bottom >= h + gap + 8 || r.top < h + gap + 8;
      const left = Math.min(Math.max(8, r.left - 18), vw - w - 8);
      const arrow = Math.min(Math.max(14, r.left + r.width / 2 - left - 6), w - 26);
      setPos({ left, top: below ? r.bottom + gap : r.top - h - gap, below, arrow });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open.range, onClose, tab, ds.version]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (card.current?.contains(e.target as Node)) return;
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, [onClose]);

  const goImport = () => {
    onClose();
    navigate('/settings');
    setTimeout(() => document.getElementById('dict-section')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 400);
  };

  const shownDict = !!cur?.entries.length;

  return (
    <div
      ref={card}
      data-lookup-card
      role="dialog"
      aria-label={`${open.query} 的释义`}
      lang="zh-CN"
      style={{
        left: pos?.left ?? -9999,
        top: pos?.top ?? 0,
        width: `min(${W}px, calc(100vw - 16px))`,
      }}
      className={cx('lookup-card fixed z-[70] flex max-h-[min(70dvh,520px)] flex-col gap-3 rounded-[18px] border border-line bg-surface p-[18px] pb-3.5 text-[15px] leading-normal text-ink shadow-lift', pos && (pos.below ? 'lookup-in-down' : 'lookup-in-up'), leaving && 'leave')}
    >
      {pos && (
        <span
          aria-hidden
          className={cx('absolute size-3 rotate-45 bg-surface', pos.below ? '-top-[7px] border-t border-l border-line' : '-bottom-[7px] border-r border-b border-line')}
          style={{ left: pos.arrow }}
        />
      )}
      <div className="flex items-center gap-2.5">
        <span lang="es" className="min-w-0 truncate font-display text-[26px] leading-tight font-semibold">
          {open.query}
        </span>
        <button
          type="button"
          aria-label="朗读"
          title="朗读"
          onClick={() => speak(open.query, true)}
          className="press grid size-[34px] shrink-0 cursor-pointer place-items-center rounded-[10px] border border-line text-ink-2 hover:bg-surface-2"
        >
          <IconSpeaker size={16} />
        </button>
        <button type="button" aria-label="关闭" onClick={onClose} className="press ml-auto grid size-[34px] shrink-0 cursor-pointer place-items-center rounded-[10px] text-ink-3 hover:bg-surface-2 hover:text-ink">
          <IconX size={16} />
        </button>
      </div>

      {cands.length > 1 && (
        <div role="tablist" aria-label="原形" className="flex flex-wrap gap-1.5">
          {cands.map((c, i) => {
            const on = c === cur;
            return (
              <button
                key={c.lemma}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setTab(i)}
                className={cx(
                  'press flex min-h-[34px] cursor-pointer items-baseline gap-1.5 rounded-[9px] border-[1.5px] px-3 text-sm',
                  on ? 'border-ink bg-ink text-bg' : 'border-line bg-surface text-ink hover:border-line-strong',
                )}
              >
                <span lang="es" className="font-display text-base font-semibold">
                  {c.lemma}
                </span>
                {c.pos && <span className="text-xs opacity-75">{c.pos}</span>}
              </button>
            );
          })}
        </div>
      )}

      <div key={cur?.lemma || '-'} className="lookup-slide -mx-1 flex min-h-0 flex-col gap-2.5 overflow-y-auto px-1">
        {!cur && !loading && <p className="text-sm text-ink-2">未找到该词</p>}
        {cur && (
          <>
            {(cur.parses.length > 0 || cur.clitics) && (
              <div className="flex flex-col gap-1.5">
                {(cur.parses.length ? cur.parses : ['']).map((p) => (
                  <div key={p} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-[10px] bg-surface-2 px-2.5 py-2 text-[13px] text-ink-2">
                    <span lang="es" className="font-display text-[15px] font-semibold text-ink">
                      {cur.lemma}
                    </span>
                    {p && <span>{p}</span>}
                    {cur.clitics && (
                      <span>
                        + 代词 <b lang="es" className="font-display font-semibold text-ink">{cur.clitics}</b>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
            {cur.entries.map((e, ei) => (
              <div key={ei} className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  {e.p && <span className="rounded-md bg-ink px-[7px] py-0.5 text-xs font-bold text-bg">{e.p}</span>}
                  {e.g && <span className="rounded-md bg-surface-2 px-[7px] py-0.5 text-xs font-bold text-ink-2">{genderLabel(e.g)}</span>}
                </div>
                <ol className="flex flex-col gap-1.5">
                  {e.s.map((s, si) => (
                    <li key={si} className="flex items-baseline gap-2">
                      <span className="w-4 shrink-0 font-mono text-xs font-semibold text-ink-3">{si + 1}</span>
                      <span className={cx('min-w-0 flex-1', s.u && 'text-ink-2')}>
                        {s.z}
                        {s.t?.map((t) => (
                          <span
                            key={t}
                            className={cx(
                              'ml-1.5 inline-block rounded-[5px] px-1.5 py-px align-[1px] text-[11px] font-bold',
                              { accent: 'bg-accent-soft text-accent-strong', warn: 'bg-warn-soft text-warn', neutral: 'bg-surface-2 text-ink-2' }[tagTone(t)],
                            )}
                          >
                            {t}
                          </span>
                        ))}
                        {s.u && (
                          <span title="AI 释义，待核实"className="ml-1.5 inline-block rounded-[5px] border border-line-strong px-1.5 align-[1px] text-[11px] text-ink-3">
                            待核
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
            {cur.textbook.length > 0 && (
              <p className={cx('text-sm text-ink-2', shownDict && 'border-t border-surface-2 pt-2')}>
                课本：{cur.textbook.join('；')}
              </p>
            )}
            {!cur.entries.length && !cur.textbook.length && !loading && hasDict && <p className="text-sm text-ink-2">词典未收录</p>}
          </>
        )}
        {loading && <div aria-label="词典加载中" className="h-4 w-2/3 animate-shimmer rounded-md bg-[linear-gradient(90deg,var(--surface-2),var(--surface-3),var(--surface-2))] bg-[length:240px_100%]" />}
      </div>

      {!hasDict && (
        <button type="button" onClick={goImport} className="press min-h-11 cursor-pointer rounded-xl bg-ink text-sm font-bold text-bg hover:opacity-90">
          导入词典
        </button>
      )}

      <div className="flex items-center gap-3 border-t border-surface-2 pt-2.5 text-[13px]">
        <a href={raeUrl(cur?.lemma || open.query)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 font-semibold text-accent hover:text-accent-strong">
          RAE
          <svg aria-hidden width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M7 17 17 7M8 7h9v9" />
          </svg>
        </a>
        {shownDict && <span className="ml-auto text-[11px] text-ink-3">Wiktionary · CC BY-SA</span>}
      </div>
    </div>
  );
};
