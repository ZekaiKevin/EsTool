// 题库的存放：单独一个 IndexedDB 库（xiyu-bank），不进每天的备份（体积会越来越大）。
//   entries：题目（键 = 条目 id）
//   audio：听力录音（键 `${条目 id}/${段 id}`，Ogg Opus；浏览器编码不了时存 WAV）
//   meta：补入旧题的进度等小记录
// 不能用 IndexedDB 时退回内存（刷新就没了）。
import { sideDb } from '../db/side';

export const BANK_STORES = ['entries', 'audio', 'meta'] as const;
export type BankTable = (typeof BANK_STORES)[number];

export interface BankClip {
  ogg?: Uint8Array;
  wav?: Uint8Array;
  seconds: number;
}

const db = sideDb<BankTable>('xiyu-bank', BANK_STORES, { area: 'audio', label: '录音保存失败' });

export const openBankDb = db.open;
export const bankGet = db.get;
export const bankPut = db.put;
export const bankDelete = db.delete;
export const bankAll = db.all;
export const bankKeys = db.keys;
export const bankClear = db.clear;

export const clipKeyOf = (entryId: string, segId: string) => `${entryId}/${segId}`;
