// 数据层出状况时的提示：被别的标签页占用、读不出数据（整页），写不进去（顶部一条）。
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button, toast } from '../components/ui';
import { downloadText } from '../lib/spanish/libraryFile';
import { storageProblem } from '../lib/db/health';
import { store } from '../lib/db/store';
import { bank } from '../lib/bank/store';
import { takeOver } from './tab';

const Screen = ({ title, children, actions }: { title: string; children?: ReactNode; actions: ReactNode }) => (
  <div className="grid min-h-dvh place-items-center p-6">
    <div className="flex w-full max-w-md flex-col gap-4 rounded-[22px] border border-line bg-surface p-7">
      <h1 className="text-xl font-bold">{title}</h1>
      {children}
      <div className="flex flex-wrap gap-2.5">{actions}</div>
    </div>
  </div>
);

export const TabTaken = () => {
  const [busy, setBusy] = useState(false);
  return (
    <Screen
      title="已在另一个标签页打开"
      actions={
        <Button
          variant="primary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            takeOver();
          }}
        >
          {busy ? '切换中…' : '在此打开'}
        </Button>
      }
    />
  );
};

/** 让给了别的标签页，但还有记录没写进去：只剩这一页有，先导出 */
export const TabLeft = () => (
  <Screen
    title="已在另一个标签页打开"
    actions={
      <>
        <Button variant="primary" onClick={backupFile}>
          导出备份
        </Button>
        <Button variant="ghost" onClick={() => location.reload()}>
          重新打开
        </Button>
      </>
    }
  >
    <p className="text-sm leading-relaxed text-ink-2">{storageProblem.get() || '部分记录未保存'}</p>
    <p className="text-sm leading-relaxed text-ink-3">未保存的记录仅保留在此页，关闭后丢失。</p>
  </Screen>
);

export const LoadFailed = () => (
  <Screen
    title="无法读取学习数据"
    actions={
      <>
        <Button variant="primary" onClick={() => location.reload()}>
          重试
        </Button>
        <Button variant="ghost" onClick={() => store.useTemporary()}>
          临时使用
        </Button>
      </>
    }
  >
    <p className="text-sm leading-relaxed text-ink-2">{store.loadError}</p>
    <p className="text-sm leading-relaxed text-ink-3">原有数据未改动。临时使用期间的练习不会保存。</p>
  </Screen>
);

export const backupFile = () => {
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  downloadText(`西语助手备份-${stamp}.json`, JSON.stringify(store.exportBackup()), 'application/json');
  toast('已导出', 'ok');
};

/** 有记录写不进去：在任何页面都看得到，写进去后自己消失 */
export const StorageBanner = () => {
  const text = useSyncExternalStore(storageProblem.subscribe, storageProblem.get);
  if (!text) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[76px] z-50 flex justify-center px-4">
      <div role="alert" data-testid="storage-banner" className="animate-sheet pointer-events-auto flex max-w-xl flex-wrap items-center gap-x-1 gap-y-1 rounded-2xl bg-bad py-1.5 pr-2 pl-4 text-sm font-medium text-white shadow-lift dark:text-bg">
        <span className="mr-2 py-1.5">{text}</span>
        <button type="button" onClick={() => void Promise.all([store.flush(), bank.flush()])} className="press min-h-9 cursor-pointer rounded-lg px-3 font-semibold hover:bg-black/15">
          重试
        </button>
        <button type="button" onClick={backupFile} className="press min-h-9 cursor-pointer rounded-lg px-3 font-semibold hover:bg-black/15">
          导出备份
        </button>
      </div>
    </div>
  );
};
