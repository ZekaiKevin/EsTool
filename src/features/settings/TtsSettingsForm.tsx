// 设置页 · 听力语音：默认用出题的中转站（地址和 Key 取 AI 接口的），也可以单独填；TTS 模型 + 接口格式（自动识别），带“试听”。
// 试听同时验证四件事：Key 能用、浏览器能直连、西语自然不自然、双人对话能不能合成。
import { useEffect, useRef, useState } from 'react';
import { useSettings } from '../../app/hooks';
import { store } from '../../lib/db/store';
import { isPlainHttp } from '../../lib/ai/client';
import type { TtsSettings } from '../../lib/db/types';
import { audioUrl, effectiveTts, isFish, synthesize, FISH_MODEL, FORMAT_LABEL, TTS_MODELS, type TtsFormat, type TtsRequest } from '../../lib/tts/gemini';
import { Pills } from '../listen/ListenStart';
import { Button, Notice, Switch, cx } from '../../components/ui';
import { IconEye, IconEyeOff } from './eye';

const inputCls = 'min-h-11 w-full rounded-[10px] border border-line-strong bg-bg px-3.5 font-mono text-sm text-ink outline-none placeholder:font-sans focus:border-accent';

const SAMPLES: Record<'dialog' | 'mono', TtsRequest> = {
  dialog: {
    voice: { Carlos: 'Puck', Lucia: 'Kore' },
    turns: [
      { speaker: 'Carlos', style: 'friendly, speaking clearly at a relaxed pace', text: 'Oye, Lucía, ¿al final vamos al cine el viernes por la tarde?' },
      { speaker: 'Lucia', style: 'friendly, speaking clearly at a relaxed pace', text: 'Pues mira, es que el viernes salgo de la oficina a las ocho. <short pause> Mejor el sábado después de comer, ¿no?' },
      { speaker: 'Carlos', style: 'friendly, speaking clearly at a relaxed pace', text: 'Vale, perfecto. Entonces compro las entradas para la sesión de las cinco.' },
    ],
  },
  mono: {
    voice: 'Charon',
    turns: [
      {
        style: 'clear radio announcer, speaking slowly',
        text: 'Atención, señores pasajeros. <short pause> El tren con destino a Málaga saldrá con veinte minutos de retraso, a las cinco y cuarto de la tarde, desde el andén número tres.',
      },
    ],
  },
};

