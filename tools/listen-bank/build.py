#!/usr/bin/env python3
"""生成听力题库任务包：派单表 + 提示词 + 检查脚本 → 4 个 zip"""
import json
import random
import shutil
import zipfile
from pathlib import Path

from pools import NAMES, TOPICS

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / 'packs' / 'listen'
SPEC = json.loads((HERE / 'spec_all.json').read_text(encoding='utf-8'))
TASKS = {t['id']: t for lv in SPEC['TASKS'].values() for t in lv}
N = 30
BATCH = 1
PACKS = [
    (1, 'A2对话广播与B1短独白', ['A2-T1', 'A2-T2', 'B1-T1']),
    (2, '男女判断', ['A2-T3', 'B1-T5']),
    (3, '句子匹配', ['A2-T4', 'B1-T4']),
    (4, 'B1经历与新闻', ['B1-T2', 'B1-T3']),
]
LATAM = ['es-MX', 'es-AR', 'es-CO']
SINGLE_TOPIC = {'A2-T3', 'B1-T2', 'B1-T5'}

rand = random.Random(20261130)


class Deck:
    """洗牌发牌：用完一轮再洗，同一份里不重复"""

    def __init__(self, items):
        self.items, self.pile = list(items), []

    def draw(self, k=1, avoid=()):
        out, skipped, guard = [], [], 0
        while len(out) < k:
            if not self.pile:
                self.pile = self.items[:]
                rand.shuffle(self.pile)
            x = self.pile.pop()
            guard += 1
            if (x in out or x in avoid) and guard < 10 * len(self.items):
                skipped.append(x)
                continue
            out.append(x)
        self.pile = skipped + self.pile
        return out


name_decks = {(v, g): Deck(NAMES[v][g]) for v in NAMES for g in 'mf'}


def person(variety, gender, used):
    n = name_decks[(variety, gender)].draw(1, avoid=used)[0]
    used.add(n)
    return {'name': n, 'gender': gender}


