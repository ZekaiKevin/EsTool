#!/usr/bin/env python3
"""阅读题库任务包：检查脚本（只用 Python 标准库）。

  python check_read.py               检查 输出/ 里全部文件，列出下一批要写的编号
  python check_read.py RA2-T1-007 …  只看这几份的错误和提醒
  python check_read.py --blind       生成盲答卷：复核/题目/编号.md（给复核对话用）
  python check_read.py --compare     对照 复核/作答/ 和标准答案，写 复核/分歧.md
"""
import hashlib
import json
import re
import sys
import unicodedata
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding='utf-8')
except Exception:
    pass

ROOT = Path(__file__).resolve().parent
OUT = ROOT / '输出'
BLIND = ROOT / '复核' / '题目'
ANS = ROOT / '复核' / '作答'
PLAN = json.loads((ROOT / '派单表.json').read_text(encoding='utf-8'))
TASKS = PLAN['tasks']
SLOTS = {s['slot']: s for s in PLAN['slots']}
ORDER = [s['slot'] for s in PLAN['slots']]
KEYS = 'abcd'
LETTERS = 'ABCDEFGHIJ'
LOOKS = {'plain', 'poster', 'note', 'email', 'ad'}
PAPER = {'A2': 'DELE A2', 'B1': 'DELE B1', 'EEE4': '专四', 'EEE8': '专八'}
L = 'A-Za-zÁÉÍÓÚÜÑáéíóúüñ'

# ------------------------------------------------------------------ 文本工具（和软件 src/lib/read 里的 wordCount / locate / copiesEvidence 一致）


def ws(t):
    return re.sub(r'\s+', ' ', str(t)).strip()


def fold(t):
    t = unicodedata.normalize('NFD', str(t).lower())
    t = ''.join(c for c in t if not unicodedata.combining(c))
    return re.sub(r'[“”«»"\'‘’]', '"', t)


def word_count(t):
    t = re.sub(r'⟦[^⟧]*⟧', ' ', str(t))
    return len([w for w in t.split() if re.search(f'[{L}]', w)])


STOP = set('el la los las un una unos unas lo al del de a en con por para sin sobre entre hasta desde y o u e ni que se su sus mi mis tu tus es son ha han fue era muy mas más no si sí le les me te nos os como pero porque cuando donde este esta estos estas ese esa eso aquel ya también hay ser estar tener hacer'.split())


def stems(t):
    t = re.sub(r'(^|[.!?¿¡]\s*)([A-ZÁÉÍÓÚÑ])', lambda m: m.group(1) + m.group(2).lower(), str(t))
    out = []
    for w in re.split(f'[^{L}]+', t):
        if not w or re.match(r'^[A-ZÁÉÍÓÚÑ]', w):
            continue
        f = fold(w)
        if len(f) > 2 and f not in STOP:
            out.append(f[:5])
    return out


def overlap(opt, evidence):
    o = stems(opt)
    if not o:
        return 0
    e = set(stems(evidence))
    return len([x for x in o if x in e]) / len(o)


def copies_evidence(choices, answer, evidence):
    if not evidence or len(stems(choices[answer])) < 4:
        return False
    r = overlap(choices[answer], evidence)
    return r > 0.75 and all(i == answer or overlap(c, evidence) < r for i, c in enumerate(choices))


def locate(body, piece, start=0):
    p = ws(piece)
    if len(p) < 4:
        return None
    i = body.find(p, start)
    if i >= 0:
        return i, i + len(p)
    m = re.search(r'\s+'.join(re.escape(w) for w in p.split(' ')), body[start:])
    return (start + m.start(), start + m.end()) if m else None


def found(body, piece):
    """逐字（只忽略空白差异）能不能找到；找不到时看是不是只差大小写、重音、引号"""
    if locate(body, piece):
        return 'exact'
    return 'loose' if fold(ws(piece)) in fold(ws(body)) else None


