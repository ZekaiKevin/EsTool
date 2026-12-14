// WAV → Ogg Opus（浏览器 WebCodecs 的 AudioEncoder，Chrome / Edge 都有）。不支持或出错时返回 null，调用方退回存 WAV。
import { muxOggOpus, type OpusPacket } from './ogg';

/** 16 位 PCM WAV → 采样（只取第一个声道） */
export const wavSamples = (wav: Uint8Array): { samples: Int16Array; rate: number } | null => {
  if (wav.length < 44 || String.fromCharCode(...wav.subarray(0, 4)) !== 'RIFF') return null;
  const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  let o = 12;
  let rate = 24000;
  let channels = 1;
  let bits = 16;
  while (o + 8 <= wav.length) {
    const id = String.fromCharCode(...wav.subarray(o, o + 4));
    const size = v.getUint32(o + 4, true);
    if (id === 'fmt ') {
      channels = v.getUint16(o + 10, true);
      rate = v.getUint32(o + 12, true);
      bits = v.getUint16(o + 22, true);
    } else if (id === 'data') {
      if (bits !== 16) return null;
      const len = Math.floor(Math.min(size, wav.length - o - 8) / 2 / channels);
      const samples = new Int16Array(len);
      for (let i = 0; i < len; i++) samples[i] = v.getInt16(o + 8 + i * 2 * channels, true);
      return { samples, rate };
    }
    o += 8 + size + (size % 2);
  }
  return null;
};

const BITRATE = 32_000;

/** 这个浏览器的 <audio> 能不能放 Ogg Opus */
export const canPlayOgg = () => {
  try {
    return typeof Audio !== 'undefined' && new Audio().canPlayType('audio/ogg; codecs=opus') !== '';
  } catch {
    return false;
  }
};

export const encodeOggOpus = async (wav: Uint8Array): Promise<Uint8Array | null> => {
  const pcm = wavSamples(wav);
  if (!pcm || !pcm.samples.length || typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null;
  // 能编码不等于能播放（如部分 Safari）：放不了就存 WAV
  if (!canPlayOgg()) return null;
  const { samples, rate } = pcm;
  const config: AudioEncoderConfig = { codec: 'opus', sampleRate: rate, numberOfChannels: 1, bitrate: BITRATE };
  const support = await AudioEncoder.isConfigSupported(config).catch(() => null);
  if (!support?.supported) return null;

  const packets: OpusPacket[] = [];
  let head: Uint8Array | undefined;
  let failed = false;
  const enc = new AudioEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push({ data, samples48: Math.round(((chunk.duration ?? 20_000) * 48_000) / 1e6) });
      const desc = meta?.decoderConfig?.description;
      if (desc && !head) head = ArrayBuffer.isView(desc) ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength) : new Uint8Array(desc as ArrayBuffer);
    },
    error: () => {
      failed = true;
    },
  });
  try {
    enc.configure(config);
    const f32 = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) f32[i] = samples[i] / 32768;
    for (let off = 0; off < f32.length; off += rate) {
      const n = Math.min(rate, f32.length - off);
      const data = new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfFrames: n, numberOfChannels: 1, timestamp: Math.round((off * 1e6) / rate), data: f32.slice(off, off + n) });
      enc.encode(data);
      data.close();
    }
    await enc.flush();
  } catch {
    failed = true;
  } finally {
    try {
      enc.close();
    } catch {
      /* 已关闭 */
    }
  }
  if (failed || !packets.length) return null;
  // 编码器给的 OpusHead 里有准确的 pre-skip；没给就按 libopus 的默认前瞻（6.5 ms）
  const validHead = head && head.length >= 19 && String.fromCharCode(...head.subarray(0, 8)) === 'OpusHead' ? head : undefined;
  const preSkip = validHead ? new DataView(validHead.buffer, validHead.byteOffset).getUint16(10, true) : 312;
  return muxOggOpus(packets, { channels: 1, preSkip, inputRate: rate, totalSamples48: Math.round((samples.length * 48_000) / rate), head: validHead });
};
