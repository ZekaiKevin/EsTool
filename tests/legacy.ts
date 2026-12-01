// 从旧版 raw_bundle.jsx 中抽出纯函数片段，在 Node 沙箱里执行，供对拍测试使用。
// 旧版源码不随工程发布；路径可用环境变量 LEGACY_BUNDLE 指定，不存在时对拍测试会自动跳过。
import fs from 'node:fs';
import vm from 'node:vm';

export const LEGACY_PATH = process.env.LEGACY_BUNDLE || '/home/claude/src/official 13/raw_bundle.jsx';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const loadLegacy = (): Record<string, any> | null => {
  if (!fs.existsSync(LEGACY_PATH)) return null;
  const lines = fs.readFileSync(LEGACY_PATH, 'utf8').split('\n');
  const find = (re: RegExp, from = 0) => {
    for (let i = from; i < lines.length; i++) if (re.test(lines[i])) return i;
    throw new Error(`legacy marker not found: ${re}`);
  };
  // 片段 1：工具库 → 变位表组件之前（全部是纯函数）
  const a0 = find(/const fisherYatesShuffle = /);
  const a1 = find(/const ConjugationTable = memo/);
  // 片段 2：AI 考点常量 → 题目校验
  const b0 = find(/const TOPICS = \[/);
  const b1 = find(/const COUNT_PRESETS = /);
  const c0 = find(/const typeDescZh = /);
  const c1 = find(/const escapeHtml = /);
  const code = [
    lines.slice(a0, a1).join('\n'),
    lines.slice(b0, b1).join('\n'),
    lines[find(/const DEFAULT_AI_TOPIC = /)],
    lines.slice(c0, c1).join('\n'),
    `module.exports = { parseVocabData, parseVerbData, getVocabCategory, deriveGerund, deriveParticiple, deriveFutureImperfect,
      classifyVerbRegularity, buildRegularForms, findOrBuildVerbObject, checkStrictMatch, checkMeaningMatch, checkSpanishCandidates,
      diagnoseVerbAnswer, normalizeAnswer, normalizeAiQuestion, checkAiAnswer, checkAiBlankAnswers, normalizeAiTopic, splitSpanishHeadwordVariants };`,
  ].join('\n');
  const sandbox: Record<string, unknown> = {
    module: { exports: {} },
    window: {},
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 },
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'legacy-raw_bundle.jsx' });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (sandbox.module as any).exports;
};
