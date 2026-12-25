// 单词 / 变位的错题重练抽题。
import { shuffle } from '../spanish/text';
import type { Card } from './types';

/**
 * 按复习到期先后取：最久没练的先出，刚答对的往后排，答错的 10 分钟后就能再抽到；
 * 到期相同的错得多的先出，再相同随机。取前 limit 个后打乱。
 */
export const pickMistakes = <T>(items: T[], cardOf: (x: T) => Card | undefined, limit: number): T[] => {
  const due = (x: T) => cardOf(x)?.srs.due ?? 0;
  const wrong = (x: T) => cardOf(x)?.wrong ?? 0;
  return shuffle(
    shuffle([...items])
      .sort((a, b) => due(a) - due(b) || wrong(b) - wrong(a))
      .slice(0, limit),
  );
};

/**
 * 语法、阅读、听力、翻译的重练抽题：上次重练后又错过的、还没重练过的先出（刚错的在前），
 * 再是重练时又做错的，最后是做对的，隔得久的在前。
 */
export const pickRedo = <T extends { last?: { t: number; right: boolean } }>(items: T[], wrongAt: (x: T) => number, limit: number): T[] => {
  const rank = (x: T) => (!x.last || wrongAt(x) > x.last.t ? 0 : x.last.right ? 2 : 1);
  return [...items].sort((a, b) => rank(a) - rank(b) || (rank(a) ? a.last!.t - b.last!.t : wrongAt(b) - wrongAt(a))).slice(0, limit);
};
