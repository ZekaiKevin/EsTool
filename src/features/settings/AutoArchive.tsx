// 设置页 · 自动存档：选一个本地文件夹，之后备份、练习记录、错题本自动写进去。
import { useState, useSyncExternalStore } from 'react';
import { navigate } from '../../app/router';
import { Button, Notice, Switch, confirmDialog, toast } from '../../components/ui';
import { archiveStore, flushArchive, pickArchiveFolder, resumeArchive, setArchiveKeys, stopArchive, type FoundBackup } from '../../lib/db/archive';
import { store } from '../../lib/db/store';

const FILES: [string, string][] = [
  ['备份/', '每日一份'],
  ['练习记录/', '每月一份'],
  ['错题本.md', '当前错题'],
  ['设置.json', '接口与偏好设置'],
  ['听力录音/', '最近 5 套，含录音稿'],
];

const ago = (t: number) => {
  if (!t) return '';
  const s = Math.round((Date.now() - t) / 1000);
  return s < 60 ? '刚刚' : s < 3600 ? `${Math.floor(s / 60)} 分钟前` : new Date(t).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const askRestore = (b: FoundBackup) =>
  confirmDialog({
    title: '恢复文件夹里的备份？',
    body: (
      <>
        <p>
          {Number(b.date.slice(5, 7))} 月 {Number(b.date.slice(8))} 日的备份：{b.cards.toLocaleString()} 张卡片、{b.logs.toLocaleString()} 条作答记录
        </p>
        <p>
          本机：{store.cards.size.toLocaleString()} 张卡片、{store.logs.length.toLocaleString()} 条作答记录
        </p>
        <p className="mt-2 text-sm text-ink-3">恢复后两边合并，较新的为准。</p>
      </>
    ),
    confirmText: '恢复',
    cancelText: '不恢复',
  });

export const AutoArchive = () => {
  const a = useSyncExternalStore(archiveStore.subscribe, archiveStore.get);
  const [busy, setBusy] = useState(false);
  const pick = async () => {
    setBusy(true);
    try {
      const msg = await pickArchiveFolder(askRestore);
      if (msg) toast(msg, 'ok', 5000);
    } catch (e) {
      toast(`无法使用此文件夹：${(e as Error).message}`, 'bad', 5000);
    } finally {
      setBusy(false);
    }
  };
  if (a.status === 'unsupported') return <Notice tone="warn">此浏览器不支持自动存档（需桌面版 Chrome 或 Edge）</Notice>;
  return (
    <div className="flex flex-col gap-3 rounded-[14px] border border-line bg-surface-2/40 px-4 py-3.5" data-testid="auto-archive">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[15px] font-semibold">自动存档</span>
        <span className="text-[13px] text-ink-3">
          {a.status === 'on' ? `「${a.folder}」${a.lastWrite ? ` · ${ago(a.lastWrite)}写入` : ''}` : a.status === 'needs-permission' ? `「${a.folder}」需重新授权` : a.status === 'error' ? '出错' : '未开启'}
        </span>
      </div>
      {a.status !== 'off' && (
        <ul className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]" aria-label="存档里的文件">
          {FILES.map(([f, d]) => (
            <li key={f} className="contents">
              <span className="font-mono text-ink">{f}</span>
              <span className="text-ink-3">{d}</span>
            </li>
          ))}
        </ul>
      )}
      <Switch
        checked={a.keys}
        onChange={(on) => void setArchiveKeys(on)}
        label="存档里包含 API Key"
        tip="存档文件夹同步到网盘时，Key 会一并上传"
      />
      {a.status === 'error' && <Notice tone="bad">{a.error}</Notice>}
      <div className="flex flex-wrap gap-2.5">
        {a.status === 'needs-permission' && (
          <Button variant="primary" onClick={async () => toast((await resumeArchive()) ? '已恢复自动存档' : '未获授权', 'ok')}>
            恢复自动存档
          </Button>
        )}
        {(a.status === 'on' || a.status === 'error') && (
          <Button variant="secondary" onClick={async () => ((await flushArchive()) ? toast('已存档', 'ok') : toast('存档失败', 'bad'))}>
            立即存档
          </Button>
        )}
        <Button variant={a.status === 'off' ? 'primary' : 'ghost'} disabled={busy} onClick={() => void pick()}>
          {a.status === 'off' ? '选择存档文件夹' : '更换文件夹'}
        </Button>
        {a.status !== 'off' && (
          <Button variant="ghost" onClick={() => void stopArchive().then(() => toast('已关闭自动存档', 'ok'))}>
            关闭
          </Button>
        )}
      </div>
    </div>
  );
};

/** 侧边栏：授权被收回时的一键继续；连续写不进去时提醒 */
export const ArchiveNudge = () => {
  const a = useSyncExternalStore(archiveStore.subscribe, archiveStore.get);
  const failing = a.status === 'error' && a.fails >= 3;
  if (a.status !== 'needs-permission' && !failing) return null;
  return (
    <button
      type="button"
      onClick={() => (failing ? navigate('/settings') : void resumeArchive())}
      className="press min-h-9 cursor-pointer rounded-lg border border-warn-line bg-warn-soft px-3 text-left text-[13px] font-semibold text-ink"
    >
      {failing ? '自动存档失败' : '恢复自动存档'}
    </button>
  );
};
