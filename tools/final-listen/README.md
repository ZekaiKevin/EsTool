# 期末模拟听力

《现代西班牙语》第 2 册 L10–16 + 第 3 册 L1–7 的期末模拟卷（Español III），每套 100 分，这里只取听力的三部分：

| 部分 | 内容 | 分值 |
|---|---|---|
| I 听力理解 | 两段录音，各 5 题，3 选 1，每段放两遍 | 10 |
| VI 听译 | 3 句中文录音 → 西语，每句两遍，每句 2 分 | 6 |
| VII 听写 | 1 段短文：通读 → 逐段（读出标点）→ 再通读 | 10 |

第 1–3 套有虚拟过去完成时（当时还没学），导入后标「备用」；第 4–12 套按学过的范围出。第 7–12 套单数套对标第 5 套难度（level 2），双数套对标第 6 套（level 3）。

## 转换
```
node --import tsx tools/final-listen/convert.mjs data/期末听力-6套.json sim1/final.json … sim6/final.json
node --import tsx tools/final-listen/convert.mjs data/期末听力-第7-12套.json sim7/final.json … sim12/final.json
```
输入是出卷时用的 `final.json`，用到的字段：
- `exam`：套号
- `listening[]`：`{title_es, variety, speakers[{name, gender m/f}], turns[{s, text, zh}], questions[{n, stem, options(3), answer(0 起), evidence, why}]}`
- `tingyi[]`：`{n, zh, reference_es, alternatives[], point, scoring}`
- `dictado`：`{title, text（两段之间空一行）, zh, chunks[{words, punct}], scoring}`

输出是题库导入文件（`format: xiyu-bank`，`kind: final`，条目 id `f:es3-<套号>`），内容经过 `src/lib/final/model.ts` 的 `normalizeFinalContent`。细则写了「未分段扣 0.5」的，条目里记 `deduct.para = 0.5`。

录音不随文件走：第一次做某一套时按 `finalTtsRequest` 合成，存回题库；存档时写到 `题库/录音/f_es3-<套号>/`。
