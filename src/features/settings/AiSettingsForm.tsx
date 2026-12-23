import { useState } from 'react';
import { useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { AiError, closeModels, isPlainHttp, listModels, streamChat, explainAiError, validateSettings, chatEndpoint } from '../../lib/ai/client';
import type { AiSettings } from '../../lib/db/types';
import { verifySettingsOf } from '../grammar/engine';
import { Button, Notice, Segmented, Switch, cx } from '../../components/ui';
import { IconEye, IconEyeOff } from './eye';

const inputCls = 'min-h-11 w-full rounded-[10px] border border-line-strong bg-bg px-3.5 text-[15px] text-ink outline-none focus:border-accent';

export const AiSettingsForm = ({ compact }: { compact?: boolean }) => {
  const s = useSettings();
  const ai = s.ai;
  const [draft, setDraft] = useState<AiSettings>(ai);
  const [showKey, setShowKey] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState<'' | 'test' | 'models'>('');
  /** 测试连接 404 时：模型列表里相近的名字 */
  const [suggest, setSuggest] = useState<string[]>([]);
  const [result, setResult] = useState<{ tone: 'ok' | 'bad' | 'info'; text: string } | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(ai);
  const set = (p: Partial<AiSettings>) => {
    setDraft((d) => ({ ...d, ...p }));
    setResult(null);
  };

  const save = () => {
    store.updateSettings({ ai: { ...draft, baseUrl: draft.baseUrl.trim(), model: draft.model.trim(), apiKey: draft.apiKey.trim() } });
    setResult({ tone: 'ok', text: '已保存' });
  };

  const test = async () => {
    const err = validateSettings(draft);
    if (err) return setResult({ tone: 'bad', text: err });
    setBusy('test');
    setResult(null);
    setSuggest([]);
    const ping = async (settings: AiSettings) => {
      const t0 = performance.now();
      const reply = await streamChat({ settings, system: '只回复 OK。', messages: [{ role: 'user', content: '测试连接：请只回复 OK' }], maxTokens: 500, temperature: 0, firstByteTimeoutMs: 30_000 });
      if (!reply.trim()) throw new AiError('接口返回了空内容');
      return Math.round(performance.now() - t0);
    };
    try {
      const ms = await ping(draft);
      // 复核用另一个模型的，连它一起测
      const { verify, verifyModel } = s.grammar;
      const second = verify ? verifySettingsOf(draft, verifyModel) : draft;
      if (second.model !== draft.model) {
        try {
          await ping(second);
        } catch (e) {
          return setResult({ tone: 'bad', text: `复核模型连接失败：${explainAiError(e)}` });
        }
      }
      setResult({ tone: 'ok', text: `连接成功 · ${ms} ms` });
    } catch (e) {
      let text = `连接失败：${explainAiError(e)}`;
      // 404：读一下模型列表，看填的名字在不在里面
      if (e instanceof AiError && e.status === 404) {
        try {
          const list = await listModels(draft);
          if (list.length) {
            setModels(list);
            const name = draft.model.trim();
            if (list.includes(name)) text += `。模型列表里有「${name}」`;
            else {
              const near = closeModels(name, list);
              setSuggest(near);
              text = `连接失败：模型列表里没有「${name}」${near.length ? '。相近的模型：' : ''}`;
            }
          }
        } catch {
          /* 读不到列表就只给原来的说明 */
        }
      }
      setResult({ tone: 'bad', text });
    } finally {
      setBusy('');
    }
  };

  const fetchModels = async () => {
    if (!draft.baseUrl.trim() || !draft.apiKey.trim()) return setResult({ tone: 'bad', text: '未填写接口地址或 API Key' });
    setBusy('models');
    try {
      const list = await listModels(draft);
      setModels(list);
      setResult({ tone: 'info', text: list.length ? `已读取 ${list.length} 个模型` : '接口未返回模型列表' });
    } catch (e) {
      setResult({ tone: 'bad', text: `读取模型列表失败：${explainAiError(e)}` });
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <span className="text-sm font-bold">接口类型</span>
        <Segmented
          label="接口类型"
          value={draft.protocol}
          onChange={(protocol) => set({ protocol })}
          options={[
            { value: 'openai', label: 'OpenAI 兼容' },
            { value: 'anthropic', label: 'Anthropic' },
          ]}
        />
      </div>
      <label className="flex flex-col gap-2">
        <span className="text-sm font-bold">接口地址</span>
        <input
          className={cx(inputCls, 'font-mono text-sm')}
          value={draft.baseUrl}
          onChange={(e) => set({ baseUrl: e.target.value })}
          placeholder={draft.protocol === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.example.com/v1'}
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
        />
        {draft.baseUrl.trim() && /^https?:\/\//.test(draft.baseUrl.trim()) && <span className="font-mono text-xs break-all text-ink-3">请求地址 {chatEndpoint(draft)}</span>}
        {isPlainHttp(draft.baseUrl) && <span className="text-[13px] text-warn">此地址未加密，API Key 将明文传输</span>}
      </label>
      <div className="flex flex-col gap-2">
        <span className="flex items-center justify-between gap-2 text-sm font-bold">
          <label htmlFor="ai-model">模型</label>
          <button type="button" onClick={fetchModels} disabled={!!busy} className="press min-h-8 cursor-pointer rounded-lg px-2 text-[13px] font-semibold text-accent hover:bg-accent-soft disabled:opacity-50">
            {busy === 'models' ? '读取中…' : '从接口读取列表'}
          </button>
        </span>
        <input id="ai-model" className={cx(inputCls, 'font-mono text-sm')} list="ai-models" value={draft.model} onChange={(e) => set({ model: e.target.value })} placeholder={draft.protocol === 'anthropic' ? '例如 claude-sonnet-5-6' : '例如 deepseek-flash'} autoComplete="off" spellCheck={false} />
        <datalist id="ai-models">
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="ai-key" className="text-sm font-bold">API Key</label>
        <span className="relative">
          <input
            id="ai-key"
            className={cx(inputCls, 'pr-12 font-mono text-sm')}
            type={showKey ? 'text' : 'password'}
            value={draft.apiKey}
            onChange={(e) => set({ apiKey: e.target.value })}
            placeholder="sk-…"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" aria-label={showKey ? '隐藏 Key' : '显示 Key'} onClick={() => setShowKey((v) => !v)} className="press absolute top-0.5 right-0.5 grid size-10 cursor-pointer place-items-center rounded-lg text-ink-3 hover:text-ink">
            {showKey ? <IconEyeOff /> : <IconEye />}
          </button>
        </span>
      </div>
      {draft.protocol === 'anthropic' && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-bold">认证方式</span>
          <Segmented
            size="sm"
            label="认证方式"
            value={draft.authHeader}
            onChange={(authHeader) => set({ authHeader })}
            options={[
              { value: 'x-api-key', label: 'x-api-key（官方）' },
              { value: 'bearer', label: 'Bearer' },
            ]}
          />
        </div>
      )}
      <Switch
        checked={draft.rememberKey}
        onChange={(rememberKey) => set({ rememberKey })}
        label="记住 API Key"
        tip="关闭时 Key 仅保留到标签页关闭"
      />
      {result && <Notice tone={result.tone}>{result.text}</Notice>}
      {suggest.length > 0 && (
        <div className="-mt-2 flex flex-wrap gap-2" aria-label="相近的模型">
          {suggest.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                set({ model: m });
                setSuggest([]);
              }}
              className="press min-h-9 cursor-pointer rounded-full border border-line-strong bg-surface px-3 font-mono text-[13px] text-ink hover:border-accent hover:text-accent-strong"
            >
              {m}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2.5">
        <Button variant="secondary" onClick={test} disabled={!!busy}>
          {busy === 'test' ? '测试中…' : '测试连接'}
        </Button>
        <Button variant="primary" onClick={save} disabled={!dirty}>
          {dirty ? '保存' : '已保存'}
        </Button>
      </div>
    </div>
  );
};
