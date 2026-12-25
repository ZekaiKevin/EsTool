// 把 Opus 包封装成 .ogg 文件（RFC 3533 Ogg 容器 + RFC 7845 Ogg Opus 封装）。纯函数，不依赖浏览器。
//   第 1 页：OpusHead（BOS）；第 2 页：OpusTags；之后若干数据页，最后一页带 EOS。
//   granule = 到本页最后一个完整包为止的 48 kHz 采样数（含 pre-skip）；最后一页按实际时长截掉编码器补的尾巴。

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

export const oggCrc = (b: Uint8Array): number => {
  let c = 0;
  for (let i = 0; i < b.length; i++) c = ((c << 8) ^ CRC[((c >>> 24) ^ b[i]) & 0xff]) >>> 0;
  return c >>> 0;
};

const page = (packets: Uint8Array[], granule: bigint, serial: number, seq: number, flags: number): Uint8Array => {
  const lacing: number[] = [];
  for (const p of packets) {
    let n = p.length;
    while (n >= 255) {
      lacing.push(255);
      n -= 255;
    }
    lacing.push(n);
  }
  const bodyLen = packets.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(27 + lacing.length + bodyLen);
  const v = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53], 0); // OggS
  out[4] = 0;
  out[5] = flags;
  v.setBigUint64(6, granule, true);
  v.setUint32(14, serial, true);
  v.setUint32(18, seq, true);
  out[26] = lacing.length;
  out.set(lacing, 27);
  let o = 27 + lacing.length;
  for (const p of packets) {
    out.set(p, o);
    o += p.length;
  }
  v.setUint32(22, oggCrc(out), true);
  return out;
};

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

export const opusHead = (channels: number, preSkip: number, inputRate: number): Uint8Array => {
  const h = new Uint8Array(19);
  const v = new DataView(h.buffer);
  h.set(ascii('OpusHead'), 0);
  h[8] = 1;
  h[9] = channels;
  v.setUint16(10, preSkip, true);
  v.setUint32(12, inputRate, true);
  v.setInt16(16, 0, true);
  h[18] = 0;
  return h;
};

const opusTags = (vendor = 'xiyu'): Uint8Array => {
  const vb = new TextEncoder().encode(vendor);
  const t = new Uint8Array(8 + 4 + vb.length + 4);
  const v = new DataView(t.buffer);
  t.set(ascii('OpusTags'), 0);
  v.setUint32(8, vb.length, true);
  t.set(vb, 12);
  v.setUint32(12 + vb.length, 0, true);
  return t;
};

export interface OpusPacket {
  data: Uint8Array;
  /** 这个包解出来的 48 kHz 采样数（20 ms = 960） */
  samples48: number;
}

export const muxOggOpus = (
  packets: OpusPacket[],
  o: { channels: number; preSkip: number; inputRate: number; totalSamples48: number; serial?: number; head?: Uint8Array },
): Uint8Array => {
  const serial = o.serial ?? 0x78697975; // "xiyu"
  const pages: Uint8Array[] = [page([o.head || opusHead(o.channels, o.preSkip, o.inputRate)], 0n, serial, 0, 0x02), page([opusTags()], 0n, serial, 1, 0)];
  let seq = 2;
  let gran = o.preSkip;
  let group: Uint8Array[] = [];
  let lace = 0;
  let bytes = 0;
  const flush = (last: boolean) => {
    const g = last ? Math.min(gran, o.preSkip + o.totalSamples48) : gran;
    pages.push(page(group, BigInt(g), serial, seq++, last ? 0x04 : 0));
    group = [];
    lace = 0;
    bytes = 0;
  };
  for (const p of packets) {
    const lc = Math.floor(p.data.length / 255) + 1;
    if (group.length && (lace + lc > 255 || bytes + p.data.length > 8000)) flush(false);
    group.push(p.data);
    lace += lc;
    bytes += p.data.length;
    gran += p.samples48;
  }
  flush(true);
  const out = new Uint8Array(pages.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pages) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** Ogg 拆包：返回各个包（第一个是 OpusHead，第二个是 OpusTags）和最后一页的 granule */
export const demuxOgg = (b: Uint8Array): { packets: Uint8Array[]; lastGranule: number } => {
  const packets: Uint8Array[] = [];
  let cur: Uint8Array[] = [];
  let lastGranule = 0;
  let o = 0;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  while (o + 27 <= b.length) {
    if (b[o] !== 0x4f || b[o + 1] !== 0x67 || b[o + 2] !== 0x67 || b[o + 3] !== 0x53) break; // OggS
    const gran = Number(v.getBigInt64(o + 6, true));
    if (gran > 0) lastGranule = gran;
    const n = b[o + 26];
    let at = o + 27 + n;
    for (let i = 0; i < n; i++) {
      const len = b[o + 27 + i];
      cur.push(b.subarray(at, at + len));
      at += len;
      if (len < 255) {
        const size = cur.reduce((k, x) => k + x.length, 0);
        const p = new Uint8Array(size);
        let w = 0;
        for (const x of cur) {
          p.set(x, w);
          w += x.length;
        }
        packets.push(p);
        cur = [];
      }
    }
    o = at;
  }
  return { packets, lastGranule };
};
