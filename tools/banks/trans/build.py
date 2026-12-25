#!/usr/bin/env python3
"""生成翻译题库任务包：派单表 + 提示词 + 检查脚本 → zip（../packs/trans/）"""
import json
import random
import shutil
import subprocess
import zipfile
from pathlib import Path

from pools import POINTS, SCENES

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent.parent.parent
OUT = HERE.parent / 'packs' / 'trans'
SPEC_FILE = HERE / 'spec.json'
subprocess.run(['node', str(HERE / 'export_spec.cjs'), str(PROJECT), str(SPEC_FILE)], check=True)
SPEC = json.loads(SPEC_FILE.read_text(encoding='utf-8'))
TOPICS = SPEC['TOPICS']
assert set(TOPICS) == set(POINTS), '考点和软件的 TOPICS 不一致'
BATCH = 1
PER_SLOT = 10
SLOTS_PER_TOPIC = 2
# (包号, 方向, 等级, 编号前缀)
PACKS = [(1, 'zh-es', 4, 'ZE4'), (2, 'zh-es', 8, 'ZE8'), (3, 'es-zh', 4, 'EZ4'), (4, 'es-zh', 8, 'EZ8')]
DIR = {'zh-es': '中译西', 'es-zh': '西译中'}
LEVEL = {4: '专四', 8: '专八'}
BAND = {4: '专四（相当于 B1–B2）', 8: '专八（相当于 C1）'}

rand = random.Random(20261202)


class Deck:
    def __init__(self, items):
        self.items, self.pile = list(items), []

    def draw(self):
        if not self.pile:
            self.pile = self.items[:]
            rand.shuffle(self.pile)
        return self.pile.pop()


def points_of(topic, d):
    p = POINTS[topic]
    return p[d] if isinstance(p, dict) else p


def make_slots(d, level, code):
    scenes = Deck(SCENES[level])
    decks = {t: Deck(points_of(t, d)) for t in TOPICS}
    slots = []
    for r in range(SLOTS_PER_TOPIC):
        for t in TOPICS:
            items = [{'n': i + 1, 'point': decks[t].draw(), 'scene': scenes.draw()} for i in range(PER_SLOT)]
            slots.append({'slot': f'{code}-{len(slots) + 1:02d}', 'dir': d, 'level': level, 'topic': t, 'items': items})
    return slots


EXAMPLE = {
    ('zh-es', 4): {'n': 1, 'src': '要不是你提醒我，我早就把今天的考试忘了。', 'ref': 'Si no me lo hubieras recordado, me habría olvidado del examen de hoy.',
                   'alt': 'Si no me lo hubieras recordado tú, se me habría olvidado el examen de hoy.',
                   'points': [{'k': '与过去事实相反的条件：si no me lo hubieras recordado', 'hint': '“要不是……”说的是过去没有发生的事'},
                              {'k': '主句用条件式完成时：me habría olvidado', 'hint': '主句的时态'},
                              {'k': 'olvidarse de algo（或 olvidársele algo a alguien）', 'hint': '“忘了”后面的前置词'}],
                   'topic': '条件句'},
    ('zh-es', 8): {'n': 1, 'src': '随着城市不断扩张，越来越多的年轻人不得不在离市中心很远的地方租房，每天花在路上的时间也越来越长。',
                   'ref': 'A medida que las ciudades se expanden, cada vez más jóvenes se ven obligados a alquilar piso lejos del centro y pasan cada día más tiempo en los desplazamientos.',
                   'alt': '',
                   'points': [{'k': 'a medida que 表示“随着”', 'hint': '“随着……”表示两件事同步变化'},
                              {'k': 'cada vez más jóvenes', 'hint': '“越来越多的……”'},
                              {'k': 'verse obligado a + 不定式', 'hint': '“不得不”可以用一个代词式动词结构'}],
                   'topic': '常用句型'},
    ('es-zh', 4): {'n': 1, 'src': 'Aunque llovía a cántaros, los niños siguieron jugando en el patio hasta que su madre los llamó para cenar.',
                   'ref': '尽管雨下得很大，孩子们还是在院子里一直玩，直到妈妈叫他们回去吃晚饭。', 'alt': '虽然大雨倾盆，孩子们仍在院子里玩个不停，直到妈妈喊他们吃晚饭。',
                   'points': [{'k': 'llover a cántaros：雨下得很大、大雨倾盆', 'hint': 'llover a cántaros 是习语'},
                              {'k': 'seguir + 副动词：继续、一直（seguir jugando）', 'hint': 'seguir 后面跟副动词表示什么'},
                              {'k': 'hasta que…：直到……', 'hint': 'hasta que 引导的时间从句'}],
                   'topic': '动词短语'},
    ('es-zh', 8): {'n': 1, 'src': 'Lo que en su día se presentó como una solución provisional ha acabado convirtiéndose, por pura inercia, en una de las costumbres más arraigadas del barrio.',
                   'ref': '当年被当作权宜之计的做法，如今却因为惯性，成了这个街区最根深蒂固的习惯之一。', 'alt': '',
                   'points': [{'k': 'lo que… 作主语，中文要补出名词：“……的做法”', 'hint': 'lo que 引导的从句作主语，中文里要补出它指什么'},
                              {'k': 'acabar + 副动词：最终变成、到头来成了', 'hint': 'acabar 后面跟副动词的意思'},
                              {'k': 'arraigado：根深蒂固', 'hint': 'arraigado 的引申义'}],
                   'topic': '长句拆分'},
}

