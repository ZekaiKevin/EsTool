// 题库的内存镜像 + 存取。出题流程（语法 / 听力 / 阅读 / 翻译）出好题就 add，作答后 record；
// 开始页和题库页按条件挑题、计数。第一次打开时把旧的余量回收题库和以前的成绩补进来。
import { store } from '../db/store';
import type { Format, Item, Level, Passage } from '../ai/model';
import { SKILLS, skillById } from '../ai/skills';
import { fingerprintOf } from '../ai/model';
import { gapToItem } from '../ai/item';
import { allocate } from '../ai/scheduler';
import { shuffle } from '../spanish/text';
import type { Accent, ListenLevel } from '../listen/model';
import type { ReadPaper } from '../read/model';
import type { TransDir, TransLevel, TransSentence } from '../translate/model';
import { finalTtsRequest } from '../final/model';
import { loadClip } from '../listen/storage';
import { canPlayOgg, encodeOggOpus, oggToWav } from '../audio/opus';
import { backfillEntries } from './backfill';
import { WriteQueue } from '../db/idb';
import { clearStorage, reportStorage, storageProblem, storageReason } from '../db/health';
import { bankAll, bankClear, bankDelete, bankGet, bankKeys, bankPut, clipKeyOf, openBankDb, type BankClip, type BankTable } from './storage';
import {
  MAX_ATTEMPTS,
  available,
  bankId,
  spread,
  type BankAttempt,
  type BankEntry,
  type BankKind,
  type GrammarEntry,
  type ListenEntry,
  type PassageEntry,
  type ReadEntry,
  type SourceScope,
  type TransEntry,
} from './model';

/** 题库里有这个等级的题、但出题时不派的考点，在模拟卷里按这个权重占一点 */
const MIN_WEIGHT = 2;

/** 补入旧题的版本：改了补入规则时加一，下次打开再补一遍（已有的条目不覆盖） */
const BACKFILL_VERSION = 1;

type Listener = () => void;

/** 一段录音 → 能直接放的字节：Ogg 放不了就现解成 WAV */
export const playableOf = async (c: BankClip): Promise<{ data: Uint8Array; type: string; seconds: number } | null> => {
  if (c.ogg) {
    if (canPlayOgg()) return { data: c.ogg, type: 'audio/ogg', seconds: c.seconds };
    const wav = await oggToWav(c.ogg).catch(() => null);
    if (wav) return { data: wav, type: 'audio/wav', seconds: c.seconds };
    return c.wav ? { data: c.wav, type: 'audio/wav', seconds: c.seconds } : null;
  }
  return c.wav ? { data: c.wav, type: 'audio/wav', seconds: c.seconds } : null;
};

/** 题目没问题，是存不进去 */
export class BankSaveError extends Error {}

/** 导入时每条是怎么处理的 */
export type MergeResult = Record<'added' | 'merged' | 'updated' | 'removed', BankEntry[]>;

/** 一条里的题目内容（其余是出题信息和作答记录） */
const contentOf = (e: BankEntry): unknown => (e.kind === 'grammar' ? e.item : e.kind === 'passage' ? e.passage : e.kind === 'trans' ? e.s : e.kind === 'course' ? null : e.content);
/** 只从导入文件来的两类：题目部分，用来看重新导入时有没有变。选项每次读进来都重新打乱，顺序不算 */
const fromFile = (e: BankEntry) =>
  e.kind === 'fgram'
    ? JSON.stringify([e.content, e.course, e.set], (k, v) => (k === 'options' && Array.isArray(v) ? [...v].sort() : v))
    : e.kind === 'course'
      ? JSON.stringify([e.zh, e.es, e.ref, e.alt, e.note])
      : '';