export const TtsSettingsForm = () => {
  const s = useSettings();
  const [draft, setDraft] = useState<TtsSettings>(s.tts);
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState<'' | 'dialog' | 'mono'>('');
  const [result, setResult] = useState<{ tone: 'ok' | 'bad' | 'info'; text: string } | null>(null);
  const [url, setUrl] = useState('');
  const player = useRef<HTMLAudioElement>(null);
  const ctrl = useRef<AbortController | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(s.tts);
  const set = (p: Partial<TtsSettings>) => {
    // 换了接口、地址、模型或格式：之前识别出的格式不再可信
    const reset = ['via', 'baseUrl', 'model', 'format'].some((k) => k in p);
    setDraft((d) => {
      const next = { ...d, ...p, ...(reset ? { detected: '' as const } : {}) };
      // 地址换成 Fish Audio：Gemini 模型名在那边用不了
      if ('baseUrl' in p && isFish(next.baseUrl) && (!next.model.trim() || /gemini/i.test(next.model))) next.model = FISH_MODEL;
      if ('baseUrl' in p && !isFish(next.baseUrl) && next.model === FISH_MODEL) next.model = TTS_MODELS[0];
      return next;
    });
    setResult(null);
  };

  useEffect(
    () => () => {
      ctrl.current?.abort();
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );

  const via = draft.via ?? 'ai';
  const eff = effectiveTts(draft, s.ai);
  const aiHost = (() => {
    try {
      return new URL(s.ai.baseUrl).host;
    } catch {
      return '';
    }
  })();
  const fish = via === 'own' && isFish(draft.baseUrl);
  const showVoices = via === 'own' && !!draft.baseUrl.trim() && !/googleapis\.com/i.test(draft.baseUrl);
  const ids = draft.voiceIds || { m: '', f: '' };
  const canTry = !!eff.apiKey.trim() && (via === 'own' || !!s.ai.baseUrl.trim());

  const save = () => {
    const conn = (t: typeof draft) => [t.via ?? 'ai', t.baseUrl.trim(), t.model.trim(), t.format ?? 'auto'].join('|');
    // 换了接口 / 模型 / 格式：之前自动识别的格式作废
    const detected = conn(draft) === conn(s.tts) ? draft.detected || '' : '';
    store.updateSettings({ tts: { ...draft, apiKey: draft.apiKey.trim(), model: draft.model.trim() || (isFish(draft.baseUrl) ? FISH_MODEL : TTS_MODELS[0]), baseUrl: draft.baseUrl.trim(), detected } });
    setDraft((d) => ({ ...d, detected }));
    setResult({ tone: 'ok', text: '已保存' });
  };
  const onFormat = (f: TtsFormat) => setDraft((d) => ({ ...d, detected: f }));

  const tryIt = async (kind: 'dialog' | 'mono') => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setBusy(kind);
    setResult({ tone: 'info', text: '合成中…' });
    try {
      const a = await synthesize(eff, SAMPLES[kind], { signal: c.signal, onFormat, onRetry: (n, why) => setResult({ tone: 'info', text: `${why}，第 ${n} 次重试…` }) });
      const next = audioUrl(a);
      setUrl(next);
      setResult({ tone: 'ok', text: a.format ? `试听成功 · ${FORMAT_LABEL[a.format]}` : '试听成功' });
      requestAnimationFrame(() => void player.current?.play().catch(() => {}));
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
      const msg = (e as Error).message;
      setResult({ tone: 'bad', text: /Failed to fetch|网络请求失败/.test(msg) && via === 'own' ? '无法连接此地址（网络错误或跨域限制）' : msg });
    } finally {
      if (ctrl.current === c) setBusy('');
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="text-sm font-bold">接口</span>
        <Pills
          label="语音接口"
          value={via}
          onChange={(v) => set({ via: v })}
          options={[
            { value: 'ai', label: '与 AI 接口相同' },
            { value: 'own', label: '单独设置' },
          ]}
        />
      </div>
      {via === 'ai' ? (
        s.ai.baseUrl.trim() && s.ai.apiKey.trim() ? (
          aiHost && <p className="text-sm text-ink-2">请求地址 {aiHost}</p>
        ) : (
          <Notice tone="warn">AI 接口未配置</Notice>
        )
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <label htmlFor="tts-key" className="text-sm font-bold">
              API Key
            </label>
            <span className="relative">
              <input
                id="tts-key"
                className={cx(inputCls, 'pr-12')}
                type={showKey ? 'text' : 'password'}
                value={draft.apiKey}
                onChange={(e) => set({ apiKey: e.target.value })}
                placeholder="AIza… 或 sk-…"
                autoComplete="off"
                spellCheck={false}
              />
              <button type="button" aria-label={showKey ? '隐藏 Key' : '显示 Key'} onClick={() => setShowKey((v) => !v)} className="press absolute top-0.5 right-0.5 grid size-10 cursor-pointer place-items-center rounded-lg text-ink-3 hover:text-ink">
                {showKey ? <IconEyeOff /> : <IconEye />}
              </button>
            </span>
          </div>
          <label className="flex flex-col gap-2">
            <span className="text-sm font-bold">接口地址</span>
            <input className={inputCls} value={draft.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} placeholder="Google 官方接口" inputMode="url" autoComplete="off" spellCheck={false} />
            {isPlainHttp(draft.baseUrl) && <span className="text-[13px] text-warn">此地址未加密，API Key 将明文传输</span>}
          </label>
        </>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-2">
          <span className="text-sm font-bold">语音模型</span>
          <input className={inputCls} list="tts-models" value={draft.model} onChange={(e) => set({ model: e.target.value })} autoComplete="off" spellCheck={false} />
          <datalist id="tts-models">
            {(fish ? [FISH_MODEL] : TTS_MODELS).map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </label>
        <label className="flex flex-col gap-2">
          <span className="text-sm font-bold">接口格式</span>
          <select className={cx(inputCls, 'font-sans')} value={draft.format ?? 'auto'} onChange={(e) => set({ format: e.target.value as TtsSettings['format'] })}>
            <option value="auto">自动识别{draft.detected ? `（${FORMAT_LABEL[draft.detected]}）` : ''}</option>
            {(Object.keys(FORMAT_LABEL) as TtsFormat[]).map((f) => (
              <option key={f} value={f}>
                {FORMAT_LABEL[f]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {showVoices && (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-2">
            <span className="text-sm font-bold">男声 ID</span>
            <input className={inputCls} value={ids.m} onChange={(e) => set({ voiceIds: { ...ids, m: e.target.value } })} placeholder="多个用逗号隔开" autoComplete="off" spellCheck={false} data-testid="voice-m" />
          </label>
          <label className="flex flex-col gap-2">
            <span className="text-sm font-bold">女声 ID</span>
            <input className={inputCls} value={ids.f} onChange={(e) => set({ voiceIds: { ...ids, f: e.target.value } })} placeholder="多个用逗号隔开" autoComplete="off" spellCheck={false} data-testid="voice-f" />
          </label>
        </div>
      )}
      {via === 'own' && <Switch checked={draft.rememberKey} onChange={(rememberKey) => set({ rememberKey })} label="记住 API Key" />}
      {result && <Notice tone={result.tone}>{result.text}</Notice>}
      {url && <audio ref={player} src={url} controls className="w-full" data-testid="tts-audio" />}
      <div className="flex flex-wrap justify-end gap-2.5">
        <Button variant="secondary" onClick={() => void tryIt('dialog')} disabled={!!busy || !canTry}>
          {busy === 'dialog' ? '合成中…' : '试听对话'}
        </Button>
        <Button variant="secondary" onClick={() => void tryIt('mono')} disabled={!!busy || !canTry}>
          {busy === 'mono' ? '合成中…' : '试听广播'}
        </Button>
        <Button variant="primary" onClick={save} disabled={!dirty}>
          {dirty ? '保存' : '已保存'}
        </Button>
      </div>
    </div>
  );
};
