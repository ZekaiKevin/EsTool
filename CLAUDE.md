# 西语助手（EsTool）

给西语专业学生用的离线学习工具（专四 / 专八 / DELE）：单词默写、变位、AI 语法练习与模拟考、DELE 听力 / 阅读、翻译、题库。React 19 + TypeScript + Tailwind v4，esbuild 打包成**一个 HTML 文件**（`dist/index.html`），双击即用，数据存在浏览器 IndexedDB。

## 和用户协作
- 用中文回复。用户是西语专业学生，会直接在 Antigravity / 浏览器里用成品。
- 界面文案极简，改任何界面文字前先读 `docs/copy.md`。不要 AI 腔、不要过度注释和解释。
- 大的界面改动先出设计稿给用户看；小改动或用户明确要求的直接改代码。
- 不编造考试数据（真题分值、题量、年份等），拿不准就说明。
- 省 token；用户没要求时不开子代理。
- 版本号在 `package.json`，每次交付递增；`README.md` 的更新说明停在 v14，较旧。

## 命令
```
npm install
npm run build        # → dist/index.html
npm test             # node:test + tsx，tests/*.test.ts
npm run typecheck    # tsc 有一批已知噪音，见下
npm run e2e -- <截图目录>   # Playwright 端到端（scripts/e2e.mjs），页面地址带 ?e2e 时才暴露 window.__xiyu
```
tsc 噪音过滤：`npx tsc --noEmit 2>&1 | grep "^src\|^tests" | grep -v "TS7026\|TS7006\|TS7031\|TS2307\|TS7016\|TS2875\|TS2503\|TS7053\|key: \|ErrorBoundary"`

## 交付
- 改完：`npm test`、过滤后的 tsc、e2e 都通过，再 `npm run build`。
- 给用户：`西语助手.html`（= dist/index.html）；需要源码包时打成 `西语助手-源码.zip`，顶层目录 `西语助手/`，不含 node_modules、e2e-shots、.git，含 dist/index.html。
- 现在代码在 GitHub 上，提交前确认没有 API Key、个人信息（仓库是公开的）。

## 硬性约束
- API Key 默认不进 URL、不进备份文件；只有用户主动勾选“存档包含 Key”时才写入。
- 不抓取付费墙内容（如 El País）。
- 用户的个人信息只用于识别，不经同意不发给任何外部服务。

## 结构要点
- `src/lib/ai`：出题、审题、提示词、AI 客户端。`src/lib/tts`：Gemini 语音（含 gemini-3.8-flash-lite-tts）。
- `src/lib/listen`：DELE 听力。`model.ts` 的 `TASKS` 定义 A2 / B1 各部分（段数、题数、词数、说话人、kind = mc / speaker / bank）；`parse.ts` 的 `normalizeTask` 是模型输出 → `TaskContent` 的唯一入口（导入题库也走它）。
- `src/lib/bank`：题库，独立的 IndexedDB `xiyu-bank`（entries / audio / meta），不进日常备份。
  - 条目 kind：grammar（id `g:`）、passage（`p:`）、listen（`l:`）、read（`r:`）、trans（`t:`）。
  - 抽题顺序：上次做错 → 没做过（按 t 先进先出）→ 做对且过了 7 天冷却。翻译 ≥ 7 分算做对。
  - 来源偏好 SourcePref：mode = ai / bank / mix，scope = new / wrong / all，默认 mix / new。
  - 导入文件格式 `{format:'xiyu-bank', version:1, kind, exportedAt, entries}`；同 id 再导入只合并作答记录，不覆盖内容。
  - 听力条目可以不带录音：练习时现合成，合成结果存回题库。
- `src/features/*`：各页面。`src/app`：路由和外壳。

## 题库数据与工具
- `data/语法题库-3511题.json`、`data/听力题库-270份.json`：已审过的题库导入文件（设置 → 题库 → 导入题库）。
- `tools/listen-bank/`：听力题库任务包流水线（Antigravity 里的模型按派单表出题 → 检查脚本 → 盲答复核 → 转成导入文件），见该目录 README。
- `tools/confuse-bank/`：易混词任务包（选择模式的干扰项数据），见该目录 README。结果是易混词文件 `{format:'xiyu-confuse',version:1,library,items:{词id:{confuse,avoid}}}`，词库管理里单独导入，和例句文件一样按词 id 挂到词库（store.confusables，进备份，删词库一起删）；`data/易混词-第二册-1100词.json` 是自带词库的。
- 单词默写有两种模式（VocabPrefs.mode = type 默写 / choice 选择），方向是子选项。选择题的干扰项在 `src/lib/spanish/choice.ts`：硬规则（意思重叠、同一西语词、词性）+ 来源优先级（自己混过的 Card.confused → 易混词文件，avoid 里的词不出 → 拼写像的 → 同课相邻课 → 同词性）。
- 语法题外部格式 `{format:'xiyu-grammar', version:1, model, skill, items:[…]}`，经 `normalizeItem` 和过滤器（相似度、选项长度泄题、ra/se 冲突）转换；当时的转换脚本没有保留，需要时按这些函数重写。