CJK = re.compile(r'[一-鿿]')
MISSPELL = {
    'tambien': 'también', 'despues': 'después', 'ademas': 'además', 'quizas': 'quizás', 'jamas': 'jamás', 'todavia': 'todavía',
    'aqui': 'aquí', 'alli': 'allí', 'ahi': 'ahí', 'asi': 'así', 'facil': 'fácil', 'dificil': 'difícil', 'util': 'útil',
    'rapido': 'rápido', 'rapida': 'rápida', 'musica': 'música', 'telefono': 'teléfono', 'medico': 'médico', 'medica': 'médica',
    'sabado': 'sábado', 'miercoles': 'miércoles', 'pagina': 'página', 'autobus': 'autobús', 'pelicula': 'película',
    'peliculas': 'películas', 'ultimo': 'último', 'ultima': 'última', 'proximo': 'próximo', 'proxima': 'próxima',
    'jovenes': 'jóvenes', 'examenes': 'exámenes', 'dias': 'días', 'arbol': 'árbol', 'lapiz': 'lápiz', 'cafe': 'café',
    'menu': 'menú', 'sofa': 'sofá', 'facilmente': 'fácilmente', 'rapidamente': 'rápidamente',
    'periodico': 'periódico', 'economico': 'económico', 'electronico': 'electrónico', 'tecnologia': 'tecnología',
    'informatica': 'informática', 'matematicas': 'matemáticas', 'policia': 'policía', 'cumpleanos': 'cumpleaños',
    'anos': 'años', 'manana': 'mañana', 'espanol': 'español', 'nino': 'niño', 'ninos': 'niños',
    'senor': 'señor', 'senora': 'señora', 'pequeno': 'pequeño', 'pequena': 'pequeña', 'compania': 'compañía',
}
RAE2010 = {'rió': 'rio', 'guión': 'guion', 'crió': 'crio', 'fió': 'fio', 'lió': 'lio', 'fié': 'fie', 'truhán': 'truhan'}
OLD_ACCENT = re.compile(r'\b(sólo|éste|ésta|éstos|éstas|ése|ésa|ésos|ésas|aquél|aquélla|aquéllos|aquéllas)\b')


def spanish_issues(s, where, errors, warns):
    s = str(s)
    if CJK.search(s):
        errors.append(f'{where}里有中文：{s[:40]}')
    if s.count('¿') != s.count('?'):
        errors.append(f'{where}的 ¿ ? 不成对：{s[:60]}')
    if s.count('¡') != s.count('!'):
        errors.append(f'{where}的 ¡ ! 不成对：{s[:60]}')
    if re.search(r'\*\*|__|`|^\s*#|^\s*[-*•]\s', s, re.M):
        errors.append(f'{where}有 markdown 符号：{s[:60]}')
    for w in re.findall(f'[{L}]+', s):
        lw = w.lower()
        if lw in MISSPELL:
            errors.append(f'{where}拼写：{w} → {MISSPELL[lw]}')
        elif re.fullmatch(r'\w+cion', lw):
            errors.append(f'{where}拼写：{w} → {w[:-4]}ción')
        elif w in RAE2010:
            errors.append(f'{where}按 RAE 2010 不加重音：{w} → {RAE2010[w]}')
    m = OLD_ACCENT.search(s)
    if m:
        warns.append(f'{where}「{m.group(0)}」现在一般不加重音')


def letter(v, allowed):
    s = str(v if v is not None else '').strip().rstrip(').').strip()
    return s if len(s) == 1 and s in allowed else None


def s_(v):
    return v.strip() if isinstance(v, str) else ''


def check_len(n, rng, where, errors, warns, err=(0.85, 1.2)):
    lo, hi = rng
    if n < lo * err[0] or n > hi * err[1]:
        errors.append(f'{where} {n} 词（要求 {lo}–{hi}）')
    elif n < lo or n > hi:
        warns.append(f'{where} {n} 词，略超出 {lo}–{hi}')


CLUES = ('sin embargo', 'por eso', 'por ello', 'además', 'así', 'también', 'tampoco', 'en cambio', 'de hecho', 'por ejemplo', 'por último', 'luego',
         'después', 'entonces', 'aun así', 'pero', 'porque', 'por lo tanto', 'en primer lugar', 'finalmente', 'al final', 'gracias a', 'no obstante',
         'es decir', 'mientras', 'en ese', 'en esa', 'en este', 'en esta', 'por su parte', 'a pesar', 'incluso', 'por otra parte', 'al contrario',
         'para ello', 'con todo', 'de este modo', 'de esta manera', 'esto', 'esta', 'este', 'estos', 'estas', 'eso', 'esa', 'ese', 'esos', 'esas',
         'ello', 'lo', 'la', 'los', 'las', 'le', 'les', 'su', 'sus', 'allí', 'ahí', 'aquí', 'dicho', 'dicha', 'tal', 'tales', 'ambos', 'ambas',
         'el primero', 'la primera', 'el segundo', 'otro', 'otra', 'otros', 'otras', 'ellos', 'ellas', 'él', 'ella', 'aquel', 'aquella', 'solo así')


# ------------------------------------------------------------------ 单份检查


def check_texts(data, spec, slot, errors, warns):
    texts = data.get('texts')
    if not isinstance(texts, list) or len(texts) != spec['texts']:
        errors.append(f'texts 应有 {spec["texts"]} 篇，实际 {len(texts) if isinstance(texts, list) else 0} 篇')
        return None
    bodies = []
    multi = spec['texts'] > 1
    for i, t in enumerate(texts):
        t = t if isinstance(t, dict) else {}
        w = (LETTERS[i] + ' 篇' if spec['kind'] == 'match' else f'第 {i + 1} 则') if multi else '文章'
        body = s_(t.get('text'))
        bodies.append(body)
        if not body:
            errors.append(f'{w}没有正文 text')
            continue
        look = s_(t.get('look'))
        if look not in LOOKS:
            warns.append(f'{w}的 look「{look}」不认识，软件会当成 plain')
        want = slot.get('texts', [{}] * (i + 1))[i].get('look') if slot.get('texts') else None
        if want and look != want:
            warns.append(f'{w}的 look 应为 {want}（派单表）')
        if multi and not s_(t.get('title')):
            warns.append(f'{w}没有 title')
        check_len(word_count(body), spec['words'], w, errors, warns)
        spanish_issues(body, w, errors, warns)
        spanish_issues(s_(t.get('title')), f'{w}标题', errors, warns)
    return bodies


