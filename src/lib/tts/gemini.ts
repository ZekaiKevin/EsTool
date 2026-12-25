// Gemini TTS。三种接口格式（中转站常见的都支持，“自动”时按顺序试，试通了记住）：
//   gemini        Google 原生 generateContent，音频 base64 在 candidates[0].content.parts[].inlineData；支持双人一次合成
//   openai-chat   OpenAI 兼容 /v1/chat/completions + modalities: audio，音频 base64 在 choices[0].message.audio.data
//   openai-speech OpenAI 兼容 /v1/audio/speech，直接返回音频（或 JSON 里的 base64）
// 后两种不支持双人：按说话人逐句合成，句间加短停顿拼成一段 WAV。
// Fish Audio（api.fish.audio）：走它的 OpenAI 兼容层 /compat/v1/audio/speech；声线只认 Fish 的 voice ID，
// 所以 Gemini 预置声线按性别换成设置里填的 ID（没填用 default）。返回的是流式 WAV，文件头里的长度可能是占位值。
// 文档：https://ai.google.dev/gemini-api/docs/generate-content/speech-generation
//  - 单人：speechConfig.voiceConfig.voice
//  - 双人：speechConfig.multiSpeakerVoiceConfig.speakerVoiceConfigs，每段 parts[].speech_metadata.speaker
//  - 一次最多 2 个说话人，且只能用预置声线
//  - 非流式默认返回带 RIFF 头的 WAV（24 kHz / 16 位 / 单声道）；万一是裸 PCM 就自己补文件头
import type { TtsSettings } from '../db/types';

export const DEFAULT_TTS_BASE = 'https://generativelanguage.googleapis.com';
export const TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
/** 预置声线（官方 30 个里挑的、男女各几个；性别是社区标注，官方没写） */
export const VOICES = { male: ['Puck', 'Charon', 'Orus', 'Fenrir', 'Iapetus', 'Algenib'], female: ['Kore', 'Leda', 'Aoede', 'Despina', 'Erinome', 'Sulafat'] };

export interface TtsTurn {
  text: string;
  /** 双人时必填，对应 voices 里的键 */
  speaker?: string;
  /** 语速、语气（不要写年龄、性别、口音——官方说会导致音色漂移） */
  style?: string;
}
export interface TtsRequest {
  turns: TtsTurn[];
  /** 单人：声线名；双人：{ 说话人: 声线名 } */
  voice: string | Record<string, string>;
}
export type TtsFormat = 'gemini' | 'openai-chat' | 'openai-speech';
export const FORMAT_LABEL: Record<TtsFormat, string> = { gemini: 'Gemini 原生', 'openai-chat': 'OpenAI 兼容', 'openai-speech': 'OpenAI 语音接口' };

export interface TtsAudio {
  wav: Uint8Array;
  seconds: number;
  sampleRate: number;
  /** 这次用的接口格式 */
  format?: TtsFormat;
}

export class TtsError extends Error {
  constructor(
    message: string,
    public status = 0,
    public retryable = false,
  ) {
    super(message);
    this.name = 'TtsError';
  }
}

/** 地址里带完整接口路径（…/chat/completions、…/audio/speech、…:generateContent）时去掉，只留到根 */
const ENDPOINT_TAIL = /\/(chat\/completions|audio\/speech|messages|(?:(?:v1beta|v1)\/)?models\/[^/]+:generateContent)$/i;
const baseOf = (s: Pick<TtsSettings, 'baseUrl'>) => (s.baseUrl.trim() || DEFAULT_TTS_BASE).replace(/\/+$/, '').replace(ENDPOINT_TAIL, '');
/** 填的地址本身指明了接口格式：自动识别时先试它 */
const formatHint = (s: Pick<TtsSettings, 'baseUrl'>): TtsFormat | null => {
  const u = s.baseUrl.trim().replace(/\/+$/, '');
  return /\/audio\/speech$/i.test(u) ? 'openai-speech' : /:generateContent$/i.test(u) ? 'gemini' : null;
};
const isGoogle = (base: string) => /googleapis\.com/i.test(base);
export const isFish = (base: string) => /(^|\/\/|\.)fish\.audio(\/|:|$)/i.test(base);
export const FISH_MODEL = 'fish-audio/s2.1-pro';

