import test from 'node:test';
import assert from 'node:assert/strict';
import { muxOggOpus, oggCrc, type OpusPacket } from '../../src/lib/audio/ogg';
import { wavSamples } from '../../src/lib/audio/opus';
import { pcmToWav } from '../../src/lib/tts/gemini';

/** 独立的小解析器：拆页、校验 CRC、按 lacing 还原包 */
const parseOgg = (b: Uint8Array) => {
  const pages: { flags: number; granule: bigint; seq: number; packets: Uint8Array[]; crcOk: boolean }[] = [];
  let o = 0;
  let carry: number[] = [];
  while (o < b.length) {
    assert.equal(String.fromCharCode(...b.subarray(o, o + 4)), 'OggS');
    const v = new DataView(b.buffer, b.byteOffset + o);
    const nseg = b[o + 26];
    const lacing = [...b.subarray(o + 27, o + 27 + nseg)];
    const body = lacing.reduce((n, x) => n + x, 0);
    const raw = b.slice(o, o + 27 + nseg + body);
    const stored = new DataView(raw.buffer).getUint32(22, true);
    new DataView(raw.buffer).setUint32(22, 0, true);
    const packets: Uint8Array[] = [];
    let at = o + 27 + nseg;
    for (const l of lacing) {
      carry.push(...b.subarray(at, at + l));
      at += l;
      if (l < 255) {
        packets.push(Uint8Array.from(carry));
        carry = [];
      }
    }
    pages.push({ flags: b[o + 5], granule: v.getBigUint64(6, true), seq: v.getUint32(18, true), packets, crcOk: oggCrc(raw) === stored });
    o += 27 + nseg + body;
  }
  return pages;
};

test('Ogg Opus 封装：头两页、CRC、包还原、granule、EOS', () => {
  // 300 个 20 ms 的包，长度不一（含 255 / 510 这种正好整除的边界）
  const packets: OpusPacket[] = Array.from({ length: 300 }, (_, i) => ({ data: Uint8Array.from({ length: i % 50 === 0 ? 255 * ((i % 3) + 1) : 40 + (i % 90) }, (_, k) => (i * 7 + k) & 0xff), samples48: 960 }));
  const total48 = 300 * 960 - 500; // 实际时长比编码出来的短一点（编码器补了尾巴）
  const ogg = muxOggOpus(packets, { channels: 1, preSkip: 312, inputRate: 24000, totalSamples48: total48 });
  const pages = parseOgg(ogg);
  assert.ok(pages.every((p) => p.crcOk), 'CRC 不对');
  assert.equal(pages[0].flags, 0x02);
  assert.equal(String.fromCharCode(...pages[0].packets[0].subarray(0, 8)), 'OpusHead');
  const head = new DataView(pages[0].packets[0].buffer);
  assert.equal(head.getUint16(10, true), 312);
  assert.equal(head.getUint32(12, true), 24000);
  assert.equal(String.fromCharCode(...pages[1].packets[0].subarray(0, 8)), 'OpusTags');
  assert.deepEqual(pages.map((p) => p.seq), pages.map((_, i) => i));
  assert.equal(pages[pages.length - 1].flags, 0x04);
  assert.ok(pages.slice(0, -1).every((p) => p.flags !== 0x04));
  const data = pages.slice(2).flatMap((p) => p.packets);
  assert.equal(data.length, 300);
  data.forEach((p, i) => assert.deepEqual(p, packets[i].data));
  // granule 单调递增，最后一页 = pre-skip + 实际时长
  const g = pages.slice(2).map((p) => p.granule);
  assert.ok(g.every((x, i) => i === 0 || x >= g[i - 1]));
  assert.equal(g[g.length - 1], BigInt(312 + total48));
  assert.ok(pages.length > 4, '应该分成多页');
});

test('WAV 解析：16 位单声道取样', () => {
  const pcm = new Uint8Array(24000 * 2);
  new DataView(pcm.buffer).setInt16(2, -1234, true);
  const r = wavSamples(pcmToWav(pcm, 24000))!;
  assert.equal(r.rate, 24000);
  assert.equal(r.samples.length, 24000);
  assert.equal(r.samples[1], -1234);
  assert.equal(wavSamples(new Uint8Array(10)), null);
});
