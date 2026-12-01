// 西语重音输入。
//   1) 撇号死键（永远可用，零歧义）：a' → á、n' → ñ
//   2) 双击转重音：默认关闭（coordinar / leer / innovación 本身就有双写），开启后两次同键间隔需 < 280ms
//   3) 撤销：刚转换完立刻按退格，还原成原字母而不是删掉
// 旧版把这些状态放在模块级全局变量里，多个输入框会互相串扰；这里每个输入框一个实例。

const DEAD_KEY_MAP: Record<string, string> = {
  a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', n: 'ñ',
  A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú', N: 'Ñ',
};
const DOUBLE_MAP: Record<string, string> = {
  aa: 'á', ee: 'é', ii: 'í', oo: 'ó', uu: 'ú', nn: 'ñ',
  AA: 'Á', EE: 'É', II: 'Í', OO: 'Ó', UU: 'Ú', NN: 'Ñ',
};
const DOUBLE_TAP_MS = 280;

export class AccentInput {
  private lastKey = { ch: '', at: 0 };
  private doubleTapHit: string | null = null;
  private undo: { from: string; to: string } | null = null;

  constructor(private doubleTapEnabled: () => boolean) {}

  /** 输入框 onChange 时调用，返回转换后的值。 */
  transform(val: string): string {
    if (!val) return val;
    if (val.length >= 2 && val[val.length - 1] === "'") {
      const accented = DEAD_KEY_MAP[val[val.length - 2]];
      if (accented) {
        this.undo = { from: val[val.length - 2] + "'", to: accented };
        this.doubleTapHit = null;
        return val.slice(0, -2) + accented;
      }
    }
    if (this.doubleTapEnabled() && this.doubleTapHit && DOUBLE_MAP[this.doubleTapHit] && val.endsWith(this.doubleTapHit)) {
      const to = DOUBLE_MAP[this.doubleTapHit];
      this.undo = { from: this.doubleTapHit, to };
      this.doubleTapHit = null;
      return val.slice(0, -2) + to;
    }
    this.doubleTapHit = null;
    return val;
  }

  /** 输入框 onKeyDown 时调用；返回非 null 表示需要拦截默认行为并把值改成返回值。 */
  keyDown(key: string, modifiers: boolean, currentValue: string): string | null {
    if (key === 'Backspace') {
      if (this.undo && currentValue.endsWith(this.undo.to)) {
        const restored = currentValue.slice(0, -this.undo.to.length) + this.undo.from[0];
        this.undo = null;
        return restored;
      }
      this.undo = null;
      return null;
    }
    if (modifiers || key.length !== 1) {
      this.doubleTapHit = null;
      return null;
    }
    const now = Date.now();
    this.doubleTapHit = this.lastKey.ch === key && now - this.lastKey.at < DOUBLE_TAP_MS ? key + key : null;
    this.lastKey = { ch: key, at: now };
    return null;
  }
}

export const SPECIAL_CHARS = ['á', 'é', 'í', 'ó', 'ú', 'ü', 'ñ'];
