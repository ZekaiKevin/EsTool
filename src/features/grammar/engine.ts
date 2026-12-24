// 单题出题引擎：一组出题位 → 流式生成 → 程序过滤 → 审题 → 作废补题（最多 3 轮）。
// 专项练习（run.ts）和模拟考试（exam.ts）的单选部分共用。题怎么进组、进度怎么显示由调用方的 hooks 决定。
import { explainAiError, isConfigError, isFinalError, streamChat } from '../../lib/ai/client';
import { JsonObjectStream } from '../../lib/ai/questions';
import { reseedSlot } from '../../lib/ai/scheduler';
import { SKILLS } from '../../lib/ai/skills';
import { normalizeItem } from '../../lib/ai/item';
import { CloneCorpus, isClone, optionLengthLeak, raSeClash } from '../../lib/ai/filters';
import { FORMAT_EXAMPLES, GEN_SYSTEM, VERIFY_SYSTEM, buildGenPrompt, buildVerifyPrompt, parseVerify } from '../../lib/ai/prompt';
import type { Item, Level, RejectCode, Slot } from '../../lib/ai/model';
import { store } from '../../lib/db/store';
import { bank } from '../../lib/bank/store';
import type { AiSettings } from '../../lib/db/types';

/** 温度：出题要有变化，审题要稳定。新模型不收这个参数（client.ts 按模型名决定发不发），稳定性靠模型自己的推理。 */
export const GEN_TEMPERATURE = 0.8;
export const VERIFY_TEMPERATURE = 0.1;

/** 简单的并发闸门：同时最多 n 个任务 */
export const limiter = (n: number) => {
  let active = 0;
  const queue: (() => void)[] = [];
  const next = () => {
    if (active >= n || !queue.length) return;
    active++;
    queue.shift()!();
  };
  return <T>(task: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      queue.push(() => {
        task()
          .then(resolve, reject)
          .finally(() => {
            active--;
            next();
          });
      });
      next();
    });
};

/** 防抄袭语料：所有示范题（含格式示范）+ 题库里的语法题 + 最近做过的题 */
export const cloneCorpus = (): CloneCorpus => {
  const corpus = new CloneCorpus();
  const examples = [...SKILLS.flatMap((sk) => sk.examples), ...Object.values(FORMAT_EXAMPLES)];
  for (const ex of examples) corpus.add(ex.text, ex.gaps.flatMap((g) => [g.answer, ...(g.options || []), g.wrong || '']));
  for (const e of bank.list('grammar')) corpus.addItem(e.item);
  for (const t of store.recentAiTexts()) corpus.add(t);
  return corpus;
};

export const genTokens = (slots: Slot[]) => Math.min(16000, 900 + slots.reduce((n, s) => n + (s.format === 'cloze' ? 900 : 480), 0));

/** 审题模型：设置里单独指定了就用它 */
export const verifySettingsOf = (settings: AiSettings, override?: string): AiSettings => {
  const m = (override ?? (store.settings.grammar as { verifyModel?: string })?.verifyModel ?? '').trim();
  return m ? { ...settings, model: m } : settings;
};

export interface GenJob {
  /** 还没有题的出题位 */
  slots: Slot[];
  level: Level;
  settings: AiSettings;
  verifySettings: AiSettings;
  verify: boolean;
  signal: AbortSignal;
  /** 错题变式：重出时不换语境 */
  variants: boolean;
  /** 已有题目的 id（小写），防止同组撞题 */
  seen: Set<string>;
  /** 本组已有的题干（写进提示词，让模型换情节） */
  avoid: string[];
  corpus: CloneCorpus;
  /** 实验：先构思再出题 */
  brainstorm?: boolean;
}

export interface GenHooks {
  /** 调用方的这一组还在（换组 / 离开后为 false） */
  alive: () => boolean;
  /** 流式解析出新题：add = 直接进组的题（不审题时），pending = 送审的题数 */
  onStream: (add: Item[], pending: number) => void;
  /** 一道送审的题有了结果：item = 通过（或审题请求出错、标记未审）；null = 没通过 */
  onVerified: (item: Item | null) => void;
  onReject: (code: RejectCode) => void;
  onNote: (note: string) => void;
  /** 复核模型用不了：这一组剩下的题不再复核 */
  onVerifierDown: (why: string) => void;
}

/**
 * 跑完一组出题位。网络错误、取消会抛出（AbortError），由调用方决定怎么收尾。
 * 返回仍然空着的出题位数。
 */
