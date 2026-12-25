#!/usr/bin/env python3
"""生成阅读题库任务包：派单表 + 提示词 + 检查脚本 → zip（../packs/read/）"""
import json
import random
import shutil
import subprocess
import zipfile
from pathlib import Path

from pools import (DOMAINS_B1, ESSAY_8, EXPO_4, GAP_B1, INFO_B1, LETTER_A2, LETTER_B1, NARR_A2, PORTRAIT_4, PUBLIC_SHORT, SHORT_TYPES,
                   TRIO_A2, TRIO_B1)

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent.parent.parent
OUT = HERE.parent / 'packs' / 'read'
SPEC_FILE = HERE / 'spec.json'
subprocess.run(['node', str(HERE / 'export_spec.cjs'), str(PROJECT), str(SPEC_FILE)], check=True)
SPEC = json.loads(SPEC_FILE.read_text(encoding='utf-8'))
TASKS = {t['id']: t for p in SPEC['PAPERS'].values() for t in p['tasks']}
N = 30
BATCH = 1
# (包号, 标题, 部分, 每个部分取第几份到第几份)
PACKS = [
    (1, 'DELE A2 单选', ['RA2-T1', 'RA2-T2', 'RA2-T4'], (0, 30)),
    (2, '短文配对', ['RA2-T3', 'RB1-T1', 'RB1-T3'], (0, 30)),
    (3, 'DELE B1 长文与完形', ['RB1-T2', 'RB1-T4', 'RB1-T5'], (0, 30)),
    (4, '专四篇一', ['R4-T1'], (0, 30)),
    (5, '专四篇二', ['R4-T2'], (0, 30)),
    (6, '专八（上）', ['R8-T1', 'R8-T2', 'R8-T3'], (0, 15)),
    (7, '专八（下）', ['R8-T1', 'R8-T2', 'R8-T3'], (15, 30)),
]

rand = random.Random(20261201)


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


