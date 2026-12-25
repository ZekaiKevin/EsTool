# 听力题库任务包

用 Antigravity 里的高级模型预先写 DELE 听力题（录音稿 + 题目 + 解析），练习时软件现场合成语音。

## 流程
1. `node export_spec.cjs ../../src/lib/listen/model.ts spec_all.json`：从软件导出各部分规格。
2. `python3 build.py`：按 `pools.py` 的话题、名字池生成 4 个任务包（`../packs/listen/*.zip`）。每个包里有 `派单表.json`（每份的话题、口音、说话人、正确答案位置，随机种子固定）、`提示词.md`、`复核提示词.md`、`check_listen.py`。
3. 用户把每个包交给一个 Antigravity 对话：读 `提示词.md` → 写 `输出/<编号>.json` → 跑 `check_listen.py` 直到 0 错误。
4. 可选的盲答复核：新对话读 `复核提示词.md`，`--blind` 生成去掉答案的卷子，作答后 `--compare` 输出分歧。
5. `node convert.cjs <项目目录> <输出.json> <任务包目录…>`：用软件自己的 `normalizeTask` 转成 `xiyu-bank` 导入文件；复核一致的标 pass，有分歧的把复核答案记为 alt（两个都算对）。条目 id 为 `l:ag<批次>-<编号>`。
6. `node import_test.mjs <dist/index.html> <导入文件> <截图目录>`：在真实页面里导入、刷新、从题库开一套 B1（只调语音接口）。

`test_fill.py` 生成假内容测检查脚本和转换；`sample-B1-T1-001.json` 是包 1 里的示范题。

## 注意
- `convert.cjs`、`export_spec.cjs` 里 TypeScript 的路径、`import_test.mjs` 里 Playwright 的路径写死为 `/opt/node22/lib/node_modules/…`，换环境要改。
- Playwright 的 `setInputFiles` 传中文路径会静默失败，测试里改成传 buffer。
- 第一批（batch 1）已导入：`data/听力题库-270份.json`。再出新一批要改 `build.py` 的 `BATCH` 和随机种子，否则 id 重复，再导入不会覆盖内容。
