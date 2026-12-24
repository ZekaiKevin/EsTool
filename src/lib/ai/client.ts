// AI 接口客户端：OpenAI 兼容（/chat/completions）与 Anthropic Messages（/v1/messages），均为流式。
// 与旧版的区别：
//   · 只发送各协议的标准请求头，不再伪装成 Claude Code 客户端（x-app: cli、claude-code beta、伪造 device_id）
//   · 不再同时发送 x-api-key 与 Authorization 两份 Key
//   · 用“空闲超时”代替固定 60 秒总超时：只要还在吐字就不会被掐断
import type { AiSettings } from '../db/types';
import { addUsage } from './usage';

export class AiError extends Error {
  /** 输出到一半被长度上限截断 */
  truncated = false;
  /** 接口要求等多久再来（毫秒） */
  retryAfter = 0;
  /** 没见到结束标记就断了：已经收到的正文（可能是完整的，有的中转站不发结束标记） */
  partial?: string;
  constructor(message: string, public status = 0, public retryable = false) {
    super(message);
    this.name = 'AiError';
  }
}

const NETWORK_RE = /failed to fetch|networkerror|load failed|network request failed|ERR_(INTERNET|NETWORK|CONNECTION|NAME|PROXY|TIMED_OUT)|CORS/i;

export const trimBase = (url: string) => url.trim().replace(/\/+$/, '');

// ------------------------------------------------------------------ 各家模型的差别

/** Claude 的版本号：claude-opus-4-7 → 4.7，claude-haiku-5-5 → 5.5；不是 Claude 或认不出返回 0 */
const claudeVersion = (model: string) => {
  const m = /claude-(?:opus|sonnet|haiku|fable|mythos)-(\d+)(?:[-.](\d{1,2})(?!\d))?/i.exec(model);
  return m ? Number(m[1]) + Number(m[2] || 0) / 10 : 0;
};
/**
 * 不发 temperature 的模型：Claude 4.7 起、GPT-5 起和 o 系列发了就报 400，Gemini 3 起要么忽略要么建议不发。
 * 按模型名判断，兼容中转站的各种写法（google/gemini-3-pro、models/gemini-3…）。
 */
export const omitsTemperature = (model: string) => {
  const m = (model || '').toLowerCase();
  if (/claude/.test(m)) return claudeVersion(m) >= 4.7 || /mythos/.test(m);
  const gemini = /gemini[-_ ]?(\d+)/.exec(m);
  if (gemini) return Number(gemini[1]) >= 3;
  return /(?:^|[/:])(?:gpt-(?:[5-9]|\d{2})|o[1-9])/.test(m) && !/-chat/.test(m);
};
/** 不用特意打开就会先思考的 Claude（5 起）：思考也算进输出上限，上限太小会一个字正文都没有 */
const thinksByDefault = (model: string) => claudeVersion(model) >= 5 || /claude-mythos/i.test(model);
const MIN_THINKING_TOKENS = 8000;

const keyOf = (s: AiSettings) => `${chatEndpoint(s)}|${s.model.trim()}`;
/** 被截断过的接口：以后输出上限至少给这么多 */
const capFloor = new Map<string, number>();
const MAX_CAP = 32_000;
/** 接口自己说的输出上限（发多了报 400 时写在说明里） */
const capLimit = new Map<string, number>();
/** 输出上限。Anthropic 协议必须写；OpenAI 协议平时不发，由服务端定，被截断过才发 */
const capFor = (o: StreamOptions) =>
  Math.min(
    Math.max(o.maxTokens ?? 8000, o.settings.protocol !== 'anthropic' || thinksByDefault(o.settings.model) ? MIN_THINKING_TOKENS : 0, capFloor.get(keyOf(o.settings)) || 0),
    capLimit.get(keyOf(o.settings)) ?? Infinity,
  );
/** “max_tokens: 16000 > 8192”“valid range is [1, 8192]”里允许的上限；说的不是这件事返回 0 */
const limitIn = (msg: string, sent: number): number => {
  if (!/max_(?:completion_|output_)?tokens|(?:output|completion) tokens/i.test(msg)) return 0;
  const n = (msg.match(/\d[\d,]*/g) || []).map((x) => Number(x.replace(/,/g, ''))).filter((x) => x >= 256 && x < sent);
  return n.length ? Math.max(...n) : 0;
};
/** 发过结束标记的接口：以后没见到就是断了 */
const endsSeen = new Set<string>();