def mark_spots(body, marks, errors, warns):
    """斜体词在原文里的位置：[(位置, 长度, n, 词)]，按位置排好"""
    spots = []
    for m in marks:
        m = m if isinstance(m, dict) else {}
        word, ctx = s_(m.get('word')), s_(m.get('context'))
        try:
            n = int(m.get('n'))
        except Exception:
            n = None
        at = locate(body, ctx) if ctx else None
        if not word or not at:
            errors.append(f'斜体词 {n}「{word}」的 context 在原文里找不到（要逐字复制）：{ctx[:50]}')
            continue
        inner = body[at[0]:at[1]]
        hits = list(re.finditer(f'(^|[^{L}])({re.escape(word)})(?![{L}])', inner, re.I))
        if not hits:
            errors.append(f'斜体词 {n}：context 里没有「{word}」')
            continue
        if len(hits) > 1:
            warns.append(f'斜体词 {n}：context 里「{word}」出现不止一次，软件标第一个')
        pos = at[0] + hits[0].start(2)
        if any(p == pos for p, *_ in spots):
            errors.append(f'斜体词 {n} 和别的斜体词标在同一处')
            continue
        k = len(ctx.split())
        if k < 5 or k > 14:
            warns.append(f'斜体词 {n} 的 context 有 {k} 个词（要 6–10 个）')
        spots.append((pos, len(hits[0].group(2)), n, hits[0].group(2)))
    spots.sort()
    return spots


