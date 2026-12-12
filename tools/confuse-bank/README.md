# 易混词任务包

单词默写“选择”模式的干扰项数据：给自带词库（`src/data/textbook3.json`，1100 词）每个词标 5–8 个容易混的词。

- `python3 build.py`：生成 2 个任务包（`../packs/confuse/*.zip`，第 1–8 课 / 第 9–16 课，每份 50 词）。包里有 `词表.tsv`（整个词库）、`派单表.json`、`提示词.md`、`check_confuse.py`。
- 检查的硬规则和软件 `src/lib/spanish/choice.ts` 的 `meaningOverlap` 一致：意思重叠（可能也是正确答案）的词不能当易混词。
- 交回后：用本目录的 `check_confuse.py` 核对（不用包里交回的），再转成 `src/lib/spanish/confusables.ts` 里的 `DATA`（键是去重音小写的西语原形，值是易混词西语原形列表）。软件出题时仍按硬规则过滤一遍。