/** 可有可无的参数。有的接口不认，回 400：去掉再试，成了就记住 */
type Optional = 'temperature' | 'stream_options' | 'max_tokens';
const refused = new Map<string, Set<Optional>>();
const refusedBy = (s: AiSettings) => {
  if (!refused.has(keyOf(s))) refused.set(keyOf(s), new Set());
  return refused.get(keyOf(s))!;
};
const optionalFor = (s: AiSettings, without: Optional[]): Optional[] => {
  const list: Optional[] = omitsTemperature(s.model) ? [] : ['temperature'];
  if (s.protocol !== 'anthropic') list.push('stream_options');
  if (s.protocol !== 'anthropic' && capFloor.has(keyOf(s))) list.push('max_tokens');
  return list.filter((k) => !refusedBy(s).has(k) && !without.includes(k));
};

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
  /** 边收边用（逐题进组、显示回答）：收到过内容就不能从头重来 */
  onText?: (delta: string, full: string) => void;
  /** 只看进度：断了、截断了可以整段重来 */
  onProgress?: (chars: number) => void;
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
  /** 出错马上报，不等不重试（测试连接） */
  once?: boolean;
}

/** 本机和局域网地址 */
const isPrivateHost = (h: string) => /^(localhost|127(\.\d+){3}|\[::1\]|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|[^.]+\.local)$/i.test(h);
/** 外网的 http 地址：Key 会明文传出去，设置页提醒 */
export const isPlainHttp = (url: string) => {
  try {
    const u = new URL(url.trim());
    return u.protocol === 'http:' && !isPrivateHost(u.hostname);
  } catch {
    return false;
  }
};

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

const cancelled = () => new DOMException('已取消', 'AbortError');

/** 正文可能是字符串，也可能是分段的数组 */
const textOf = (content: unknown): string => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((c: { type?: string; text?: string }) => (!c?.type || /^(output_)?text$/.test(c.type) ? c?.text || '' : '')).join('') : '');

/** 欠费、额度用完：等多久都没用 */
const outOfMoney = (msg: string) => /insufficient[_ ](?:quota|balance|credit)|余额不足|欠费/i.test(msg);
const apiError = (e: unknown): AiError => {
  const x = (e && typeof e === 'object' ? e : { message: e }) as { message?: unknown; type?: unknown; code?: unknown };
  const kind = `${x.type ?? ''} ${x.code ?? ''}`;
  const code = Number(x.code) >= 400 && Number(x.code) < 600 ? Number(x.code) : 0;
  const msg = String(x.message || '接口返回错误').slice(0, 240);
  return new AiError(msg, code, !outOfMoney(`${kind} ${msg}`) && (/overload|rate_limit|server_error|unavailable/i.test(kind) || code === 429 || code >= 500));
};

const EMPTY = '接口返回了空内容';
/** 接口说成功、回来的却不是对话结果。中转站常把错误这样包着：{"code":401,"message":"无效的令牌"} */
const notAnswer = (j: unknown): AiError => {
  const x = (j && typeof j === 'object' ? j : {}) as { error?: unknown; message?: unknown; msg?: unknown; code?: unknown };
  const message = x.message ?? x.msg;
  if (x.error) return apiError(x.error);
  return typeof message === 'string' && message ? apiError({ message, code: x.code }) : new AiError('接口返回的不是对话结果（地址可能有误）');
};

/** 结束原因不正常：被截断、被拦下 */
const checkFinish = (reason: unknown) => {
  if (/^(length|max_tokens|model_context_window_exceeded)$/.test(String(reason))) throw Object.assign(new AiError('输出被截断'), { truncated: true });
  if (/^(refusal|content_filter)$/.test(String(reason))) throw new AiError('内容被接口拦下');
};

const waitOf = (res: Response) => {
  const h = res.headers.get('retry-after');
  if (!h) return 0;
  const ms = /^\d+(\.\d+)?$/.test(h.trim()) ? Number(h) * 1000 : Date.parse(h) - Date.now();
  return Number.isFinite(ms) ? Math.min(60_000, Math.max(0, ms)) : 0;
};