def check_one(slot_id, data):
    errors, warns = [], []
    slot = SLOTS[slot_id]
    spec = TASKS[slot['task']]
    kind = spec['kind']
    if not isinstance(data, dict):
        return ['文件内容不是一个 JSON 对象'], warns
    if data.get('slot') != slot_id:
        errors.append(f'slot 字段应为 "{slot_id}"')
    if not s_(data.get('model')):
        errors.append('model 字段是空的（写你的模型名）')
    nq = spec['questions']

    if kind == 'passage':
        bodies = check_texts(data, spec, slot, errors, warns)
        if bodies is None:
            return errors, warns
        refs = spec.get('refs') or 0
        keys = KEYS[:spec['options']]
        qtypes = slot.get('qtypes')
        if refs:
            marks = data.get('marks')
            if not isinstance(marks, list) or len(marks) != refs:
                errors.append(f'marks 应有 {refs} 个斜体词，实际 {len(marks) if isinstance(marks, list) else 0} 个')
            else:
                spots = mark_spots(bodies[0], marks, errors, warns)
                ns = sorted(n for _, _, n, _ in spots)
                if len(spots) == refs and ns != list(range(1, refs + 1)):
                    errors.append(f'marks 的 n 应为 1–{refs} 各一次')
                elif len(spots) == refs and [n for _, _, n, _ in spots] != list(range(1, refs + 1)):
                    errors.append('marks 的 n 要按斜体词在文中出现的先后编号（第一个出现的是 1）')
                paras = [m.end() for m in re.finditer(r'\n\s*\n', bodies[0])] + [len(bodies[0])]
                per = {}
                for pos, *_ in spots:
                    k = next(i for i, e in enumerate(paras) if pos < e)
                    per[k] = per.get(k, 0) + 1
                if per and max(per.values()) > 3:
                    warns.append('有一段里斜体词超过 3 个，分散到全文')
        qs = data.get('questions')
        if not isinstance(qs, list) or len(qs) != nq:
            return errors + [f'questions 应有 {nq} 题，实际 {len(qs) if isinstance(qs, list) else 0} 题'], warns
        for i, q in enumerate(qs):
            w = f'第 {i + 1} 题'
            q = q if isinstance(q, dict) else {}
            stem = s_(q.get('stem'))
            if not stem:
                errors.append(f'{w}没有题干 stem')
            spanish_issues(stem, f'{w}题干', errors, warns)
            opts = q.get('options')
            if not isinstance(opts, list) or len(opts) != len(keys) or any(not s_(o) for o in opts):
                errors.append(f'{w}要有 {len(keys)} 个选项')
                continue
            opts = [s_(o) for o in opts]
            if len({fold(o) for o in opts}) != len(opts):
                errors.append(f'{w}有重复的选项')
            if any(re.match(r'^[a-dA-D][).]\s', o) for o in opts):
                warns.append(f'{w}选项前面不用写 a) b) 编号')
            for k, o in enumerate(opts):
                spanish_issues(o, f'{w}选项 {keys[k]}', errors, warns)
            ans = letter(q.get('answer'), keys + keys.upper())
            if ans is None:
                errors.append(f'{w} answer 要写 {" / ".join(keys)}')
                continue
            ans = ans.lower()
            if ans != slot['answers'][i]:
                errors.append(f'{w}答案应在 {slot["answers"][i]}（派单表），现在是 {ans}')
            idx = keys.index(ans)
            ev = s_(q.get('evidence'))
            where = [bodies[i]] if spec.get('perText') and i < len(bodies) else bodies
            if not ev:
                errors.append(f'{w}没有 evidence')
            else:
                hit = [found(b, ev) for b in where]
                if 'exact' not in hit:
                    errors.append(f'{w} evidence 在{"第 " + str(i + 1) + " 则" if spec.get("perText") else "文章"}里找不到' + ('（只差大小写、重音或引号，要逐字复制）' if 'loose' in hit else '（要从原文逐字复制）') + f'：{ev[:50]}')
            if not CJK.search(s_(q.get('why'))):
                errors.append(f'{w}缺中文解析 why')
            t = s_(q.get('type'))
            if qtypes and t != qtypes[i]:
                errors.append(f'{w} type 应为 {qtypes[i]}（派单表 qtypes）')
            elif not qtypes and t not in ('detalle', 'inferencia', 'idea', 'vocabulario'):
                warns.append(f'{w} type「{t}」不常用（detalle / inferencia / idea / vocabulario）')
            if i < refs:
                if str(q.get('mark')) != str(i + 1):
                    errors.append(f'{w}是指代题，mark 应为 {i + 1}')
                for o in opts:
                    if fold(ws(o)) not in fold(ws(bodies[0])):
                        warns.append(f'{w}选项「{o}」在原文里找不到（指代题选项最好用文中原有的说法）')
                        break
            else:
                if ev and copies_evidence(opts, idx, ev):
                    errors.append(f'{w}正确项照抄原文（和 evidence 的实义词重合太多），换个说法')
            if spec.get('perText') and str(q.get('text')) != str(i + 1):
                errors.append(f'{w}的 text 应为 {i + 1}')
            lens = [len(o) for o in opts]
            others = [x for k, x in enumerate(lens) if k != idx]
            if lens[idx] == max(lens) and lens[idx] > 1.4 * (sum(others) / len(others)):
                warns.append(f'{w}正确项明显比其他选项长')

    elif kind == 'match':
        bodies = check_texts(data, spec, slot, errors, warns)
        if bodies is None:
            return errors, warns
        letters = LETTERS[:spec['texts']]
        sts = data.get('statements')
        if not isinstance(sts, list) or len(sts) != nq:
            return errors + [f'statements 应有 {nq} 句，实际 {len(sts) if isinstance(sts, list) else 0} 句'], warns
        for i, s in enumerate(sts):
            w = f'第 {i + 1} 句'
            s = s if isinstance(s, dict) else {}
            text = s_(s.get('text'))
            if not text:
                errors.append(f'{w}是空的')
                continue
            spanish_issues(text, w, errors, warns)
            if spec.get('statementWords'):
                check_len(word_count(text), spec['statementWords'], w, errors, warns, (0.75, 1.3))
            ans = letter(s.get('answer'), letters + letters.lower())
            if ans is None:
                errors.append(f'{w} answer 要写 {"/".join(letters)}')
                continue
            ans = ans.upper()
            if ans != slot['answers'][i]:
                errors.append(f'{w}应配 {slot["answers"][i]}（派单表），现在是 {ans}')
            ev = s_(s.get('evidence'))
            k = letters.index(ans)
            if not ev:
                errors.append(f'{w}没有 evidence')
            elif found(bodies[k], ev) != 'exact':
                other = [letters[j] for j, b in enumerate(bodies) if j != k and found(b, ev) == 'exact']
                errors.append(f'{w} evidence 不在 {ans} 篇里' + (f'（在 {"、".join(other)} 篇）' if other else '（要从原文逐字复制）') + f'：{ev[:50]}')
            elif len(stems(text)) >= 4 and overlap(text, ev) > 0.75:
                warns.append(f'{w}和原文太像（实义词大多相同），换个说法')
            if not CJK.search(s_(s.get('why'))):
                errors.append(f'{w}缺中文解析 why')
        if spec['kind'] == 'match' and spec['texts'] == 9:
            for j, t in enumerate(data['texts']):
                if not s_(t.get('title') if isinstance(t, dict) else ''):
                    errors.append(f'{letters[j]} 篇要有 title')

    elif kind == 'gapped':
        body = s_(data.get('text'))
        if not body:
            return errors + ['没有文章正文 text'], warns
        spanish_issues(body, '文章', errors, warns)
        rem = [s_(x) for x in data.get('removed')] if isinstance(data.get('removed'), list) else []
        dis = [s_(x) for x in data.get('distractors')] if isinstance(data.get('distractors'), list) else []
        nd = spec['fragments'] - nq
        if len(rem) != nq:
            errors.append(f'removed 应有 {nq} 句，实际 {len(rem)} 句')
        if len(dis) != nd or any(not d for d in dis):
            errors.append(f'distractors 应有 {nd} 个，实际 {len([d for d in dis if d])} 个')
        whys = data.get('why') if isinstance(data.get('why'), list) else []
        if len(whys) != nq or not all(CJK.search(s_(x)) for x in whys):
            warns.append(f'why 要有 {nq} 句中文，每个空一句')
        check_len(word_count(body), spec['words'], '文章（完整）', errors, warns)
        spots, start = [], 0
        for i, r in enumerate(rem):
            w = f'removed 第 {i + 1} 句'
            at = locate(body, r, start) if r else None
            if not at:
                prev = locate(body, r) if r else None
                errors.append(f'{w}在原文里找不到' + ('（顺序不对：要按在文中的先后排列）' if prev else '（必须一字不差，含标点）') + f'：{r[:50]}')
                continue
            spots.append((i, at))
            start = at[1]
            if not re.match(r'^[A-ZÁÉÍÓÚÑ¿¡«"]', r) or not re.search(r'[.!?…»"]$', r):
                warns.append(f'{w}不像完整的句子（大写开头、句号结尾）')
            head = ' ' + fold(' '.join(r.split()[:5])) + ' '
            if not any(f' {fold(c)} ' in re.sub(r'[^\w ]', ' ', head) for c in CLUES):
                warns.append(f'{w}开头看不出衔接线索（代词、指示词、连接词），确认它只能放在一个位置')
        if spots:
            if not body[:spots[0][1][0]].strip():
                warns.append('第 1 个空是全文第一句，不要挖')
            if not body[spots[-1][1][1]:].strip():
                warns.append('最后一个空是全文最后一句，不要挖')
        for (i, a), (j, b) in zip(spots, spots[1:]):
            mid = body[a[1]:b[0]]
            if word_count(mid) < 5 or not re.search(r'[.!?…]', mid):
                errors.append(f'removed 第 {i + 1} 和第 {j + 1} 句之间至少要隔一句')
        for k, d in enumerate(dis):
            if not d:
                continue
            spanish_issues(d, f'干扰片段 {k + 1}', errors, warns)
            if locate(body, d):
                errors.append(f'干扰片段 {k + 1} 在原文里出现了')
        allf = [fold(ws(x)) for x in rem + dis if x]
        if len(set(allf)) != len(allf):
            errors.append('片段有重复')
        if rem and dis:
            rl = [word_count(x) for x in rem]
            for k, d in enumerate(dis):
                n = word_count(d)
                if n and (n < 0.5 * min(rl) or n > 1.8 * max(rl)):
                    warns.append(f'干扰片段 {k + 1} 有 {n} 词，和被挖的句子（{min(rl)}–{max(rl)} 词）长短差太多')

    else:  # cloze
        body = s_(data.get('text'))
        if not body:
            return errors + ['没有信件正文 text'], warns
        gap_re = r'\(\s*(\d+)\s*\)\s*_{2,}|_{3,}\s*\(\s*(\d+)\s*\)'
        nums = [int(m.group(1) or m.group(2)) for m in re.finditer(gap_re, body)]
        bare = re.sub(gap_re, ' ', body)
        if nums != list(range(1, nq + 1)):
            errors.append(f'正文里的空要写成 (1)___ 到 ({nq})___，按顺序各一次；现在是 {nums}')
        if '__' in bare:
            errors.append('正文里有没编号的下划线空')
        spanish_issues(bare, '信件', errors, warns)
        check_len(word_count(bare), spec['words'], '信件（不含空）', errors, warns)
        gaps = data.get('gaps')
        if not isinstance(gaps, list) or len(gaps) != nq:
            return errors + [f'gaps 应有 {nq} 个，实际 {len(gaps) if isinstance(gaps, list) else 0} 个'], warns
        keys = KEYS[:spec['options']]
        for i, g in enumerate(gaps):
            w = f'第 {i + 1} 空'
            g = g if isinstance(g, dict) else {}
            opts = g.get('options')
            if not isinstance(opts, list) or len(opts) != len(keys) or any(not s_(o) for o in opts):
                errors.append(f'{w}要有 {len(keys)} 个选项')
                continue
            opts = [s_(o) for o in opts]
            if len({fold(o) for o in opts}) != len(opts):
                errors.append(f'{w}有重复的选项')
            for o in opts:
                spanish_issues(o, f'{w}选项', errors, warns)
            ans = letter(g.get('answer'), keys + keys.upper())
            if ans is None:
                errors.append(f'{w} answer 要写 {" / ".join(keys)}')
            elif ans.lower() != slot['answers'][i]:
                errors.append(f'{w}答案应在 {slot["answers"][i]}（派单表），现在是 {ans.lower()}')
            if not CJK.search(s_(g.get('why'))):
                errors.append(f'{w}缺中文解析 why')
    return errors, warns