DIR_RULES = {
    'zh-es': '''- src 是中文原句，{lo}–{hi} 个汉字。中文要地道自然，像真实的对话、日记、新闻、随笔里的句子，不要教科书腔，也不要翻译腔（不要“他的妈妈的朋友的……”）。
- 中文要**逼出**目标结构：学生只有用到这个点才能译对。比如“要不是……”逼出与过去事实相反的条件句，“即使……也……”逼出 aunque + 虚拟式，“直到……才……”逼出 hasta que。
- ref 是标准的西语译文：语法正确、用词地道，是学生能学的范本，不要过度意译。alt 是另一种同样正确的译法（换一个结构或说法），没有就写 ""。
- points 的 k 写出考点和关键的西语（批改时 AI 按它核对），hint 只能用中文点出要注意什么（“‘要不是’说的是过去没发生的事”），**不能写出西语答案**。''',
    'es-zh': '''- src 是西语原句，{lo}–{hi} 个词。像报刊、随笔、小说、日常对话里的真句子（由你原创），语法和用词地道，有理解难点，不是为了凑语法点硬造的句子。
- ref 是通顺、准确的中文译文：意思不走样，读起来像中文，不逐字硬译。alt 是另一种同样好的译法（语序或说法不同），没有就写 ""。
- points 的 k 写出理解难点和对应的中文译法（批改时 AI 按它核对），hint 只能点出要注意的西语词或结构（“注意 lo que 指的是什么”），**不能写出中文译法**。''',
}

