// 成绩页的大数字：格式和逐位滚动用的拆分。

/** 分数固定三位：86.5、72.0、100 */
export const score3 = (n: number) => (n >= 100 ? String(Math.round(n)) : n.toFixed(1));

/** 每一位先转整圈再停；越靠右转得越多，停得越晚 */
export const rollTurns = (order: number) => order + 1;

/** 第几位滚多久（占整段时长的比例）：最后一位正好滚满，左边的依次早停 */
export const rollShare = (order: number, digits: number) => Math.max(0.4, 1 - Math.max(0, digits - 1 - order) * 0.2);

export interface RollCell {
  ch: string;
  /** 小数点等不滚的字符为 null */
  digit: number | null;
  /** 从左数第几位数字，决定停下的先后 */
  order: number;
  /** 从右数的位置：位数变了，个位还是个位 */
  key: number;
}

export const rollCells = (text: string): RollCell[] => {
  const chars = [...text];
  let n = 0;
  return chars.map((ch, i) => {
    const digit = /\d/.test(ch) ? Number(ch) : null;
    return { ch, digit, order: digit === null ? -1 : n++, key: chars.length - i };
  });
};

/** 数字带要上移多少（占整条带子高度的百分比），停在 digit 上 */
export const rollOffset = (digit: number, order: number) => (100 * (rollTurns(order) * 10 + digit)) / ((rollTurns(order) + 1) * 10);
