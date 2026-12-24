// 读模型回复里的值：同一个意思，模型会写成好几种样子。

/** 是 / 否：true、1、"true"、"是"、"✓" */
export const isYes = (v: unknown): boolean => v === true || /^(true|1|yes|ok|是的?|对|正确|[✓✔√])$/i.test(String(v ?? '').replace(/[\s。.!！\uFE0F]+/g, ''));

/** 分数：8、"8.5"、"8 分"、"8/10"。超出满分（多半用了百分制）返回 null，由调用方重新批 */
export const readScore = (v: unknown, max: number): number | null => {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:分|\/\s*(\d+(?:\.\d+)?))?\s*$/.exec(String(v ?? ''));
  if (!m) return null;
  const n = m[2] ? (Number(m[1]) / Number(m[2])) * max : Number(m[1]);
  return n <= max ? n : null;
};