PROMPT = '''# 翻译题库任务 {no}：{level_name}{dir_name}

你要为一个西语学习软件（“西语助手”）预先写好{level_name}{dir_name}练习句。学生看到原句写出译文，软件再让 AI 按你写的参考译文和要点批改、打分。所以每句都要有可靠的参考译文、批改用的考查要点和作答时给学生看的提示。

本包共 {n_slots} 份，每份 {per} 句，共 {total} 句：12 个考点各 {per_topic} 句。难度：{band}。

## 文件
- `派单表.json`：每一份的考点 topic，和 {per} 句各自的细分考点 point、内容场景 scene。**照派单表写，不要改它。**
- `check_trans.py`：检查脚本。不要改它。
- `输出/`：你写的文件放这里，一份一个文件，文件名 = 编号.json（如 `输出/{first}.json`）。
- `审校提示词.md`：全部写完后给另一个对话做审校用的，你不用管。

## 工作流程
1. 运行 `python check_trans.py`（不行就用 `python3` 或 `py`），它会列出“下一批”的编号。
2. 在派单表里找到这几份，一份一份写，写好一份马上存成文件（直接写文件，不要先在回复里把全文打一遍）。
3. 每写完一批（3–5 份）运行一次检查（句数、长度、格式、提示是否泄露答案都由脚本核对）。**“错误”必须改到没有**；“提醒”看一眼，确实有问题就改。
4. 重复，直到脚本显示全部完成、0 错误，然后告诉用户“本包完成”。
- 每句都要认真构思、亲手写：**不要写程序或模板批量生成句子**，也不要把前一份的句子换几个词再用。
- 上下文太长或中途断了：开新对话，说“读 提示词.md，继续”。脚本会告诉你哪些已完成，已通过的文件不要重写。

## 派单表里每一份的字段
- `slot` 编号；`dir` 方向（{dir}）；`level` 等级（{level}）；`topic` 这一份的考点，10 句都考它。
- `items`：第 n 句的 `point`（这句主要考的细分点）和 `scene`（句子写什么内容）。point 是出发点，句子要自然地用到它；scene 让每句内容不一样。

## 输出文件格式
```json
{{
  "slot": "{first}",
  "model": "你的模型名",
  "sentences": [
{example}
    …共 {per} 句，n 和派单表 items 一致
  ]
}}
```

- `model`：你的模型名（照 Antigravity 里显示的写）。
- `src` 原句；`ref` 参考译文；`alt` 另一种正确译法（没有就写 ""）。
- `points`：2–4 个考查要点，每个 {{"k": "要点（含答案，批改时用）", "hint": "作答时给学生看的提示（不能泄露答案）"}}。第一个要点对应派单表的 point，其余是这句里别的难点。
- `topic`：照写派单表这一份的 topic。

## 写法
{dir_rules}
- 每句一个完整的句子，可以带一个逗号连接的分句，不要写成一段话。
- 同一份 10 句的内容、句式、开头都不一样；不同份之间也不要重复。不要抄教材、词典和网上现成的例句。
- 不写真实在世的名人、政治人物和品牌；内容适合学生，不涉及暴力、政治争议。
- 西语正字法准确：重音、ñ，¿ ? 和 ¡ ! 成对。按 RAE 2010：solo、este、ese 不加重音，guion 不加重音。中文用中文标点。

## 每写完一份自查
1. ref 对不对？换一个西语老师来看，会不会挑出语法或用词错误？
2. 学生按 hint 的提示写，能不能写出 k 里的答案？hint 有没有直接把答案说出来？
3. 原句是不是真的要用到这一份的考点才能译好？
4. 句子自然吗？长度在范围里吗？

## 处理审校意见（用户让你处理 `复核/问题.md` 时）
审校对话逐句检查过你的句子，`复核/问题.md` 列出它认为有问题的句子。逐条看：
- 确实有问题：改这一句，改完运行检查脚本确认 0 错误。改过的份在审校时会自动列为“要重新审校”。
- 审校意见不对：不用改，在 `复核/答复/编号.json` 里写一句理由，格式 {{"3": "理由"}}（键是句号 n）。没改也没答复的句子不会进题库。
- 处理完告诉用户。
'''

