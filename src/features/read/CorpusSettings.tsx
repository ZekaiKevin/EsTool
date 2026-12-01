// 设置页 · 阅读语料库：导入 Antigravity 收集的文章 JSON（可多选，追加去重），看统计，删除。
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Button, confirmDialog, toast } from '../../components/ui';
import { IconTrash, IconUpload } from '../../components/icons';
import { clearCorpus, corpusNow, corpusStats, corpusStore, importCorpus, loadCorpus } from '../../lib/read/corpus';

export const CorpusSettings = () => {
  useSyncExternalStore(corpusStore.subscribe, corpusStore.version);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void loadCorpus();
  }, []);
  const cs = corpusNow();
  const st = cs && cs.articles.length ? corpusStats(cs) : null;

  const onFiles = async (list: FileList | null) => {
    const files = [...(list || [])];
    if (!files.length) return;
    setBusy(true);
    try {
      toast(await importCorpus(files), 'ok', 5000);
    } catch (e) {
      toast(`导入失败：${(e as Error).message}`, 'bad', 6000);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <>
      {st ? (
        <dl className="tabular grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 text-sm">
          <dt className="text-ink-3">文章</dt>
          <dd className="m-0 font-mono">
            {st.total} <span className="text-ink-3">· 未用 {st.unused}</span>
          </dd>
          <dt className="text-ink-3">难度</dt>
          <dd className="m-0 font-mono text-ink-2">{st.bands.filter(([, n]) => n).map(([b, n]) => `${b} ${n}`).join(' · ')}</dd>
          <dt className="text-ink-3">来源</dt>
          <dd className="m-0 truncate text-ink-2">{st.sources.slice(0, 4).map(([s, n]) => `${s} ${n}`).join(' · ')}</dd>
        </dl>
      ) : (
        <p className="text-sm text-ink-2">未导入</p>
      )}
      <input ref={fileRef} type="file" accept=".json,application/json" multiple hidden onChange={(e) => void onFiles(e.target.files)} data-testid="corpus-file" />
      <div className="flex flex-wrap gap-2.5">
        <Button variant="secondary" disabled={busy} onClick={() => fileRef.current?.click()}>
          <IconUpload size={16} /> {busy ? '导入中…' : st ? '追加导入' : '导入文章'}
        </Button>
        {st && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              if (!(await confirmDialog({ title: '删除语料库？', body: '已导入的文章将全部删除，阅读成绩保留。', confirmText: '删除', danger: true }))) return;
              await clearCorpus();
              toast('已删除语料库', 'ok');
            }}
          >
            <IconTrash size={16} /> 删除
          </Button>
        )}
      </div>
    </>
  );
};
