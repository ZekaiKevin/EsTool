// 设置页 · 翻译句库：导入句子 JSON（可多选，追加去重），看统计，删除。
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Button, confirmDialog, toast } from '../../components/ui';
import { IconTrash, IconUpload } from '../../components/icons';
import { bankNow, bankStats, bankStore, clearBank, importBank, loadBank } from '../../lib/translate/bank';
import { bank } from '../../lib/bank/store';

export const BankSettings = () => {
  useSyncExternalStore(bankStore.subscribe, bankStore.version);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void loadBank();
  }, []);
  const st = bankStats();

  const onFiles = async (list: FileList | null) => {
    const files = [...(list || [])];
    if (!files.length) return;
    setBusy(true);
    try {
      toast(await importBank(files), 'ok', 5000);
      bank.syncImported(bankNow()?.sentences || []);
    } catch (e) {
      toast(`导入失败：${(e as Error).message}`, 'bad', 6000);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <>
      {st?.total ? (
        <dl className="tabular grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 text-sm">
          <dt className="text-ink-3">句子</dt>
          <dd className="m-0 font-mono">
            {st.total} <span className="text-ink-3">· 未做 {st.unused}</span>
          </dd>
          <dt className="text-ink-3">分布</dt>
          <dd className="m-0 text-ink-2">{st.parts.map((x) => `${x.label} ${x.n}`).join('，')}</dd>
        </dl>
      ) : (
        <p className="text-sm text-ink-2">未导入</p>
      )}
      <input ref={fileRef} type="file" accept=".json,application/json" multiple hidden onChange={(e) => void onFiles(e.target.files)} data-testid="trans-bank-file" />
      <div className="flex flex-wrap gap-2.5">
        <Button variant="secondary" disabled={busy} onClick={() => fileRef.current?.click()}>
          <IconUpload size={16} /> {busy ? '导入中…' : st?.total ? '追加导入' : '导入翻译题库'}
        </Button>
        {!!st?.total && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              if (!(await confirmDialog({ title: '删除翻译题库？', body: '翻译成绩会保留。', confirmText: '删除', danger: true }))) return;
              await clearBank();
              await bank.remove(bank.list('trans').filter((e) => e.source === 'import' && !e.attempts.length).map((e) => e.id));
              toast('已删除', 'ok');
            }}
          >
            <IconTrash size={16} /> 删除
          </Button>
        )}
      </div>
    </>
  );
};
