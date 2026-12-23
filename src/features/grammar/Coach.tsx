// 问老师：针对当前题目追问，回复流式显示；纯文本渲染，不执行任何 HTML。
import { useEffect, useRef, useState } from 'react';
import { store } from '../../lib/db/store';
import { streamChat, explainAiError, validateSettings } from '../../lib/ai/client';
import { splitThinking } from '../../lib/ai/questions';
import { buildCoachPrompt } from '../../lib/ai/prompt';
import type { Answer, Item, ItemCheck } from '../../lib/ai/model';
import { cx } from '../../components/ui';
import { IconArrowRight, IconSparkle } from '../../components/icons';

interface Msg {
  role: 'user' | 'assistant';
  content: string;
}

/** 按题型和作答情况给出最可能想问的一句 */
const firstQuestion = (item: Item, answer: Answer, check: ItemCheck): string => {
  const g = item.gaps[0];
  if (item.format === 'choice') {
    const picked = answer[0];
    return check.verdict === 'right' ? '其他几个选项错在哪？' : `为什么不能选 ${picked}？`;
  }
  if (item.format === 'fix') return `为什么 ${g.wrong} 是错的？`;
  if (item.format === 'cloze') {
    const i = check.gaps.findIndex((x) => !x.isCorrect);
    return i >= 0 ? `第 ${i + 1} 空为什么是 ${item.gaps[i].answer}？` : '这几空是怎么判断的？';
  }
  return check.verdict === 'right' ? '还有别的填法吗？' : `为什么填 ${g.answer}？`;
};

export const Coach = ({ item, answer, check }: { item: Item; answer: Answer; check: ItemCheck }) => {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  // 离开这题：没答完的请求取消
  useEffect(() => () => ctrl.current?.abort(), []);
  const configErr = validateSettings(store.settings.ai);
  const suggestions = [firstQuestion(item, answer, check), '给我一个对比例句', '这个考点还有哪些坑？'];

  const ask = async (question: string) => {
    const content = question.trim();
    if (!content || busy || configErr) return;
    setText('');
    const history: Msg[] = [...msgs, { role: 'user', content }];
    setMsgs([...history, { role: 'assistant', content: '' }]);
    setBusy(true);
    const c = new AbortController();
    ctrl.current = c;
    let reply = '';
    try {
      // 第一轮把题目背景放进去；之后的追问带上历史
      const messages = history.map((m, i) => (i === 0 ? { role: m.role, content: buildCoachPrompt(item, answer, m.content) } : m));
      await streamChat({
        settings: store.settings.ai,
        system: '你是耐心、讲重点的西班牙语老师，用中文回答，例句用西语并附中文。',
        messages,
        signal: c.signal,
        maxTokens: 3000,
        temperature: 0.4,
        onText: (_d, full) => setMsgs([...history, { role: 'assistant', content: (reply = full) }]),
      });
    } catch (e) {
      // 断在半路：已经收到的留着
      setMsgs([...history, { role: 'assistant', content: [reply, explainAiError(e)].filter(Boolean).join('\n\n') }]);
    } finally {
      setBusy(false);
      ctrl.current = null;
    }
  };

  if (configErr) return null;

  return (
    <section aria-label="问老师" className="flex flex-col gap-3">
      {msgs.length > 0 && (
        <div className="flex flex-col gap-3" aria-live="polite">
          {msgs.map((m, i) => {
            if (m.role === 'user')
              return (
                <div key={i} className="animate-rise max-w-[85%] self-end rounded-2xl rounded-br-md bg-ink px-4 py-2.5 text-[15px] text-bg">
                  {m.content}
                </div>
              );
            const { thinking, answer: reply } = splitThinking(m.content);
            return (
              <div key={i} className="animate-rise flex flex-col gap-2 rounded-2xl rounded-bl-md border border-line bg-surface px-4 py-3.5">
                {thinking && (
                  <details className="text-xs text-ink-3">
                    <summary className="cursor-pointer select-none">推理过程</summary>
                    <p className="mt-1.5 leading-relaxed whitespace-pre-wrap">{thinking}</p>
                  </details>
                )}
                <p className="text-[15px] leading-[1.8] whitespace-pre-wrap text-ink">{reply || (busy && i === msgs.length - 1 ? <span className="shim inline-block h-4 w-40 rounded" /> : '')}</p>
              </div>
            );
          })}
        </div>
      )}
      {msgs.length === 0 && (
        <div className="flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <button key={s} type="button" onClick={() => void ask(s)} className={cx('press min-h-9 cursor-pointer rounded-full border border-line-strong bg-surface px-3.5 text-[13px] text-ink-2 hover:border-ink-3 hover:text-ink')}>
              {s}
            </button>
          ))}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask(text);
        }}
        className="flex items-center gap-2 rounded-[14px] border border-line-strong bg-surface py-1.5 pr-1.5 pl-4 focus-within:border-accent"
      >
        <IconSparkle size={16} className="shrink-0 text-ink-3" />
        <label htmlFor="coach-input" className="sr-only">
          问老师
        </label>
        <input
          id="coach-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={msgs.length ? '继续追问' : '问老师'}
          className="min-h-10 min-w-0 flex-1 border-0 bg-transparent text-[15px] outline-none"
          autoComplete="off"
        />
        <button type="submit" aria-label="发送" disabled={busy || !text.trim()} className="press grid size-10 cursor-pointer place-items-center rounded-[10px] bg-ink text-bg disabled:opacity-40">
          <IconArrowRight size={18} />
        </button>
      </form>
    </section>
  );
};
