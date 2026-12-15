// WAV → Ogg Opus（浏览器 WebCodecs 的 AudioEncoder，Chrome / Edge 都有）。不支持或出错时返回 null，调用方退回存 WAV。
import { demuxOgg, muxOggOpus, type OpusPacket } from './ogg';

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

let oggOk: boolean | undefined;
/** 这个浏览器的 <audio> 能不能放 Ogg Opus（有的浏览器能编码却放不了，比如部分 Safari） */
export const canPlayOgg = () => {
  if (oggOk === undefined) {
    try {
      oggOk = typeof Audio !== 'undefined' && !!new Audio().canPlayType('audio/ogg; codecs="opus"');
    } catch {
      oggOk = false;
    }
  }
  return oggOk;
};

export const encodeOggOpus = async (wav: Uint8Array): Promise<Uint8Array | null> => {
  // 放不了的格式不存：留着 WAV
  if (!canPlayOgg()) return null;
  const pcm = wavSamples(wav);
  if (!pcm || !pcm.samples.length || typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null;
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


/** Ogg Opus → 48 kHz 16 位单声道 WAV（浏览器放不了 Ogg 时现解）；解不了返回 null */
export const oggToWav = async (ogg: Uint8Array): Promise<Uint8Array | null> => {
  if (typeof AudioDecoder === 'undefined' || typeof EncodedAudioChunk === 'undefined') return null;
  const { packets, lastGranule } = demuxOgg(ogg);
  const head = packets[0];
  if (!head || head.length < 19 || String.fromCharCode(...head.subarray(0, 8)) !== 'OpusHead') return null;
  const channels = head[9] || 1;
  const preSkip = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint16(10, true);
  const config: AudioDecoderConfig = { codec: 'opus', sampleRate: 48000, numberOfChannels: channels, description: head };
  const support = await AudioDecoder.isConfigSupported(config).catch(() => null);
  if (!support?.supported) return null;
  const parts: Float32Array[] = [];
  let failed = false;
  const dec = new AudioDecoder({
    output: (ad) => {
      try {
        const f = new Float32Array(ad.numberOfFrames);
        ad.copyTo(f, { planeIndex: 0, format: 'f32-planar' });
        parts.push(f);
      } catch {
        failed = true;
      } finally {
        ad.close();
      }
    },
    error: () => {
      failed = true;
    },
  });
  try {
    dec.configure(config);
    let ts = 0;
    for (const p of packets.slice(2)) {
      dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: ts, data: p }));
      ts += 20_000;
    }
    await dec.flush();
  } catch {
    failed = true;
  } finally {
    try {
      dec.close();
    } catch {
      /* 已关闭 */
    }
  }
  if (failed || !parts.length) return null;
  const total = parts.reduce((n, x) => n + x.length, 0);
  const want = lastGranule > preSkip ? Math.min(total - preSkip, lastGranule - preSkip) : total - preSkip;
  const n = Math.max(0, want);
  const out = new Uint8Array(44 + n * 2);
  const v = new DataView(out.buffer);
  const w = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i);
  };
  w(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 48000, true);
  v.setUint32(28, 96000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, n * 2, true);
  let k = 0;
  let skip = preSkip;
  for (const f of parts) {
    for (let i = 0; i < f.length && k < n; i++) {
      if (skip > 0) {
        skip--;
        continue;
      }
      v.setInt16(44 + k * 2, Math.max(-32768, Math.min(32767, Math.round(f[i] * 32767))), true);
      k++;
    }
  }
  return out;
};
