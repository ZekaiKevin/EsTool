// 背单词答完后的例句：西语一行（目标词高亮，可朗读），中文一行。每次复习按复习次数换一句。
import { speak } from '../../app/feedback';
import { findForm, type Example } from '../../lib/spanish/examples';
import { IconSpeaker } from '../../components/icons';

/** 点按钮不抢输入框的焦点：点完照样按 Enter 进下一题 */
const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();

export const ExampleCard = ({ ex }: { ex: Example }) => {
  const at = findForm(ex.es, ex.w);
  return (
    <section aria-label="例句" className="animate-rise flex w-full items-start gap-3 rounded-2xl border border-line bg-surface px-5 py-4 text-left">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p lang="es" className="font-display text-[19px] leading-snug text-pretty">
          {at ? (
            <>
              {ex.es.slice(0, at[0])}
              <mark className="rounded bg-accent-soft px-0.5 font-semibold text-accent-strong">{ex.es.slice(at[0], at[1])}</mark>
              {ex.es.slice(at[1])}
            </>
          ) : (
            ex.es
          )}
        </p>
        <p className="text-[15px] leading-relaxed text-ink-2">{ex.cn}</p>
      </div>
      <button type="button" aria-label="朗读例句" onMouseDown={keepFocus} onClick={() => speak(ex.es, true)} className="press -mt-0.5 grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg text-ink-3 hover:bg-surface-2 hover:text-ink">
        <IconSpeaker size={17} />
      </button>
    </section>
  );
};
