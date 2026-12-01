import type { SavedItem } from '../../lib/db/types';
import { PAPERS } from '../../lib/read/model';
import { DIR_LABEL } from '../../lib/translate/model';

/** 卷子 · 部分，如 “DELE B1 · T2”“专八 · T1” */
export const paperTag = (x: SavedItem) => {
  if (x.kind === 'read') return `${PAPERS[x.paper]?.name || x.paper} · ${x.task.no}`;
  if (x.kind === 'listen') return `DELE ${x.level} · ${x.task.no}`;
  return `${DIR_LABEL[x.s.dir]} · ${x.s.level === 8 ? '专八' : '专四'}`;
};