def balanced(n, keys):
    """n 题的答案位置：各字母尽量一样多，再打乱"""
    xs = list(keys) * (n // len(keys)) + rand.sample(list(keys), n % len(keys))
    rand.shuffle(xs)
    return xs


def reuse_answers(texts, q):
    """一篇可配多句：每篇至少一句"""
    counts = rand.choice([(2, 2, 2), (2, 2, 2), (3, 2, 1), (2, 3, 1), (1, 2, 3)]) if (texts, q) == (3, 6) else None
    xs = [l for l, c in zip('ABC', counts) for _ in range(c)]
    rand.shuffle(xs)
    return xs


def genre_decks(table):
    return Deck(list(table)), {g: Deck(ts) for g, ts in table.items()}


def make_slots(tid):
    spec = TASKS[tid]
    keys = 'abcd'[:spec['options']]
    slots = []
    if tid == 'RA2-T2':
        types, topics = Deck(SHORT_TYPES), Deck(PUBLIC_SHORT)
    elif tid in ('RA2-T4', 'RB1-T4', 'RB1-T5'):
        genres, by_genre = genre_decks({'RA2-T4': NARR_A2, 'RB1-T4': GAP_B1, 'RB1-T5': LETTER_B1}[tid])
    else:
        pool = {'RA2-T1': LETTER_A2, 'RA2-T3': TRIO_A2, 'RB1-T1': DOMAINS_B1, 'RB1-T2': INFO_B1, 'RB1-T3': TRIO_B1,
                'R4-T1': PORTRAIT_4, 'R4-T2': EXPO_4}.get(tid, ESSAY_8)
        topics = SHARED_ESSAY if pool is ESSAY_8 else Deck(pool)
    for k in range(N):
        s = {'slot': f'{tid}-{k + 1:03d}', 'task': tid}
        if tid == 'RA2-T2':
            ts = types.draw(spec['texts'])
            tp = topics.draw(spec['texts'])
            s['texts'] = [{'type': t, 'look': lk, 'topic': x} for (t, lk), x in zip(ts, tp)]
        elif tid in ('RA2-T4', 'RB1-T4', 'RB1-T5'):
            g = genres.draw()[0]
            s['genre'] = g
            s['topic'] = by_genre[g].draw()[0]
        elif spec['kind'] == 'match':
            s['theme'] = topics.draw()[0]
        else:
            s['topic'] = topics.draw()[0]
        if spec.get('qtypes'):
            s['qtypes'] = (['referencia'] * spec.get('refs', 0)) + spec['qtypes']
        if spec['kind'] in ('passage', 'cloze'):
            s['answers'] = balanced(spec['questions'], keys)
        elif spec['kind'] == 'match':
            s['answers'] = reuse_answers(spec['texts'], spec['questions']) if spec.get('reuse') else rand.sample('ABCDEFGHI'[:spec['texts']], spec['questions'])
        slots.append(s)
    return slots


SHARED_ESSAY = Deck(ESSAY_8)

# ------------------------------------------------------------------ 提示词

SCHEMA = {
    'mc': r'''{
  "slot": "RB1-T2-001",
  "model": "你的模型名",
  "texts": [{"title": "文章标题", "look": "plain", "text": "第一段……\n\n第二段……"}],
  "questions": [
    {"type": "detalle", "stem": "Según el texto, ¿por qué…?", "options": ["…", "…", "…"], "answer": "b",
     "evidence": "从文章里逐字复制的一段", "why": "一两句中文解析"}
  ]
}''',
    'multi': r'''{
  "slot": "RA2-T2-001",
  "model": "你的模型名",
  "texts": [
    {"title": "BIBLIOTECA MUNICIPAL", "look": "poster", "text": "…"},
    …共 8 则，顺序和派单表 texts 一致
  ],
  "questions": [
    {"text": 1, "type": "detalle", "stem": "…", "options": ["…", "…", "…"], "answer": "a", "evidence": "从第 1 则里逐字复制的一段", "why": "一两句中文解析"},
    …第 i 题 text 写 i
  ]
}''',
    'refs': r'''{
  "slot": "R4-T1-001",
  "model": "你的模型名",
  "texts": [{"title": "文章标题", "look": "plain", "text": "第一段……\n\n第二段……"}],
  "marks": [
    {"n": 1, "word": "lo", "context": "原文里包含这个词的 6–10 个连续词，逐字复制"},
    …共 10 个，n 按在文中出现的先后
  ],
  "questions": [
    {"type": "referencia", "mark": 1, "stem": "¿A qué se refiere «lo»?", "options": ["…", "…", "…", "…"], "answer": "c",
     "evidence": "原文里能看出指代对象的那一段，逐字复制", "why": "一两句中文解析"},
    …前 10 题是指代题（第 i 题 mark 写 i）；后 5 题 type 照派单表 qtypes，没有 mark：
    {"type": "interpretacion", "stem": "¿Qué quiere decir el autor con «…»?", "options": ["…", "…", "…", "…"], "answer": "a",
     "evidence": "…", "why": "…"}
  ]
}''',
    'match': r'''{
  "slot": "RA2-T3-001",
  "model": "你的模型名",
  "texts": [
    {"title": "第 A 篇的名称", "look": "ad", "text": "…"},
    {"title": "第 B 篇的名称", "look": "ad", "text": "…"},
    …篇数见上表
  ],
  "statements": [
    {"text": "西语句子", "answer": "B", "evidence": "B 篇里的证据句，逐字复制", "why": "一两句中文解析"}
  ]
}''',
    'gapped': r'''{
  "slot": "RB1-T4-001",
  "model": "你的模型名",
  "title": "文章标题",
  "text": "完整文章，不挖空。第一段……\n\n第二段……",
  "removed": ["要挖掉的第 1 句，从 text 里一字不差复制", "…"],
  "distractors": ["干扰片段", "…"],
  "why": ["第 1 空：前后哪个词锁定了这一句（中文）", "…"]
}''',
    'cloze': r'''{
  "slot": "RB1-T5-001",
  "model": "你的模型名",
  "title": "信的主题（可以空）",
  "text": "Estimado señor director:\n\nLe escribo (1)___ expresar mi opinión sobre…",
  "gaps": [
    {"options": ["para", "por", "de"], "answer": "a", "why": "一句中文：考什么、为什么选它"},
    …共 6 个
  ]
}''',
}

FIELDS = {
    'mc': '- texts：1 篇文章。title 标题；look 卷面样式（plain 普通 / email 邮件 / note 便条 / ad 广告 / poster 海报）；text 正文，段落之间空一行（\\n\\n）。\n'
          '- questions：第 i 题。type 题型（detalle 细节 / inferencia 推断 / idea 主旨 / vocabulario 词义；派单表有 qtypes 的照它写）；stem 西语题干；options 选项（不写 a) b) 编号）；answer 写 a / b / c（四选一写到 d），**必须等于派单表 answers 的第 i 个**。',
    'multi': '- texts：派单表 texts 里的 8 则，顺序、look 和派单表一致。\n- questions：第 i 题问第 i 则，text 写 i；其余字段同上。',
    'refs': '- marks：10 个斜体词。n 编号；word 斜体词原样；context 原文中包含这个词的 6–10 个连续词，逐字复制（软件靠它在原文里找到这个词，再标成斜体）。\n'
            '- questions：共 15 题。前 10 题是指代题，第 i 题 type 写 referencia、mark 写 i；后 5 题 type 依次照派单表 qtypes。answer **必须等于派单表 answers 的第 i 个**。',
    'match': '- texts：短文按 A、B、C… 排列，每篇都要有 title（名称或标题）。\n- statements：第 i 句。text 西语句子；answer 写短文字母，**必须等于派单表 answers 的第 i 个**；evidence 从那篇短文里逐字复制。',
    'gapped': '- text：完整文章，**不挖空**，段落之间空一行。软件会把 removed 里的句子从原文挖掉、换成空，再把 removed 和 distractors 打乱成选项。\n'
              '- removed：要挖掉的句子，从 text 里**一字不差**复制（含标点），按在文中的先后排列。\n- distractors：干扰片段。\n- why：每个空一句中文，按空的顺序。',
    'cloze': '- text：信的全文，6 个空写成 (1)___ 到 (6)___，编号连续；空里的正确词不写进 text。\n- gaps：第 i 个空。options 三个选项（不写编号）；answer 写 a / b / c，**必须等于派单表 answers 的第 i 个**；why 一句中文。',
}
EVIDENCE = ('- evidence：能确定答案的那句话（或半句），从文章里**逐字复制**（同一篇里连续的一段，标点、重音一致）。复盘时软件在原文里高亮它。\n'
            '- why：一两句中文：为什么是这个答案，最容易误选的那个错在哪。')

MC_RULES = '''## 选择题命题要求
- 正确选项是对原文证据句的同义改写或概括，不能照抄原文连续 3 个以上实义词（脚本会查：正确项和证据句的实义词重合太多算错误）。
- 每题至少一个干扰项借用证据句里的原词，但偷换因果、时间、主客体、范围或肯否定，使它与原文不符——专门惩罚只靠找相同词的考生。
- 另一个干扰项可以借用文章别处的真实信息，但答非所问。
- 每个干扰项单独看都合乎常理，不能违背常识或自相矛盾；不能让人不读文章凭常识就选对。
- 选项长短、结构平行；正确项不能总是最长、最具体的那个。
- 题目按文章顺序排列；同一份里干扰方式要有变化。'''

TASK_RULES = {
    'RA2-T1': '''### RA2-T1 书信邮件（DELE A2 Tarea 1：1 封信，250–300 词，5 题三选一）
- 一封私人信件或邮件，写信情境按派单表 topic。称呼、正文、结尾、署名完整；look 写 email（邮件）或 note（便条式的信）。
- 写信人讲近况、计划、邀请或请求，信息具体：谁、什么时候、在哪里、为什么、要对方做什么。至少写到 4 件不同的事，给 5 道题留出材料。
- A2 难度：常用词、短句；现在时、现在完成时、简单过去时、未完成过去时、ir a + 不定式；虚拟式只用固定说法（que te vaya bien）。
- 5 题按文章顺序：写信目的（¿Para qué escribe…?）、具体信息、原因、计划或要求。选项是短句或短语（2–10 词）。''',
    'RA2-T2': '''### RA2-T2 短文（DELE A2 Tarea 2：8 则短文，每则 50–80 词，每则 1 题三选一）
- 8 则互不相关的短文，类型、话题、look 按派单表 texts（广告、海报、告示、宣传单、便条、论坛帖子、博客、征集启事、短邮件）。每则有 title（标题或抬头），像真实的卷面材料：具体的日期、时间、地点、价格、条件、适用对象（数字、钟点、价格可以用阿拉伯数字）。
- 第 i 题问第 i 则（text 写 i）：一个具体信息——提供什么、要做什么、什么时候、对谁有效、要注意什么。题干可以用 Según el anuncio, … / En el texto se dice que…。选项 2–8 词。
- 干扰项来自同一则里的其他信息：别的日期、只对某些人有效的条件、以前的安排。''',
    'RA2-T3': '''### RA2-T3 短文配对（DELE A2 Tarea 3：3 篇短文，每篇 100–120 词；6 个句子配 A / B / C）
- 派单表 theme 是三篇的共同类型（例如三个夏令营）：三篇结构相似、话题相近、细节不同；每篇有 title（名称）；look 一般写 ad。
- 6 个句子（8–15 词）各说一个特点，只符合其中一篇；answer 照派单表（每篇至少一句）。
- 句子是同义改写，不能照抄短文；干扰在于另外两篇也提到相近的东西但细节不同（三家都有游泳池，但只有一家冬天开）。''',
    'RA2-T4': '''### RA2-T4 叙事（DELE A2 Tarea 4：1 篇，375–425 词，6 题三选一）
- 叙事性文章，文体按派单表 genre（人物简介、日记、博客、短篇故事、新闻、旅游指南），话题按 topic。这一部分原卷文章偏难，按 B1 难度写：简单过去时和未完成过去时交替叙述，可以有少量虚拟式。
- 有清楚的时间线和具体细节（人物、地点、年龄、变化、原因）。
- 6 题按文章顺序：事实、原因、人物的感受或想法、事情的变化。选项是短句（3–10 词）。''',
    'RB1-T1': '''### RB1-T1 短文配需求（DELE B1 Tarea 1：6 个人的需求，9 则短文，每则 40–60 词）
- 派单表 theme 是这一组的领域（例如课程与工作坊）。statements 是 6 个人的需求：第一人称，20–30 词（Busco…, Me gustaría…, Necesito…），每人 2–3 个具体条件（时间、价格、地点、对象、要求）。不写人名。
- texts 是 9 则短文（广告、告示、留言、通知），A–I 排列，每则有 title。派单表 answers 第 i 个字母 = 第 i 个人要配的短文，这一则满足这个人的全部条件；answers 里没有的 3 个字母是干扰短文：话题沾边，但至少一个条件不符。
- 关键：每个人都要有一则“看起来很像但有一个条件不对”的短文（可以是干扰短文，也可以是配给别人的短文），只看关键词会配错。
- 需求是同义改写，不能照抄短文；evidence 写答案短文里满足条件的那句。''',
    'RB1-T2': '''### RB1-T2 说明文（DELE B1 Tarea 2：1 篇，400–450 词，6 题三选一）
- 公共或教育领域的说明性文章，话题按派单表 topic：介绍一个项目、现象、机构或研究，有具体信息、例子和不同角度（参与者的看法、遇到的问题、结果）。
- 6 题按文章顺序，细节、推断、作者意图都要有：type 写 detalle / inferencia / idea，至少 1 题 inferencia、1 题 idea。选项是完整短句（5–12 词）。''',
    'RB1-T3': '''### RB1-T3 短文配对（DELE B1 Tarea 3：3 篇短文，每篇 100–120 词；6 个句子配 A / B / C）
- 派单表 theme 是三篇的共同主题（例如三个人讲自己的第一份工作）。B1 难度，可以用过去时叙述，带人物的感受和评价；每篇 title 写人名或地名。
- 6 个句子或问题（8–18 词，可以写成问句：¿Quién…?）各只对应一篇；answer 照派单表（每篇至少一句）。
- 句子是同义改写，不能照抄；三篇要有相近的内容，让句子必须看细节才能配对（三个人都换过工作，但只有一个是因为家人）。''',
    'RB1-T4': '''### RB1-T4 段落还原（DELE B1 Tarea 4：1 篇，400–450 词；挖 6 句，另写 2 个干扰）
- 文体按派单表 genre（商品目录、使用说明、简单菜谱、建议、叙事），话题按 topic。先写完整文章，再从中选 6 句放进 removed，另写 2 个干扰片段。词数按完整文章算。
GAP_COMMON''',
    'RB1-T5': '''### RB1-T5 书信完形（DELE B1 Tarea 5：1 封信，150–200 词；6 个空三选一）
- 文体按派单表 genre（给报社编辑的信、正式信件、私人邮件），情境按 topic。格式完整：称呼、正文、结尾、署名。词数不算空里的词。
- 每空考一个语法或搭配点：介词、连接词、时态语式、代词、冠词、固定搭配；6 个空的考点不要都一样。
- 三个选项同一词类、形式平行（por / para / de；sea / es / fuera；le / lo / se），只有一个在语境中正确，不能有两个都说得通。''',
    'R4': '''### R4_TITLE（1 篇，650–750 词，15 题四选一：10 道指代 + 5 道理解）
R4_GENRE
- 斜体词：在文中选 10 个词——宾格 / 与格代词（lo, la, le, les）、物主词（su, sus）、关系词（que, quien, lo cual, el cual, donde）、指示词（este, esto, ello）或省略主语的变位动词。分散在全文（每段最多 3 个），按出现先后编号 1–10。同一个词在 context 里只能出现一次。
- 指代题（第 1–10 题，mark = 题号）：stem 写 ¿A qué se refiere «…»?，动词写 ¿Cuál es el sujeto de «…»?（引号里是斜体词）。4 个选项都是文中出现过的名词短语或不定式短语，只有一个是它真正指代的；干扰项尽量和斜体词性数一致，是附近出现过的其他名词，不能光靠语法一致就排除。
- 理解题（第 11–15 题）type 依次：interpretacion（难句释义）、interpretacion、detalle（细节）、inferencia（推断）、idea（主旨：最佳标题或写作目的）。释义题引用原文的一个难句或习语，问它的意思（¿Qué quiere decir el autor con «…»?），四个选项都是完整的西语释义。''',
    'R8': '''### R8-T1 / R8-T2 专八阅读篇一、篇二（1 篇，700–750 词，5 题四选一）
- 外刊评论或随笔风格（C1），话题按派单表 topic：有明确的论点，有论据、例子、让步和反驳；长难句、隐喻、习语自然地出现。观点可以鲜明，但不涉及政治争议。
- 5 题 type 依次：referencia（长难句里的代词或抽象名词指什么）、interpretacion（隐喻、习语或复杂句的言外之意）、detalle（可以出反向题：Según el texto, ¿cuál de las siguientes afirmaciones NO es correcta?）、inferencia（作者态度或逻辑推论）、idea（主旨或最佳标题）。
- 选项是完整的西语句子，长短、结构相近。反向题的 evidence 写和正确项（那个与原文不符的说法）相关的原文。''',
    'R8-T3': '''### R8-T3 专八段落还原（1 篇，650–750 词；挖 5 句，另写 3 个干扰）
- 外刊评论或随笔风格（C1），话题按派单表 topic。先写完整文章，再选 5 句放进 removed，另写 3 个干扰片段。词数按完整文章算。
GAP_COMMON''',
}
GAP_COMMON = '''- 挖掉的句子必须带衔接线索：前一句的名词被它用代词或指示词指代（Gracias a ella…, Este sistema…），或者它以连接词开头（Sin embargo, Por eso, Además…），保证只能放在一个位置。
- 只挖完整的句子（大写开头，句号、问号或感叹号结尾）。相邻两个被挖的句子之间至少隔一句；全文第一句和最后一句不要挖。
- 干扰片段谈同一话题、文风一致，长短和被挖的句子差不多，但放进任何一个空都接不上（指代对象不在、逻辑方向相反）。不要只靠阴阳性、单复数不一致来排除——考生要读懂才能排除。'''
RULE_KEY = {'R4-T1': 'R4', 'R4-T2': 'R4', 'R8-T1': 'R8', 'R8-T2': 'R8'}
R4_GENRE = {
    'R4-T1': ('R4-T1 专四阅读篇一', '- 叙事或人物特写（报刊特写、专栏、短篇叙事），话题按派单表 topic：有人物、场景、细节和对话，B2 难度。'),
    'R4-T2': ('R4-T2 专四阅读篇二', '- 历史、文化或社会方面的说明文，话题按派单表 topic，B2 难度：有背景、发展、例子和意义。只写公认的常识，不编具体年份、数字和引语；没把握的地方写概括一些。'),
}

FIELD_LINES = [
    ('topic', '- `topic` 话题。话题只是出发点，具体人物、地点、细节由你设计，每份都要不一样。'),
    ('genre', '- `genre` 文体（这一份写成什么样的文章）。'),
    ('theme', '- `theme` 几篇短文的共同类型或主题，具体内容由你设计，每份都要不一样。'),
    ('texts', '- `texts`（RA2-T2）：8 则短文各自的类型、卷面样式 look 和话题。'),
    ('qtypes', '- `qtypes`：每题的题型，照写进 type。'),
    ('answers', '- `answers`：第 i 题正确答案的位置（三选一 a / b / c，四选一 a–d；配对题是短文字母）。答案位置是程序随机分好的，按它安排选项和内容。'),
]

PROMPT = '''# 阅读题库任务 {no}：{title}

你要为一个西语学习软件（“西语助手”）预先写好阅读理解题。一份 = 卷子里一个完整的部分：文章 + 这一部分的全部小题 + 答案和解析。学生练习时软件直接从题库里取，不再调用 AI，所以每份都要能直接当真题用。

本包共 {total} 份：

| 部分 | 份数 | 每份 |
|---|---|---|
{table}

## 文件
- `派单表.json`：每一份的编号、话题（文体）、每题正确答案的位置。**照派单表写，不要改它。**
- `check_read.py`：检查脚本。不要改它。
- `输出/`：你写的文件放这里，一份一个文件，文件名 = 编号.json（如 `输出/{first}.json`）。
- `复核提示词.md`：全部写完后给另一个对话做盲答复核用的，你不用管。

## 工作流程
1. 运行 `python check_read.py`（不行就用 `python3` 或 `py`），它会列出“下一批”的编号。
2. 在派单表里找到这几份，一份一份写，写好一份马上存成文件（直接写文件，不要先在回复里把全文打一遍）。
3. 每写完一批（3–5 份）运行一次检查（篇数、词数、格式、答案位置、证据句都由脚本核对）。**“错误”必须改到没有**；“提醒”看一眼，确实有问题就改。
4. 重复，直到脚本显示全部完成、0 错误，然后告诉用户“本包完成”。
- 每份都要认真构思、亲手写：**不要写程序或模板批量生成内容**，也不要复制前一份改几个词。
- 上下文太长或中途断了：开新对话，说“读 提示词.md，继续”。脚本会告诉你哪些已完成，已通过的文件不要重写。

## 派单表里每一份的字段
- `slot` 编号；`task` 部分（见上表）。
{plan_fields}

## 输出文件格式
{schema}

- `model`：你的模型名（照 Antigravity 里显示的写）。
{fields}

## 文章写法
- **原创**：不要复制、翻译或改写网上和书里的真实文章（题库会公开分享）。可以模仿真实报刊、博客、广告的文风；人物、机构、数据自己编，但要可信。
- 不写真实在世的名人、政治人物和品牌；城市、地区可以用真实地名。写历史、文化时只写公认的常识，不编具体年份、数字和引语。
- 内容适合学生，不涉及暴力、政治争议、疾病细节。
- 段落之间空一行（text 里写 \\n\\n）。不用 markdown（不写 **、#、列表符号）；引号用 « » 或 " "。
- 词数按脚本统计（含字母的词）。每份控制在上表的范围里。
- 西语正字法准确：重音、ñ，¿ ? 和 ¡ ! 成对。按 RAE 2010：solo、este、ese 不加重音，guion、rio 不加重音。
- 题干、选项、句子都是西语；why 是中文。

{mc_rules}

## 各部分要求
{rules}

## 每写完一份自查
1. 只读文章、不看选项，每题能不能答出来？是不是只有一个答案说得通？
2. 不读文章、只凭常识和选项，能不能猜出答案？能的话改。
3. 正确答案的位置和派单表一致吗？正确项是不是总是最长、最具体的那个？
4. evidence（removed）是不是从原文逐字复制的？
5. 西语是不是地道、符合级别？

## 处理复核分歧（用户让你处理 `复核/分歧.md` 时）
复核对话会像考生一样盲答，`复核/分歧.md` 列出它和标准答案不一致的题。逐条看：
- 题目确实有问题（两个选项都说得通、文中依据不足、能猜出来）：改文章或选项，让答案唯一，改完运行检查脚本确认 0 错误。改过的份在复核时会自动列为“要重新作答”。
- 复核答错了（文中明确排除了它选的项）：不用改。
- 改完告诉用户，让复核对话重新作答改过的那几份。
'''

REVIEW = '''# 盲答复核

你是西语阅读审题老师。这个文件夹里有另一个模型写好的阅读题。你要像考生一样只根据文章作答，检查每题是不是只有一个正确答案。

**只看 `复核/题目/` 里的文件。不要打开 `输出/` 和 `派单表.json`（里面有答案），也不要改它们。**

## 流程
1. 运行 `python check_read.py --blind`（不行就用 `python3` 或 `py`）。它会生成 `复核/题目/编号.md`，并列出要作答的编号。
2. 依次读这些题目文件，独立作答，每份写一个 `复核/作答/编号.json`：
```json
{"slot": "RA2-T1-001", "hash": "题目文件里的内容指纹", "model": "你的模型名",
 "answers": [{"q": 1, "answer": "b", "also": [], "note": ""}, …]}
```
   - `answer`：你的答案（选择题写 a / b / c / d；配对、段落还原写字母）。
   - `also`：按文章别的选项也说得通时，列出它的字母；没有就 `[]`。
   - `note`：有问题时一句中文（文中没依据 / 两个都说得通 / 不读文章也能猜出 / 正确项照抄原文 / 西语不地道：…）；没问题写 `""`。
   - 认真读每篇文章再答；拿不准时宁可写进 `also` 和 `note`。
3. 全部作答后运行 `python check_read.py --compare`。结果写在 `复核/分歧.md`。告诉用户“复核完成”和分歧数。
- 上下文太长：开新对话，说“读 复核提示词.md，继续”。再运行一次 `--blind`，它会列出还没作答的编号。
- 写题的对话改过题以后，再运行 `--blind`，只重答它列出的编号，然后再 `--compare`。
'''


def variant(spec):
    if spec.get('refs'):
        return 'refs'
    if spec.get('perText'):
        return 'multi'
    return {'passage': 'mc'}.get(spec['kind'], spec['kind'])


def per_desc(t):
    s = TASKS[t]
    n = f'{s["texts"]} 篇，每篇 ' if s['texts'] > 1 else ''
    words = f'{n}{s["words"][0]}–{s["words"][1]} 词'
    if s['kind'] == 'gapped':
        return f'{words}，挖 {s["questions"]} 句 + {s["fragments"] - s["questions"]} 个干扰'
    if s['kind'] == 'match':
        return f'{words}，{s["questions"]} 句配对'
    if s['kind'] == 'cloze':
        return f'{words}，{s["questions"]} 个空三选一'
    return f'{words}，{s["questions"]} 题{"三" if s["options"] == 3 else "四"}选一'


def dump_plan(plan):
    j = lambda x: json.dumps(x, ensure_ascii=False)
    head = {k: v for k, v in plan.items() if k not in ('tasks', 'slots')}
    lines = ['{' + j(head)[1:-1] + ',', ' "tasks": {']
    lines.append(',\n'.join(f'  {j(k)}: {j(v)}' for k, v in plan['tasks'].items()))
    lines += [' },', ' "slots": [']
    blocks = []
    for s in plan['slots']:
        if 'texts' in s:
            top = {k: v for k, v in s.items() if k not in ('texts', 'answers')}
            texts = ',\n'.join(f'    {j(t)}' for t in s['texts'])
            blocks.append(f'  {{{j(top)[1:-1]},\n   "texts": [\n{texts}\n   ],\n   "answers": {j(s["answers"])}}}')
        else:
            blocks.append(f'  {j(s)}')
    lines.append(',\n'.join(blocks))
    lines += [' ]', '}']
    return '\n'.join(lines) + '\n'


SPEC_KEYS = ('id', 'no', 'paper', 'name', 'form', 'kind', 'texts', 'words', 'questions', 'options', 'refs', 'perText', 'reuse', 'statementWords',
             'fragments', 'qtypes', 'band', 'textType', 'instruction', 'guide')


def build():
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    every = {t: make_slots(t) for t in TASKS}
    all_slots = {}
    for no, title, tids, (lo, hi) in PACKS:
        order = [every[t][k] for k in range(lo, hi) for t in tids]
        for s in order:
            all_slots[s['slot']] = s
        tasks = {t: {k: TASKS[t][k] for k in SPEC_KEYS if k in TASKS[t]} for t in tids}
        plan = {'format': 'xiyu-read-plan', 'version': 1, 'batch': BATCH, 'pack': no, 'title': title, 'tasks': tasks, 'slots': order}
        name = f'阅读题库任务-{no}-{title}'
        root = OUT / name
        (root / '输出').mkdir(parents=True)
        (root / '复核').mkdir()
        (root / '派单表.json').write_text(dump_plan(plan), encoding='utf-8')
        shutil.copy(HERE / 'check_read.py', root / 'check_read.py')

        table = '\n'.join(f'| {t} {TASKS[t]["name"]}（{TASKS[t]["paper"].replace("EEE4", "专四").replace("EEE8", "专八")}） | {hi - lo} | {per_desc(t)} |' for t in tids)
        vs = []
        for t in tids:
            v = variant(TASKS[t])
            if v not in vs:
                vs.append(v)
        vs.sort(key=['mc', 'multi', 'refs', 'match', 'gapped', 'cloze'].index)
        schema = '\n\n'.join(f'```json\n{SCHEMA[v]}\n```' for v in vs)
        fields = '\n'.join(FIELDS[v] for v in vs)
        if any(v in ('mc', 'multi', 'refs', 'match') for v in vs):
            fields += '\n' + EVIDENCE
        has_mc = any(v in ('mc', 'multi', 'refs') for v in vs)
        rules, seen = [], set()
        for t in tids:
            key = RULE_KEY.get(t, t)
            if key not in seen:
                seen.add(key)
                r = TASK_RULES[key].replace('GAP_COMMON', GAP_COMMON)
                if key == 'R4':
                    r4 = [R4_GENRE[x] for x in tids if x in R4_GENRE]
                    r = r.replace('R4_TITLE', ' / '.join(x[0] for x in r4)).replace('R4_GENRE', '\n'.join(x[1] for x in r4))
                rules.append(r)
        present = {k for s in order for k in s}
        plan_fields = '\n'.join(line for k, line in FIELD_LINES if k in present)
        if any(TASKS[t]['kind'] == 'gapped' for t in tids):
            plan_fields += '\n- 段落还原没有 `answers`：软件自己打乱片段。'
        text = PROMPT.format(plan_fields=plan_fields, no=no, title=title, total=len(order), table=table, first=order[0]['slot'], schema=schema, fields=fields,
                             mc_rules=MC_RULES if has_mc else '', rules='\n\n'.join(rules))
        text = text.replace('\n\n\n## 各部分要求', '\n\n## 各部分要求')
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
