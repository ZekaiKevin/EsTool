// AI 接口客户端：OpenAI 兼容（/chat/completions）与 Anthropic Messages（/v1/messages），均为流式。
// 与旧版的区别：
//   · 只发送各协议的标准请求头，不再伪装成 Claude Code 客户端（x-app: cli、claude-code beta、伪造 device_id）
//   · 不再同时发送 x-api-key 与 Authorization 两份 Key
//   · 用“空闲超时”代替固定 60 秒总超时：只要还在吐字就不会被掐断
import type { AiSettings } from '../db/types';

export class AiError extends Error {
  constructor(message: string, public status = 0, public retryable = false) {
    super(message);
    this.name = 'AiError';
  }
}

const NETWORK_RE = /failed to fetch|networkerror|load failed|network request failed|ERR_(INTERNET|NETWORK|CONNECTION|NAME|PROXY|TIMED_OUT)|CORS/i;

export const trimBase = (url: string) => url.trim().replace(/\/+$/, '');

/**
 * Gemini 3 及以后的模型：官方建议温度保持默认 1.0——调低可能陷入循环、推理变差（审题这种推理任务尤其明显）。
 * 按模型名判断，兼容中转站的各种写法（gemini-3.8-flash、google/gemini-3-pro、models/gemini-3…）。
 */
export const isGemini3Plus = (model: string) => {
  const m = /gemini[-_ ]?(\d+)/i.exec(model || '');
  return !!m && Number(m[1]) >= 3;
};
/** 实际发出去的温度：Gemini 3+ 一律 1.0，其他模型用调用方给的值 */
export const temperatureFor = (model: string, wanted: number) => (isGemini3Plus(model) ? 1 : wanted);

/** 输出尾部的一段在最近的输出里反复出现 ≥ 3 次：模型陷入了重复循环 */
export const looksLooping = (full: string): boolean => {
  const tail = full.slice(-200);
  if (tail.replace(/\s+/g, '').length < 60) return false;
  const win = full.slice(-8000);
  let n = 0;
  for (let i = win.indexOf(tail); i >= 0; i = win.indexOf(tail, i + 1)) if (++n >= 3) return true;
  return false;
};

export const chatEndpoint = (s: AiSettings) => {
  const base = trimBase(s.baseUrl);
  if (s.protocol === 'anthropic') {
    const cleaned = base.replace(/\/v1\/messages$/i, '').replace(/\/messages$/i, '');
    return /\/v1$/i.test(cleaned) ? `${cleaned}/messages` : `${cleaned}/v1/messages`;
  }
  return `${base.replace(/\/chat\/completions$/i, '')}/chat/completions`;
};

const headers = (s: AiSettings): Record<string, string> => {
  if (s.protocol === 'anthropic') {
    const h: Record<string, string> = {
      'content-type': 'application/json',
      'anthropic-version': '2023-06-01',
      // 官方要求浏览器直连时显式声明（Key 由用户自己保管）
      'anthropic-dangerous-direct-browser-access': 'true',
    };
    if (s.authHeader === 'bearer') h.authorization = `Bearer ${s.apiKey.trim()}`;
    else h['x-api-key'] = s.apiKey.trim();
    return h;
  }
  return { 'content-type': 'application/json', authorization: `Bearer ${s.apiKey.trim()}` };
};

export interface StreamOptions {
  settings: AiSettings;
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  signal?: AbortSignal;
  onText?: (delta: string, full: string) => void;
  temperature?: number;
  maxTokens?: number;
  /** 首个字节最长等待（推理模型可能先思考很久） */
  firstByteTimeoutMs?: number;
  /** 两段输出之间最长间隔 */
  idleTimeoutMs?: number;
  /** 一次请求最长总时长（防止模型一直输出停不下来） */
  totalTimeoutMs?: number;
  /** 输出字符上限（OpenAI 兼容接口没发 max_tokens，靠这个兜底） */
  maxChars?: number;
}

