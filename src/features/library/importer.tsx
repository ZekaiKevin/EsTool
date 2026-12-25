// 导入：选文件、选文件夹、拖进窗口都走 runImport。结果留在资料库页，换页回来还在。
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { navigate } from '../../app/router';
import { importFiles, KIND_LABEL, problemText, type ImportResult } from '../../lib/import';
import { parseLibraryFile, splitExamples } from '../../lib/spanish/libraryFile';
import { store } from '../../lib/db/store';
import { Button, Card, Tag, chooseDialog, confirmDialog, cx, promptDialog, toast } from '../../components/ui';
import { Reveal, useLeaving } from '../../components/motion';
import { IconAlert, IconCheck, IconUpload, IconX } from '../../components/icons';

interface State {
  busy: boolean;
  results: ImportResult[];
}
let state: State = { busy: false, results: [] };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
const useImport = () => useSyncExternalStore(subscribe, () => state);

export const nameTaken = (name: string) => store.libraries.some((l) => l.name === name);
/** 名字已经有了就加编号：第三册 → 第三册（2） */
const freeName = (name: string) => {
  let out = name;
  for (let i = 2; nameTaken(out); i++) out = `${name}（${i}）`;
  return out;
};

/** 词库：拿不准的地方先给人看，起名字，同名的问更新还是另存。取消返回 null */
const importLibrary = async (file: File, text: string, askName: boolean): Promise<string | null> => {
  const lib = parseLibraryFile(text, file.name);
  const checks = lib.issues.filter((i) => !i.level);
  if (checks.length) {
    const go = await confirmDialog({
      title: `${file.name}：${checks.length} 处需要确认`,
      body: (
        <ul className="flex max-h-[50vh] flex-col gap-1.5 overflow-y-auto text-[13px] leading-relaxed">
          {checks.slice(0, 30).map((i, k) => (
            <li key={k}>
              {i.lesson > 0 && <span className="text-ink-3">第 {i.lesson} 课 · </span>}
              <span lang="es" className="font-mono">
                {i.raw.split(',')[0].replace(/^"/, '')}
              </span>
              ：{i.note}
            </li>
          ))}
          {checks.length > 30 && <li className="text-ink-3">还有 {checks.length - 30} 处</li>}
        </ul>
      ),
      confirmText: '导入',
    });
    if (!go) return null;
  }
  const name = askName ? await promptDialog({ title: '词库名称', defaultValue: lib.name, confirmText: '导入' }) : lib.name;
  if (name === null) return null;
  const { data, examples } = splitExamples(lib.data);
  // 同名的词库已经有了：更新它（学习进度跟着词 id 走），或者另存一套
  const old = store.libraries.find((l) => !l.builtin && l.name === (name || lib.name));
  const diff = old && store.libraryDiff(old.id, data);
  const update =
    !!diff?.same &&
    (await chooseDialog({
      title: `更新词库「${old!.name}」？`,
      body: `${diff.same.toLocaleString()} 个词保留学习进度${diff.added ? `，新增 ${diff.added.toLocaleString()} 个` : ''}${diff.removed ? `，移除 ${diff.removed.toLocaleString()} 个` : ''}。`,
      confirmText: '更新',
      otherText: '另存一套',
    }));
  if (update === null) return null;
  if (update) store.updateLibrary(old!.id, data);
  const added = update ? old! : store.addLibrary(freeName(name || lib.name), data);
  if (Object.keys(examples).length) store.setExamples(added.id, examples);
  const n = data.lessons.reduce((k, l) => k + l.words.length, 0);
  return `${update ? '已更新' : '已导入'}「${added.name}」${n.toLocaleString()} 个词`;
};

export const runImport = async (files: File[]): Promise<ImportResult[]> => {
  if (!files.length) return [];
  if (state.busy) {
    toast('上一批还在导入');
    return [];
  }
  set({ busy: true });
  try {
    const results = await importFiles(files, (f, text) => importLibrary(f, text, files.length === 1));
    set({ results });
    return results;
  } finally {
    set({ busy: false });
  }
};

const copy = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制', 'ok');
  } catch {
    toast('未能复制（浏览器不允许）', 'bad');
  }
};
export const copyText = copy;

