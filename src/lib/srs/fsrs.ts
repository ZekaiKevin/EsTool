// FSRS-5 间隔复习调度（Anki 默认算法的开源实现思路，参数为官方默认值）。
// 参考：https://github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm
//
// 简化：不做多步“学习阶段”，答错的词 10 分钟后重新出现，其余按稳定性直接排到未来某天。

export enum Rating {
  Again = 1,
  Hard = 2,
  Good = 3,
  Easy = 4,
}

export enum CardState {
  New = 0,
  Learning = 1,
  Review = 2,
  Relearning = 3,
}

export interface SrsState {
  due: number; // 毫秒时间戳
  stability: number; // 天
  difficulty: number; // 1–10
  reps: number;
  lapses: number;
  state: CardState;
  last: number; // 上次复习时间戳，0 = 从未复习
}

export const W = [
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605,
  2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
];

const DECAY = -0.5;
const FACTOR = Math.pow(0.9, 1 / DECAY) - 1; // = 19/81
const DAY = 86_400_000;
const RELEARN_DELAY = 10 * 60_000;
export const REQUEST_RETENTION = 0.9;
const MAX_INTERVAL_DAYS = 36500;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export const newSrs = (now = Date.now()): SrsState => ({
  due: now,
  stability: 0,
  difficulty: 0,
  reps: 0,
  lapses: 0,
  state: CardState.New,
  last: 0,
});

/** 记忆保持率：距上次复习 t 天、稳定性 S 时还记得的概率。 */
export const retrievability = (s: SrsState, now = Date.now()): number => {
  if (s.state === CardState.New || !s.last || s.stability <= 0) return 0;
  const t = Math.max(0, (now - s.last) / DAY);
  return Math.pow(1 + (FACTOR * t) / s.stability, DECAY);
};

const initStability = (g: Rating) => Math.max(W[g - 1], 0.1);
const initDifficulty = (g: Rating) => clamp(W[4] - Math.exp(W[5] * (g - 1)) + 1, 1, 10);

const nextDifficulty = (d: number, g: Rating) => {
  const delta = -W[6] * (g - 3);
  const damped = d + (delta * (10 - d)) / 9;
  return clamp(W[7] * initDifficulty(Rating.Easy) + (1 - W[7]) * damped, 1, 10);
};

const nextRecallStability = (d: number, s: number, r: number, g: Rating) => {
  const hardPenalty = g === Rating.Hard ? W[15] : 1;
  const easyBonus = g === Rating.Easy ? W[16] : 1;
  return s * (1 + Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp((1 - r) * W[10]) - 1) * hardPenalty * easyBonus);
};

const nextForgetStability = (d: number, s: number, r: number) => {
  const sf = W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp((1 - r) * W[14]);
  // 上限和官方实现一致：不超过同一天答错会降到的值
  return Math.min(sf, s / Math.exp(W[17] * W[18]));
};

const shortTermStability = (s: number, g: Rating) => s * Math.exp(W[17] * (g - 3 + W[18]));

export const intervalDays = (stability: number, retention = REQUEST_RETENTION) =>
  clamp(Math.round((stability / FACTOR) * (Math.pow(retention, 1 / DECAY) - 1)), 1, MAX_INTERVAL_DAYS);

/** 根据这次作答的评分，返回新的调度状态。 */
export const review = (prev: SrsState, g: Rating, now = Date.now()): SrsState => {
  let { stability, difficulty } = prev;
  const isNew = prev.state === CardState.New || !prev.last;
  if (isNew) {
    stability = initStability(g);
    difficulty = initDifficulty(g);
  } else {
    const elapsedDays = (now - prev.last) / DAY;
    const r = retrievability(prev, now);
    difficulty = nextDifficulty(prev.difficulty, g);
    if (elapsedDays < 1) {
      stability = shortTermStability(prev.stability, g);
    } else if (g === Rating.Again) {
      stability = nextForgetStability(prev.difficulty, prev.stability, r);
    } else {
      stability = nextRecallStability(prev.difficulty, prev.stability, r, g);
    }
  }
  stability = clamp(stability, 0.1, MAX_INTERVAL_DAYS);
  const failed = g === Rating.Again;
  return {
    stability,
    difficulty,
    reps: prev.reps + 1,
    lapses: prev.lapses + (failed && !isNew ? 1 : 0),
    state: failed ? (isNew ? CardState.Learning : CardState.Relearning) : CardState.Review,
    last: now,
    due: failed ? now + RELEARN_DELAY : now + intervalDays(stability) * DAY,
  };
};

/** 今天结束时（本地时间 24:00）的时间戳。 */
export const endOfToday = (now = Date.now()) => {
  const d = new Date(now);
  d.setHours(24, 0, 0, 0);
  return d.getTime();
};

export const startOfDay = (ts: number) => {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** 本地日期 2026-12-23 */
export const dayKey = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const isDueToday = (s: SrsState, now = Date.now()) => s.state !== CardState.New && s.due < endOfToday(now);