/** 发送一次请求并流式读取，返回完整文本。 */
const streamOnce = async (o: StreamOptions, send: Optional[]): Promise<string> => {
  const s = o.settings;
  // 已经取消的不再发：事后才挂的 abort 监听不会触发
  if (o.signal?.aborted) throw cancelled();
  const controller = new AbortController();
  let timedOut = '';
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** 开始吐字（或思考）之前按首字的时限等，之后按两段之间的间隔等 */
  let started = false;
  const arm = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(
      () => {
        timedOut = started ? '输出中断（超时）' : '响应超时';
        controller.abort();
      },
      started ? (o.idleTimeoutMs ?? 45_000) : (o.firstByteTimeoutMs ?? 90_000),
    );
  };
  const onAbort = () => controller.abort();
  o.signal?.addEventListener('abort', onAbort);
  arm();
  const totalMs = o.totalTimeoutMs ?? 300_000;
  const total = setTimeout(() => {
    timedOut = `生成超时（${Math.round(totalMs / 60000)} 分钟）`;
    controller.abort();
  }, totalMs);
  const anthropic = s.protocol === 'anthropic';
  const maxTokens = capFor(o);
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

  const values: Record<Optional, unknown> = { temperature: o.temperature ?? 0.6, stream_options: { include_usage: true }, max_tokens: maxTokens };
  const optional = Object.fromEntries(send.map((k) => [k, values[k]]));
  const body = anthropic
    ? { model: s.model.trim(), max_tokens: maxTokens, stream: true, ...optional, system: o.system, messages: o.messages }
    : { model: s.model.trim(), stream: true, ...optional, messages: [{ role: 'system', content: o.system }, ...o.messages] };

  let full = '';
  let finish: unknown = '';
  const used = { input: 0, output: 0 };
  /** 两种协议的用量字段：取最后一次报的 */
  const meter = (u: unknown) => {
    const x = (u || {}) as Record<string, unknown>;
    const n = (...keys: string[]) => keys.reduce((sum, k) => sum + (Number(x[k]) || 0), 0);
    used.input = Math.max(used.input, n('input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens') || n('prompt_tokens'));
    used.output = Math.max(used.output, n('output_tokens') || n('completion_tokens'));
  };
  try {
    const res = await fetch(chatEndpoint(s), { method: 'POST', headers: headers(s), body: JSON.stringify(body), signal: controller.signal });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const msg = String(parseErrorBody(text)).slice(0, 240);
      const retryable = (res.status === 429 || res.status >= 500) && !outOfMoney(text);
      throw Object.assign(new AiError(`HTTP ${res.status}${msg ? `：${msg}` : ''}`, res.status, retryable), { retryAfter: waitOf(res) });
    }
    const ctype = res.headers.get('content-type') || '';
    if (!ctype.includes('event-stream') || !res.body) {
      // 中转站不支持流式时会直接返回整段 JSON
      const text = await res.text();
      let j: { error?: unknown; usage?: unknown; stop_reason?: unknown; content?: unknown; choices?: { message?: { content?: unknown }; finish_reason?: unknown }[] };
      try {
        j = JSON.parse(text);
      } catch {
        throw new AiError('接口返回的不是对话结果（地址可能有误）');
      }
      if (!j || typeof j !== 'object' || (!j.choices && !j.content)) throw notAnswer(j);
      if (j.error) throw apiError(j.error);
      full = textOf(j.choices?.[0]?.message?.content ?? j.content);
      meter(j.usage);
      if (full) o.onText?.(full, full);
      checkFinish(j.choices?.[0]?.finish_reason ?? j.stop_reason);
      if (!full.trim()) throw new AiError(EMPTY, 0, true);
      return full;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let ended = false;
    /** 不是事件流格式的内容：有的中转站出错时照样标成事件流，正文却是一段 JSON */
    let stray = '';
    const onLine = (line: string) => {
      const t = line.trim();
      if (!t.startsWith('data:')) {
        if (!full && stray.length < 4000) stray += t;
        return;
      }
      const data = t.slice(5).trim();
      if (data === '[DONE]') ended = true;
      if (!data || data === '[DONE]') return;
      let evt: Record<string, unknown> | null;
      try {
        evt = JSON.parse(data);
      } catch {
        return;
      }
      if (!evt || typeof evt !== 'object') return;
      if (evt.error) throw apiError(evt.error);
      let delta = '';
      if (anthropic) {
        const d = (evt.delta || {}) as { type?: string; text?: string; stop_reason?: unknown };
        if (evt.type === 'content_block_delta') {
          started = true;
          if (d.type === 'text_delta') delta = d.text || '';
        } else if (evt.type === 'message_start') meter((evt.message as { usage?: unknown })?.usage);
        else if (evt.type === 'message_delta') {
          finish = d.stop_reason || finish;
          meter(evt.usage);
        } else if (evt.type === 'message_stop') ended = true;
      } else {
        const choice = (evt.choices as { delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown }; finish_reason?: unknown }[] | undefined)?.[0];
        delta = textOf(choice?.delta?.content);
        if (delta || choice?.delta?.reasoning_content || choice?.delta?.reasoning) started = true;
        finish = choice?.finish_reason || finish;
        meter(evt.usage);
      }
      if (!delta) return;
      full += delta;
      guard(full);
      o.onText?.(delta, full);
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      lines.forEach(onLine);
      arm();
    }
    // 最后一行可能没有换行
    onLine(buf + decoder.decode());
    checkFinish(finish);
    if (!full.trim()) {
      let j: unknown = null;
      try {
        j = JSON.parse(stray);
      } catch {
        /* 不是 JSON */
      }
      throw j ? notAnswer(j) : new AiError(EMPTY, 0, true);
    }
    if (ended || finish) endsSeen.add(keyOf(s));
    else if (endsSeen.has(keyOf(s))) throw Object.assign(new AiError('输出中断', 0, true), { partial: full });
    return full;
  } catch (e) {
    if (o.signal?.aborted) throw cancelled();
    if (timedOut) throw new AiError(timedOut, 0, false);
    if (e instanceof AiError) throw e;
    const msg = String((e as Error)?.message || e);
    if (NETWORK_RE.test(msg) || e instanceof TypeError) throw new AiError(`网络请求失败：${msg}`, 0, true);
    throw new AiError(msg);
  } finally {
    if (timer) clearTimeout(timer);
    clearTimeout(total);
    o.signal?.removeEventListener('abort', onAbort);
    if (used.input || used.output) addUsage(used.input, used.output);
  }
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(cancelled());
    const t = setTimeout(done, ms);
    function done() {
      signal?.removeEventListener('abort', stop);
      resolve();
    }
    function stop() {
      clearTimeout(t);
      reject(cancelled());
    }
    signal?.addEventListener('abort', stop, { once: true });
  });