REVIEW = '''# 审校

你是西语翻译教师。这个文件夹里有另一个模型写好的翻译练习句（原句、参考译文、考查要点、提示）。你要逐句审校，把有问题的句子挑出来。

**只看 `复核/题目/` 里的文件，不要改 `输出/` 和 `派单表.json`。**

## 流程
1. 运行 `python check_trans.py --blind`（不行就用 `python3` 或 `py`）。它会生成 `复核/题目/编号.md`，并列出要审校的编号。
2. 依次读这些文件，逐句检查，每份写一个 `复核/审校/编号.json`：
```json
{"slot": "ZE4-01", "hash": "题目文件里的内容指纹", "model": "你的模型名",
 "items": [{"n": 1, "ok": true, "note": ""}, {"n": 2, "ok": false, "note": "参考译文的 llegara 应为 llegue：主句是现在时"}, …]}
```
   - 每句都要有一项。没问题写 `"ok": true`；有问题写 `"ok": false`，`note` 用中文说清楚哪里错、应该怎么改。
   - 要查的问题：
     - 参考译文（ref）或另一种译法（alt）有语法、用词、拼写、重音错误，或者意思和原句不符；
     - 要点 k 里的答案不对，或者和参考译文对不上；
     - 提示 hint 直接泄露了答案；
     - 原句不自然、有语病，或者根本用不到这一份的考点；
     - 长度、难度明显不符合等级。
   - 小的风格偏好（换个说法也行）不算问题。
3. 全部审校完后运行 `python check_trans.py --compare`。结果写在 `复核/问题.md`。告诉用户“审校完成”和问题数。
- 上下文太长：开新对话，说“读 审校提示词.md，继续”。再运行一次 `--blind`，它会列出还没审校的编号。
- 写题的对话改过句子以后，再运行 `--blind`，只审校它列出的编号，然后再 `--compare`。
'''


def dump_plan(plan):
    j = lambda x: json.dumps(x, ensure_ascii=False)
    head = {k: v for k, v in plan.items() if k != 'slots'}
    blocks = []
    for s in plan['slots']:
        top = {k: v for k, v in s.items() if k != 'items'}
        items = ',\n'.join(f'    {j(x)}' for x in s['items'])
        blocks.append(f'  {{{j(top)[1:-1]},\n   "items": [\n{items}\n   ]}}')
    return '{' + j(head)[1:-1] + ',\n "slots": [\n' + ',\n'.join(blocks) + '\n ]\n}\n'


def build():
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    for no, d, level, code in PACKS:
        slots = make_slots(d, level, code)
        lo, hi = SPEC['LEN'][f'{d}:{level}']
        plan = {'format': 'xiyu-trans-plan', 'version': 1, 'batch': BATCH, 'pack': no, 'dir': d, 'level': level, 'len': [lo, hi],
                'unit': '汉字' if d == 'zh-es' else '词', 'topics': TOPICS, 'slots': slots}
        name = f'翻译题库任务-{no}-{LEVEL[level]}{DIR[d]}'
        root = OUT / name
        (root / '输出').mkdir(parents=True)
        (root / '复核').mkdir()
        (root / '派单表.json').write_text(dump_plan(plan), encoding='utf-8')
        shutil.copy(HERE / 'check_trans.py', root / 'check_trans.py')
        ex = json.dumps(EXAMPLE[(d, level)], ensure_ascii=False)
        text = PROMPT.format(no=no, level_name=LEVEL[level], dir_name=DIR[d], n_slots=len(slots), per=PER_SLOT, total=len(slots) * PER_SLOT,
                             per_topic=SLOTS_PER_TOPIC * PER_SLOT, band=BAND[level], first=slots[0]['slot'], dir=f'{d} = {DIR[d]}',
                             level=f'{level} = {LEVEL[level]}', example='    ' + ex + ',', dir_rules=DIR_RULES[d].format(lo=lo, hi=hi))
        (root / '提示词.md').write_text(text, encoding='utf-8')
        (root / '审校提示词.md').write_text(REVIEW, encoding='utf-8')
        z = OUT / f'{name}.zip'
        with zipfile.ZipFile(z, 'w', zipfile.ZIP_DEFLATED) as zf:
            for p in sorted(root.rglob('*')):
                arc = str(p.relative_to(OUT)).replace('\\', '/')
                if p.is_dir():
                    zf.writestr(arc + '/', '')
                else:
                    zf.write(p, arc)
        print(z.name, len(slots), 'slots')


if __name__ == '__main__':
    build()