const Result = ({ r }: { r: ImportResult }) => {
  const [open, setOpen] = useState(false);
  return (
    <li className="flex flex-col gap-2 py-3.5">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <span className={cx('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full', r.state === 'ok' ? 'bg-ok-soft text-ok' : r.state === 'part' ? 'bg-warn-soft text-warn' : 'bg-bad-soft text-bad')}>
          {r.state === 'ok' ? <IconCheck size={13} /> : r.state === 'part' ? <IconAlert size={13} /> : <IconX size={13} />}
        </span>
        <span className="flex min-w-[200px] flex-1 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 text-[15px] font-semibold break-all">{r.name}</span>
            {r.kind && <span className="text-xs text-ink-3">{KIND_LABEL[r.kind]}</span>}
          </span>
          <span className="text-sm leading-relaxed text-ink-2">{r.text}</span>
        </span>
        {r.state !== 'ok' && (
          <span className="ml-8 flex gap-1 sm:ml-0">
            {r.problems.length > 1 && (
              <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                {open ? '收起' : `${r.problems.length} 处问题`}
              </Button>
            )}
            <Button size="sm" onClick={() => void copy(problemText(r))}>
              复制问题
            </Button>
          </span>
        )}
      </div>
      <Reveal open={open}>
        <ul className="ml-8 flex max-h-64 list-disc flex-col gap-1 overflow-y-auto rounded-xl bg-surface-2 py-3 pr-4 pl-8 text-[13px] leading-relaxed text-ink-2">
          {r.problems.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      </Reveal>
    </li>
  );
};

/** 资料库页最上面的一块：全应用唯一的导入入口 */
export const ImportCard = () => {
  const { busy, results } = useImport();
  const fileRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // React 不认 webkitdirectory 这个属性，直接设
    dirRef.current?.setAttribute('webkitdirectory', '');
  }, []);
  const onFiles = (el: HTMLInputElement) => {
    const files = [...(el.files || [])];
    el.value = '';
    void runImport(files);
  };
  return (
    <Card className="intro flex flex-col p-5 sm:p-6" aria-label="导入">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-4">
        <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-[14px] bg-accent-soft text-accent-strong">
          <IconUpload size={22} />
        </span>
        <div className="flex min-w-[220px] flex-1 flex-col gap-2">
          <h2 className="text-[17px] font-bold">
            导入<span className="hidden lg:inline">（可拖入文件）</span>
          </h2>
          <span className="flex flex-wrap gap-1.5">
            {Object.values(KIND_LABEL).map((k) => (
              <Tag key={k}>{k}</Tag>
            ))}
          </span>
        </div>
        <input ref={fileRef} type="file" multiple hidden accept=".json,.js,.txt,.csv,.gz,application/json" onChange={(e) => onFiles(e.target)} data-testid="import-file" />
        <input ref={dirRef} type="file" multiple hidden onChange={(e) => onFiles(e.target)} data-testid="import-dir" />
        <div className="flex flex-wrap gap-2.5">
          <Button variant="primary" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? '导入中…' : '选择文件'}
          </Button>
          <Button disabled={busy} onClick={() => dirRef.current?.click()}>
            选择文件夹
          </Button>
        </div>
      </div>
      <Reveal open={results.length > 0}>
        <div className="mt-5 border-t border-surface-2 pt-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[13px] text-ink-3">导入结果</h3>
            <Button size="sm" variant="ghost" onClick={() => set({ results: [] })}>
              清除
            </Button>
          </div>
          <ul className="divide-y divide-surface-2" data-testid="import-results">
            {results.map((r, i) => (
              <Result key={`${r.name}-${i}`} r={r} />
            ))}
          </ul>
        </div>
      </Reveal>
    </Card>
  );
};

/** 拖进来的可能是文件夹：一层层取出文件，路径补上（录音靠文件夹名认是哪一条） */
const filesOf = async (dt: DataTransfer): Promise<File[]> => {
  const roots = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter((x): x is FileSystemEntry => !!x);
  if (!roots.some((r) => r.isDirectory)) return [...dt.files];
  const out: File[] = [];
  const walk = async (e: FileSystemEntry) => {
    if (e.isFile) {
      const f = await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no));
      const path = e.fullPath.replace(/^\//, '');
      if (path.includes('/')) Object.defineProperty(f, 'webkitRelativePath', { value: path });
      out.push(f);
      return;
    }
    const reader = (e as FileSystemDirectoryEntry).createReader();
    // 一次最多给 100 个，要读到空为止
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
      if (!batch.length) break;
      for (const x of batch) await walk(x);
    }
  };
  for (const r of roots) await walk(r);
  return out;
};

/** 文件拖进窗口：在哪一页都能导入；答题时不接，也不让浏览器打开文件把页面顶掉 */
export const DropLayer = ({ enabled }: { enabled: boolean }) => {
  const [over, setOver] = useState(false);
  const { shown, leaving } = useLeaving(over);
  useEffect(() => {
    let depth = 0;
    const has = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => {
      if (!has(e)) return;
      depth++;
      if (enabled) setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!has(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const move = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = enabled ? 'copy' : 'none';
    };
    const drop = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      if (!enabled) return;
      void filesOf(e.dataTransfer!).then((files) => {
        navigate('/library');
        return runImport(files);
      });
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', move);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', move);
      window.removeEventListener('drop', drop);
    };
  }, [enabled]);
  if (!shown) return null;
  return (
    <div className={cx('animate-fade pointer-events-none fixed inset-0 z-[80] grid place-items-center bg-bg/80 p-4 backdrop-blur-sm', leaving && 'leave')}>
      <div className="grid size-full place-items-center rounded-[28px] border-2 border-dashed border-accent">
        <span className="flex items-center gap-3 text-xl font-bold text-accent-strong">
          <IconUpload size={24} /> 松开导入
        </span>
      </div>
    </div>
  );
};