export const validateSettings = (s: AiSettings): string | null => {
  if (!s.baseUrl.trim()) return '未填写接口地址';
  if (!/^https?:\/\//i.test(s.baseUrl.trim())) return '接口地址需以 https:// 开头';
  if (!s.model.trim()) return '未填写模型';
  if (!s.apiKey.trim()) return '未填写 API Key';
  return null;
};

const parseErrorBody = (text: string) => {
  try {
    const j = JSON.parse(text);
    return j?.error?.message || j?.message || j?.error || text;
  } catch {
    return text;
  }
};

/** 发送一次请求并流式读取，返回完整文本。 */
const streamOnce = async (o: StreamOptions): Promise<string> => {
  const s = o.settings;
  const controller = new AbortController();
  let timedOut = '';
  let timer: ReturnType<typeof setTimeout> | null = null;
  const arm = (ms: number, why: string) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = why;
      controller.abort();
    }, ms);
  };
  const onAbort = () => controller.abort();
  o.signal?.addEventListener('abort', onAbort);
  arm(o.firstByteTimeoutMs ?? 90_000, '响应超时');
  const totalMs = o.totalTimeoutMs ?? 300_000;
  const total = setTimeout(() => {
    timedOut = `生成超时（${Math.round(totalMs / 60000)} 分钟）`;
    controller.abort();
  }, totalMs);
  const maxChars = o.maxChars ?? Math.max(24_000, (o.maxTokens ?? 8000) * 8);
  let checkedAt = 0;
  /** 输出过长或陷入重复：主动掐断（模型一直在吐字，空闲超时管不到） */
  const guard = (full: string) => {
    let why = '';
    if (full.length > maxChars) why = '已中止（输出过长）';
    else if (full.length - checkedAt >= 1500) {
      checkedAt = full.length;
      if (looksLooping(full)) why = '已中止（输出重复）';
    }
    if (why) {
      controller.abort();
      throw new AiError(why, 0, false);
    }
  };

  const temperature = temperatureFor(s.model, o.temperature ?? 0.6);
  const body =
    s.protocol === 'anthropic'
      ? { model: s.model.trim(), max_tokens: o.maxTokens ?? 8000, stream: true, temperature, system: o.system, messages: o.messages }
      : { model: s.model.trim(), stream: true, temperature, messages: [{ role: 'system', content: o.system }, ...o.messages] };

  let full = '';
  try {
    const res = await fetch(chatEndpoint(s), { method: 'POST', headers: headers(s), body: JSON.stringify(body), signal: controller.signal });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const msg = String(parseErrorBody(text)).slice(0, 240);
      throw new AiError(`HTTP ${res.status}${msg ? `：${msg}` : ''}`, res.status, res.status === 429 || res.status >= 500);
    }
    const ctype = res.headers.get('content-type') || '';
    if (!ctype.includes('event-stream') || !res.body) {
      // 中转站不支持流式时会直接返回整段 JSON
      const text = await res.text();
      let j: unknown = null;
      try {
        j = JSON.parse(text);
      } catch {
        full = text;
      }
      if (j) {
        const jj = j as { choices?: { message?: { content?: string } }[]; content?: { type: string; text?: string }[] };
        full = jj.choices?.[0]?.message?.content || (jj.content || []).filter((c) => c.type === 'text').map((c) => c.text || '').join('') || '';
      }
      o.onText?.(full, full);
      return full;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    arm(o.idleTimeoutMs ?? 45_000, '输出中断（超时）');
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      arm(o.idleTimeoutMs ?? 45_000, '输出中断（超时）');
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        const data = t.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        let evt: Record<string, unknown>;
        try {
          evt = JSON.parse(data);
        } catch {
          continue;
        }
        let delta = '';
        if (s.protocol === 'anthropic') {
          if (evt.type === 'content_block_delta') {
            const d = evt.delta as { type?: string; text?: string };
            if (d?.type === 'text_delta') delta = d.text || '';
          } else if (evt.type === 'error') {
            const e = evt.error as { message?: string; type?: string };
            throw new AiError(e?.message || '接口返回错误', 0, e?.type === 'overloaded_error');
          }
        } else {
          const choice = (evt.choices as { delta?: { content?: string } }[] | undefined)?.[0];
          delta = choice?.delta?.content || '';
          if ((evt as { error?: { message?: string } }).error) throw new AiError((evt as { error: { message?: string } }).error.message || '接口返回错误');
        }
        if (delta) {
          full += delta;
          guard(full);
          o.onText?.(delta, full);
        }
      }
    }
    return full;
  } catch (e) {
    if (o.signal?.aborted) throw new DOMException('已取消', 'AbortError');
    if (timedOut) throw new AiError(timedOut, 0, false);
    if (e instanceof AiError) throw e;
    const msg = String((e as Error)?.message || e);
    if (NETWORK_RE.test(msg) || e instanceof TypeError) throw new AiError(`网络请求失败：${msg}`, 0, true);
    throw new AiError(msg);
  } finally {
    if (timer) clearTimeout(timer);
    clearTimeout(total);
    o.signal?.removeEventListener('abort', onAbort);
  }
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('已取消', 'AbortError'));
    });
  });

