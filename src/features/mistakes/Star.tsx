// 收藏按钮：做对的题也可以收进错题本。语法题存在 aiMistakes，阅读 / 听力 / 翻译存在 saved。
import { useDerived } from '../../app/hooks';
import { store } from '../../lib/db/store';
import type { Item } from '../../lib/ai/model';
import type { SavedItem } from '../../lib/db/types';
import { IconStar } from '../../components/icons';
import { cx } from '../../components/ui';

const Btn = ({ on, onClick, className }: { on: boolean; onClick: () => void; className?: string }) => (
  <button
    type="button"
    aria-pressed={on}
    onClick={onClick}
    className={cx('press flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[13px] font-semibold', on ? 'text-accent hover:bg-accent-soft' : 'text-ink-3 hover:bg-surface-2 hover:text-ink', className)}
  >
    <IconStar size={15} filled={on} className={on ? 'animate-pop' : undefined} />
    {on ? '已收藏' : '收藏'}
  </button>
);

export const StarAi = ({ item, className }: { item: Item; className?: string }) => {
  const on = useDerived(() => store.isAiStarred(item.id), [item.id]);
  return <Btn on={on} onClick={() => store.toggleAiStar(item)} className={className} />;
};

export const StarSaved = ({ id, make, className }: { id: string; make: () => SavedItem; className?: string }) => {
  const on = useDerived(() => store.isStarred(id), [id]);
  return <Btn on={on} onClick={() => store.toggleStar(id, make)} className={className} />;
};
