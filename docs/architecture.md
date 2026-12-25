# 结构要点

改哪一块就读哪一节。界面文字看 [copy.md](copy.md)，动画看 [motion.md](motion.md)，语法出题的设计看 [grammar.md](grammar.md)，DELE 听力看 [listening.md](listening.md)。

```
src/
  main.tsx            入口：先读回没做完的练习，再打开数据库
  app/                外壳、路由（hash + View Transitions）、标签页锁、音效和朗读
  components/         基础组件（ui.tsx）、动效部件（motion.tsx）、图标
  features/           各页面，一个目录一块；shared/ 是几块共用的：launch.ts 直接开一组，ResumeStrip.tsx 没做完的练习，setupParts.tsx 开始页的部件
  lib/                不碰界面的逻辑：spanish 判分和变位，srs 间隔复习，ai 出题，listen / read / translate / final 各类卷子，bank 题库，db 存取，import 导入，tts 语音，dict 词典
  data/               内置词库、常用动词表
```

## 存取（`src/lib/db`）

- 主库 `xiyu-assistant`。`DB_VERSION` 保持 4：升了以后，还在用旧版 HTML 的地方会打不开库，并可能拿空数据盖掉存档。要存新东西，放进 `kv` 或现有的表。
- 写入都走 `idb.ts` 的 `WriteQueue`：写不进去整批放回重试，断开了重连，坏记录只跳过自己。出错由 `health.ts` 报到顶部的提示条。小库（题库、听力、词典、文章、翻译句子）用 `side.ts`。
- 读库失败时不能写：`store.loadError` 有值，`src/app/Guard.tsx` 只留“重试 / 导出 / 临时使用”。
- 合并备份先用 `validate.ts` 逐条检查，再和本机的合并，较新的为准。设置一块一块取：一边没改过的用另一边的，都改过的看 `settingsAt`；接口地址变了就清掉 Key。
- 同时只有一个标签页在工作（`src/app/tab.ts`，Web Locks）。让出去的那页 `stopWriting()`，还有没写进去的就停在“导出备份”那一屏。
- 自动存档（`archive.ts`）记着自己上次写完时每个文件的修改时间（`memo`）。对不上就是别处改过（网盘同步、换电脑）：里面有本机没有的，备份和题库改名留一份，月记录并进来。
- 做到一半的练习存在 `xiyu-listen` 的 `runs` 表（`runSaver`），首页和开始页的 `ResumeStrip` 可以继续。

## 导入（`src/lib/import`、`features/library`）

- 全应用只有一个入口：资料库页（`/library`）的 `ImportCard`；文件拖进窗口（`DropLayer`）和设置 → 数据里的“导入备份”也走同一个 `runImport`。
- `sniff` 看内容认文件，不看文件名：词库、例句、易混词、题库、词典、文章、备份。JSON 坏了指出第几行、那里写的什么。变形表没有外壳，又会换掉整张旧表，所以要求两边都是西语单词，别的扁平 JSON 不收。
- 读文件一律用 `src/lib/readFile.ts`，`.gz` 会先解压。
- `importFiles` 每个文件给一行结果；`problems` 是全部不合格的地方，“复制问题”用。先导词库，例句、易混词才有地方挂；备份最后。
- 选了整个存档文件夹：每天的备份取最新一份，加上存档时特意改名留下的（`…-HHMM.json`）；题库和它的录音一起导；`听力录音/` 是给人听的，不导。
- `formats.ts` 是各种文件的格式说明，页面上能整段复制给整理文件的 AI。每个示例在 `tests/import.test.ts` 里真的导入一遍，改格式时两边一起改。

## 单词和变位（`src/lib/spanish`）

- `judge.ts`：单词判分（按义项、冠词、照抄显示的写法、近义词提示）。`verbs.ts`：变位推导、判分和诊断；词库可以给动词写 `gerund`、`participle`，不写就按规则推。
- 单词默写两种模式（`VocabPrefs.mode` = type 默写 / choice 选择），方向是子选项。选择题的干扰项在 `choice.ts`：硬规则（意思重叠、同一西语词、词性）+ 来源优先级（自己混过的 `Card.confused` → 易混词文件，avoid 里的词不出 → 拼写像的 → 同课相邻课 → 同词性）。
- 单词例句按词库存（`store.examples`，词库 id → 词 id），练习时跨词库共用：`store.practiceExamples` → `sharedExamples.ts`，同词头（只看第一个形式，不看 acceptedEs，里面有同义词）且释义对得上（`sameMeaning`；例句写了 sense 就按那个义项比）的例句和自己的隔一句轮着出。统计、导出仍只算本词库的（`examplesFor`）。
- 时态时间轴（`tenseAxis.ts`、`features/verb/AxisSetup.tsx`）：主句在现在 5 个位置、在过去 4 个位置，每个位置对应陈述式和虚拟式的时态（按《Nueva gramática de la lengua española》24.1 的对应）。`also` 是另一种也说得通的时态，算对并提示更常用的；`by` 是“到那时已经做完”。句子由 `AXIS_PHRASES`（`src/data/axisVerbs.ts`）和触发词拼出来，不调 AI；`AXIS_VERB_TABLE` 是 33 个常用动词的变位，词库里没有这个动词时用它。

