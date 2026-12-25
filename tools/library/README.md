# 词库工具

- `convert-library.ts`：把旧格式的词库（`window.VocabRawData` / `VerbRawData` 的 .js）转成新格式 JSON，并列出拿不准的地方。软件的资料库页也能直接导入旧格式，这个脚本适合先在电脑上看一遍问题。
  `node --import tsx tools/library/convert-library.ts 输入.js 输出目录 名称`
- `build-builtin-library.ts`：从 `tools/library/textbook3.ts` 重做自带词库的 JSON 和旧编号对照表。只在自带词库要改时跑。
  `node --import tsx tools/library/build-builtin-library.ts`
- `export-verbs.py`：从 kaikki.org 的西班牙语数据（Wiktionary 导出）里取出带时态和人称的变位表，只用 Python 自带的库。用法在文件开头。
