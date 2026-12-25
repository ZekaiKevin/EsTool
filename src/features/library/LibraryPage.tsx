// 资料库：导入（全应用只有这一个入口），词库，题库、词典、文章，文件格式。
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useDerived, useSettings } from '../../app/hooks';
import { navigate } from '../../app/router';
import { getActiveSession, setActiveSession } from '../../app/session';
import { store } from '../../lib/db/store';
import { downloadText, exportLibraryFile } from '../../lib/spanish/libraryFile';
import { FILE_FORMATS, formatText } from '../../lib/import/formats';
import { bank } from '../../lib/bank/store';
import { downloadBank } from '../../lib/bank/io';
import { bankNow, bankStore, clearBank, loadBank } from '../../lib/translate/bank';
import { dictStore, removeDict } from '../../lib/dict/storage';
import { clearCorpus, corpusNow, corpusStats, corpusStore, loadCorpus } from '../../lib/read/corpus';
import { Button, Card, RadioDot, Segmented, confirmDialog, cx, promptDialog, toast } from '../../components/ui';
import { Reveal, SmoothHeight } from '../../components/motion';
import { IconChevronDown, IconChevronRight, IconDownload, IconEdit, IconOpenBook, IconSearch, IconStack, IconTranslate, IconTrash } from '../../components/icons';
import { PageHeader } from '../shared/common';
import { useBank } from '../bank/SourceCard';
import { ImportCard, copyText, nameTaken } from './importer';

const Act = ({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: ReactNode }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    disabled={disabled}
    onClick={onClick}
    className={cx('press grid size-10 cursor-pointer place-items-center rounded-[10px] text-ink-3 hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-30', danger ? 'hover:text-bad' : 'hover:text-ink')}
  >
    {children}
  </button>
);

