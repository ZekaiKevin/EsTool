import { useRef } from 'react';
import { useDerived, useSettings } from '../../app/hooks';
import { getActiveSession, setActiveSession } from '../../app/session';
import { store } from '../../lib/db/store';
import { parseLibraryFile, exportLibraryFile, downloadText, splitExamples } from '../../lib/spanish/libraryFile';
import { isExamplesFile } from '../../lib/spanish/examples';
import { isConfuseFile } from '../../lib/spanish/confusables';
import { Button, Card, chooseDialog, confirmDialog, cx, promptDialog, toast } from '../../components/ui';
import { IconCheck, IconDownload, IconEdit, IconPlus, IconTrash } from '../../components/icons';
import { PageHeader } from '../common';

const nameTaken = (name: string) => store.libraries.some((l) => l.name === name);
/** 名字已经有了就加编号：第三册 → 第三册（2） */
const freeName = (name: string) => {
  let out = name;
  for (let i = 2; nameTaken(out); i++) out = `${name}（${i}）`;
  return out;
};

export const LibraryManager = () => {
  const s = useSettings();
  const libs = useDerived(() => store.libraries.map((l) => store.parsedLibrary(l)));
  const fileRef = useRef<HTMLInputElement>(null);

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const ok: string[] = [];
    const bad: string[] = [];
    for (const f of [...files]) {
      try {
        const text = await f.text();
        // 例句文件：自动挂到词 id 对得上的词库
        if (/^\s*\{/.test(text)) {
          let json: unknown = null;
          try {
            json = JSON.parse(text);
          } catch {
            /* 交给下面报错 */
          }
          if (isExamplesFile(json)) {
            toast(store.importExamples(json), 'ok', 4000);
            continue;
          }
          if (isConfuseFile(json)) {
            toast(store.importConfusables(json), 'ok', 4000);
            continue;
          }
        }
        const lib = parseLibraryFile(text, f.name);
        // 旧格式转换时按猜测处理的地方，导入前给用户看一眼
        const checks = lib.issues.filter((i) => !i.level);
        if (checks.length) {
          const go = await confirmDialog({
            title: `${f.name}：${checks.length} 处需要确认`,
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
          if (!go) continue;
        }
        const name = files.length === 1 ? (await promptDialog({ title: '词库名称', defaultValue: lib.name, confirmText: '导入' })) : lib.name;
        if (name === null) continue;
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
        if (update === null) continue;
        if (update) store.updateLibrary(old!.id, data);
        const id = update ? old!.id : store.addLibrary(freeName(name || lib.name), data).id;
        if (Object.keys(examples).length) store.setExamples(id, examples);
        ok.push(name || lib.name);
      } catch (e) {
        bad.push(`${f.name}：${(e as Error).message}`);
      }
    }
    if (ok.length) toast(`已导入 ${ok.join('、')}`, 'ok');
    if (bad.length) toast(bad.join('\n'), 'bad', 6000);
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        title="词库"
        aside={
          <>
            <input ref={fileRef} type="file" accept=".json,.js,.txt,.csv" multiple hidden onChange={(e) => void onFiles(e.target.files)} />
            <Button variant="primary" onClick={() => fileRef.current?.click()}>
              <IconPlus size={16} /> 导入词库
            </Button>
          </>
        }
      />
      <div className="flex flex-col gap-3">
        {libs.map((x, i) => {
          const active = x.lib.id === s.currentLibraryId;
          return (
            <Card key={x.lib.id} className={cx('intro flex flex-wrap items-center gap-4 p-5', active && 'border-accent')} style={{ animationDelay: `${i * 50}ms` }}>
              <button
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={`使用 ${x.lib.name}`}
                onClick={() => store.updateSettings({ currentLibraryId: x.lib.id })}
                className={cx('press grid size-7 shrink-0 cursor-pointer place-items-center rounded-full border-2', active ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong')}
              >
                {active && <IconCheck size={14} />}
              </button>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-base font-bold">
                  {x.lib.name}
                  {x.lib.builtin && <span className="ml-2 text-xs font-medium text-ink-3">内置</span>}
                  {active && <span className="ml-2 text-xs font-semibold text-accent">当前</span>}
                </span>
                <span className="tabular text-[13px] text-ink-3">
                  {x.lessons.length} 课、{x.words.length.toLocaleString()} 词、{x.verbs.length} 个动词
                  {store.exampleWords(x.lib.id) > 0 && `、${store.exampleWords(x.lib.id).toLocaleString()} 词有例句`}
                  {store.confusableWords(x.lib.id) > 0 && `、${store.confusableWords(x.lib.id).toLocaleString()} 词有易混词`}
                </span>
              </div>
              <div className="flex gap-1">
                <button
                  type="button"
                  aria-label={`重命名 ${x.lib.name}`}
                  disabled={x.lib.builtin}
                  onClick={async () => {
                    const name = await promptDialog({ title: '重命名词库', defaultValue: x.lib.name, confirmText: '保存' });
                    if (!name || name === x.lib.name) return;
                    if (nameTaken(name)) return toast('已有同名词库', 'bad');
                    store.renameLibrary(x.lib.id, name);
                  }}
                  className="press grid size-10 cursor-pointer place-items-center rounded-[10px] text-ink-3 hover:bg-surface-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <IconEdit size={16} />
                </button>
                <button
                  type="button"
                  aria-label={`导出 ${x.lib.name}`}
                  onClick={() => downloadText(`${x.lib.name}.json`, exportLibraryFile({ name: x.lib.name, data: x.lib.data }, store.examples.get(x.lib.id)), 'application/json')}
                  className="press grid size-10 cursor-pointer place-items-center rounded-[10px] text-ink-3 hover:bg-surface-2 hover:text-ink"
                >
                  <IconDownload size={16} />
                </button>
                <button
                  type="button"
                  aria-label={`删除 ${x.lib.name}`}
                  disabled={x.lib.builtin}
                  onClick={async () => {
                    const ok = await confirmDialog({
                      title: `删除词库「${x.lib.name}」？`,
                      body: `它的复习进度和错题将一并删除${active ? '，并切换回内置词库' : ''}。此操作无法撤销。`,
                      confirmText: '删除',
                      danger: true,
                    });
                    if (!ok) return;
                    // 没做完的那组用到这本词库：一起放弃
                    if (getActiveSession()?.questions.some((q) => q.libId === x.lib.id)) setActiveSession(null);
                    store.deleteLibrary(x.lib.id);
                  }}
                  className="press grid size-10 cursor-pointer place-items-center rounded-[10px] text-ink-3 hover:bg-surface-2 hover:text-bad disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <IconTrash size={16} />
                </button>
              </div>
            </Card>
          );
        })}
      </div>
      <details className="intro rounded-[20px] border border-line bg-surface p-6 [animation-delay:150ms]">
        <summary className="cursor-pointer text-[15px] font-bold">词库文件格式</summary>
        <div className="mt-4 flex flex-col gap-3 text-sm leading-relaxed text-ink-2">
          <p>JSON 文件，每个词一条：</p>
          <pre className="overflow-x-auto rounded-xl bg-surface-2 p-4 font-mono text-[13px] leading-relaxed">{`{
  "format": "xiyu-library",
  "version": 2,
  "name": "现代西班牙语 第三册",
  "lessons": [
    { "n": 1, "words": [
      { "id": "1-jefe", "es": "jefe", "fem": "jefa", "cn": ["头儿", "长"], "pos": ["m", "f"] },
      { "id": "1-parar", "es": "parar", "cn": ["拦住", "停下"], "pos": ["tr", "intr"], "verb": "parar" },
      { "id": "1-alegrar", "es": "alegrar", "show": "alegrar(se)", "alt": ["alegrarse"], "cn": ["使高兴"], "pos": ["tr", "prnl"] }
    ]}
  ],
  "verbs": {
    "parar": { "cn": "拦住；停下", "forms": {
      "present": ["paro", "paras", "para", "paramos", "paráis", "paran"],
      "imperative": ["para", "pare", "paremos", "parad", "paren"],
      "subjPresent": ["…"], "preterite": ["…"], "imperfect": ["…"], "future": ["…"]
    }}
  }
}`}</pre>
          <ul className="flex list-disc flex-col gap-1 pl-5">
            <li>
              <code>id</code>：学习记录跟着它走，改顺序、插词都不影响。
            </li>
            <li>
              <code>fem</code> 阴性，<code>alt</code> 其他也算对的写法，<code>show</code> 课本上的写法，<code>region</code> 为 Esp 或 Amer。
            </li>
            <li>
              <code>pos</code>：m、f、m.pl、f.pl、s、adj、adv、tr、intr、prnl、v.cop、v.imp、pron、prep、conj、interj、num、art、pp、np（专有名词）、perif（动词短语）、loc、loc.adv、loc.prep、loc.conj。
            </li>
            <li>变位：命令式 5 个（tú, usted, nosotros, vosotros, ustedes），其余 6 个；不存在的形式写 null。没写的将来时、副动词、过去分词、复合时态自动推导；特殊的和 <code>forms</code> 并列写 <code>gerund</code>、<code>participle</code>。</li>
          </ul>
          <p>旧格式的 .js / .txt 也能导入，会自动转换。</p>
          <p>
            例句可以写在每个词的 <code>ex</code> 里（<code>{`[{ "es": "…", "cn": "…", "w": "目标词在句中的写法", "sense": 0 }]`}</code>），也可以单独做成例句文件（<code>{`"format": "xiyu-examples"`}</code>）导入。易混词文件（<code>{`"format": "xiyu-confuse"`}</code>）同样单独导入。两种文件都会自动挂到对应的词库。
          </p>
        </div>
      </details>
    </div>
  );
};