def answers_for(spec):
    if spec['kind'] == 'mc':
        xs = list('abc' * (spec['questions'] // 3))
        rand.shuffle(xs)
        return xs
    if spec['kind'] == 'speaker':
        a, b, c = rand.choice([(2, 2, 2), (2, 2, 2), (3, 2, 1), (2, 3, 1)])
        xs = ['A'] * a + ['B'] * b + ['C'] * c
        rand.shuffle(xs)
        return xs
    return rand.sample('ABCDEFGHIJ'[:spec['bank']], spec['questions'])


def make_slots(task_id):
    spec = TASKS[task_id]
    topics = Deck(TOPICS[task_id])
    accents = ['es'] * N if spec['level'] == 'A2' else (['es', 'mix'] * N)[:N]
    rand.shuffle(accents)
    latam = Deck(LATAM)
    slots = []
    for k in range(N):
        acc = accents[k]
        n = spec['segments']
        # 口音
        if acc == 'es':
            vs = ['es-ES'] * n
        elif spec['play'] == 'whole':
            vs = [latam.draw()[0]] * n
        else:
            marks = [i % 2 == 0 for i in range(n)]
            rand.shuffle(marks)
            la = latam.draw(3)
            vs, j = [], 0
            for es in marks:
                vs.append('es-ES' if es else la[j % 3])
                j += 0 if es else 1
        slot = {'slot': f'{task_id}-{k + 1:03d}', 'task': task_id, 'accent': acc}
        # 话题
        if task_id in SINGLE_TOPIC:
            slot['topic'] = topics.draw()[0]
            seg_topics = [None] * n
        elif task_id == 'B1-T4':
            slot['theme'] = topics.draw()[0]
            seg_topics = [None] * n
        else:
            seg_topics = topics.draw(n)
        # 说话人
        used = set()
        segs = []
        if task_id in ('B1-T2', 'B1-T3'):
            p = person(vs[0], rand.choice('mf'), used)
            segs = [{'variety': vs[i], 'speakers': [p]} for i in range(n)]
        elif spec['kind'] == 'speaker':
            segs = [{'variety': vs[0], 'speakers': [person(vs[0], 'm', used), person(vs[0], 'f', used)]}]
        else:
            dialogue = set()
            if task_id == 'B1-T4':
                dialogue = set(rand.sample(range(n), rand.choice([0, 1, 1, 1, 2])))
            for i in range(n):
                v = vs[i]
                if spec['speakers'] == 2:
                    gs = rand.choice([('m', 'f')] * 7 + [('f', 'm')] * 7 + [('f', 'f')] * 3 + [('m', 'm')] * 3)
                    sp = [person(v, g, used) for g in gs]
                elif i in dialogue:
                    sp = [person(v, g, used) for g in rand.choice([('m', 'f'), ('f', 'm'), ('f', 'f'), ('m', 'm')])]
                else:
                    sp = [person(v, rand.choice('mf'), used)]
                seg = {'variety': v, 'speakers': sp}
                if i in dialogue:
                    seg['dialogue'] = True
                segs.append(seg)
        for i, s in enumerate(segs):
            if seg_topics[i]:
                s['topic'] = seg_topics[i]
            segs[i] = {k2: s[k2] for k2 in ('topic', 'variety', 'speakers', 'dialogue') if k2 in s}
        slot['segments'] = segs
        slot['answers'] = answers_for(spec)
        slots.append(slot)
    return slots


# ------------------------------------------------------------------ 提示词

KIND_SCHEMA = {
    'mc': '''{
  "slot": "A2-T1-001",
  "model": "你的模型名",
  "segments": [
    {
      "speakers": [{"name": "Lucía", "gender": "f"}, {"name": "Javier", "gender": "m"}],
      "turns": [
        {"s": "Lucía", "text": "Oye, Javier, ¿qué le regalamos a Marta?", "zh": "哎，哈维尔，我们送玛尔塔什么？"},
        {"s": "Javier", "text": "…", "zh": "…"}
      ]
    }
  ],
  "questions": [
    {"seg": 1, "stem": "¿Qué van a regalar a Marta?", "options": ["Un libro.", "Una camiseta.", "Unas flores."], "answer": "b",
     "evidence": "从第 1 段某句 text 里逐字复制的一段", "why": "一两句中文解析"}
  ]
}''',
    'speaker': '''{
  "slot": "A2-T3-001",
  "model": "你的模型名",
  "segments": [
    {
      "speakers": [{"name": "Pablo", "gender": "m"}, {"name": "Irene", "gender": "f"}],
      "turns": [
        {"s": "Irene", "text": "¡Pablo! ¿Qué tal las vacaciones?", "zh": "巴勃罗！假期过得怎么样？"},
        {"s": "Pablo", "text": "…", "zh": "…"}
      ]
    }
  ],
  "questions": [
    {"stem": "Ha estado en la playa con su familia.", "answer": "A", "evidence": "从某句 text 里逐字复制的一段", "why": "一两句中文解析"}
  ]
}''',
    'bank': '''{
  "slot": "A2-T4-001",
  "model": "你的模型名",
  "statements": ["Hay que cambiar el día de la cita.", "…共 N 句，按 A、B、C… 的顺序"],
  "segments": [
    {
      "speakers": [{"name": "Nuria", "gender": "f"}],
      "turns": [{"s": "Nuria", "text": "Hola, Sergio, soy Nuria…", "zh": "喂，塞尔吉奥，我是努丽娅……"}]
    }
  ],
  "questions": [
    {"seg": 1, "answer": "D", "evidence": "从第 1 段某句 text 里逐字复制的一段", "why": "一两句中文解析"}
  ]
}''',
}

KIND_FIELDS = {
    'mc': '- questions：第 i 题。stem 是西语问题；options 是 3 个选项（不要写 a) b) c) 编号）；answer 写 a / b / c，**必须等于派单表 answers 的第 i 个**；seg 写这题的答案在第几段（每段一题的部分就是 i）。',
    'speaker': '- questions：6 个判断句。stem 是西语陈述句；answer 写 A（男）/ B（女）/ C（两人都不是），**必须等于派单表 answers 的第 i 个**。',
    'bank': '- statements：全部句子，第 1 句是 A，第 2 句是 B……\n- questions：第 i 项对应第 i 段，answer 写这一段对应的句子字母，**必须等于派单表 answers 的第 i 个**；派单表没用到的字母放干扰句。',
}

TASK_RULES = {
    'A2-T1': '''### A2-T1 面对面短对话（6 段两人对话，每段 50–80 词，每段 1 题）
- 每段一个日常场景（派单表这一段的 topic）：朋友、家人、店员和顾客、同学之间面对面说话，4–8 个话轮。
- A2 难度：句子短，常用词，现在时、现在完成时、简单过去时、ir a + 不定式；不用虚拟式（固定说法如 que te vaya bien 除外）。
- 问题问一个具体事实：买什么、在哪里见面、几点、怎么去、选了哪个……题干用 el hombre / la mujer / el chico / la señora 指人；两人同性别时用角色区分（la clienta / la dependienta、la madre / la hija）。
- 原卷选项是三张图片，这里写成三条很短的文字：名词短语、时间或地点，1–5 个词，三项都要能画成图（Un pastel de chocolate. / En la estación. / A las ocho.）。
- 典型设计：三样东西对话里都提到，一个被否定或换掉，一个是别人的、以前的或者没买到的，只有一个是最后的决定。''',
    'A2-T2': '''### A2-T2 广播短讯（6 段独白，每段 40–60 词，每段 1 题）
- 每段是一条电台短讯或广告（派单表这一段的 topic），一个人播报：先点出是什么，再给具体信息（日期、时间、地点、价格、条件、要做什么）。慢速清晰的播报腔，句子短，A2 词汇。
- 问题问一个具体信息：¿Qué día…? ¿Dónde…? ¿Qué regalan a…? ¿Qué hay que hacer para…? 选项短（1–6 个词）。
- 干扰项来自同一段里的其他信息：别的日子、别的地点、别的价格、只对某些人有效的条件。''',
    'A2-T3': '''### A2-T3 两人对话（1 段一男一女，共 225–275 词，6 个判断句）
- 两个朋友（派单表给的一男一女）聊派单表的 topic：各自的近况、经历、计划、喜好。两人轮流说，各占一半左右，12–20 个话轮。A2 难度，句子短。
- 6 个句子（enunciados）用第三人称说某人做过 / 要做 / 喜欢的事：Ha empezado un curso de cocina. / Va a ir a la playa en agosto. 不写名字，也不能从句子本身看出是谁——考生要靠听声音分辨。
- answer：A = 男，B = 女，C = 两人都不是；字母按派单表。句子按对话的先后顺序排列。
- 设成 A / B 的句子：另一个人最好也说到相近但不一样的事，不能光凭“谁提到了这个词”就答对。
- 设成 C 的句子：两个人都谈到相关的事，但都不符合（两人都说到看医生，但谁也没生病；一个想去但没去成，另一个根本不想去）。''',
    'A2-T4': '''### A2-T4 留言与广播（7 段独白，每段 30–50 词；10 个句子选 7 个）
- 7 段各是一种不同的录音：电话留言、超市 / 车站 / 机场广播、商店广告、通知……（派单表这一段的 topic）。每段一个人说，开头让人听出场景（Hola, Marta, soy… / Atención, señores clientes… / Les informamos de que…）。A2 难度。
- statements 共 10 句：7 句各对应一段，是这一段主要信息或要对方做的事的同义转述；3 句是干扰句：和某一段沾边，但内容不符。
- 句子短而平行，5–12 个词：Hay que cambiar el día de la cita. / Los niños pueden entrar gratis. / La tienda cierra antes de lo normal.
- 不能靠关键词配对：对应句子换说法，干扰句反而可以用录音里出现过的词。''',
    'B1-T1': '''### B1-T1 短独白（6 段独白，每段 40–60 词，每段 1 题）
- 6 段里广告、私人电话留言、通知（车站、商场、学校、公司……）都要有，按派单表这一段的 topic。自然语速的口语，B1 词汇。
- 问题问目的、条件、变化或要对方做的事：¿Para qué llama Laura? / ¿Qué tienen que hacer los clientes para conseguir el descuento? / Según el anuncio, …
- 选项是短句（4–10 个词），同义转述；干扰项来自同一段里的其他信息（原来的安排、别人的情况、不满足的条件）。''',
    'B1-T2': '''### B1-T2 个人经历独白（1 人分 2 段，共 400–450 词，6 题）
- 一个人（派单表给的名字、口音）讲派单表 topic 这段亲身经历：起因、过程、困难、转折、结果、现在的感受。第一人称，像在电台节目或采访里讲，自然口语（停顿、补充、自我修正）。
- 分成前后两段，各占约一半，两段同一个说话人。
- 6 题按录音先后排列，seg 写答案所在的段（1 或 2）。问原因、感受、困难、变化、看法，不要 6 题都问事实细节。选项是完整短句（5–12 个词）。
- 干扰项：讲述里提到过但不是答案的东西（以前的想法、别人的意见、后来放弃的计划）。''',
    'B1-T3': '''### B1-T3 广播新闻（1 名主播，6 条新闻 = 6 段，共 350–400 词，6 题）
- 一档新闻节目，同一主播（派单表给的名字）依次播 6 条简讯，每条约 55–65 词，一条一段，类别按派单表每段的 topic。第一条前可以有一句开场白，最后一条后可以有一句结束语（算进那一段）；开场白别每份都一样。
- 新闻是虚构但可信的地方新闻：具体的城市、机构、日期、数量（写成单词），不写真实人物和真实事件。
- 第 i 题问第 i 条新闻（seg = i）：要点、原因、结果或关键细节（Según la noticia, ¿qué ha pasado en…? / ¿Por qué…?）。选项是短句，干扰项来自同一条新闻里的其他信息。''',
    'B1-T4': '''### B1-T4 同一话题的经历（6 段，每段 50–70 词；9 个句子选 6 个）
- 6 个人讲同一个话题（派单表这一份的 theme）下各自的小故事。派单表标了 "dialogue": true 的段是两人简短对话（speakers 里第一个人讲故事，第二个人插话、追问），其余段一个人说。
- statements 共 9 句：6 句各对应一个人的故事（概括这个人的经历或感受，同义转述），3 句是干扰句：也属于这个话题，但和每个人的故事都不符。
- 句子 6–14 个词：Se equivocó de fecha y llegó un día tarde. / Al final lo pasó mejor de lo que esperaba.
- 每个故事要有具体细节，让对应句子“必须听懂”才配得上；干扰句最好和某个故事部分重合（同一件事但结果不同）。''',
    'B1-T5': '''### B1-T5 两人对话（1 段一男一女，共 250–300 词，6 个判断句）
- 两个朋友（派单表给的一男一女）聊派单表的 topic。自然语速的口语：有插话、追问、意见不同、改口。14–22 个话轮，两人各占一半左右。
- 6 个句子用第三人称说某人做过 / 要做 / 认为 / 担心的事（Piensa que…, Le preocupa…, Ha decidido…）；不写名字，也不能从句子本身看出是谁。
- answer：A = 男，B = 女，C = 两人都不是；字母按派单表。句子按对话的先后顺序排列。
- 设成 A / B 的句子：另一个人最好也说到相近但不一样的事。设成 C 的句子：两个人都谈到相关的事，但都不符合。''',
}

PROMPT = '''# 听力题库任务 {no}：{title}

你要为一个西语学习软件（“西语助手”）预先写好 DELE 听力题。一份 = 一个完整的听力部分（Tarea）：录音稿 + 题目 + 答案解析。学生练习时，软件把录音稿交给语音合成（TTS）逐字朗读，所以录音稿必须是能直接念出来的口语文本。

本包共 {total} 份：

| 部分 | 份数 | 每份 |
|---|---|---|
{table}

## 文件
- `派单表.json`：每一份的编号、话题、口音、说话人、每题正确答案的位置。**照派单表写，不要改它。**
- `check_listen.py`：检查脚本。不要改它。
- `输出/`：你写的文件放这里，一份一个文件，文件名 = 编号.json（如 `输出/{first}.json`）。
- `复核提示词.md`：全部写完后给另一个对话做盲答复核用的，你不用管。{sample_line}

## 工作流程
1. 运行 `python check_listen.py`（不行就用 `python3` 或 `py`），它会列出“下一批”的编号。
2. 在派单表里找到这几份，一份一份写，写好一份马上存成文件（直接写文件，不要先在回复里把全文打一遍）。
3. 每写完一批（5 份左右）运行一次检查（词数、格式、答案位置都由脚本核对）。**“错误”必须改到没有**；“提醒”看一眼，确实有问题就改。
4. 重复，直到脚本显示全部完成、0 错误，然后告诉用户“本包完成”。
- 每份都要认真构思、亲手写：**不要写程序或模板批量生成内容**，也不要复制前一份改几个词。
- 上下文太长或中途断了：开新对话，说“读 提示词.md，继续”。脚本会告诉你哪些已完成，已通过的文件不要重写。

## 派单表里每一份的字段
- `slot` 编号；`task` 部分；`accent`：es = 全西班牙口音，mix = 含拉美口音。
- `topic`（整份一个话题）或 `theme`（B1-T4 的共同话题）；每段的 `topic` 是这一段的话题。话题只是出发点，具体人物、地点、细节由你设计，每份都要不一样。
- `segments[i]`：第 i 段的 `variety`（口音）和 `speakers`（谁说话：名字、性别，照抄进输出文件）。
- `answers`：第 i 题正确答案的位置（三选一：a / b / c；判断：A / B / C；匹配：第 i 段对应的句子字母）。答案位置是程序随机分好的，按它安排选项和内容。

## 输出文件格式
{schema}

- `model`：你的模型名（照 Antigravity 里显示的写）。
- `segments`：段数、顺序和派单表一致；`speakers` 照抄派单表这一段的人。
- `turns`：一个话轮一项。`s` = 说话人名字；`text` = 说出来的话；`zh` = 这句的中文翻译（自然的中文）。
{fields}
- `evidence`：能确定答案的那句话，从录音稿里**逐字复制**（必须是同一句 `text` 里连续的一段，标点、重音一样）。软件复盘时会在原文里高亮它。
- `why`：一两句中文：为什么是这个答案，最容易误选的那个错在哪。

## 录音稿写法（TTS 会逐字朗读）
- `text` 只写说出来的话：不加说话人前缀（`Lucía: …`），不加括号、旁白、动作说明。
- 数字、钟点、日期、价格、电话号码、百分比一律写成西语单词：a las cinco y media、veinticinco euros、el treinta de mayo、seis, cuatro, cinco…。**文本里不能出现阿拉伯数字。**
- 不用缩写和符号：señor 不写 Sr.，kilómetros 不写 km；不写 €、%、@、网址、邮箱。
- 需要停顿或笑声时只能用这四个英文标签：`<short pause>`、`<long pause>`、`<laugh>`、`<sigh>`，少用。
- 西语正字法准确：重音、ñ，¿ ? 和 ¡ ! 成对。按 RAE 2010：rio、guion、crio、fie 不加重音，solo、este、ese 不加重音。

## 命题要求（所有部分）
- 像真题：话题日常，信息具体（时间、地点、价格、安排、原因）。录音像真实口语，不是朗读书面文章：自然使用 bueno, pues, mira, oye, es que, vale / claro, la verdad es que…，可以有改口和补充。
- 正确答案是录音内容的**同义转述**，不能和录音原话一字不差——考的是听懂，不是听到同一个词。
- 干扰项（干扰句）也要在录音里“有迹可循”：提过又否定的、记错后更正的、条件不符的、别人的情况、时间对不上的……只听懂一半的人会选错，听懂的人只有一个答案。
- 不能凭常识、长短或措辞猜出答案；选项（句子）长短、结构相近。
- 同一份里干扰方式要有变化，不要每题都是“先说 A 后改成 B”。
- 不写真实的名人、政治人物和品牌；城市可以用真实地名。内容适合学生，不涉及暴力、政治争议、疾病细节。

## 口音
派单表每段都给了 `variety`，按口音写用词和人称：
- es-ES 西班牙：tú / vosotros，ordenador、móvil、coger el autobús、vale、zumo、piso。
- es-MX 墨西哥：ustedes（不用 vosotros），celular、computadora、carro、camión（公交）、boleto、platicar、ahorita、¿mande?、qué padre。不用 coger。
- es-AR 阿根廷：voseo（vos tenés、querés、sos、mirá、decime），ustedes，colectivo、celular、departamento、che、re（re lindo）、¿viste?。不用 coger。
- es-CO 哥伦比亚：ustedes，carro、celular、bus、chévere、con mucho gusto、¿sí o qué?、parce（年轻人之间）。
- 拉美口音的段落**不能出现 vosotros 及其变位**（habéis, tenéis, sois, os, vuestro）。一个人从头到尾一个口音。

## 各部分要求
{rules}

## 每写完一份自查
1. 只听录音、不看选项，能不能答出来？每题是不是只有一个答案说得通？
2. 干扰项在录音里都“出现过”，但被明确排除了吗？
3. 正确答案的位置和派单表一致吗？
4. evidence 是不是从原文逐字复制的？
5. 西语是不是地道、符合口音和级别？

## 处理复核分歧（用户让你处理 `复核/分歧.md` 时）
复核对话会像考生一样盲答，`复核/分歧.md` 列出它和标准答案不一致的题。逐条看：
- 题目确实有问题（两个选项都说得通、录音依据不足、能猜出来）：改录音稿或选项，让答案唯一，改完运行检查脚本确认 0 错误。改过的份在复核时会自动列为“要重新作答”。
- 复核答错了（录音里明确排除了它选的项）：不用改。
- 改完告诉用户，让复核对话重新作答改过的那几份。
'''

REVIEW = '''# 盲答复核

你是 DELE 听力审题老师。这个文件夹里有另一个模型写好的听力题。你要像考生一样只根据录音稿作答，检查每题是不是只有一个正确答案。

**只看 `复核/题目/` 里的文件。不要打开 `输出/` 和 `派单表.json`（里面有答案），也不要改它们。**

## 流程
1. 运行 `python check_listen.py --blind`（不行就用 `python3` 或 `py`）。它会生成 `复核/题目/编号.md`，并列出要作答的编号。
2. 依次读这些题目文件，独立作答，每份写一个 `复核/作答/编号.json`：
```json
{"slot": "A2-T1-001", "hash": "题目文件里的内容指纹", "model": "你的模型名",
 "answers": [{"q": 1, "answer": "b", "also": [], "note": ""}, …]}
```
   - `answer`：你的答案（三选一写 a / b / c；判断写 A / B / C；匹配写句子字母）。
   - `also`：按录音别的选项也说得通时，列出它的字母；没有就 `[]`。
   - `note`：有问题时一句中文（录音里没依据 / 两个都说得通 / 不听录音也能猜出 / 西语不地道：…）；没问题写 `""`。
   - 认真听（读）每一段再答；拿不准时宁可写进 `also` 和 `note`。
3. 全部作答后运行 `python check_listen.py --compare`。结果写在 `复核/分歧.md`。告诉用户“复核完成”和分歧数。
- 上下文太长：开新对话，说“读 复核提示词.md，继续”。再运行一次 `--blind`，它会列出还没作答的编号。
- 写题的对话改过题以后，再运行 `--blind`，只重答它列出的编号，然后再 `--compare`。
'''


def dump_plan(plan):
    j = lambda x: json.dumps(x, ensure_ascii=False)
    head = {k: v for k, v in plan.items() if k not in ('tasks', 'slots')}
    lines = ['{' + j(head)[1:-1] + ',', ' "tasks": {']
    lines.append(',\n'.join(f'  {j(k)}: {j(v)}' for k, v in plan['tasks'].items()))
    lines += [' },', ' "slots": [']
    blocks = []
    for s in plan['slots']:
        top = {k: v for k, v in s.items() if k not in ('segments', 'answers')}
        segs = ',\n'.join(f'    {j(g)}' for g in s['segments'])
        blocks.append(f'  {{{j(top)[1:-1]},\n   "segments": [\n{segs}\n   ],\n   "answers": {j(s["answers"])}}}')
    lines.append(',\n'.join(blocks))
    lines += [' ]', '}']
    return '\n'.join(lines) + '\n'


def build():
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    all_slots = {}
    for no, title, tids in PACKS:
        per = {t: make_slots(t) for t in tids}
        # 轮流排：做到一半也能凑出整套
        order = [per[t][k] for k in range(N) for t in tids]
        for s in order:
            all_slots[s['slot']] = s
        tasks = {t: {k: TASKS[t][k] for k in ('id', 'no', 'level', 'name', 'kind', 'play', 'segments', 'questions', 'bank', 'speakers', 'words', 'instruction') if k in TASKS[t]} for t in tids}
        plan = {'format': 'xiyu-listen-plan', 'version': 1, 'batch': BATCH, 'pack': no, 'title': title, 'tasks': tasks, 'slots': order}
        name = f'听力题库任务-{no}-{title}'
        root = OUT / name
        (root / '输出').mkdir(parents=True)
        (root / '复核').mkdir()
        (root / '派单表.json').write_text(dump_plan(plan), encoding='utf-8')
        shutil.copy(HERE / 'check_listen.py', root / 'check_listen.py')
        sample = next((s for s in order if (HERE / f'sample-{s["slot"]}.json').exists()), None)
        if sample:
            shutil.copy(HERE / f'sample-{sample["slot"]}.json', root / '输出' / f'{sample["slot"]}.json')

        def per_desc(t):
            s = TASKS[t]
            seg = f'{s["segments"]} 段' if s['segments'] > 1 else '1 段'
            ln = f'每段 {s["words"][0]}–{s["words"][1]} 词' if s['play'] == 'each' else f'共 {s["words"][0]}–{s["words"][1]} 词'
            extra = f'，{s["bank"]} 个句子选 {s["questions"]} 个' if s['kind'] == 'bank' else f'，{s["questions"]} 题'
            return f'{seg}，{ln}{extra}'

        table = '\n'.join(f'| {t} {TASKS[t]["name"]} | {N} | {per_desc(t)} |' for t in tids)
        kinds = sorted({TASKS[t]['kind'] for t in tids}, key=['mc', 'speaker', 'bank'].index)
        schema = '\n\n'.join(f'```json\n{KIND_SCHEMA[k]}\n```' for k in kinds)
        fields = '\n'.join(KIND_FIELDS[k] for k in kinds)
        rules = '\n\n'.join(TASK_RULES[t] for t in tids)
        sample_line = f'\n- `输出/{sample["slot"]}.json` 已经写好，是示范：看它的格式和质量要求，不用重写。' if sample else ''
        text = PROMPT.format(sample_line=sample_line, no=no, title=title, total=N * len(tids), table=table, first=order[0]['slot'], schema=schema, fields=fields, rules=rules)
        (root / '提示词.md').write_text(text, encoding='utf-8')
        (root / '复核提示词.md').write_text(REVIEW, encoding='utf-8')
        z = OUT / f'{name}.zip'
        with zipfile.ZipFile(z, 'w', zipfile.ZIP_DEFLATED) as zf:
            for p in sorted(root.rglob('*')):
                arc = str(p.relative_to(OUT)).replace('\\', '/')
                if p.is_dir():
                    zf.writestr(arc + '/', '')
                else:
                    zf.write(p, arc)
        print(z.name, len(order), 'slots')
    (OUT / 'all_slots.json').write_text(json.dumps(all_slots, ensure_ascii=False), encoding='utf-8')


if __name__ == '__main__':
    build()
