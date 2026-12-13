# 易混词任务包

单词默写“选择”模式的干扰项数据：给词库里每个词标 5–8 个容易混的词。结果是一个易混词文件（`format: xiyu-confuse`），在词库管理里和例句文件一样单独导入，按词 id 挂到对应的词库，不进 HTML。

- `python3 build.py`：生成自带词库的 2 个包（第 1–8 课 / 第 9–16 课，每份 50 词）。
- `python3 build.py Es_Moderno_3=<data.js> Es_Lectura_2=<data.js>`：再加上用户自己的词库（现代西班牙语第三册、西班牙语阅读第二册，各 2 个包）。词库文件不进仓库。
- 包在 `../packs/confuse/*.zip`，里面有 `词表.tsv`（整个词库，按软件导入后的词头）、`派单表.json`、`提示词.md`、`check_confuse.py`。词 id 和软件导入后的词库一致。
- 检查的硬规则和软件 `src/lib/spanish/choice.ts` 的 `meaningOverlap` 一致：意思重叠（可能也是正确答案）的词不能当易混词。
- 交回后：用本目录的 `check_confuse.py` 核对（不用包里交回的），把 `输出/` 放进本地这份包，再用 `python3 -I convert.py --model=gemini-neon <输出.json> <词库名> <包目录>...` 合成导入文件（`items: {词id: {confuse: [词id], avoid: [词id]}}`，avoid 是意思太近、不能当错误选项的词）。软件出题时仍按硬规则过滤一遍。
- 已有：`data/易混词-第二册-1100词.json`（自带词库）。