## AI（`src/lib/ai`）

- `client.ts` 里按模型名处理各家差别（发不发 temperature、默认思考的上限），新模型改 `omitsTemperature` / `thinksByDefault`。认不出的参数错误会去掉可选参数再试。
- `onText` 是边收边用，断了不能从头重来；只看进度的用 `onProgress`，断了、截断了会自动重来。
- 用量按天记在 `usage.ts`（kv `usage`），设置 → AI 接口里显示。模型写法不一的值（是否、分数）用 `reply.ts` 读。
- 语法题外部格式 `{format:'xiyu-grammar', version:1, model, skill, items:[…]}`，经 `normalizeItem` 和过滤器（相似度、选项长度泄题、ra/se 冲突）转换。
- `src/lib/tts`：默认走出题的接口，只填语音模型名；也可以单独填地址和 Key。格式自动识别，依次试 Gemini 原生（`:generateContent`）→ OpenAI 兼容（`/chat/completions` + `modalities: audio`）→ OpenAI 语音接口（`/audio/speech`），试通的记下来。后两种不能一次合成双人对话，按说话人逐句合成再拼，句间停 0.45 秒。Fish Audio 走它的 `/compat`，声线换成填的 ID。

## 听力（`src/lib/listen`、`src/lib/final`）

- `model.ts` 的 `TASKS` 定义 DELE A2 / B1 各部分（段数、题数、词数、说话人、kind = mc / speaker / bank）；`parse.ts` 的 `normalizeTask` 是模型输出 → `TaskContent` 的唯一入口（导入题库也走它）。
- 期末听力（听力理解 + 听译 + 听写）：`final/model.ts` 的 `normalizeFinalContent` 校验导入内容，`finalTtsRequest` 生成合成请求；`dictado.ts` 是听写判分（数字整个算一处；从细则原文里读“阿拉伯数字每处扣 …”“写成 … 不扣分”）。页面在 `features/final`（`/listen/final`）。
- 播放：`features/listen/player.ts` 的 `playOne` 没放出来会返回原因（没有录音 / 录音坏了 / 浏览器拦截），调用的地方要停下来说明，给“重新合成”“继续”“跳过”，不能当成放完了。播放元素全应用只有一个，被后一次顶掉的不能再去停它（`turn`）。

## 阅读、翻译

- 阅读：结构在 `read/model.ts` 的 `PAPERS`。DELE A2 / B1 核对过官方样卷，**专四、专八的结构没有核实**。长文、段落还原优先用导入的真实文章，不够才由 AI 写；DELE 的短文一律 AI 写。
- 阅读出题：程序指定题型 → 出题 → 程序检查（证据句能在原文找到、正确项不照抄、挖空句原样定位，见 `read/parse.ts`）→ 不看原文盲做，猜对太多就作废 → 复核 → 最多 3 轮，还有分歧的两个答案都给分。
- 句子翻译：来源依次是题库 → 西译中用导入文章里的真实句子 → AI 现出。每句 2–4 个要点，批改时逐条判断，每漏一个要点上限降 2 分，7 分以上算过关。标记“批改有问题”的不计入平均分。
- 课内翻译：翻译页的“课内”分页（`settings.translate.tab`），课本课后的中译西。课本单选 / 多选（`CoursePrefs.books / multi`），每本一条课次条，`pickCourse` 按选书顺序再按课、句。`course.ts` 的 `normalizeCourseFile` 读导入文件；练习时 `toSentence` 转成 `TransSentence`（带 `course`），走句子翻译的作答页和成绩页。批改两种：AI（课本 / 老师的译文是标准答案，和课本不同但也对的放 `variants`）和自己对照（不调 AI）。

## 题库（`src/lib/bank`）

独立的 IndexedDB `xiyu-bank`（entries / audio / meta），不进日常备份。

