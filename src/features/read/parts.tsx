// 阅读：文章渲染（段落、斜体指代词、空、不同文体的卷面样式），作答页和复盘页共用。
import type { ReactNode } from 'react';
import { cx } from '../../components/ui';
import { LETTERS, type ReadText } from '../../lib/read/model';

/** 一段正文：⟦m:n:词⟧ → 斜体 + 上标题号；⟦g:n⟧ → 空（由调用方画） */
export const Para = ({ text, mark, gap, highlight }: { text: string; mark?: (n: number, word: string) => ReactNode; gap?: (n: number) => ReactNode; highlight?: string }) => {
  const parts = text.split(/(⟦[mg]:[^⟧]+⟧)/);
  return (
    <>
      {parts.map((p, i) => {
        const m = /^⟦m:(\d+):([^⟧]*)⟧$/.exec(p);
        if (m) return <span key={i}>{mark ? mark(Number(m[1]), m[2]) : <i>{m[2]}</i>}</span>;
        const g = /^⟦g:(\d+)⟧$/.exec(p);
        if (g) return <span key={i}>{gap ? gap(Number(g[1])) : '_____'}</span>;
        if (highlight) {
          const at = p.indexOf(highlight);
          if (at >= 0)
            return (
              <span key={i}>
                {p.slice(0, at)}
                <mark className="rounded bg-warn-soft px-0.5 text-ink">{highlight}</mark>
                {p.slice(at + highlight.length)}
              </span>
            );
        }
        return <span key={i}>{p}</span>;
      })}
    </>
  );
};

export const paragraphs = (body: string) => body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);

const LOOK: Record<NonNullable<ReadText['look']>, string> = {
  plain: 'border border-line bg-surface',
  poster: 'border-2 border-ink bg-surface text-center',
  note: 'border border-warn-line bg-warn-soft -rotate-[0.4deg]',
  email: 'border border-line bg-surface',
  ad: 'border-2 border-dashed border-line-strong bg-surface',
};

/** 多篇短文时的一张卡片（A2 T2、配对题） */
export const TextCard = ({ t, label, children, active, onClick }: { t: ReadText; label: string; children: ReactNode; active?: boolean; onClick?: () => void }) => {
  const look = t.look || 'plain';
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={cx('flex w-full flex-col gap-2 rounded-2xl px-4 py-3.5 text-left transition-[border-color,box-shadow] duration-(--dur-tap)', LOOK[look], onClick && 'press cursor-pointer', active && 'ring-2 ring-accent')}
    >
      <span className={cx('flex items-center gap-2', look === 'poster' && 'justify-center')}>
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-ink font-mono text-xs font-bold text-bg">{label}</span>
        {look === 'email' ? (
          <span className="min-w-0 truncate font-mono text-xs text-ink-3">Asunto: {t.title || '—'}</span>
        ) : (
          t.title && (
            <span lang="es" className={cx('font-display font-bold', look === 'poster' ? 'text-lg tracking-wide uppercase' : 'text-[15px]')}>
              {t.title}
            </span>
          )
        )}
      </span>
      <div lang="es" className={cx('flex flex-col gap-2 font-display text-[15.5px] leading-relaxed', look === 'email' && 'border-t border-line pt-2')}>
        {children}
      </div>
    </Tag>
  );
};

export const textLabel = (kind: string, i: number) => (kind === 'match' ? LETTERS[i] : String(i + 1));

/** 出处一行：标题 · 来源 · 日期 · 链接 */
export const SourceLine = ({ t }: { t: ReadText }) => {
  const s = t.src;
  if (!s) return null;
  if (s.rewritten) return <p className="text-xs text-ink-3">据维基百科改写{s.url ? ' · ' : ''}{s.url && <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-accent">原条目</a>}</p>;
  return (
    <p className="flex flex-wrap gap-x-1.5 text-xs text-ink-3">
      {[s.author, s.source?.split('/')[0].trim(), s.date?.slice(0, 10)].filter(Boolean).join(' · ')}
      {s.license && <span>· {s.license}</span>}
      {s.url && (
        <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-accent hover:text-accent-strong">
          · 原文
        </a>
      )}
    </p>
  );
};
