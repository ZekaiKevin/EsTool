// 听力 / 阅读成绩页“报告问题”：这一部分有题被报告时，题库里的这一部分也标上（默认不再抽到）；全部撤销后取消标记。
import { bank } from '../../lib/bank/store';

export const syncBankFlag = (sessionId: string, tasks: { id: string; bankId?: string }[], taskId: string, flaggedKeys: string[], prefix: 'l' | 'r') => {
  const own = tasks.find((t) => t.id === taskId)?.bankId;
  // 题库上线前的成绩：补入时的条目 id 是 l:/r: + 卷子 id + 部分 id
  const id = own || `${prefix}:${sessionId}:${taskId}`;
  if (!bank.get(id)) return;
  if (flaggedKeys.some((k) => k.startsWith(`${taskId}:`))) bank.flag(id, '报告问题');
  else bank.unflag(id);
};