/** 一段录音念的是什么。没有这一段返回 null */
const spokenOf = (e: BankEntry, id: string): string | null => {
  if (e.kind === 'final') {
    try {
      return JSON.stringify(finalTtsRequest(e.content, id));
    } catch {
      return null;
    }
  }
  const seg = e.kind === 'listen' && e.content.segments.find((s) => s.id === id);
  return seg ? JSON.stringify([seg.variety, seg.turns.map((t) => [t.s, t.text])]) : null;
};
/** 题目内容换成 e 的，作答记录照旧；报告过的问题算解决了。改了台词的段，旧录音不能再用。内容没变返回 null */
const revised = (prev: BankEntry, e: BankEntry): BankEntry | null => {
  if (JSON.stringify(contentOf(prev)) === JSON.stringify(contentOf(e))) return null;
  const { flagged: _f, flagReason: _r, ...rest } = { ...e, t: prev.t, model: prev.model || e.model, attempts: prev.attempts };
  const next = rest as BankEntry;
  if ((prev.kind === 'listen' || prev.kind === 'final') && (next.kind === 'listen' || next.kind === 'final'))
    next.audio = Object.fromEntries(Object.entries(prev.audio).filter(([id]) => spokenOf(prev, id) === (spokenOf(next, id) ?? '')));
  if (next.kind === 'listen' && prev.kind === 'listen') {
    if (prev.voices) next.voices = prev.voices;
    if (prev.runs) next.runs = prev.runs;
  }
  return next;
};

class BankStore {
  entries = new Map<string, BankEntry>();
  loaded = false;
  /** 写入排队：没写进去的过一会儿再写。没载入前是 null */
  private queue: WriteQueue<BankTable> | null = null;
  private loading: Promise<void> | null = null;
  private listeners = new Set<Listener>();
  private ver = 0;

  subscribe = (fn: Listener) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  version = () => this.ver;
  private emit() {
    this.ver++;
    this.listeners.forEach((l) => l());
  }

