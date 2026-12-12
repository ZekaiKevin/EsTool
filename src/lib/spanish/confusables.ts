// 易混词数据（自带词库，tools/confuse-bank 生成）：选择题优先拿它当干扰项。还没有数据时返回空。
import { foldEs } from './choice';

const DATA: Record<string, string[]> = {};

export const confusablesFor = (es: string): string[] => DATA[foldEs(es)] || [];
