// 句子里的填空框：宽度跟着字走，支持重音死键（a' → á）和撤销，和单词默写的输入一致。
import { forwardRef, useImperativeHandle, useRef, type KeyboardEvent } from 'react';
import { AccentInput } from '../../lib/spanish/accent';
import { store } from '../../lib/db/store';
import { cx } from '../../components/ui';

export interface GapInputHandle {
  focus: () => void;
}

export const GapInput = forwardRef<
  GapInputHandle,
  {
    id?: string;
    label: string;
    value: string;
    onChange: (v: string) => void;
    onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
    onFocus?: () => void;
    readOnly?: boolean;
    /** 判定后的状态：决定下划线和字的颜色 */
    tone?: 'ask' | 'ok' | 'warn' | 'bad';
    /** 判定后划掉（写错的词） */
    struck?: boolean;
    className?: string;
    minCh?: number;
  }
>(({ id, label, value, onChange, onKeyDown, onFocus, readOnly, tone = 'ask', struck, className, minCh = 4 }, ref) => {
  const input = useRef<HTMLInputElement>(null);
  const accent = useRef(new AccentInput(() => store.settings.accentDoubleTap));
  useImperativeHandle(ref, () => ({ focus: () => input.current?.focus({ preventScroll: true }) }));
  return (
    <input
      ref={input}
      id={id}
      type="text"
      lang="es"
      aria-label={label}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      enterKeyHint="go"
      readOnly={readOnly}
      value={value}
      onFocus={onFocus}
      onChange={(e) => !readOnly && onChange(accent.current.transform(e.target.value))}
      onKeyDown={(e) => {
        if (!readOnly) {
          const restored = accent.current.keyDown(e.key, e.ctrlKey || e.metaKey || e.altKey, value);
          if (restored !== null) {
            e.preventDefault();
            onChange(restored);
            return;
          }
        }
        onKeyDown?.(e);
      }}
      // 不支持 field-sizing 的浏览器按字数估宽度
      style={{ minWidth: `${minCh}ch`, width: `${Math.max(minCh, [...value].length + 1)}ch` }}
      className={cx(
        'gap-field mx-1 inline-block max-w-full border-0 border-b-[3px] bg-transparent px-1.5 text-center align-baseline font-[inherit] text-[length:inherit] leading-[inherit] font-semibold outline-none transition-colors duration-(--dur-tap)',
        tone === 'ask' && 'border-line-strong text-accent-strong caret-accent focus:border-accent',
        tone === 'ok' && 'border-ok text-ok',
        tone === 'warn' && 'border-warn text-warn',
        tone === 'bad' && 'border-bad text-bad',
        struck && 'line-through decoration-2',
        readOnly && 'cursor-default',
        className,
      )}
    />
  );
});
