# 期末语法单选

现西第 2 册 L10–16 + 第 3 册 L1–7 课件考点的期末模拟单选（Español III）。每套 40 题：

| 部分 | 内容 | 题数 |
|---|---|---|
| I 介词 | 介词选择、动词支配的介词 | 10 |
| II 综合 | 常用语、动词变位、选动词、选名词、语法 | 30 |

不设分值，按答对题数算。

## 改题、加题
改 `sets.json`（一行一题：`k` 考点 id、`t` 题干（一个 `___`，后面不要紧跟括号）、`a` 答案、`o` 三个干扰项、`e` 解析），然后：
```
node --import tsx tools/final-grammar/convert.mjs
```
输出 `data/期末语法-<套数>套.json`（`format: xiyu-bank`，`kind: fgram`，条目 id `fg:es3-<套号>`），每题经过 `src/lib/ai/finalExam.ts` 的 `normalizeFinalGrammar`，不对就报错退出。

在软件里：设置 → 题库 → 导入题库，选这个文件。同 id 再导入时题目以文件为准，作答记录保留。