export const ttsEndpoint = (s: Pick<TtsSettings, 'baseUrl' | 'model'>, fmt: TtsFormat = 'gemini') => {
  const base = baseOf(s);
  if (fmt === 'gemini') return `${base.replace(/\/(v1beta|v1)$/, '')}/v1beta/models/${encodeURIComponent(s.model.trim() || TTS_MODELS[0])}:generateContent`;
  const b = isFish(base) && !/\/compat(\/|$)/.test(base) ? `${base.replace(/\/v1$/, '')}/compat` : base;
  const v1 = /\/v1$/.test(b) ? b : `${b.replace(/\/v1beta$/, '')}/v1`;
  return `${v1}/${fmt === 'openai-chat' ? 'chat/completions' : 'audio/speech'}`;
};

/** “用出题的中转站”时，地址和 Key 取 AI 接口的 */
export const effectiveTts = (tts: TtsSettings, ai: { baseUrl: string; apiKey: string }): TtsSettings => ((tts.via ?? 'ai') === 'ai' ? { ...tts, baseUrl: ai.baseUrl, apiKey: ai.apiKey } : tts);

/** variant 'alt'：单人声线改用 prebuiltVoiceConfig.voiceName 的老写法（接口不认新写法时重试用） */
export const buildTtsBody = (req: TtsRequest, variant: 'doc' | 'alt' = 'doc') => {
  const multi = typeof req.voice !== 'string';
  if (multi) {
    const speakers = Object.keys(req.voice as Record<string, string>);
    if (speakers.length > 2) throw new TtsError('一次最多两个说话人');
    for (const t of req.turns) if (!t.speaker || !speakers.includes(t.speaker)) throw new TtsError(`第 ${req.turns.indexOf(t) + 1} 段没有对应的说话人`);
  }
  const parts = req.turns
    .filter((t) => t.text.trim())
    .map((t) => {
      const meta: Record<string, string> = {};
      if (multi && t.speaker) meta.speaker = t.speaker;
      if (t.style) meta.style = t.style;
      return Object.keys(meta).length ? { text: t.text.trim(), speech_metadata: meta } : { text: t.text.trim() };
    });
  if (!parts.length) throw new TtsError('没有要朗读的文字');
  const speechConfig = multi
    ? {
        multiSpeakerVoiceConfig: {
          speakerVoiceConfigs: Object.entries(req.voice as Record<string, string>).map(([speaker, voiceName]) => ({ speaker, voiceConfig: { prebuiltVoiceConfig: { voiceName } } })),
        },
      }
    : { voiceConfig: variant === 'doc' ? { voice: req.voice as string } : { prebuiltVoiceConfig: { voiceName: req.voice as string } } };
  return { contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['AUDIO'], speechConfig } };
};

// ------------------------------------------------------------------ 音频

const b64ToBytes = (b64: string): Uint8Array => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

const isRiff = (b: Uint8Array) => b.length > 44 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46;

/** 裸 PCM（16 位单声道小端）补一个 44 字节 WAV 头 */
export const pcmToWav = (pcm: Uint8Array, sampleRate = 24000): Uint8Array => {
  const out = new Uint8Array(44 + pcm.length);
  const v = new DataView(out.buffer);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + pcm.length, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
};

/** WAV 时长：按 fmt 块里的字节率算 */
export const wavInfo = (wav: Uint8Array): { seconds: number; sampleRate: number } => {
  const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  let sampleRate = 24000;
  let byteRate = 48000;
  let dataLen = Math.max(0, wav.length - 44);
  let o = 12;
  while (o + 8 <= wav.length) {
    const id = String.fromCharCode(wav[o], wav[o + 1], wav[o + 2], wav[o + 3]);
    const size = v.getUint32(o + 4, true);
    if (id === 'fmt ') {
      sampleRate = v.getUint32(o + 12, true);
      byteRate = v.getUint32(o + 16, true) || sampleRate * 2;
    } else if (id === 'data') {
      // 流式 WAV 的长度常是占位值（0 或 0xFFFFFFFF）：按实际字节算
      dataLen = size && size <= wav.length - o - 8 ? size : wav.length - o - 8;
      break;
    }
    o += 8 + size + (size % 2);
  }
  return { seconds: dataLen / byteRate, sampleRate };
};