export const generateSlots = async (job: GenJob, hooks: GenHooks): Promise<number> => {
  const { slots: open, level, settings, verifySettings, signal, seen, avoid, corpus } = job;
  const keyOf = (it: Item) => it.id.toLowerCase();
  const verifyGate = limiter(3);
  let failedVerify = 0;
  /** 复核接口：一开始就说 Key、模型名不对，或者连着 3 题请求失败、回复看不懂，就不再发 */
  let verifierDown = false;
  let verifierOk = false;
  let verifierFails = 0;
  /** 连着几次回复看不懂 */
  let unreadable = 0;
  const stopVerifying = (why: string) => {
    if (verifierDown) return;
    verifierDown = true;
    if (hooks.alive()) hooks.onVerifierDown(why);
  };
  /** 出好的题都存进题库（不管这一组最后用没用上） */
  const archive = (item: Item) => bank.addGrammar(item, { model: settings.model, verifier: job.verify ? verifySettings.model : undefined });

  /** 审题：通过 → 进组；没通过 → 该位重新出；网络出错 → 不审了，直接进组（标记未审） */
  const verifyItem = (item: Item, slotState: { filled: boolean }) =>
    verifyGate(async () => {
      if (signal.aborted) return;
      let accepted: Item | null = verifierDown ? { ...item, verified: false } : null;
      // 审题请求本身出错时再试一次；仍出错就放行，并标记“未审”（界面上看得到）
      for (let attempt = 0; attempt < 2 && !accepted; attempt++) {
        try {
          const text = await streamChat({
            settings: verifySettings,
            system: VERIFY_SYSTEM,
            messages: [{ role: 'user', content: buildVerifyPrompt(item) }],
            signal,
            temperature: VERIFY_TEMPERATURE,
            // 推理模型会先输出思考过程，留足余量，免得 JSON 被截断而误判不通过
            maxTokens: 2400,
          });
          verifierOk = true;
          verifierFails = 0;
          const res = parseVerify(text, item);
          unreadable = res.code === 'unparsable' ? unreadable + 1 : 0;
          if (unreadable >= 3) {
            stopVerifying('复核模型的回复无法识别');
            accepted = { ...item, verified: false };
          } else if (res.pass) accepted = { ...item, verified: true };
          else {
            failedVerify++;
            if (hooks.alive()) hooks.onReject(res.code || 'mismatch');
          }
          break;
        } catch (e) {
          if ((e as Error)?.name === 'AbortError') return;
          if (attempt === 0 && !isFinalError(e)) continue;
          accepted = { ...item, verified: false };
          if ((isConfigError(e) && !verifierOk) || ++verifierFails >= 3) stopVerifying(explainAiError(e));
        }
      }
      if (accepted) archive(accepted);
      if (!hooks.alive()) return;
      if (accepted) slotState.filled = true;
      else avoid.push(item.text);
      hooks.onVerified(accepted);
    });

  const state = new Map<Slot, { filled: boolean }>(open.map((s) => [s, { filled: false }]));
  for (let round = 0; round < 3; round++) {
    if (!hooks.alive()) break;
    const need = open.filter((s) => !state.get(s)!.filled);
    if (!need.length) break;
    // 重出的位换一组场景和名词，免得模型写出同一道题
    const asked = round === 0 ? need : need.map((s) => (job.variants || s.ref ? s : reseedSlot(s, level)));
    const parser = new JsonObjectStream('slot');
    const taken = new Set<number>();
    const checks: Promise<void>[] = [];
    let produced = 0;
    let seq = 0;
    /** 题号从几开始：有的模型从 0 数 */
    let first = 1;
    failedVerify = 0;
    const broke: unknown = await streamChat({
      settings,
      system: GEN_SYSTEM,
      messages: [{ role: 'user', content: buildGenPrompt(asked, level, avoid.slice(-40), { brainstorm: job.brainstorm }) }],
      signal,
      temperature: GEN_TEMPERATURE,
      maxTokens: genTokens(need) + (job.brainstorm ? need.length * 160 : 0),
      onRetry: (_n, wait, why) => hooks.onNote(`${why}，${Math.round(wait / 1000)} 秒后重试`),
      onText: (delta) => {
        if (!hooks.alive()) return;
        const add: Item[] = [];
        let pendingAdd = 0;
        for (const obj of parser.push(delta)) {
          // 模型没写题号时按顺序对
          seq++;
          const given = (obj as { slot?: unknown })?.slot;
          if (seq === 1 && given !== undefined && Number(given) === 0) first = 0;
          const n = given === undefined ? seq : Number(given) - first + 1;
          if (!Number.isInteger(n) || n < 1 || n > need.length || taken.has(n)) continue;
          const slot = need[n - 1];
          taken.add(n);
          const item = normalizeItem(obj, slot, level);
          if (!item) {
            hooks.onReject('invalid');
            continue;
          }
          produced++;
          const key = keyOf(item);
          if (seen.has(key) || isClone(item, corpus)) {
            hooks.onReject('clone');
            continue;
          }
          if (optionLengthLeak(item)) {
            hooks.onReject('length');
            continue;
          }
          if (item.format === 'choice' && raSeClash(item.gaps[0].options || [])) {
            hooks.onReject('twoRight');
            continue;
          }
          seen.add(key);
          corpus.addItem(item);
          avoid.push(item.text);
          const st = state.get(slot)!;
          if (job.verify) {
            pendingAdd++;
            checks.push(verifyItem(item, st));
          } else {
            st.filled = true;
            archive(item);
            add.push(item);
          }
        }
        if (add.length || pendingAdd) hooks.onStream(add, pendingAdd);
      },
    }).then(
      () => null,
      (e) => e,
    );
    if ((broke as Error)?.name === 'AbortError') throw broke;
    // 断流、截断：先等在途的复核，已经出过题就进下一轮补缺
    await Promise.all(checks);
    if (!hooks.alive()) break;
    if (broke && (produced === 0 || round === 2)) throw broke;
    if (produced === 0 && round > 0) break;
    const missing = open.filter((s) => !state.get(s)!.filled).length;
    if (missing && round < 2) hooks.onNote(failedVerify ? `${failedVerify} 题未通过复核，正在重新生成` : `还差 ${missing} 题，正在生成`);
  }
  return open.filter((s) => !state.get(s)!.filled).length;
};