- 条目 kind：grammar（id `g:`）、passage（`p:`）、listen（`l:`）、read（`r:`）、trans（`t:`）；只从导入文件来的 final（`f:`，期末听力，一套一条）、fgram（`fg:`，期末语法和真题卷，一套一条）、course（`c:<课本>:<课>:<句>`，课内翻译）。
- fgram 每题 3–4 个选项、一个空，不填写 `/` 或 `-`；`prep`、`mix` 至少一部分有题；真题卷的 `set` 填年份，界面显示成“2014 年”。校验在 `ai/finalExam.ts`，作答和成绩单用模拟考试的（`PAPERS.final`，不调 AI）。
- 抽题顺序：上次做错 → 没做过（按 t 先进先出，同时入库的随机）→ 做对且过了 7 天冷却。翻译 ≥ 7 分算做对。模拟卷先按考点权重分名额。
- 来源偏好 `SourcePref`：mode = ai / bank / mix，scope = new / wrong / all，默认 mix / new。
- 文件格式 `{format:'xiyu-bank', version:1, kind, exportedAt, entries}`；同 id 再导入只合并作答记录，不覆盖内容（fgram、course 例外：题目以文件为准）。final、fgram 只写 `set`、`course`、`content` 也行，其余自动补。一题不合格整套跳过，全部问题都列出来。
- **改过题的文件要加 `rev`**（从 1 起，每次更新加一）：比已导入的大，就换成文件里的内容，作答记录照留；`removed: [id…]` 里的题会从题库和错题本里删掉（改了语法题干，id 会变，旧 id 要放进来）。
- 听力条目可以不带录音：练习时现合成，结果存回题库。`audio` 里没记的段一律算没有录音；更新题库时台词变了的段会从 `audio` 里去掉。

## 页面

- 路由在 `app/router.ts`。设置的分页写在地址里（`/settings/ai`、`/settings/voice`、`/settings/data`），“去设置”直接跳到要改的那一页；开始页缺接口时用 `features/shared/setupParts.tsx` 的 `ConfigNotice`。
- 直接开一组（成绩页“再来一组”、错题本“重练”、首页薄弱点、考试成绩单）都走 `features/shared/launch.ts`，不改开始页的选择。“再来一组”从 `Session.compareKey` 找回条件（`againOf`），加了新的开法要给它一个自己的 key。语法、阅读、听力、翻译的重练抽题用 `lib/db/mistakes.ts` 的 `pickRedo`，单词和变位用 `pickMistakes`。
- 单词和变位共用一个位置，语法、模拟卷、听力、期末听力、阅读、翻译各占一个。开新的会顶掉没做完的那份，所以每个开始的地方都先 `await mayReplace(哪一种)`（`features/shared/ResumeStrip.tsx`）。没做完的今日复习不用问：剩下的词还在队列里。
- 选择题判定（`settings.choiceJudge`：pick 立即 / confirm 确认后 / end 做完后）管单词选择模式和语法单选。end 时逐题照常记录，但不给对错、不出声，进度条用中性的 `done` 段，结果页错题带解析（`Session.late`）。
- 键盘：“算我对”是 Ctrl / ⌘ + Enter，可以撤销；Tab 留给浏览器。答错后 400 毫秒内不进下一题（`useLookPause`），按住 Enter 不连跳。整卷里 1–4 / A–D 选当前这题。翻译里 Enter 提交，Shift + Enter 换行。
- 成绩页“重练”靠 `SessionItem.ref`（卡片 id 或题目 id）找回刚错的题。大数字用 `RollNumber`（`features/shared/common.tsx`，拆分规则在 `lib/score.ts`）：逐位滚动，分数固定三位。
- 西语字母键（`quiz/parts.tsx` 的 `AccentKeys`）插到正在写的 `lang="es"` 输入框里，哪里要用直接放一个。
- 屏幕档位：`low:` 是小笔记本（高 501–760），`tiny:` 是小屏手机（360×640、375×667），`short:` 是横过来的手机（高 500 以下）。答题页改完要在 1366×625、390×844、360×640 上各看一遍：题目、选项、下一题要在一屏里。
- 时态的名字：`TENSES` 的 `fullLabel` 写在题目里，`label` 是短名字；以前的成绩里存的是缩写，显示时过一遍 `tenseTag`。`fullLabel` 不能改，旧记录按它找回是哪个时态。

## 测试

- `npm test`：`tests/<领域>/*.test.ts`，纯逻辑。`spanish/` 判分、变位、间隔复习，`ai/` 出题，`papers/` 听力、阅读、翻译、期末卷和语音，`data/` 存取、导入、题库、错题。样例数据在 `fixtures/`。和旧版对拍的几个要旧版源码 `raw_bundle.jsx`（环境变量 `LEGACY_BUNDLE` 指路径），没有就跳过。
- `npm run e2e`：`tests/e2e/run.mjs` 在真实的 Chromium 里走主要流程，AI 和语音接口用 `tests/e2e/*-mock.mjs` 模拟；读题、停顿的秒数在 `?e2e` 下缩短到 2%。失败时看截图目录里的 `FAIL.png`。
- 以前 v9–v13 的数据迁移在 `src/lib/db/migrate.ts`，同一个浏览器里第一次打开时自动搬。