export const decodeTtsResponse = (json: unknown): TtsAudio => {
  const cand = (json as { candidates?: { content?: { parts?: { inlineData?: { data?: string; mimeType?: string }; text?: string }[] }; finishReason?: string }[] })?.candidates?.[0];
  const parts = cand?.content?.parts || [];
  const audio = parts.find((p) => p.inlineData?.data)?.inlineData;
  if (!audio?.data) {
    const text = parts.map((p) => p.text || '').join('').trim();
    // 官方说明里提到的偶发情况：模型回了文字而不是音频
    if (text) throw new TtsError('模型返回了文字而非语音', 0, true);
    const reason = cand?.finishReason;
    throw new TtsError(reason && reason !== 'STOP' ? `未返回语音（${reason}）` : '未返回语音', 0, reason !== 'SAFETY');
  }
  let bytes = b64ToBytes(audio.data);
  if (!isRiff(bytes)) {
    const rate = Number(/rate=(\d+)/i.exec(audio.mimeType || '')?.[1]) || 24000;
    bytes = pcmToWav(bytes, rate);
  }
  const info = wavInfo(bytes);
  return { wav: bytes, ...info };
};

// ------------------------------------------------------------------ 请求

const explainStatus = (status: number, msg: string): TtsError => {
  const m = msg.slice(0, 200);
  if (status === 400 && /api key/i.test(m)) return new TtsError('API Key 无效', status);
  if (status === 400) return new TtsError(`请求被拒绝：${m}`, status);
  if (status === 401 || status === 403) return new TtsError(`Key 没有权限（${status}）${m ? `：${m}` : ''}`, status);
  if (status === 404) return new TtsError('模型不存在（404）', status);
  if (status === 429) return new TtsError('请求过于频繁或额度已用完（429）', status, true);
  if (status >= 500) return new TtsError(`服务端错误（${status}）`, status, true);
  return new TtsError(`HTTP ${status}${m ? `：${m}` : ''}`, status);
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('已取消', 'AbortError'));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('已取消', 'AbortError'));
    });
  });

export interface SynthOptions {
  signal?: AbortSignal;
  /** 单次请求最长等待 */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  onRetry?: (attempt: number, why: string) => void;
  /** 自动识别出接口格式时回调（调用方记下来，下次直接用） */
  onFormat?: (f: TtsFormat) => void;
}

const RIFF = (b: Uint8Array) => isRiff(b);
const isJsonBytes = (b: Uint8Array) => {
  for (const c of b.subarray(0, 8)) if (c !== 0x20 && c !== 0x0a && c !== 0x0d && c !== 0x09) return c === 0x7b || c === 0x5b;
  return false;
};

/** 不是 WAV 的字节：当成 24 kHz 16 位单声道 PCM 补头 */
const bytesToAudio = (bytes: Uint8Array, rate = 24000): TtsAudio => {
  let wav = RIFF(bytes) ? bytes : pcmToWav(bytes, rate);
  // 文件头里的长度是占位值：16 位单声道就重写文件头，播放器才知道时长
  if (RIFF(bytes)) {
    try {
      const p = pcmOf(bytes);
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (v.getUint32(4, true) !== bytes.length - 8 || p.pcm.byteOffset + p.pcm.length !== bytes.byteOffset + bytes.length) wav = pcmToWav(p.pcm, p.rate);
    } catch {
      /* 不是 16 位单声道：原样用 */
    }
  }
  return { wav, ...wavInfo(wav) };
};

/** 压缩音频的文件头。裸 PCM 也可能以 FF FF 开头，MP3 要连帧头的层、码率一起看 */
const compressedKind = (b: Uint8Array): string => {
  if (b.length < 12) return '';
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (ascii(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2 && b[2] >> 4 > 0 && b[2] >> 4 < 15)) return 'MP3';
  if (ascii(0, 4) === 'OggS') return 'Ogg';
  if (ascii(0, 4) === 'fLaC') return 'FLAC';
  return ascii(4, 8) === 'ftyp' ? 'M4A' : '';
};