/** 被限流的接口 → 到什么时候才能再发。同时在跑的几个请求一起等，不各自去撞 */
const pausedUntil = new Map<string, number>();

/** 带重试的流式请求：只有在还没收到任何内容时才重试（限流最多 5 次，其余最多 3 次）。 */
export const streamChat = async (o: StreamOptions & { onRetry?: (attempt: number, waitMs: number, reason: string) => void }): Promise<string> => {
  const s = o.settings;
  const host = chatEndpoint(s);
  let without: Optional[] = [];
  let cut = false;
  /** 为“空内容”“没见到结束标记”已经重来过一次 */
  let again = false;
  for (let attempt = 0; ; ) {
    let received = false;
    const pause = (pausedUntil.get(host) || 0) - Date.now();
    if (pause > 0) await sleep(pause + Math.random() * 500, o.signal);
    const send = optionalFor(s, without);
    try {
      const text = await streamOnce(
        {
          ...o,
          onText: (d, f) => {
            received = !!o.onText;
            o.onText?.(d, f);
            o.onProgress?.(f.length);
          },
        },
        send,
      );
      without.forEach((k) => refusedBy(s).add(k));
      return text;
    } catch (e) {
      if (!(e instanceof AiError)) throw e;
      if (e.status === 400 || e.status === 422) {
        const sent = s.protocol === 'anthropic' || send.includes('max_tokens') ? capFor(o) : 0;
        const limit = sent && limitIn(e.message, sent);
        if (limit) {
          capLimit.set(keyOf(s), limit);
          continue;
        }
        // 说明里点了名就去掉那一个，没点名就都去掉
        const named = send.filter((k) => e.message.toLowerCase().includes(k));
        const drop = named.length ? named : send;
        if (!drop.length) throw e;
        without = [...without, ...drop];
        continue;
      }
      if (e.truncated) {
        const sent = capFor(o);
        capFloor.set(keyOf(s), Math.min(MAX_CAP, 2 * sent));
        // 审题、批改这种整段读的：上限翻倍再来一次。已经顶到接口允许的上限就不用了
        if (cut || o.onText || capFor(o) <= sent) throw e;
        cut = true;
        continue;
      }
      if (o.once) throw e;
      if (e.partial !== undefined || e.message === EMPTY) {
        if (received) throw e;
        if (again && e.partial !== undefined) return e.partial;
        if (again) throw e;
        again = true;
        continue;
      }
      const limited = e.status === 429;
      if (received || !e.retryable || attempt >= (limited ? 4 : 2)) throw e;
      attempt++;
      const wait = Math.max(e.retryAfter, limited ? 4000 * attempt : 800 * 2 ** (attempt - 1));
      if (limited) pausedUntil.set(host, Math.max(pausedUntil.get(host) || 0, Date.now() + wait));
      o.onRetry?.(attempt, wait, limited ? '被限流（429）' : '网络或服务端异常');
      // 错开一点，免得几个请求又同时撞上去
      await sleep(wait + (limited ? Math.random() * 1000 : 0), o.signal);
    }
  }
};

/** Key、模型名、参数不对：再试也没用 */
export const isConfigError = (e: unknown) => e instanceof AiError && [400, 401, 402, 403, 404].includes(e.status);
/** 调用方不用自己再试：配置不对，或者 streamChat 已经重试过 */
export const isFinalError = (e: unknown) => isConfigError(e) || (e instanceof AiError && (e.retryable || e.truncated));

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
