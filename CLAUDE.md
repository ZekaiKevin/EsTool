# 西语助手（EsTool）

给西语专业学生用的离线学习工具（专四 / 专八 / DELE）：单词默写、变位和时态时间轴、AI 语法练习与模拟考、期末卷和真题卷、DELE 听力 / 阅读、翻译、题库。React 19 + TypeScript + Tailwind v4，esbuild 打包成**一个 HTML 文件**（`dist/index.html`），双击即用，数据存在浏览器 IndexedDB。

## 和用户协作
- 用中文回复。用户是西语专业学生，会直接在 Antigravity / 浏览器里用成品。
- 界面文案极简，改任何界面文字前先读 `docs/copy.md`。不要 AI 腔、不要过度注释和解释。
- 大的界面改动先出设计稿给用户看；小改动或用户明确要求的直接改代码。
- 不编造考试数据（真题分值、题量、年份等），拿不准就说明。
- 省 token；用户没要求时不开子代理。
- 版本号在 `package.json`，每次交付递增；改了什么写进 `CHANGELOG.md`。

## 命令
```
npm install
npm run build        # → dist/index.html
npm test             # node:test + tsx，tests/*.test.ts
npm run typecheck    # 先 npm install；要求 0 错误
npm run e2e -- <截图目录>   # Playwright 端到端（e2e/run.mjs），页面地址带 ?e2e 时才暴露 window.__xiyu
```
第一次跑 e2e 前装浏览器：`npx playwright install chromium`。

## 交付
- 改完：`npm test`、`npm run typecheck`、e2e 都通过，再 `npm run build`。
- 给用户：`西语助手.html`（= dist/index.html）；需要源码包时打成 `西语助手-源码.zip`，顶层目录 `西语助手/`，不含 node_modules、e2e-shots、.git，含 dist/index.html。
- 现在代码在 GitHub 上，提交前确认没有 API Key、个人信息（仓库是公开的）。
- 分支：`main` 一直是能交付的版本。大改动开分支，合并后就删。

## 硬性约束
- API Key 默认不进 URL、不进备份文件；只有用户主动勾选“存档包含 Key”时才写入。
- 不抓取付费墙内容（如 El País）。
- 用户的个人信息只用于识别，不经同意不发给任何外部服务。

## 先读哪份文档
| 要改 | 先读 |
| --- | --- |
| 任何代码 | `docs/architecture.md` 里对应的那一节 |
| 界面文字 | `docs/copy.md` |
| 动画 | `docs/motion.md` |
| 语法出题、审题 | `docs/grammar-v2.md` |
| DELE 听力 | `docs/listening.md` |
| 题库文件、任务包 | `tools/<哪一种>/README.md` |

最容易踩的几条（细节在 `docs/architecture.md`）：
- `DB_VERSION` 保持 4，要存新东西放进 `kv` 或现有的表。
- 改过题的题库文件要加 `rev`，不然已经导入的人拿不到新内容。
- 导入只有一个入口（资料库页，`src/lib/import`）；改了文件格式，`formats.ts` 的示例和测试一起改。
- 开新的一组之前先 `await mayReplace(哪一种)`，不然会悄悄顶掉没做完的那组。
- 答题页改完要在 1366×625、390×844、360×640 上各看一遍。

## 题库数据与工具
- `data/`：题库导入文件，在资料库页导入。阅读、翻译第 1 批由 gemini-neon 出题，没做复核；阅读选择题正确项偏长的 441 题已用修改包改过（最长项是答案的比例降到 27–37%）。期末听力第 1–3 套含虚拟过去完成时，标备用；期末语法第 6–15 套经过两人盲审。
- `tools/listen-bank/`、`tools/read-bank/`、`tools/trans-bank/`、`tools/confuse-bank/`：任务包流水线（Antigravity 里的模型按派单表出题 → 检查脚本 → 复核 → 转成导入文件）。转换用软件自己的校验函数（`tools/ts-load.cjs` 加载 src/lib）。任务包生成在 `tools/packs/`，不进仓库。
- `tools/final-listen/`、`tools/final-grammar/`：期末卷的转换脚本。
- `tools/course-bank/`：课内翻译的整理要求（给 Antigravity）。
- `tools/library/`：词库转换、内置词库重做、从 kaikki.org 数据导出动词变位。
- `tools/bank_import_test.mjs`：在真实页面里导入阅读、翻译题库并从题库开练。
- 语法题库当时的转换脚本没有保留，需要时按 `normalizeItem` 和过滤器重写。