/** 要的是 WAV，有的接口照样给 MP3：在浏览器里解成 WAV，不能当裸 PCM 存（放出来是噪音） */
const toAudio = async (bytes: Uint8Array, rate?: number): Promise<TtsAudio> => {
  const kind = compressedKind(bytes);
  if (!kind) return bytesToAudio(bytes, rate);
  if (typeof OfflineAudioContext === 'undefined') throw new TtsError(`接口返回的是 ${kind}，此浏览器无法转换`);
  try {
    const buf = await new OfflineAudioContext(1, 1, 24000).decodeAudioData(bytes.slice().buffer);
    const pcm = Int16Array.from(buf.getChannelData(0), (x) => Math.max(-1, Math.min(1, x)) * 0x7fff);
    return bytesToAudio(pcmToWav(new Uint8Array(pcm.buffer), buf.sampleRate));
  } catch {
    throw new TtsError(`接口返回的 ${kind} 无法解码`);
  }
};

/** OpenAI 兼容接口的回复里找音频 base64（各家中转站放的位置不一样） */
const openAiBytes = (json: unknown): { bytes: Uint8Array; rate: number } => {
  const j = json as Record<string, any>;
  const msg = j?.choices?.[0]?.message;
  const parts: any[] = Array.isArray(msg?.content) ? msg.content : [];
  const b64: unknown =
    msg?.audio?.data ||
    parts.map((p) => p?.audio?.data || p?.input_audio?.data || p?.output_audio?.data || (p?.type === 'audio' ? p?.data : undefined)).find(Boolean) ||
    j?.audio?.data ||
    (typeof j?.audio === 'string' ? j.audio : undefined) ||
    j?.data?.[0]?.b64_json ||
    (typeof j?.data === 'string' ? j.data : undefined) ||
    j?.b64_json;
  if (typeof b64 !== 'string' || !b64) {
    const text = typeof msg?.content === 'string' ? msg.content.trim() : '';
    if (text) throw new TtsError('模型返回了文字而非语音', 0, true);
    throw new TtsError(j?.error?.message ? `未返回语音（${String(j.error.message).slice(0, 120)}）` : '未返回语音');
  }
  const rate = Number(/rate=(\d+)/i.exec(String(msg?.audio?.format || j?.mime_type || ''))?.[1]) || 24000;
  return { bytes: b64ToBytes(b64.replace(/^data:[^,]+,/, '')), rate };
};
export const decodeOpenAiAudio = async (json: unknown): Promise<TtsAudio> => {
  if (Array.isArray((json as { candidates?: unknown })?.candidates)) return decodeTtsResponse(json);
  const { bytes, rate } = openAiBytes(json);
  return toAudio(bytes, rate);
};

const post = async (s: TtsSettings, fmt: TtsFormat, body: unknown, o: SynthOptions): Promise<TtsAudio> => {
  if (o.signal?.aborted) throw new DOMException('已取消', 'AbortError');
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  o.signal?.addEventListener('abort', onAbort);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, o.timeoutMs ?? 120_000);
  const key = s.apiKey.trim();
  // Google 官方不认 Bearer（会当成 OAuth 令牌报错）；中转站两种头都给
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (fmt === 'gemini') headers['x-goog-api-key'] = key;
  if (fmt !== 'gemini' || !isGoogle(baseOf(s))) headers.authorization = `Bearer ${key}`;
  try {
    const res = await (o.fetchImpl || fetch)(ttsEndpoint(s, fmt), { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal });
    const buf = new Uint8Array(await res.arrayBuffer());
    const ct = res.headers?.get?.('content-type') || '';
    const asText = () => new TextDecoder().decode(buf);
    if (!res.ok) {
      let msg = asText();
      try {
        msg = JSON.parse(msg)?.error?.message || msg;
      } catch {
        /* 不是 JSON */
      }
      throw explainStatus(res.status, String(msg));
    }
    if (fmt === 'openai-speech' && !/json/i.test(ct) && !isJsonBytes(buf)) {
      if (!buf.length) throw new TtsError('未返回语音');
      return await toAudio(buf);
    }
    let json: unknown;
    try {
      json = JSON.parse(asText());
    } catch {
      throw new TtsError('接口返回的不是 JSON', 0, true);
    }
    return fmt === 'gemini' ? decodeTtsResponse(json) : await decodeOpenAiAudio(json);
  } catch (e) {
    if (o.signal?.aborted) throw new DOMException('已取消', 'AbortError');
    if (timedOut) throw new TtsError('合成超时', 0, true);
    if (e instanceof TtsError) throw e;
    throw new TtsError(`网络请求失败：${(e as Error)?.message || e}`, 0, true);
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', onAbort);
  }
};

