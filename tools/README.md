# 工具

| 位置 | 做什么 |
| --- | --- |
| `build.mjs` | 打包成 `dist/index.html`（`npm run build` / `npm run dev`） |
| `banks/listen`、`banks/read`、`banks/trans`、`banks/confuse` | 任务包：派单 → 模型出题 → 检查脚本 → 复核 → 转成导入文件 |
| `banks/final-listen`、`banks/final-grammar` | 期末卷转成导入文件 |
| `banks/course` | 课内翻译的整理要求 |
| `banks/import_test.mjs` | 在真实页面里导入题库文件，再从题库开一组 |
| `library` | 词库转换、重做自带词库、导出动词变位 |

`banks/`、`library/` 里每一种都有自己的 README。任务包生成在 `banks/packs/`，不进仓库。