/** 带重试的流式请求：只有在还没收到任何内容时才重试（429 退避更久）。 */
export const streamChat = async (o: StreamOptions & { onRetry?: (attempt: number, waitMs: number, reason: string) => void }): Promise<string> => {
  let last: unknown = null;
  for (let attempt = 0; attempt <= 2; attempt++) {
    let received = false;
    try {
      return await streamOnce({
        ...o,
        onText: (d, f) => {
          received = true;
          o.onText?.(d, f);
        },
      });
    } catch (e) {
      last = e;
      if ((e as Error)?.name === 'AbortError' || received || !(e instanceof AiError) || !e.retryable || attempt === 2) break;
      const wait = e.status === 429 ? 4000 * (attempt + 1) : 800 * 2 ** attempt;
      o.onRetry?.(attempt + 1, wait, e.status === 429 ? '被限流（429）' : '网络或服务端异常');
      await sleep(wait, o.signal);
    }
  }
  throw last;
};

/** 把错误翻译成一句能看懂的话。 */
export const explainAiError = (e: unknown): string => {
  if ((e as Error)?.name === 'AbortError') return '已取消';
  if (!(e instanceof AiError)) return `出错：${String((e as Error)?.message || e).slice(0, 200)}`;
  if (e.status === 401 || e.status === 403) return `API Key 无效或无权使用此模型（${e.status}）`;
  if (e.status === 404) {
    // 带上中转站自己的说明（比如 model not found），一眼看出是地址还是模型名的问题
    const detail = e.message.replace(/^HTTP 404[：:]?\s*/, '').trim();
    return `模型或接口地址不存在（404${detail ? `：${detail}` : ''}）`;
  }
  if (e.status === 429) return '请求过于频繁或额度已用完（429）';
  if (e.status >= 500) return `服务端错误（${e.status}）`;
  if (/网络请求失败/.test(e.message)) return '无法连接接口（网络错误或跨域限制）';
  return e.message;
};

/** 模型列表里和 want 最接近的几个（测试连接 404 时给建议用） */
export const closeModels = (want: string, list: string[], n = 4): string[] => {
  const w = want.trim().toLowerCase();
  if (!w) return [];
  const toks = w.split(/[-_/.:\s]+/).filter(Boolean);
  return list
    .map((m) => {
      const x = m.toLowerCase();
      const bare = x.replace(/^models\//, '');
      let score = toks.filter((t) => bare.split(/[-_/.:\s]+/).includes(t)).length;
      if (bare.includes(w) || w.includes(bare)) score += 3;
      return { m, score };
    })
    .filter((x) => x.score > 0 && x.m !== want.trim())
    .sort((a, b) => b.score - a.score || a.m.length - b.m.length)
    .slice(0, n)
    .map((x) => x.m);
};

/** 读取可用模型列表（OpenAI 兼容：GET /models；Anthropic：GET /v1/models）。 */
export const listModels = async (s: AiSettings, signal?: AbortSignal): Promise<string[]> => {
  const base = trimBase(s.baseUrl);
  const url =
    s.protocol === 'anthropic' ? (/\/v1$/i.test(base) ? `${base}/models` : `${base}/v1/models`) : `${base.replace(/\/chat\/completions$/i, '')}/models`;
  const h = headers(s);
  delete h['content-type'];
  const res = await fetch(url, { headers: h, signal });
  if (!res.ok) throw new AiError(`HTTP ${res.status}`, res.status);
  const j = (await res.json()) as { data?: { id: string }[] };
  return (j.data || []).map((m) => m.id).filter(Boolean).sort();
};