/** 可重试的错误最多再试 2 次；fast = 自动识别中，网络错误不重试（多半是这条路不通，直接换格式） */
const withRetry = async (fn: () => Promise<TtsAudio>, o: SynthOptions, fast: boolean, onFail?: (e: TtsError) => boolean): Promise<TtsAudio> => {
  let last: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if ((e as Error)?.name === 'AbortError') throw e;
      const err = e as TtsError;
      if (onFail?.(err)) continue;
      if (!err.retryable || attempt === 2 || (fast && err.status === 0 && /网络请求失败|不是 JSON/.test(err.message))) throw e;
      const wait = err.status === 429 ? 6000 * (attempt + 1) : 1500 * (attempt + 1);
      o.onRetry?.(attempt + 1, err.message);
      await sleep(wait, o.signal);
    }
  }
  throw last;
};

const splitIds = (v?: string) => (v || '').split(/[,，;；\s]+/).map((x) => x.trim()).filter(Boolean);

/** Gemini 预置声线 → 设置里填的声线 ID（同性别按序号取）；没填：Fish 用 default，其他接口原样 */
export const mapVoice = (s: Pick<TtsSettings, 'baseUrl' | 'voiceIds'>, name: string, avoid: Set<string> = new Set()): string => {
  const mi = VOICES.male.indexOf(name);
  const fi = VOICES.female.indexOf(name);
  const list = mi >= 0 ? splitIds(s.voiceIds?.m) : fi >= 0 ? splitIds(s.voiceIds?.f) : [];
  if (!list.length) return isFish(baseOf(s)) ? 'default' : name;
  const start = Math.max(mi, fi);
  // 同一段对话里两个同性别的人尽量用不同的 ID
  for (let k = 0; k < list.length; k++) {
    const v = list[(start + k) % list.length];
    if (!avoid.has(v)) return v;
  }
  return list[start % list.length];
};

/** OpenAI 兼容格式的单人一段：Gemini 模型把语气写成自然语言前缀（官方推荐的 “Say …: 文本” 写法） */
const openAiBody = (s: TtsSettings, fmt: TtsFormat, turn: TtsTurn, voice: string) => {
  const fish = isFish(baseOf(s));
  const raw = s.model.trim();
  const model = fish ? (!raw || /gemini/i.test(raw) ? FISH_MODEL : raw) : raw || TTS_MODELS[0];
  const text = turn.style && /gemini/i.test(model) ? `Say the following (${turn.style}): ${turn.text.trim()}` : turn.text.trim();
  return fmt === 'openai-chat'
    ? { model, modalities: ['text', 'audio'], audio: { voice, format: 'wav' }, messages: [{ role: 'user', content: text }], stream: false }
    : { model, input: text, voice, response_format: 'wav' };
};

/** 解析 WAV：16 位单声道才拼接 */
const pcmOf = (wav: Uint8Array): { pcm: Uint8Array; rate: number } => {
  const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  let o = 12;
  let rate = 24000;
  let ok = true;
  while (o + 8 <= wav.length) {
    const id = String.fromCharCode(wav[o], wav[o + 1], wav[o + 2], wav[o + 3]);
    const size = v.getUint32(o + 4, true);
    if (id === 'fmt ') {
      rate = v.getUint32(o + 12, true);
      ok = v.getUint16(o + 10, true) === 1 && v.getUint16(o + 22, true) === 16;
    } else if (id === 'data') {
      if (!ok) throw new TtsError('无法拼接音频（需 16 位单声道）');
      const len = size && size <= wav.length - o - 8 ? size : wav.length - o - 8;
      return { pcm: wav.subarray(o + 8, o + 8 + len), rate };
    }
    o += 8 + size + (size % 2);
  }
  throw new TtsError('无法拼接音频（格式错误）');
};

/** 几段 WAV 拼成一段，中间插停顿 */
export const joinWavs = (wavs: Uint8Array[], pauseSec = 0.45): TtsAudio => {
  const parts = wavs.map(pcmOf);
  const rate = parts[0].rate;
  if (parts.some((p) => p.rate !== rate)) throw new TtsError('无法拼接音频（采样率不一致）');
  const gap = Math.round(rate * pauseSec) * 2;
  const total = parts.reduce((n, p) => n + p.pcm.length, 0) + gap * (parts.length - 1);
  const pcm = new Uint8Array(total);
  let at = 0;
  parts.forEach((p, i) => {
    pcm.set(p.pcm, at);
    at += p.pcm.length + (i < parts.length - 1 ? gap : 0);
  });
  return bytesToAudio(pcmToWav(pcm, rate), rate);
};

