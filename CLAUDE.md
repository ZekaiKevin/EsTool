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
npm run typecheck    # 先 npm install；要求 0 错误
npm run e2e -- <截图目录>   # Playwright 端到端（scripts/e2e.mjs），页面地址带 ?e2e 时才暴露 window.__xiyu
```
第一次跑 e2e 前装浏览器：`npx playwright install chromium`。

## 交付
- 改完：`npm test`、`npm run typecheck`、e2e 都通过，再 `npm run build`。
- 给用户：`西语助手.html`（= dist/index.html）；需要源码包时打成 `西语助手-源码.zip`，顶层目录 `西语助手/`，不含 node_modules、e2e-shots、.git，含 dist/index.html。
- 现在代码在 GitHub 上，提交前确认没有 API Key、个人信息（仓库是公开的）。

## 硬性约束
- API Key 默认不进 URL、不进备份文件；只有用户主动勾选“存档包含 Key”时才写入。
- 不抓取付费墙内容（如 El País）。
- 用户的个人信息只用于识别，不经同意不发给任何外部服务。

## 结构要点
- `src/lib/db`：主库 `xiyu-assistant` 和存取。
  - `DB_VERSION` 保持 4：升了以后，还在用旧版 HTML 的地方会打不开库，并可能拿空数据盖掉存档。要存新东西，放进 `kv` 或现有的表。
  - 写入都走 `idb.ts` 的 `WriteQueue`：写不进去整批放回重试，断开了重连，坏记录只跳过自己。出错由 `health.ts` 报到顶部的提示条。小库（题库、听力、词典、语料、翻译）用 `side.ts`。
  - 读库失败时不能写：`store.loadError` 有值，`src/app/Guard.tsx` 只留“重试 / 导出 / 临时使用”。
  - 导入先用 `validate.ts` 逐条检查，再和本机的合并，较新的为准。设置一块一块取：一边没改过的用另一边的，都改过的看 `settingsAt`；接口地址变了就清掉 Key。
  - 同时只有一个标签页在工作（`src/app/tab.ts`，Web Locks）。让出去的那页 `stopWriting()`，还有没写进去的就停在“导出备份”那一屏。
  - 自动存档（`archive.ts`）记着自己上次写完时每个文件的修改时间（`memo`）。对不上就是别处改过（网盘同步、换电脑）：里面有本机没有的，备份和题库改名留一份，月记录并进来。
  - 做到一半的练习存在 `xiyu-listen` 的 `runs` 表（`runSaver`），首页和开始页的 `ResumeStrip` 可以继续。
- `src/lib/spanish/judge.ts`：单词判分（按义项、冠词、照抄显示的写法、近义词提示）。`verbs.ts`：变位推导、判分和诊断；词库可以给动词写 `gerund`、`participle`，不写就按规则推。
- `src/lib/ai`：出题、审题、提示词、AI 客户端。
  - `client.ts` 里按模型名处理各家差别（发不发 temperature、默认思考的上限），新模型改 `omitsTemperature` / `thinksByDefault`。认不出的参数错误会去掉可选参数再试。
  - `onText` 是边收边用，断了不能从头重来；只看进度的用 `onProgress`，断了、截断了会自动重来。
  - 用量按天记在 `usage.ts`（kv `usage`），设置页显示。模型写法不一的值（是否、分数）用 `reply.ts` 读。
- `src/lib/tts`：Gemini 语音（含 gemini-3.8-flash-lite-tts）。
- `src/lib/listen`：DELE 听力。`model.ts` 的 `TASKS` 定义 A2 / B1 各部分（段数、题数、词数、说话人、kind = mc / speaker / bank）；`parse.ts` 的 `normalizeTask` 是模型输出 → `TaskContent` 的唯一入口（导入题库也走它）。
- `src/lib/bank`：题库，独立的 IndexedDB `xiyu-bank`（entries / audio / meta），不进日常备份。
  - 条目 kind：grammar（id `g:`）、passage（`p:`）、listen（`l:`）、read（`r:`）、trans（`t:`）、final（`f:`，期末听力，一套一条，只从导入文件来）、fgram（`fg:`，期末语法单选，一套一条，只从导入文件来）、course（`c:<课本>:<课>:<句>`，课内翻译，一句一条，只从导入文件来）。
  - 抽题顺序：上次做错 → 没做过（按 t 先进先出，同时入库的随机）→ 做对且过了 7 天冷却。翻译 ≥ 7 分算做对。模拟卷先按考点权重分名额。
  - 来源偏好 SourcePref：mode = ai / bank / mix，scope = new / wrong / all，默认 mix / new。
  - 导入文件格式 `{format:'xiyu-bank', version:1, kind, exportedAt, entries}`；同 id 再导入只合并作答记录，不覆盖内容（fgram、course 例外：题目以文件为准）。fgram 每题 3–4 个选项、一个空，不填写 `/` 或 `-`；`prep`、`mix` 至少一部分有题；真题卷的 `set` 填年份，界面显示成“2014 年”。一题不合格整套跳过，提示里写明是哪一题、为什么。**改过题的文件要加 `rev`（从 1 起，每次更新加一）**：比已导入的大，就换成文件里的内容，作答记录照留；`removed: [id…]` 里的题会从题库和错题本里删掉（改了语法题干，id 会变，旧 id 要放进来）。
  - 导入入口只有设置 → 题库 → 导入题库；翻译句子的单独格式 `{sentences:[…]}` 也从这里进。
  - 听力条目可以不带录音：练习时现合成，合成结果存回题库。`audio` 里没记的段一律算没有录音；更新题库时台词变了的段会从 `audio` 里去掉。
- `src/lib/final`：期末模拟听力（听力理解 + 听译 + 听写）。`model.ts` 的 `normalizeFinalContent` 校验导入内容，`finalTtsRequest` 生成合成请求；`dictado.ts` 是听写判分（数字整个算一处；从细则原文里读“阿拉伯数字每处扣 …”“写成 … 不扣分”）。页面在 `src/features/final`（`/listen/final`）。
- 期末语法单选：语法练习页的「期末模拟」分页，复用模拟考试的作答页和成绩单（`PAPERS.final`，介词 + 综合，不调 AI）。`src/lib/ai/finalExam.ts` 的 `normalizeFinalGrammar` 校验导入内容。
- 课内翻译：翻译页的「课内」分页（`settings.translate.tab`），课本课后的中译西。选课和单词默写一样：课本单选 / 多选（`CoursePrefs.books / multi`），每本一条课次条（`ranges`，点起点再点终点），`pickCourse` 按选书顺序再按课、句。导入文件是简单格式 `{format:'xiyu-bank', version:1, kind:'course', book, entries:[{lesson, no, zh, es, ref, alt?, note?}]}`（ref = book / teacher / ai，参考译文的来源），`src/lib/translate/course.ts` 的 `normalizeCourseFile` 转成条目；练习时 `toSentence` 转成 TransSentence（带 `course`），走句子翻译的作答页和成绩页。批改两种：AI（`buildGradePrompt` 的课内分支：课本 / 老师的译文是标准答案，和课本不同但也对的放 `variants`）和自己对照（state `reveal` → 记住了 / 没记住，不调 AI）。格式说明在 `tools/course-bank/README.md`（给 Antigravity）。
- `src/features/*`：各页面。`src/app`：路由和外壳。

## 题库数据与工具
- `data/语法题库-3511题.json`、`data/听力题库-270份.json`、`data/阅读题库-420份.json`、`data/翻译题库-960句.json`：题库导入文件（设置 → 题库 → 导入题库）。阅读、翻译第 1 批由 gemini-neon 出题，没做复核；阅读选择题正确项偏长的 441 题已用修改包改过（最长项是答案的比例降到 27–37%）。
- `data/期末听力-6套.json`：期末模拟听力 6 套（第 1–3 套含虚拟过去完成时，标备用）；`data/期末听力-第7-12套.json`：第 7–12 套。都由 `tools/final-listen/convert.mjs` 从出卷用的 final.json 转成，见该目录 README。
- `data/期末语法-15套.json`：期末语法单选 15 套（每套介词 10 + 综合 30，带解析；第 6–15 套经过两人盲审），由 `tools/final-grammar/convert.mjs` 从同目录的 `sets.json` 转成，见该目录 README。
- `tools/listen-bank/`：听力题库任务包流水线（Antigravity 里的模型按派单表出题 → 检查脚本 → 盲答复核 → 转成导入文件），见该目录 README。
- `tools/read-bank/`、`tools/trans-bank/`：阅读（7 包）、翻译（4 包）题库任务包，流程同听力；阅读盲答复核，翻译逐句审校。转换用软件自己的 `normalizeRead` / `parseGenObject`（`tools/ts-load.cjs` 加载 src/lib）。`tools/bank_import_test.mjs` 在真实页面里导入并从题库开练。任务包生成在 `tools/packs/<listen|read|trans>/`（不进仓库）。
- `tools/confuse-bank/`：易混词任务包（选择模式的干扰项数据），见该目录 README。结果是易混词文件 `{format:'xiyu-confuse',version:1,library,items:{词id:{confuse,avoid}}}`，词库管理里单独导入，和例句文件一样按词 id 挂到词库（store.confusables，进备份，删词库一起删）；`data/易混词-第二册-1100词.json` 是自带词库的。
- 单词默写有两种模式（VocabPrefs.mode = type 默写 / choice 选择），方向是子选项。选择题的干扰项在 `src/lib/spanish/choice.ts`：硬规则（意思重叠、同一西语词、词性）+ 来源优先级（自己混过的 Card.confused → 易混词文件，avoid 里的词不出 → 拼写像的 → 同课相邻课 → 同词性）。
- 选择题判定（`settings.choiceJudge`：pick 立即 / confirm 确认后 / end 做完后）管单词选择模式和语法单选。end 时逐题照常记录，但不给对错、不出声，进度条用中性的 `done` 段，结果页错题带解析（`Session.late`）。
- 键盘：“算我对”是 Ctrl / ⌘ + Enter，可以撤销；Tab 留给浏览器。答错后 400 毫秒内不进下一题（`useLookPause`），按住 Enter 不连跳。成绩页“重练”靠 `SessionItem.ref`（卡片 id 或题目 id）找回刚错的题。
- 开新的一组会顶掉没做完的那组，开始前先 `await mayReplace(kind)`（`features/ResumeStrip.tsx`）。
- 成绩页的大数字用 `RollNumber`（`features/common.tsx`，拆分规则在 `src/lib/score.ts`）：逐位滚动，分数固定三位。
- 单词例句按词库存（`store.examples`，词库 id → 词 id），练习时跨词库共用：`store.practiceExamples` → `src/lib/spanish/sharedExamples.ts`，同词头（只看第一个形式，不看 acceptedEs，里面有同义词）且释义对得上（`sameMeaning`；例句写了 sense 就按那个义项比）的例句和自己的隔一句轮着出。统计、导出仍只算本词库的（`examplesFor`）。
- 语法题外部格式 `{format:'xiyu-grammar', version:1, model, skill, items:[…]}`，经 `normalizeItem` 和过滤器（相似度、选项长度泄题、ra/se 冲突）转换；当时的转换脚本没有保留，需要时按这些函数重写。
