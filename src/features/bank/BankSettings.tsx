// 设置页 · 题库：数量、导出（JSON，不含录音）、导入（JSON 文件，或存档里的整个“题库”文件夹，连录音一起）。
import { useEffect, useRef, useState } from 'react';
import { Button, toast } from '../../components/ui';
import { IconDownload, IconUpload } from '../../components/icons';
import { bank } from '../../lib/bank/store';
import { downloadBank, importBankFiles } from '../../lib/bank/io';
import { useBank } from './SourceCard';

export const BankSettings = () => {
  useBank();
  const fileRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void bank.load();
    // React 不认 webkitdirectory 这个属性，直接设
    dirRef.current?.setAttribute('webkitdirectory', '');
  }, []);
  const all = [...bank.entries.values()];
  const n = (k: string[]) => all.filter((e) => k.includes(e.kind)).length;
  const clips = [...bank.list('listen'), ...bank.list('final')].reduce((k, e) => k + Object.keys(e.audio).length, 0);

  const onFiles = async (list: FileList | null, input: HTMLInputElement | null) => {
    const files = [...(list || [])];
    if (!files.length) return;
    setBusy(true);
    try {
      toast(await importBankFiles(files), 'ok', 5000);
    } catch (e) {
      toast(`导入失败：${(e as Error).message}`, 'bad', 6000);
    } finally {
      setBusy(false);
      if (input) input.value = '';
    }
  };

  return (
    <>
      {all.length ? (
        <dl className="tabular grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 text-sm">
          <dt className="text-ink-3">题目</dt>
          <dd className="m-0 font-mono">{all.length.toLocaleString()}</dd>
          <dt className="text-ink-3">分布</dt>
          <dd className="m-0 text-ink-2">
            语法 {n(['grammar', 'passage'])}，听力 {n(['listen'])}，阅读 {n(['read'])}，翻译 {n(['trans'])}
            {n(['final']) > 0 && `，期末听力 ${n(['final'])} 套`}
            {n(['fgram']) > 0 && `，期末语法 ${n(['fgram'])} 套`}
          </dd>
          {clips > 0 && (
            <>
              <dt className="text-ink-3">录音</dt>
              <dd className="m-0 text-ink-2">{clips} 段</dd>
            </>
          )}
        </dl>
      ) : (
        <p className="text-sm text-ink-2">还没有题</p>
      )}
      <input ref={fileRef} type="file" accept=".json,application/json" multiple hidden onChange={(e) => void onFiles(e.target.files, e.target)} data-testid="bank-file" />
      <input ref={dirRef} type="file" multiple hidden onChange={(e) => void onFiles(e.target.files, e.target)} data-testid="bank-dir" />
      <div className="flex flex-wrap gap-2.5">
        <Button variant="secondary" disabled={busy || !all.length} onClick={() => toast(`已导出 ${downloadBank()} 题`, 'ok')}>
          <IconDownload size={16} /> 导出题库
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => fileRef.current?.click()}>
          <IconUpload size={16} /> {busy ? '导入中…' : '导入题库'}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => dirRef.current?.click()}>
          导入存档文件夹
        </Button>
      </div>
    </>
  );
};