  /** 打开时调用一次（在主数据载入之后）；重复调用返回同一个 Promise */
  load(): Promise<void> {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      let rows: BankEntry[];
      let db: IDBDatabase | null;
      try {
        db = await openBankDb();
        rows = await bankAll<BankEntry>('entries');
      } catch (e) {
        // 读不出来：这次只在内存里用，不补旧题也不写，免得盖掉原来的
        this.queue = new WriteQueue<BankTable>(null);
        reportStorage('bank', `题库读取失败（${storageReason(e)}）`);
        this.loaded = true;
        this.emit();
        return;
      }
      const early = [...this.entries.values()];
      for (const e of rows) if (e?.id && e.kind && !this.entries.has(e.id)) this.entries.set(e.id, e);
      if (db)
        this.queue = new WriteQueue<BankTable>(db, {
          onError: (e) => reportStorage('bank', `题库保存失败（${storageReason(e)}）`),
          onRecover: () => clearStorage('bank'),
          reopen: () => openBankDb(true),
        });
      this.loaded = true;
      early.forEach((e) => this.put(e));
      await this.migrate();
      this.emit();
    })();
    return this.loading;
  }

  /** 马上把没写完的写进去 */
  flush(now = false): Promise<boolean> {
    return this.queue?.flush(now) ?? Promise.resolve(true);
  }
  get failing() {
    return !!this.queue?.failing;
  }
  get unsaved() {
    return !!this.queue?.unsaved;
  }

  /** 测试用：清空内存（不动存储） */
  reset() {
    this.entries.clear();
    this.loaded = false;
    this.loading = null;
    this.queue = null;
    this.emit();
  }

  private async migrate() {
    const done = (await bankGet<number>('meta', 'backfill').catch(() => undefined)) || 0;
    if (done < BACKFILL_VERSION) await this.backfill();
    else for (const b of store.bank.values()) this.addGrammar(b.item, { model: '', t: b.t, old: true });
    store.drainLegacyBank();
  }

  /**
   * 把以前的记录补进题库（已有的不动）。第一次打开时自动跑一次；导入备份后再跑一次（备份里的旧成绩也补进来）。
   * 返回补进来的题数。
   */
  async backfill() {
    const list = backfillEntries({
      sessions: store.sessions,
      aiMistakes: [...store.aiMistakes.values()],
      legacyBank: [...store.bank.values()],
      logs: store.logs,
      flags: [...store.aiFlags.values()],
      // 短文答错的空进了错题本：短文本身已经在题库里，不再拆成单题补
      skip: new Set(this.list('passage').flatMap((e) => e.passage.gaps.map((_, i) => gapToItem(e.passage, i).id))),
    });
    const fresh = list.filter((e) => !this.entries.has(e.id));
    for (const e of fresh) this.put(e);
    if (this.queue) this.queue.put('meta', BACKFILL_VERSION, 'backfill');
    else await bankPut('meta', 'backfill', BACKFILL_VERSION);
    if (fresh.length) this.emit();
    // 旧卷子的录音还在浏览器里的（最近 5 套）：转成 Opus 存进题库
    void this.copyOldAudio(fresh.filter((e): e is ListenEntry => e.kind === 'listen'));
    return fresh.length;
  }

  private async copyOldAudio(list: ListenEntry[]) {
    for (const e of list) {
      const run = e.runs?.[0];
      if (!run) continue;
      for (const seg of e.content.segments) {
        const c = await loadClip(run, seg.id).catch(() => undefined);
        if (c) await this.putClip(e.id, seg.id, c.ogg ? { ogg: c.ogg, seconds: c.seconds } : c.wav ? { wav: c.wav, seconds: c.seconds } : null);
      }
    }
  }

  private put(e: BankEntry) {
    this.entries.set(e.id, e);
    if (this.queue) this.queue.put('entries', e, e.id);
    else if (!this.loading || this.loaded) void bankPut('entries', e.id, e);
  }

  private drop(id: string) {
    this.entries.delete(id);
    if (this.queue) this.queue.delete('entries', id);
    else void bankDelete('entries', id);
  }

  get(id: string) {
    return this.entries.get(id);
  }
  list<K extends BankKind>(kind: K): Extract<BankEntry, { kind: K }>[] {
    return [...this.entries.values()].filter((e): e is Extract<BankEntry, { kind: K }> => e.kind === kind);
  }

  // ------------------------------------------------------------------ 入库

  /** 已有同一题（同 id）时只补上缺的出题信息，不动作答记录 */
  private upsert(e: BankEntry) {
    const prev = this.entries.get(e.id);
    if (prev) {
      if (!prev.model && e.model) {
        this.put({ ...prev, model: e.model, verifier: e.verifier, tts: e.tts } as BankEntry);
        this.emit();
      }
      return prev;
    }
    this.put(e);
    this.emit();
    return e;
  }

  addGrammar(item: Item, o: { model: string; verifier?: string; t?: number; old?: boolean }) {
    if (!item?.id || !item.text) return null;
    const { ref: _ref, ...clean } = item;
    const e: GrammarEntry = { id: bankId.grammar(item.id), kind: 'grammar', t: o.t ?? Date.now(), model: o.model, source: 'ai', review: item.verified ? 'pass' : 'none', attempts: [], item: clean };
    if (o.verifier && o.verifier !== o.model) e.verifier = o.verifier;
    if (o.old) e.old = true;
    if (store.isFlagged(item.id)) e.flagged = Date.now();
    return this.upsert(e);
  }

  addPassage(p: Passage, o: { paper: 4 | 8; section: string; model: string; verifier?: string }) {
    const e: PassageEntry = {
      id: bankId.passage(p.id),
      kind: 'passage',
      t: Date.now(),
      model: o.model,
      source: p.src ? 'article' : 'ai',
      review: !p.verified ? 'none' : p.gaps.some((g) => g.disputed || g.unsure) ? 'split' : 'pass',
      attempts: [],
      paper: o.paper,
      section: o.section,
      passage: p,
    };
    if (o.verifier && o.verifier !== o.model) e.verifier = o.verifier;
    return this.upsert(e);
  }

  addListen(e: Omit<ListenEntry, 'kind' | 'attempts' | 't' | 'audio'> & { t?: number }) {
    return this.upsert({ ...e, kind: 'listen', attempts: [], t: e.t ?? Date.now(), audio: {} } as ListenEntry) as ListenEntry;
  }

  addRead(e: Omit<ReadEntry, 'kind' | 'attempts' | 't'>) {
    return this.upsert({ ...e, kind: 'read', attempts: [], t: Date.now() } as ReadEntry) as ReadEntry;
  }

  addTrans(s: TransSentence, model: string) {
    const e: TransEntry = { id: bankId.trans(s.id), kind: 'trans', t: Date.now(), model, source: s.origin === 'corpus' ? 'article' : s.origin === 'bank' ? 'import' : 'ai', attempts: [], s };
    return this.upsert(e) as TransEntry;
  }

  /** 导入的翻译句库：没进题库的补进来（算“没做过”） */
  syncImported(sentences: TransSentence[]) {
    let n = 0;
    for (const s of sentences) {
      const id = bankId.trans(s.id);
      if (this.entries.has(id)) continue;
      this.put({ id, kind: 'trans', t: Date.now(), model: '', source: 'import', attempts: [], s });
      n++;
    }
    if (n) this.emit();
  }

  // ------------------------------------------------------------------ 作答

  record(id: string, a: BankAttempt) {
    const e = this.entries.get(id);
    if (!e) return;
    this.put({ ...e, attempts: [...e.attempts, a].slice(-MAX_ATTEMPTS) } as BankEntry);
    this.emit();
  }

  /** 算我对：最近一次改成做对。返回改回去的函数 */
  overrideLast(id: string): () => void {
    const e = this.entries.get(id);
    const last = e?.attempts[e.attempts.length - 1];
    if (!e || !last) return () => {};
    this.put({ ...e, attempts: [...e.attempts.slice(0, -1), { ...last, right: last.total }] } as BankEntry);
    this.emit();
    return () => {
      const now = this.entries.get(id);
      if (!now) return;
      this.put({ ...now, attempts: now.attempts.map((a) => (a.t === last.t ? last : a)) } as BankEntry);
      this.emit();
    };
  }

  /** 改某一次作答的结果（run = 那次练习的 id）；a 为 null 就不算这次 */
  amend(id: string, run: string, a: BankAttempt | null) {
    const e = this.entries.get(id);
    if (!e) return;
    const rest = e.attempts.filter((x) => x.run !== run);
    this.put({ ...e, attempts: a ? [...rest, a].sort((x, y) => x.t - y.t) : rest } as BankEntry);
    this.emit();
  }

  /** 听力：记下用到这一部分的卷子（复盘时按卷子找录音） */
  addRun(id: string, run: string) {
    const e = this.entries.get(id);
    if (!e || e.kind !== 'listen' || e.runs?.includes(run)) return;
    this.put({ ...e, runs: [...(e.runs || []), run].slice(-20) });
  }

  setVoices(id: string, voices: Record<string, Record<string, string>>) {
    const e = this.entries.get(id);
    if (e?.kind === 'listen') this.put({ ...e, voices });
  }

  flag(id: string, reason?: string) {
    const e = this.entries.get(id);
    if (!e || e.flagged) return;
    this.put({ ...e, flagged: Date.now(), ...(reason ? { flagReason: reason } : {}) } as BankEntry);
    this.emit();
  }
  unflag(id: string) {
    const e = this.entries.get(id);
    if (!e?.flagged) return;
    const { flagged: _f, flagReason: _r, ...rest } = e;
    this.put(rest as BankEntry);
    this.emit();
  }

  /**
   * 导入：没有的加进来；已有的合并作答记录（同一时间的同一结果算一次）、报告标记、出题信息。
   * 文件里的 rev 更大：题目内容换成文件里的，作答记录照留。removed 里的是作废的题，删掉。
   * 等写进存储才返回，导入后马上刷新也不会丢；写不进去就全部撤回并抛错。返回每条是怎么处理的。
   */
  async merge(list: BankEntry[], removed: string[] = []): Promise<MergeResult> {
    const added: BankEntry[] = [];
    const merged: BankEntry[] = [];
    const updated: BankEntry[] = [];
    const changed: Item[] = [];
    const undo = new Map<string, BankEntry | undefined>();
    /** 台词改了、不能再用的录音 */
    const stale: string[] = [];
    for (const e of list) {
      if (!e?.id || !e.kind || !Array.isArray(e.attempts)) continue;
      const prev = this.entries.get(e.id);
      if (!undo.has(e.id)) undo.set(e.id, prev);
      if (!prev) {
        this.put(e);
        added.push(e);
        if (e.rev && e.kind === 'grammar') changed.push(e.item);
        continue;
      }
      const key = (a: BankAttempt) => `${a.t}|${a.right}|${a.total}|${a.score ?? ''}`;
      const have = new Set(prev.attempts.map(key));
      const attempts = [...prev.attempts, ...e.attempts.filter((a) => !have.has(key(a)))].sort((a, b) => a.t - b.t).slice(-MAX_ATTEMPTS);
      const next = { ...prev, attempts, model: prev.model || e.model, t: Math.min(prev.t, e.t) } as BankEntry;
      // 期末语法只从导入文件来：题目以文件为准（改过题重新导入就更新）
      if (next.kind === 'fgram' && e.kind === 'fgram') Object.assign(next, { content: e.content, course: e.course, set: e.set });
      // 课内翻译也只从导入文件来：句子、译文以文件为准
      if (next.kind === 'course' && e.kind === 'course') {
        Object.assign(next, { zh: e.zh, es: e.es, ref: e.ref, alt: e.alt, note: e.note });
        if (!next.alt) delete next.alt;
        if (!next.note) delete next.note;
      }
      const replaced = fromFile(next) !== fromFile(prev);
      if (e.flagged && !prev.flagged) next.flagged = e.flagged;
      if (e.kind === prev.kind && (e.rev ?? 0) > (prev.rev ?? 0)) {
        next.rev = e.rev;
        const fixed = revised(next, e);
        if (fixed) {
          this.put(fixed);
          if (fixed.kind === 'grammar') changed.push(fixed.item);
          if ('audio' in prev && 'audio' in fixed) stale.push(...Object.keys(prev.audio).filter((s) => !(s in fixed.audio)).map((s) => clipKeyOf(e.id, s)));
          updated.push(e);
          continue;
        }
      }
      this.put(next);
      (replaced ? updated : merged).push(e);
    }
    const gone = removed.flatMap((id) => this.entries.get(id) ?? []);
    for (const { id } of gone) {
      if (!undo.has(id)) undo.set(id, this.entries.get(id));
      this.drop(id);
    }
    const saved = await this.flush();
    if (!saved) for (const [id, prev] of undo) prev ? this.put(prev) : this.drop(id);
    this.emit();
    if (!saved) throw new BankSaveError(storageProblem.get() || '未能保存');
    for (const k of stale) await bankDelete('audio', k).catch(() => {});
    // 错题本里存的是整道题：跟着换、跟着删
    changed.forEach((it) => store.reviseAi(it));
    removed.filter((id) => id.startsWith('g:')).forEach((id) => store.removeAiMistake(id.slice(2)));
    return { added, merged, updated, removed: gone };
  }

  /** 清空所有数据时：题库连同录音一起清掉 */
  async clearAll() {
    this.queue?.clear('entries');
    await this.flush();
    await bankClear();
    this.entries.clear();
    this.emit();
  }

  async remove(ids: string[]) {
    const gone = new Set<string>();
    for (const id of ids) {
      if (!this.entries.has(id)) continue;
      gone.add(id);
      this.drop(id);
    }
    if (!gone.size) return;
    this.emit();
    await this.flush();
    for (const k of await bankKeys('audio')) if (gone.has(k.slice(0, k.lastIndexOf('/')))) await bankDelete('audio', k);
  }

  // ------------------------------------------------------------------ 录音

  /** 存一段录音：能编码就转成 Opus */
  async putClip(id: string, segId: string, clip: BankClip | null) {
    if (!clip) return;
    let c = clip;
    if (!c.ogg && c.wav) {
      const ogg = await encodeOggOpus(c.wav).catch(() => null);
      if (ogg) c = { ogg, seconds: c.seconds };
    }
    await bankPut('audio', clipKeyOf(id, segId), c);
    const e = this.entries.get(id);
    if ((e?.kind === 'listen' || e?.kind === 'final') && e.audio[segId] !== c.seconds) {
      this.put({ ...e, audio: { ...e.audio, [segId]: c.seconds } });
      this.emit();
    }
  }
  /** 删掉录音（重新合成用）；不给 segIds 就删这一条的全部录音 */
  async dropClips(id: string, segIds?: string[]) {
    const e = this.entries.get(id);
    if (!e || (e.kind !== 'listen' && e.kind !== 'final')) return;
    const ids = segIds ?? Object.keys(e.audio);
    for (const s of ids) await bankDelete('audio', clipKeyOf(id, s)).catch(() => {});
    const audio = { ...e.audio };
    for (const s of ids) delete audio[s];
    this.put({ ...e, audio });
    this.emit();
  }
  /** 条目上没记着的段算没有录音（台词改过，存着的还是旧的） */
  async getClip(id: string, segId: string): Promise<BankClip | undefined> {
    const e = this.entries.get(id);
    return e && 'audio' in e && !(segId in e.audio) ? undefined : bankGet<BankClip>('audio', clipKeyOf(id, segId));
  }
  /** 播放用：浏览器放不了 Ogg 时现解成 WAV；返回能直接放的字节和类型 */
  async getPlayableClip(id: string, segId: string): Promise<{ data: Uint8Array; type: string; seconds: number } | null> {
    const c = await this.getClip(id, segId).catch(() => undefined);
    return c ? playableOf(c) : null;
  }
  /** 旧卷子的录音被浏览器清掉后：从题库里找 */
  async clipForRun(runId: string, segId: string): Promise<BankClip | undefined> {
    if (!this.loaded) await this.load();
    for (const e of this.entries.values()) {
      if (e.kind !== 'listen' || !e.runs?.includes(runId) || !(segId in e.audio)) continue;
      const c = await this.getClip(e.id, segId);
      if (c) return c;
    }
    return undefined;
  }

  // ------------------------------------------------------------------ 挑题

  /** 语法单题的候选：级别（专四只要专四题；专八两种都行）、考点、题型 */
  grammarPool(o: { level: Level; skills?: string[] | null; formats?: Format[]; exam?: boolean }, scope: SourceScope, now = Date.now()) {
    const skills = o.skills ? new Set(o.skills) : null;
    return this.list('grammar').filter((e) => {
      const it = e.item;
      if (o.level === 4 && it.level !== 4) return false;
      if (store.isFlagged(it.id) || !available(e, scope, now)) return false;
      // 模拟卷：看题目自己的等级，或者考点在这个等级会考
      if (o.exam) return it.format === 'choice' && (it.level === o.level || (skillById(it.skill)?.weight[o.level] ?? 0) > 0);
      if (skills && !skills.has(it.skill)) return false;
      if (!o.formats?.length || o.formats.includes(it.format)) return true;
      // 考点不支持所选题型时，出题用的是它的第一个题型
      const sk = skillById(it.skill);
      return !!sk && !sk.formats.some((f) => o.formats!.includes(f)) && sk.formats[0] === it.format;
    });
  }

  pickGrammar(o: Parameters<BankStore['grammarPool']>[0] & { n: number; exclude?: Set<string> }, scope: SourceScope): Item[] {
    const pool = this.grammarPool(o, scope).filter((e) => !o.exclude?.has(e.item.id));
    const take = (list: GrammarEntry[], n: number) => spread(list, (e) => fingerprintOf(e.item), n);
    if (!o.exam) return take(pool, o.n).map((e) => e.item);
    // 模拟卷：先按考点权重分名额，再在考点内挑；某个考点题不够，从其余的里补
    const bySkill = new Map<string, GrammarEntry[]>();
    for (const e of pool) bySkill.set(e.item.skill, [...(bySkill.get(e.item.skill) || []), e]);
    const groups = [...bySkill];
    const quota = allocate(groups.map(([id]) => skillById(id)?.weight[o.level] || MIN_WEIGHT), o.n);
    const picked = groups.flatMap(([, list], i) => take(list, quota[i]));
    const used = new Set(picked);
    return shuffle([...picked, ...take(pool.filter((e) => !used.has(e)), o.n - picked.length)]).map((e) => e.item);
  }

  passagePool(o: { paper: 4 | 8; section: string; size: number; corpus: boolean }, scope: SourceScope, now = Date.now()) {
    return this.list('passage').filter((e) => e.paper === o.paper && e.section === o.section && e.passage.gaps.length === o.size && !!e.passage.src === o.corpus && available(e, scope, now));
  }

  listenPool(o: { level: ListenLevel; task: string; accent: Accent }, scope: SourceScope, now = Date.now()) {
    return this.list('listen').filter((e) => e.level === o.level && e.task === o.task && (o.accent === 'mix' || e.accent === 'es') && available(e, scope, now));
  }

  readPool(o: { paper: ReadPaper; task: string }, scope: SourceScope, now = Date.now()) {
    return this.list('read').filter((e) => e.paper === o.paper && e.task === o.task && available(e, scope, now));
  }

  transPool(o: { dir: TransDir; level: TransLevel; topics: string[] }, scope: SourceScope, now = Date.now()) {
    return this.list('trans').filter((e) => e.s.dir === o.dir && e.s.level === o.level && (!o.topics.length || o.topics.includes(e.s.topic)) && available(e, scope, now));
  }
}

export const bank = new BankStore();

/** 考试卷别 → 能出的考点（显示用） */
export const examSkillIds = (level: Level) => SKILLS.filter((s) => s.weight[level] > 0 && s.formats.includes('choice')).map((s) => s.id);