/** 一类资料一行：图标、名字、有多少、能做什么 */
const Row = ({ id, icon, title, meta, more, children }: { id?: string; icon: ReactNode; title: string; meta: ReactNode; more?: ReactNode; children?: ReactNode }) => (
  <div id={id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4">
    <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2">
      {icon}
    </span>
    <div className="flex min-w-[180px] flex-1 flex-col gap-0.5">
      <span className="flex flex-wrap items-baseline gap-x-2.5">
        <span className="text-base font-bold">{title}</span>
        <span className="tabular text-sm text-ink-2">{meta}</span>
      </span>
      {more && <span className="tabular text-[13px] leading-relaxed text-ink-3">{more}</span>}
    </div>
    <div className="-mr-2 ml-auto flex items-center gap-1">{children}</div>
  </div>
);

const Libraries = () => {
  const s = useSettings();
  const libs = useDerived(() => store.libraries.map((l) => store.parsedLibrary(l)));
  return (
    <Card aria-label="词库" className="intro flex flex-col px-5 pt-5 pb-1 sm:px-6">
      <h2 className="text-[17px] font-bold">词库</h2>
      <div role="radiogroup" aria-label="当前词库" className="divide-y divide-surface-2">
        {libs.map((x) => {
          const active = x.lib.id === s.currentLibraryId;
          const [ex, cf] = [store.exampleWords(x.lib.id), store.confusableWords(x.lib.id)];
          return (
            <div key={x.lib.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-3">
              <button
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={`使用 ${x.lib.name}`}
                onClick={() => store.updateSettings({ currentLibraryId: x.lib.id })}
                className="press -ml-2 flex min-h-12 min-w-[220px] flex-1 cursor-pointer items-center gap-4 rounded-xl px-2 py-1.5 text-left hover:bg-surface-2/60"
              >
                <RadioDot on={active} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex flex-wrap items-baseline gap-x-2 text-base font-bold">
                    {x.lib.name}
                    {x.lib.builtin && <span className="text-xs font-medium text-ink-3">内置</span>}
                    {active && <span className="text-xs font-semibold text-accent">当前</span>}
                  </span>
                  <span className="tabular text-[13px] leading-relaxed text-ink-3">
                    {x.lessons.length} 课、{x.words.length.toLocaleString()} 词、{x.verbs.length} 个动词
                    {ex > 0 && `、${ex.toLocaleString()} 词有例句`}
                    {cf > 0 && `、${cf.toLocaleString()} 词有易混词`}
                  </span>
                </span>
              </button>
              <div className="-mr-2 ml-auto flex items-center gap-1">
                {!x.lib.builtin && (
                  <Act
                    label={`重命名 ${x.lib.name}`}
                    onClick={async () => {
                      const name = await promptDialog({ title: '重命名词库', defaultValue: x.lib.name, confirmText: '保存' });
                      if (!name || name === x.lib.name) return;
                      if (nameTaken(name)) return toast('已有同名词库', 'bad');
                      store.renameLibrary(x.lib.id, name);
                    }}
                  >
                    <IconEdit size={16} />
                  </Act>
                )}
                <Act label={`导出 ${x.lib.name}`} onClick={() => downloadText(`${x.lib.name}.json`, exportLibraryFile({ name: x.lib.name, data: x.lib.data }, store.examples.get(x.lib.id)), 'application/json')}>
                  <IconDownload size={16} />
                </Act>
                {!x.lib.builtin && (
                  <Act
                    danger
                    label={`删除 ${x.lib.name}`}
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
                  >
                    <IconTrash size={16} />
                  </Act>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
};

const BankRow = () => {
  useBank();
  const all = [...bank.entries.values()];
  const n = (...k: string[]) => all.filter((e) => k.includes(e.kind)).length;
  const clips = [...bank.list('listen'), ...bank.list('final')].reduce((k, e) => k + Object.keys(e.audio).length, 0);
  const parts: [string, number, string][] = [
    ['语法', n('grammar', 'passage'), ''],
    ['听力', n('listen'), ''],
    ['阅读', n('read'), ''],
    ['翻译', n('trans'), ''],
    ['课内翻译', n('course'), ''],
    ['期末语法', n('fgram'), ' 套'],
    ['期末听力', n('final'), ' 套'],
    ['录音', clips, ' 段'],
  ];
  return (
    <Row id="bank-section" icon={<IconStack size={19} />} title="题库" meta={all.length ? `${all.length.toLocaleString()} 题` : '空'} more={parts.filter(([, k]) => k > 0).map(([l, k, u]) => `${l} ${k.toLocaleString()}${u}`).join('，') || undefined}>
      <Act label="导出题库" disabled={!all.length} onClick={() => toast(`已导出 ${downloadBank()} 题`, 'ok')}>
        <IconDownload size={16} />
      </Act>
      <Act label="查看题库" onClick={() => navigate('/bank')}>
        <IconChevronRight size={18} />
      </Act>
    </Row>
  );
};

/** 单独导入的翻译句子：另存了一份，删的时候两边一起 */
const SentencesRow = () => {
  useSyncExternalStore(bankStore.subscribe, bankStore.version);
  const n = bankNow()?.sentences.length || 0;
  if (!n) return null;
  return (
    <Row icon={<IconTranslate size={19} />} title="翻译句子" meta={`${n.toLocaleString()} 句`}>
      <Act
        danger
        label="删除导入的翻译"
        onClick={async () => {
          if (!(await confirmDialog({ title: `删除导入的 ${n} 句翻译？`, body: '翻译成绩会保留。', confirmText: '删除', danger: true }))) return;
          await clearBank();
          await bank.remove(bank.list('trans').filter((e) => e.source === 'import' && !e.attempts.length).map((e) => e.id));
          toast('已删除', 'ok');
        }}
      >
        <IconTrash size={16} />
      </Act>
    </Row>
  );
};

const DictRow = () => {
  const s = useSyncExternalStore(dictStore.subscribe, dictStore.get).summary;
  return (
    <Row
      id="dict-section"
      icon={<IconSearch size={19} />}
      title="词典"
      meta={s ? `${s.words.toLocaleString()} 词，变形 ${s.forms.toLocaleString()} 条` : '未导入'}
      more={s ? [s.meta.source && 'Wiktionary（CC BY-SA）', s.meta.built, s.meta.model].filter(Boolean).join('，') : '双击西语单词查词'}
    >
      {s && (
        <Act
          danger
          label="删除词典"
          onClick={async () => {
            if (!(await confirmDialog({ title: '删除词典？', body: '学习记录不受影响。', confirmText: '删除', danger: true }))) return;
            await removeDict();
            toast('已删除词典', 'ok');
          }}
        >
          <IconTrash size={16} />
        </Act>
      )}
    </Row>
  );
};

const CorpusRow = () => {
  useSyncExternalStore(corpusStore.subscribe, corpusStore.version);
  const cs = corpusNow();
  const st = cs && cs.articles.length ? corpusStats(cs) : null;
  return (
    <Row
      id="corpus-section"
      icon={<IconOpenBook size={19} />}
      title="文章"
      meta={st ? `${st.total.toLocaleString()} 篇，未用 ${st.unused.toLocaleString()} 篇` : '未导入'}
      more={
        st ? (
          <>
            {st.bands.filter(([, n]) => n).map(([b, n]) => `${b} ${n}`).join('，')}
            <span className="block truncate">{st.sources.slice(0, 4).map(([s, n]) => `${s} ${n}`).join('，')}</span>
          </>
        ) : (
          '阅读和篇章题的选文'
        )
      }
    >
      {st && (
        <Act
          danger
          label="删除文章"
          onClick={async () => {
            if (!(await confirmDialog({ title: '删除全部文章？', body: '阅读成绩会保留。', confirmText: '删除', danger: true }))) return;
            await clearCorpus();
            toast('已删除文章', 'ok');
          }}
        >
          <IconTrash size={16} />
        </Act>
      )}
    </Row>
  );
};

/** `字段` 用等宽字体 */
const Note = ({ text }: { text: string }) => (
  <li>
    {text.split('`').map((part, i) =>
      i % 2 ? (
        <code key={i} className="font-mono text-[13px] text-ink">
          {part}
        </code>
      ) : (
        part
      ),
    )}
  </li>
);

const Formats = () => {
  const [open, setOpen] = useState(false);
  const [id, setId] = useState(FILE_FORMATS[0].id);
  const f = FILE_FORMATS.find((x) => x.id === id)!;
  return (
    <Card aria-label="文件格式" className="intro flex flex-col">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="press flex min-h-14 cursor-pointer items-center justify-between rounded-[20px] px-5 text-left sm:px-6">
        <span className="text-[17px] font-bold">文件格式</span>
        <IconChevronDown size={18} className={cx('knob text-ink-3', open && 'rotate-180')} />
      </button>
      <Reveal open={open} className="px-5 pb-5 sm:px-6 sm:pb-6">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <Segmented size="sm" tabs label="文件类型" value={id} onChange={setId} options={FILE_FORMATS.map((x) => ({ value: x.id, label: x.label }))} />
            <Button size="sm" onClick={() => void copyText(formatText(f))}>
              复制说明
            </Button>
          </div>
          <SmoothHeight>
            <div key={id} className="animate-fade flex flex-col gap-4">
              <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm leading-relaxed text-ink-2">
                {f.notes.map((n) => (
                  <Note key={n} text={n} />
                ))}
              </ul>
              <pre className="max-h-[420px] overflow-auto rounded-xl bg-surface-2 p-4 font-mono text-[12.5px] leading-relaxed">{f.sample}</pre>
            </div>
          </SmoothHeight>
        </div>
      </Reveal>
    </Card>
  );
};

export const LibraryPage = () => {
  useEffect(() => {
    void bank.load();
    void loadBank();
    void loadCorpus();
  }, []);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="资料库" />
      <ImportCard />
      <Libraries />
      <Card aria-label="其他资料" className="intro divide-y divide-surface-2 px-5 sm:px-6">
        <BankRow />
        <SentencesRow />
        <DictRow />
        <CorpusRow />
      </Card>
      <Formats />
    </div>
  );
};