# ------------------------------------------------------------------ 全部


def load(slot_id):
    p = OUT / f'{slot_id}.json'
    if not p.exists():
        return None, None
    try:
        return json.loads(p.read_text(encoding='utf-8-sig')), None
    except Exception as e:
        return None, f'JSON 解析失败：{e}'


def fingerprint(data):
    keep = json.loads(json.dumps({k: data.get(k) for k in ('texts', 'marks', 'questions', 'statements', 'title', 'text', 'removed', 'distractors', 'gaps')}))
    for q in keep.get('questions') or []:
        if isinstance(q, dict):
            for k in ('answer', 'why', 'evidence'):
                q.pop(k, None)
    for q in keep.get('statements') or []:
        if isinstance(q, dict):
            for k in ('answer', 'why', 'evidence'):
                q.pop(k, None)
    for q in keep.get('gaps') or []:
        if isinstance(q, dict):
            for k in ('answer', 'why'):
                q.pop(k, None)
    return hashlib.sha1(json.dumps(keep, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest()[:10]


def all_text(data):
    if isinstance(data.get('texts'), list):
        return ' '.join(s_((t or {}).get('text')) for t in data['texts'])
    return s_(data.get('text'))


def cross_checks(done):
    warns = []
    opens, stems_at, titles, shingles = {}, {}, {}, []
    for sid, data in done.items():
        bodies = [s_((t or {}).get('text')) for t in data['texts']] if isinstance(data.get('texts'), list) else [s_(data.get('text'))]
        for b in bodies:
            head = ' '.join(fold(b).split()[:6])
            if len(head.split()) == 6:
                opens.setdefault(head, []).append(sid)
        ts = [s_((t or {}).get('title')) for t in data['texts']] if isinstance(data.get('texts'), list) else [s_(data.get('title'))]
        for t in ts:
            if len(t) > 3:
                titles.setdefault(fold(t), set()).add(sid)
        for q in (data.get('questions') or []) + (data.get('statements') or []):
            st = fold(ws((q or {}).get('stem') or (q or {}).get('text') or ''))
            if len(st.split()) >= 5:
                stems_at.setdefault(st, set()).add(sid)
        w = re.sub(r'[^\w ]', ' ', fold(all_text(data))).split()
        shingles.append((sid, {' '.join(w[k:k + 5]) for k in range(len(w) - 4)}))
    for head, where in opens.items():
        if len(where) >= 4:
            warns.append(f'{len(where)} 篇开头都是「{head}…」：{" ".join(where[:6])}')
    for t, where in titles.items():
        if len(where) >= 2:
            warns.append(f'标题「{t}」重复：{" ".join(sorted(where)[:6])}')
    for st, where in stems_at.items():
        if len(where) >= 3:
            warns.append(f'{len(where)} 份用了同一个题干「{st[:50]}」：{" ".join(sorted(where)[:6])}')
    index = {}
    for k, (_, sh) in enumerate(shingles):
        for x in sh:
            index.setdefault(x, []).append(k)
    pairs = {}
    for k, (_, sh) in enumerate(shingles):
        for x in sh:
            for j in index[x]:
                if j > k:
                    pairs[(k, j)] = pairs.get((k, j), 0) + 1
    for (k, j), c in pairs.items():
        a, b = shingles[k], shingles[j]
        sim = c / max(1, min(len(a[1]), len(b[1])))
        if sim >= 0.2:
            warns.append(f'{a[0]} 和 {b[0]} 内容雷同（重合 {sim:.0%}），换个写法')
    return warns


def main_check(only):
    done, bad, missing, report = {}, [], [], []
    tot_err = tot_warn = 0
    for sid in (only or ORDER):
        if sid not in SLOTS:
            print(f'派单表里没有 {sid}')
            continue
        data, err = load(sid)
        if data is None and err is None:
            missing.append(sid)
            continue
        errors, warns = ([err], []) if err else check_one(sid, data)
        if not errors:
            done[sid] = data
        else:
            bad.append(sid)
        tot_err += len(errors)
        tot_warn += len(warns)
        if errors or warns:
            report.append((sid, errors, warns))
    strays = sorted(p.stem for p in OUT.glob('*.json') if p.stem not in SLOTS) if OUT.exists() else []
    for sid, errors, warns in report:
        print(f'\n■ {sid}')
        for e in errors:
            print(f'  错误：{e}')
        for w in warns:
            print(f'  提醒：{w}')
    if not only:
        xs = cross_checks(done)
        if xs:
            print('\n■ 跨份提醒')
            for w in xs:
                print(f'  提醒：{w}')
            tot_warn += len(xs)
        print('\n' + '=' * 60)
        by = {}
        for sid in ORDER:
            t = SLOTS[sid]['task']
            by.setdefault(t, [0, 0])
            by[t][1] += 1
            if sid in done:
                by[t][0] += 1
        print('进度：' + '；'.join(f'{t} {a}/{b}' for t, (a, b) in by.items()) + f'；合计 {len(done)}/{len(ORDER)} 份通过')
        print(f'错误 {tot_err} 条（{len(bad)} 份要改），提醒 {tot_warn} 条')
        if strays:
            print('输出/ 里有派单表之外的文件（删掉或改名）：' + ' '.join(strays))
        if bad:
            print('先改有错误的：' + ' '.join(bad))
        if missing:
            print('下一批：' + ' '.join(missing[:5]) + (f'（还剩 {len(missing)} 份）' if len(missing) > 5 else ''))
        elif not bad:
            print('全部完成，0 错误。')
    return 1 if tot_err else 0


# ------------------------------------------------------------------ 盲答复核


def sheet_order(data):
    """段落还原的片段顺序（盲答卷和对照用同一个顺序）"""
    fp = fingerprint(data)
    frags = [ws(x) for x in (data.get('removed') or []) + (data.get('distractors') or [])]
    return sorted(frags, key=lambda f: hashlib.sha1((fp + f).encode('utf-8')).hexdigest())


def keys_of(sid, data):
    slot = SLOTS[sid]
    spec = TASKS[slot['task']]
    if spec['kind'] == 'gapped':
        order = sheet_order(data)
        return [LETTERS[order.index(ws(r))] for r in data['removed']]
    return [a.upper() if spec['kind'] == 'match' else a for a in slot['answers']]


def render_marks(body, data):
    spots = mark_spots(body, data.get('marks') or [], [], [])
    for pos, ln, n, w in reversed(spots):
        body = f'{body[:pos]}*{w}*({n}){body[pos + ln:]}'
    return body


def blind_sheet(sid, data):
    slot = SLOTS[sid]
    spec = TASKS[slot['task']]
    kind = spec['kind']
    fp = fingerprint(data)
    out = [f'# {sid} · {PAPER.get(spec["paper"], spec["paper"])} 阅读 {spec["no"]}（{spec["name"]}）', f'内容指纹：{fp}', '',
           f'卷面说明：{spec["instruction"]}', '', '## 文章']
    if isinstance(data.get('texts'), list):
        for i, t in enumerate(data['texts']):
            body = s_(t.get('text'))
            if spec.get('refs'):
                body = render_marks(body, data)
            title = s_(t.get('title'))
            if len(data['texts']) > 1:
                label = LETTERS[i] if kind == 'match' else f'短文 {i + 1}'
                out.append(f'\n### {label}{"：" + title if title else ""}')
            elif title:
                out.append(f'\n### {title}')
            out.append(body)
    elif kind == 'gapped':
        body = s_(data.get('text'))
        spots, start = [], 0
        for r in data['removed']:
            at = locate(body, r, start)
            spots.append(at)
            start = at[1]
        for i in range(len(spots) - 1, -1, -1):
            body = f'{body[:spots[i][0]]}[{i + 1}] ______{body[spots[i][1]:]}'
        if s_(data.get('title')):
            out.append(f'\n### {s_(data.get("title"))}')
        out.append(body)
    else:
        body = re.sub(r'\(\s*(\d+)\s*\)\s*_{2,}|_{3,}\s*\(\s*(\d+)\s*\)', lambda m: f'[{m.group(1) or m.group(2)}] ______', s_(data.get('text')))
        if s_(data.get('title')):
            out.append(f'\n### {s_(data.get("title"))}')
        out.append(body)
    out += ['', '## 题目']
    if kind == 'passage':
        for i, q in enumerate(data['questions']):
            out.append(f'{i + 1}. {s_(q.get("stem"))}')
            out.append('   ' + '   '.join(f'{KEYS[k]}) {s_(o)}' for k, o in enumerate(q['options'])))
        fmt = ' / '.join(KEYS[:spec['options']])
        n = len(data['questions'])
    elif kind == 'match':
        letters = LETTERS[:spec['texts']]
        out.append(f'每句选一篇短文（{" / ".join(letters)}）' + ('' if spec.get('reuse') else '，一篇最多用一次') + '：')
        out += [f'{i + 1}. {s_(s.get("text"))}' for i, s in enumerate(data['statements'])]
        fmt = '短文字母'
        n = len(data['statements'])
    elif kind == 'gapped':
        order = sheet_order(data)
        out.append('片段：')
        out += [f'{LETTERS[k]}) {f}' for k, f in enumerate(order)]
        out.append(f'\n每个空选一个片段，一个片段最多用一次，有 {len(order) - len(data["removed"])} 个用不上。')
        out += [f'{i + 1}. 空 [{i + 1}]' for i in range(len(data['removed']))]
        fmt = '片段字母'
        n = len(data['removed'])
    else:
        for i, g in enumerate(data['gaps']):
            out.append(f'{i + 1}. [{i + 1}]  ' + '   '.join(f'{KEYS[k]}) {s_(o)}' for k, o in enumerate(g['options'])))
        fmt = 'a / b / c'
        n = len(data['gaps'])
    out += ['', '## 作答', f'写到 复核/作答/{sid}.json（answer 填 {fmt}）：',
            '{"slot":"%s","hash":"%s","model":"你的模型名","answers":[{"q":1,"answer":"","also":[],"note":""}, …共 %d 项]}' % (sid, fp, n)]
    return '\n'.join(out) + '\n'


def passed(sid):
    data, err = load(sid)
    return data if data is not None and not err and not check_one(sid, data)[0] else None


def main_blind():
    BLIND.mkdir(parents=True, exist_ok=True)
    ANS.mkdir(parents=True, exist_ok=True)
    made, todo = 0, []
    for sid in ORDER:
        data = passed(sid)
        if data is None:
            continue
        (BLIND / f'{sid}.md').write_text(blind_sheet(sid, data), encoding='utf-8')
        made += 1
        a = ANS / f'{sid}.json'
        try:
            ok = a.exists() and json.loads(a.read_text(encoding='utf-8-sig')).get('hash') == fingerprint(data)
        except Exception:
            ok = False
        if not ok:
            todo.append(sid)
    print(f'已生成 {made} 份盲答卷（复核/题目/）。要作答的 {len(todo)} 份：')
    print(' '.join(todo) if todo else '（没有）')


def norm_answer(v, kind, spec):
    if kind in ('passage', 'cloze'):
        a = letter(v, KEYS[:spec['options']] + KEYS[:spec['options']].upper())
        return a.lower() if a else ''
    n = spec['texts'] if kind == 'match' else spec['fragments']
    a = letter(v, LETTERS[:n] + LETTERS[:n].lower())
    return a.upper() if a else ''


def main_compare():
    rows, stale, missing, agree, total = [], [], [], 0, 0
    for sid in ORDER:
        data = passed(sid)
        if data is None:
            continue
        total += 1
        spec = TASKS[SLOTS[sid]['task']]
        a = ANS / f'{sid}.json'
        if not a.exists():
            missing.append(sid)
            continue
        try:
            got = json.loads(a.read_text(encoding='utf-8-sig'))
        except Exception as e:
            rows.append((sid, 0, '', '', f'作答文件解析失败：{e}', '', ''))
            continue
        if got.get('hash') != fingerprint(data):
            stale.append(sid)
            continue
        lst = got.get('answers') if isinstance(got.get('answers'), list) else []
        keys = keys_of(sid, data)
        items = data.get('questions') or data.get('statements') or data.get('gaps') or data.get('removed')
        bad = False
        for i, key in enumerate(keys):
            r = next((x for x in lst if isinstance(x, dict) and str(x.get('q')) == str(i + 1)), lst[i] if i < len(lst) and isinstance(lst[i], dict) else None)
            mine = norm_answer(r.get('answer'), spec['kind'], spec) if r else ''
            also = [norm_answer(x, spec['kind'], spec) for x in (r.get('also') or [])] if r and isinstance(r.get('also'), list) else []
            also = [x for x in also if x and x != key]
            note = s_(r.get('note')) if r else '漏答'
            if mine != key or also:
                bad = True
                it = items[i] if i < len(items) else ''
                ev = s_(it.get('evidence')) if isinstance(it, dict) else s_(it)
                rows.append((sid, i + 1, key, mine or '—', note, ','.join(also), ev[:80]))
        if not bad:
            agree += 1
    lines = ['# 盲答复核分歧', '',
             f'通过复核 {agree} / {total} 份；有分歧 {len({r[0] for r in rows})} 份；没作答 {len(missing)} 份；改过要重答 {len(stale)} 份。', '']
    if rows:
        lines += ['| 编号 | 题 | 标准答案 | 复核答案 | 也说得通 | 复核意见 | 证据句 |', '|---|---|---|---|---|---|---|']
        lines += [f'| {r[0]} | {r[1]} | {r[2]} | {r[3]} | {r[5]} | {r[4]} | {r[6]} |' for r in rows]
    if missing:
        lines += ['', '没作答：' + ' '.join(missing)]
    if stale:
        lines += ['', '题目改过、要重新作答：' + ' '.join(stale)]
    (ROOT / '复核').mkdir(exist_ok=True)
    (ROOT / '复核' / '分歧.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print('\n'.join(lines[2:3]))
    print('详情见 复核/分歧.md' if rows or missing or stale else '全部一致。')


if __name__ == '__main__':
    args = sys.argv[1:]
    if '--blind' in args:
        main_blind()
    elif '--compare' in args:
        main_compare()
    else:
        sys.exit(main_check([a for a in args if not a.startswith('-')]))
