// 设置页 · 词典：导入 Antigravity 生成的 es-zh.json / es-forms.json（可一次选两个，也可以是 .gz）。
import { useRef, useState, useSyncExternalStore } from 'react';
import { Button, confirmDialog, toast } from '../../components/ui';
import { IconTrash, IconUpload } from '../../components/icons';
import { dictStore, importDictFiles, removeDict } from '../../lib/dict/storage';

const fmt = (n: number) => n.toLocaleString('zh-CN');

export const DictSettings = () => {
  const ds = useSyncExternalStore(dictStore.subscribe, dictStore.get);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const s = ds.summary;

  const onFiles = async (list: FileList | null) => {
    const files = [...(list || [])];
    if (!files.length) return;
    setBusy(true);
    try {
      toast(await importDictFiles(files), 'ok', 4000);
    } catch (e) {
      toast(`导入失败：${(e as Error).message}`, 'bad', 6000);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <>
      {s ? (
        <dl className="tabular grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 text-sm">
          <dt className="text-ink-3">词条</dt>
          <dd className="m-0 font-mono">{s.words ? fmt(s.words) : '—'}</dd>
          <dt className="text-ink-3">变形</dt>
          <dd className="m-0 font-mono">{s.forms ? fmt(s.forms) : '—'}</dd>
          {(s.meta.built || s.meta.model) && (
            <>
              <dt className="text-ink-3">生成</dt>
              <dd className="m-0 truncate text-ink-2">{[s.meta.built, s.meta.model].filter(Boolean).join(' · ')}</dd>
            </>
          )}
          <dt className="text-ink-3">来源</dt>
          <dd className="m-0 text-ink-2">{s.meta.source ? 'Wiktionary · CC BY-SA' : '—'}</dd>
        </dl>
      ) : (
        <p className="text-sm text-ink-2">未导入</p>
      )}
      <input ref={fileRef} type="file" accept=".json,.gz,application/json,application/gzip" multiple hidden onChange={(e) => void onFiles(e.target.files)} data-testid="dict-file" />
      <div className="flex flex-wrap gap-2.5">
        <Button variant="secondary" disabled={busy} onClick={() => fileRef.current?.click()}>
          <IconUpload size={16} /> {busy ? '导入中…' : s ? '重新导入' : '导入词典'}
        </Button>
        {s && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              if (!(await confirmDialog({ title: '删除词典？', body: '学习记录不受影响。', confirmText: '删除', danger: true }))) return;
              await removeDict();
              toast('已删除词典', 'ok');
            }}
          >
            <IconTrash size={16} /> 删除
          </Button>
        )}
      </div>
    </>
  );
};
