// “清空所有数据”：主库之外的几个库也一起清掉，自动存档一并关闭（文件夹里已有的文件不动）。
// 清完就停写，免得后台还在出题的卷子、关页面时的收尾又写回来；调用方随后重新打开页面。
import { bank } from '../bank/store';
import { removeDict } from '../dict/storage';
import { clearListen } from '../listen/storage';
import { clearCorpus } from '../read/corpus';
import { clearBank } from '../translate/bank';
import { stopArchive } from './archive';
import { stopWriting } from './health';
import { store } from './store';

export const resetEverything = async () => {
  await stopArchive();
  await store.resetAll();
  await bank.clearAll();
  await Promise.all([clearListen(), clearBank(), clearCorpus(), removeDict()]);
  stopWriting();
};
