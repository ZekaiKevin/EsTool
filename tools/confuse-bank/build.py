#!/usr/bin/env python3
"""生成易混词任务包：自带词库每个词标 5–8 个容易混的词 → ../packs/confuse/*.zip

单词默写“选择”模式出干扰项用。结果经 convert.py 转成 src/data/confusables.json。
"""
import json
import shutil
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent.parent
OUT = HERE.parent / 'packs' / 'confuse'
LIB = json.loads((PROJECT / 'src/data/textbook3.json').read_text(encoding='utf-8'))
PER_SLOT = 50
# (包号, 课次范围)
PACKS = [(1, 1, 8), (2, 9, 16)]

WORDS = [dict(w, lesson=l['n']) for l in LIB['lessons'] for w in l['words']]


def table():
    lines = ['id\tes\t词性\t中文\t课']
    for w in WORDS:
        lines.append(f"{w['id']}\t{w['es']}\t{' '.join(w.get('pos') or [])}\t{'；'.join(w['cn'])}\t{w['lesson']}")
    return '\n'.join(lines) + '\n'


PROMPT = '''# 易混词任务 {no}：第 {lo}–{hi} 课

西语学习软件“西语助手”的单词练习有一个“选择”模式：给出西语词选中文意思（或给出中文选西语词），四个选项里一个正确、三个是干扰项。干扰项要“像”，学生不真的会就容易选错；但绝不能也是正确答案。

你的任务：给词表里第 {lo}–{hi} 课的每个词，从**整个词表**（`词表.tsv`，第 1–16 课共 {total} 个词）里挑出容易和它混的词。软件练习时从你挑的词里随机取干扰项。

本包共 {n_slots} 份、{n_words} 个词，每份 {per} 个词。

## 文件
- `词表.tsv`：整个词库。列：id、西语、词性、中文（多个义项用“；”隔开）、课次。
- `派单表.json`：每一份要标哪些词（id）。
- `check_confuse.py`：检查脚本，不要改。
- `输出/`：每份一个文件，文件名 = 编号.json。

## 工作流程
1. 运行 `python check_confuse.py`（不行就用 `python3` 或 `py`），它会列出下一批编号。
2. 打开派单表找到这一份的词，在词表里一个一个挑，写好一份马上存成文件。
3. 每写完 2–3 份运行一次检查。**“错误”必须改到没有**；“提醒”看一眼，确实有问题就改。
4. 直到脚本显示全部完成、0 错误，告诉用户“本包完成”。
- 每个词都要认真想、在词表里找：**不要写程序按拼写或字面批量配**，那样挑出来的就是机器能挑的，没意义。
- 上下文太长或中途断了：开新对话，说“读 提示词.md，继续”。

## 输出格式
```json
{{
  "slot": "{first}",
  "model": "你的模型名",
  "items": [
    {{"id": "9-aproximarse", "confuse": [
       {{"id": "9-alejarse", "kind": "meaning"}},
       {{"id": "6-dirigirse", "kind": "meaning"}},
       {{"id": "7-apartar", "kind": "meaning"}},
       {{"id": "8-toparse", "kind": "meaning"}},
       {{"id": "8-apresurarse", "kind": "meaning"}}
     ],
     "avoid": []}},
    …这一份的每个词一项，顺序和派单表一致
  ]
}}
```
（这是 aproximarse“靠近，接近”的示范：远离、走向、躲开、遇到、急忙都是和“移动、接近”相关但不能互换的动作。）

- `confuse`：5–8 个易混词，最容易混的排前面。`kind`：
  - `meaning`：意思相关但不同。同一类事物或同一场景（醒来 / 穿衣服 / 洗漱，靠近 / 远离，借出 / 借入），或意思接近但有明确区别（担心 / 害怕）。
  - `form`：西语拼写或发音相像（modo / moda / mono，ahorrar / ahogar，actual / actualmente 不算，见下）。
  - `both`：两样都占。
- `avoid`：词表里和这个词**意思相同或重叠、可以当同一个正确答案**的词（rapidez“快，迅速”和 de prisa“快”）。没有就写 `[]`。软件出题时保证它们不同时出现。

## 挑词规则
- **绝不能挑意思相同或包含的词**：两个都能当这道题的答案就不行（“快”和“迅速”，“唯一的”和“仅有的”）。这类写进 `avoid`。
- 不挑同一个西语词的其他义项，也不挑只是词形变化的同根词（actual / actualmente，trabajar / trabajador），这些不算混淆。
- **词性要一致**：名词配名词，动词配动词，形容词配形容词（中文带“的”的配带“的”的）。不然学生只看词性就能排除。实在凑不够再放宽，脚本会提醒。
- 优先挑 `meaning` 类：至少一半是意思相关的。`form` 类只挑真的长得像的。
- 可以跨课挑，但同一课、相邻课学的词更容易混，同等条件下优先。
- 每个词至少 5 个。词表里实在找不到 5 个像样的，写够 5 个里最接近的，宁可意思远一点，也不要放同义词。
'''


def build():
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    tsv = table()
    for no, lo, hi in PACKS:
        ids = [w['id'] for w in WORDS if lo <= w['lesson'] <= hi]
        slots = [{'slot': f'C{no}-{k // PER_SLOT + 1:02d}', 'ids': ids[k:k + PER_SLOT]} for k in range(0, len(ids), PER_SLOT)]
        name = f'易混词任务-{no}-第{lo}到{hi}课'
        root = OUT / name
        (root / '输出').mkdir(parents=True)
        (root / '词表.tsv').write_text(tsv, encoding='utf-8')
        plan = {'format': 'xiyu-confuse-plan', 'version': 1, 'pack': no, 'lessons': [lo, hi], 'slots': slots}
        (root / '派单表.json').write_text('{' + json.dumps({k: v for k, v in plan.items() if k != 'slots'}, ensure_ascii=False)[1:-1] + ',\n "slots": [\n'
                                          + ',\n'.join('  ' + json.dumps(s, ensure_ascii=False) for s in slots) + '\n ]\n}\n', encoding='utf-8')
        shutil.copy(HERE / 'check_confuse.py', root)
        (root / '提示词.md').write_text(PROMPT.format(no=no, lo=lo, hi=hi, total=len(WORDS), n_slots=len(slots), n_words=len(ids), per=PER_SLOT,
                                                     first=slots[0]['slot']), encoding='utf-8')
        z = OUT / f'{name}.zip'
        with zipfile.ZipFile(z, 'w', zipfile.ZIP_DEFLATED) as zf:
            for p in sorted(root.rglob('*')):
                arc = str(p.relative_to(OUT)).replace('\\', '/')
                zf.writestr(arc + '/', '') if p.is_dir() else zf.write(p, arc)
        print(z.name, len(slots), '份', len(ids), '词')


if __name__ == '__main__':
    build()