const synthFormat = async (s: TtsSettings, fmt: TtsFormat, req: TtsRequest, o: SynthOptions, fast: boolean): Promise<TtsAudio> => {
  if (fmt === 'gemini') {
    let variant: 'doc' | 'alt' = 'doc';
    // 单人声线新写法被拒（400）时换老写法再试一次
    return withRetry(() => post(s, fmt, buildTtsBody(req, variant), o), o, fast, (err) => {
      if (variant === 'doc' && typeof req.voice === 'string' && err.status === 400 && /voice|unknown name|invalid json/i.test(err.message)) {
        variant = 'alt';
        return true;
      }
      return false;
    });
  }
  const turns = req.turns.filter((t) => t.text.trim());
  if (!turns.length) throw new TtsError('没有要朗读的文字');
  if (typeof req.voice === 'string') {
    const voice = mapVoice(s, req.voice);
    // 单人多段：合成一段（段间用换行），减少请求数
    const joined: TtsTurn = { text: turns.map((t) => t.text.trim()).join('\n'), style: turns[0].style };
    return withRetry(() => post(s, fmt, openAiBody(s, fmt, joined, voice), o), o, fast);
  }
  const voices: Record<string, string> = {};
  const used = new Set<string>();
  for (const [spk, name] of Object.entries(req.voice)) {
    voices[spk] = mapVoice(s, name, used);
    used.add(voices[spk]);
  }
  for (const t of turns) if (!t.speaker || !voices[t.speaker]) throw new TtsError(`第 ${turns.indexOf(t) + 1} 段没有对应的说话人`);
  // 双人：逐句合成（最多 3 句并发），再按顺序拼接
  const out: TtsAudio[] = new Array(turns.length);
  for (let i = 0; i < turns.length; i += 3) {
    const batch = turns.slice(i, i + 3);
    const got = await Promise.all(batch.map((t) => withRetry(() => post(s, fmt, openAiBody(s, fmt, t, voices[t.speaker!]), o), o, fast && i === 0)));
    got.forEach((a, k) => (out[i + k] = a));
  }
  return joinWavs(out.map((a) => a.wav));
};

/** 合成一段语音。format 为 auto（或没设）时按 已识别的 → Gemini 原生 → OpenAI chat → OpenAI speech 依次试。 */
export const synthesize = async (s: TtsSettings, req: TtsRequest, o: SynthOptions = {}): Promise<TtsAudio> => {
  if (!s.apiKey.trim()) throw new TtsError(s.via === 'own' ? '未填写语音接口的 Key' : '未配置 AI 接口');
  const pinned = s.format && s.format !== 'auto' ? s.format : null;
  const order: TtsFormat[] = pinned ? [pinned] : isGoogle(baseOf(s)) ? ['gemini'] : isFish(baseOf(s)) ? ['openai-speech'] : [...new Set([formatHint(s) || s.detected || 'gemini', 'gemini', 'openai-chat', 'openai-speech'] as TtsFormat[])];
  const errs: string[] = [];
  for (const f of order) {
    try {
      const a = await synthFormat(s, f, req, o, order.length > 1 && f !== s.detected);
      // 0.1 秒都不到：回了个空文件
      if (a.seconds < 0.1) throw new TtsError('返回的语音是空的', 0, true);
      if (!pinned && order.length > 1) o.onFormat?.(f);
      return { ...a, format: f };
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e;
      const err = e as TtsError;
      // Key 不对、额度用完：换格式也没用
      if (order.length === 1 || [401, 403, 429].includes(err.status)) throw e;
      errs.push(`${FORMAT_LABEL[f]}：${err.message}`);
    }
  }
  throw new TtsError(`三种接口格式都没成功。${errs.join('；')}`);
};

/** 把合成结果包成可播放的 URL（用完记得 URL.revokeObjectURL） */
export const audioUrl = (a: TtsAudio) => URL.createObjectURL(new Blob([a.wav as BlobPart], { type: 'audio/wav' }));
