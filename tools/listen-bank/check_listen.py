#!/usr/bin/env python3
"""听力题库任务包：检查脚本（只用 Python 标准库）。

  python check_listen.py               检查 输出/ 里全部文件，列出下一批要写的编号
  python check_listen.py A2-T1-007 …   只看这几份的错误和提醒
  python check_listen.py --blind       生成盲答卷：复核/题目/编号.md（给复核对话用）
  python check_listen.py --compare     对照 复核/作答/ 和标准答案，写 复核/分歧.md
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
MC = 'abc'
LETTERS = 'ABCDEFGHIJ'

# ------------------------------------------------------------------ 文本工具（和软件里的 plainText / norm / wordCount 一致）


def plain(t):
    t = re.sub(r'<[^>]{1,30}>', ' ', t)
    t = re.sub(r'\|[^|]{1,40}\|', ' ', t)
    t = re.sub(r'\s+', ' ', t)
    t = re.sub(r'\s+([,.;:!?…»])', r'\1', t)
    return t.strip()


def norm(t):
    t = unicodedata.normalize('NFD', plain(t).lower())
    t = ''.join(c for c in t if not unicodedata.combining(c))
    t = re.sub(r'[^a-z0-9 ]+', ' ', t)
    return re.sub(r'\s+', ' ', t).strip()


def words(t):
    return [w for w in plain(t).split() if re.search(r'[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]', w)]


def seg_text(seg):
    return ' '.join(plain(t.get('text', '')) for t in seg.get('turns', []) if isinstance(t, dict))


CJK = re.compile(r'[一-鿿]')
ALLOWED_TAGS = {'<short pause>', '<long pause>', '<laugh>', '<sigh>'}
STOP = set('para pero como cuando donde porque tambien tiene tienen estar este esta esto estos estas eso esos esas ellos ellas nosotros muy mucho mucha muchos muchas todo toda todos todas hacer hace hacen puede pueden quiere quieren algo alguien nada nadie otro otra otros otras solo sobre entre desde hasta ahora antes despues luego bien vale bueno pues mira oye claro sera habia hemos han has ser son fue fueron era eran tengo tienes vamos van voy vas'.split())

# 一看就错的拼写（不会和别的词撞的）
MISSPELL = {
    'tambien': 'también', 'despues': 'después', 'ademas': 'además', 'quizas': 'quizás', 'jamas': 'jamás', 'todavia': 'todavía',
    'aqui': 'aquí', 'alli': 'allí', 'ahi': 'ahí', 'asi': 'así', 'facil': 'fácil', 'dificil': 'difícil', 'util': 'útil',
    'rapido': 'rápido', 'rapida': 'rápida', 'musica': 'música', 'telefono': 'teléfono', 'medico': 'médico', 'medica': 'médica',
    'sabado': 'sábado', 'miercoles': 'miércoles', 'pagina': 'página', 'autobus': 'autobús', 'pelicula': 'película',
    'peliculas': 'películas', 'ultimo': 'último', 'ultima': 'última', 'proximo': 'próximo', 'proxima': 'próxima',
    'jovenes': 'jóvenes', 'examenes': 'exámenes', 'dias': 'días', 'arbol': 'árbol', 'lapiz': 'lápiz', 'cafe': 'café',
    'menu': 'menú', 'sofa': 'sofá', 'facilmente': 'fácilmente', 'rapidamente': 'rápidamente',
    'periodico': 'periódico', 'telefonico': 'telefónico', 'economico': 'económico', 'electronico': 'electrónico',
    'informatica': 'informática', 'matematicas': 'matemáticas', 'vacia': 'vacía', 'policia': 'policía', 'cumpleanos': 'cumpleaños',
    'ano': 'año', 'anos': 'años', 'manana': 'mañana', 'espanol': 'español', 'espana': 'España', 'nino': 'niño', 'ninos': 'niños',
    'senor': 'señor', 'senora': 'señora', 'pequeno': 'pequeño', 'pequena': 'pequeña', 'compania': 'compañía',
}
RAE2010 = {'rió': 'rio', 'guión': 'guion', 'crió': 'crio', 'fió': 'fio', 'lió': 'lio', 'fié': 'fie', 'truhán': 'truhan'}
OLD_ACCENT = re.compile(r'\b(sólo|éste|ésta|éstos|éstas|ése|ésa|ésos|ésas|aquél|aquélla|aquéllos|aquéllas)\b')
VOSOTROS = re.compile(r'\b(vosotros|vosotras|vuestro|vuestra|vuestros|vuestras|os|sois|\w+áis|\w+éis)\b', re.I)
VOSEO = re.compile(r'\b(vos|sos|tenés|querés|sabés|podés|hacés|venís|decís|vivís|pensás|hablás|llamás|mirá|fijate|decime|contame|vení|andá|che|viste)\b', re.I)
LATAM_WORDS = re.compile(r'\b(computadora|computadoras|celular|celulares|ahorita|platicar|platicamos|platicando|chévere|che|colectivo|boleto|boletos|rentar|parce|chido|padrísimo)\b', re.I)
ES_WORDS = re.compile(r'\b(ordenador|ordenadores|móvil|móviles|zumo|aparcar|aparcamiento|guay|mola|majo|maja|chaval|chavales)\b', re.I)
COGER = re.compile(r'\b(coger|cojo|coges|coge|cogemos|cogí|cogió|cogimos|cogerá|cógelo|coja)\b', re.I)

LATAM = {'es-MX', 'es-AR', 'es-CO'}


def spanish_issues(s, where, errors, warns):
    """所有西语文本都要过的检查"""
    if re.search(r'\d', s):
        errors.append(f'{where}有阿拉伯数字（要写成西语单词）：{s[:60]}')
    if re.search(r'[€%@&$]|www\.|https?:|\.com\b|\.es\b', s):
        errors.append(f'{where}有符号或网址（要写成说出来的话）：{s[:60]}')
    if re.search(r'\b(Sr|Sra|Srta|Dr|Dra|Avda|Ud|Uds|etc|pág|tel|aprox)\.', s) or re.search(r'\b(km|kg|cm|min)\b', s):
        errors.append(f'{where}有缩写（要写全）：{s[:60]}')
    if s.count('¿') != s.count('?'):
        errors.append(f'{where}的 ¿ ? 不成对：{s[:60]}')
    if s.count('¡') != s.count('!'):
        errors.append(f'{where}的 ¡ ! 不成对：{s[:60]}')
    for w in re.findall(r'[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+', s):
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


def line_issues(text, names, where, errors):
    """台词 text 专用：会被软件改动或念出来的东西"""
    who = '|'.join(['Hombre', 'Mujer', 'Locutora?', 'Narradora?', r'Persona \d+', r'Speaker ?\d', r'S\d'] + [re.escape(n) for n in names if n])
    if re.match(rf'^\s*(?:{who})\s*[:：]', text, re.I):
        errors.append(f'{where}开头有说话人前缀（text 只写说出来的话）：{text[:40]}')
    if re.search(r'[()\[\]（）]', text):
        errors.append(f'{where}有括号（动作说明会被删掉或念出来）：{text[:60]}')
    for tag in re.findall(r'<[^>]*>', text):
        if tag.lower() not in ALLOWED_TAGS:
            errors.append(f'{where}有不支持的标签 {tag}（只能用 <short pause> <long pause> <laugh> <sigh>）')
    if re.search(r'[*_#`~]', text):
        errors.append(f'{where}有 markdown 符号：{text[:60]}')


def letter(v, allowed):
    s = str(v if v is not None else '').strip().rstrip(').').strip()
    return s if s in allowed else None


def find_evidence(seg, ev):
    """证据句是不是某一句台词里连续的一段（不分大小写）。返回 (精确命中, 宽松命中)"""
    e = plain(ev).lower()
    exact = any(e and e in plain(t.get('text', '')).lower() for t in seg.get('turns', []) if isinstance(t, dict))
    ne = norm(ev)
    loose = any(ne and ne in norm(t.get('text', '')) for t in seg.get('turns', []) if isinstance(t, dict))
    return exact, loose


def content_words(t):
    # 取前 5 个字母比较，单复数、变位不同也算提到过
    return {w[:5] for w in norm(t).split() if len(w) >= 4 and w not in STOP}


# ------------------------------------------------------------------ 单份检查


def check_one(slot_id, data):
    errors, warns = [], []
    slot = SLOTS[slot_id]
    spec = TASKS[slot['task']]
    kind = spec['kind']
    if not isinstance(data, dict):
        return ['文件内容不是一个 JSON 对象'], warns
    if data.get('slot') != slot_id:
        errors.append(f'slot 字段应为 "{slot_id}"')
    if not str(data.get('model') or '').strip():
        errors.append('model 字段是空的（写你的模型名）')

    segs = data.get('segments')
    if not isinstance(segs, list) or len(segs) != spec['segments']:
        n = len(segs) if isinstance(segs, list) else 0
        return errors + [f'segments 应有 {spec["segments"]} 段，实际 {n} 段'], warns

    # ---- 段
    all_names = [sp['name'] for sg in slot['segments'] for sp in sg['speakers']]
    for i, (seg, want) in enumerate(zip(segs, slot['segments'])):
        w = f'第 {i + 1} 段'
        if not isinstance(seg, dict):
            errors.append(f'{w}不是对象')
            continue
        sps = seg.get('speakers') if isinstance(seg.get('speakers'), list) else []
        got = sorted((str(x.get('name', '')).strip(), str(x.get('gender', '')).strip().lower()[:1]) for x in sps if isinstance(x, dict))
        need = sorted((x['name'], x['gender']) for x in want['speakers'])
        if got != need:
            errors.append(f'{w} speakers 要和派单表一致：' + '、'.join(f'{n}（{g}）' for n, g in need))
        turns = seg.get('turns') if isinstance(seg.get('turns'), list) else []
        if not turns:
            errors.append(f'{w}没有台词')
            continue
        names = [x['name'] for x in want['speakers']]
        count = {n: 0 for n in names}
        for k, t in enumerate(turns):
            tw = f'{w}第 {k + 1} 句'
            if not isinstance(t, dict):
                errors.append(f'{tw}不是对象')
                continue
            s, text, zh = str(t.get('s', '')).strip(), str(t.get('text', '')).strip(), str(t.get('zh', '')).strip()
            if s not in count:
                errors.append(f'{tw}的 s「{s}」不是这一段的说话人（{"、".join(names)}）')
            else:
                count[s] += 1
            if not text:
                errors.append(f'{tw} text 是空的')
                continue
            if not zh or not CJK.search(zh):
                errors.append(f'{tw}缺中文翻译 zh')
            line_issues(text, all_names, tw, errors)
            spanish_issues(text, tw, errors, warns)
            if want['variety'] in LATAM:
                m = VOSOTROS.search(plain(text))
                if m:
                    errors.append(f'{tw}是拉美口音，不能用 vosotros 的形式：{m.group(0)}')
                m = ES_WORDS.search(plain(text))
                if m:
                    warns.append(f'{tw}是拉美口音，「{m.group(0)}」是西班牙用语')
                m = COGER.search(plain(text))
                if m and want['variety'] in ('es-MX', 'es-AR'):
                    errors.append(f'{tw}是{"墨西哥" if want["variety"] == "es-MX" else "阿根廷"}口音，不要用 coger（换成 tomar / agarrar）')
            else:
                m = LATAM_WORDS.search(plain(text))
                if m:
                    warns.append(f'{tw}是西班牙口音，「{m.group(0)}」是拉美用语')
        for n, c in count.items():
            if c == 0:
                errors.append(f'{w}的 {n} 一句话也没说')
            elif len(names) == 2 and c < 2:
                warns.append(f'{w}是对话，{n} 只说了 {c} 句')
        if want['variety'] == 'es-AR' and not VOSEO.search(seg_text(seg)) and len(names) == 2:
            warns.append(f'{w}是阿根廷口音的对话，没听到 voseo（vos tenés / querés / mirá…）')

    # ---- 长度
    lo, hi = spec['words']
    lo_e, hi_e = round(lo * 0.9), round(hi * 1.1)
    if spec['play'] == 'each':
        for i, seg in enumerate(segs):
            if not isinstance(seg, dict):
                continue
            n = len(words(seg_text(seg)))
            if n < lo_e or n > hi_e:
                errors.append(f'第 {i + 1} 段 {n} 词（要求 {lo}–{hi}）')
            elif n < lo or n > hi:
                warns.append(f'第 {i + 1} 段 {n} 词（要求 {lo}–{hi}，略超出）')
    else:
        per = [len(words(seg_text(s))) if isinstance(s, dict) else 0 for s in segs]
        n = sum(per)
        if n < lo_e or n > hi_e:
            errors.append(f'全文 {n} 词（要求 {lo}–{hi}）')
        elif n < lo or n > hi:
            warns.append(f'全文 {n} 词（要求 {lo}–{hi}，略超出）')
        if slot['task'] == 'B1-T2' and n and min(per) / n < 0.35:
            errors.append(f'两段长短差太多（{per[0]} / {per[1]} 词，要各占约一半）')
        if slot['task'] == 'B1-T3':
            for i, k in enumerate(per):
                if k < 40 or k > 90:
                    warns.append(f'第 {i + 1} 条新闻 {k} 词（每条约 50–70 词）')

    # ---- 题目
    qs = data.get('questions')
    if not isinstance(qs, list) or len(qs) != spec['questions']:
        n = len(qs) if isinstance(qs, list) else 0
        errors.append(f'questions 应有 {spec["questions"]} 项，实际 {n} 项')
        return errors, warns
    transcript = norm(' '.join(seg_text(s) for s in segs if isinstance(s, dict)))
    statements = []
    if kind == 'bank':
        statements = data.get('statements') if isinstance(data.get('statements'), list) else []
        statements = [str(x).strip() for x in statements]
        if len(statements) != spec['bank']:
            errors.append(f'statements 应有 {spec["bank"]} 句，实际 {len(statements)} 句')
            return errors, warns
        if any(not x for x in statements):
            errors.append('statements 里有空句子')
        if len({norm(x) for x in statements}) != len(statements):
            errors.append('statements 有重复的句子')
        for k, x in enumerate(statements):
            if re.match(r'^[A-Ja-j][).]\s', x):
                errors.append(f'句子 {LETTERS[k]} 开头不要写字母编号：{x[:30]}')
            spanish_issues(x, f'句子 {LETTERS[k]} ', errors, warns)

    stems = []
    last_pos = -1
    for i, q in enumerate(qs):
        w = f'第 {i + 1} 题'
        if not isinstance(q, dict):
            errors.append(f'{w}不是对象')
            continue
        key = slot['answers'][i]
        ev = str(q.get('evidence', '')).strip()
        why = str(q.get('why', '')).strip()
        if not why or not CJK.search(why):
            errors.append(f'{w}缺中文解析 why')
        # 证据所在段
        if spec['play'] == 'each' or slot['task'] == 'B1-T3':
            si = i
            if q.get('seg') is not None and str(q.get('seg')) != str(i + 1):
                errors.append(f'{w}的 seg 应为 {i + 1}')
        elif spec['segments'] == 1:
            si = 0
        else:
            try:
                si = int(q.get('seg')) - 1
            except Exception:
                si = -1
            if not 0 <= si < len(segs):
                errors.append(f'{w}的 seg 要写答案所在的段（1–{len(segs)}）')
                si = -1
        if not ev:
            errors.append(f'{w}缺 evidence')
        elif si >= 0 and isinstance(segs[si], dict):
            spanish_issues(ev, f'{w} evidence ', errors, warns)
            if len(words(ev)) < 3:
                errors.append(f'{w}的 evidence 太短（照抄能确定答案的那一句）')
            exact, loose = find_evidence(segs[si], ev)
            if not exact:
                if loose:
                    errors.append(f'{w}的 evidence 和原文标点或重音不一样，要逐字复制：{ev[:50]}')
                else:
                    errors.append(f'{w}的 evidence 在第 {si + 1} 段的任何一句台词里都找不到（要从同一句 text 里逐字复制连续的一段）：{ev[:50]}')
            elif slot['task'] == 'B1-T2' or spec['kind'] == 'speaker':
                pos = transcript.find(norm(ev))
                if pos >= 0 and pos < last_pos:
                    warns.append(f'{w}的证据在上一题之前：题目要按录音先后排列')
                last_pos = max(last_pos, pos)

        if kind == 'mc':
            opts = q.get('options') if isinstance(q.get('options'), list) else []
            opts = [str(o).strip() for o in opts]
            stem = str(q.get('stem', '')).strip()
            if not stem:
                errors.append(f'{w}缺 stem')
            else:
                spanish_issues(stem, f'{w}题干', errors, warns)
                stems.append(norm(stem))
                if '?' not in stem and not stem.endswith(':') and not stem.endswith('…'):
                    warns.append(f'{w}题干最好是问句：{stem[:40]}')
            if len(opts) != 3 or any(not o for o in opts) or len({norm(o) for o in opts}) != 3:
                errors.append(f'{w}要有 3 个互不相同的选项')
                continue
            for k, o in enumerate(opts):
                if re.match(r'^[a-cA-C][).]\s', o):
                    errors.append(f'{w}选项开头不要写 a) b) c)：{o[:30]}')
                spanish_issues(o, f'{w}选项 {MC[k]} ', errors, warns)
            a = letter(q.get('answer'), MC + MC.upper())
            if a is None:
                errors.append(f'{w}的 answer 要写 a / b / c')
                continue
            a = a.lower()
            if a != key:
                errors.append(f'{w}的正确答案应该放在 {key}（派单表指定），现在是 {a}')
                continue
            right = norm(opts[MC.index(a)])
            if len(right.split()) >= 5 and right in transcript:
                errors.append(f'{w}正确项和录音原话一字不差（要同义转述）')
            elif si >= 0 and isinstance(segs[si], dict) and len(right.split()) >= 3 and right in norm(seg_text(segs[si])):
                warns.append(f'{w}正确项和录音原话一样，最好换个说法')
            lens = [len(o.split()) for o in opts]
            ra = lens[MC.index(a)]
            others = [x for k, x in enumerate(lens) if k != MC.index(a)]
            if ra >= 6 and ra > 1.5 * max(others):
                warns.append(f'{w}正确项明显比干扰项长，容易被猜出来')
            if si >= 0 and isinstance(segs[si], dict):
                st = content_words(seg_text(segs[si]))
                for k, o in enumerate(opts):
                    cw = content_words(o)
                    if k != MC.index(a) and cw and not (cw & st):
                        warns.append(f'{w}干扰项 {MC[k]} 的内容录音里没提到，太容易排除：{o[:40]}')
        elif kind == 'speaker':
            stem = str(q.get('stem', '')).strip()
            if not stem:
                errors.append(f'{w}缺 stem（判断句）')
                continue
            spanish_issues(stem, f'{w}句子', errors, warns)
            stems.append(norm(stem))
            for n in all_names:
                if re.search(rf'\b{re.escape(n)}\b', stem):
                    errors.append(f'{w}句子里不要写名字（考生要靠声音分辨）：{stem[:40]}')
            if '?' in stem:
                warns.append(f'{w}判断句应是陈述句：{stem[:40]}')
            a = letter(q.get('answer'), 'ABCabc')
            if a is None:
                errors.append(f'{w}的 answer 要写 A / B / C')
            elif a.upper() != key:
                errors.append(f'{w}的答案应该是 {key}（派单表指定），现在是 {a.upper()}')
        else:
            a = letter(q.get('answer'), LETTERS[:len(statements)] + LETTERS[:len(statements)].lower())
            if a is None:
                hit = [k for k, x in enumerate(statements) if norm(x) == norm(str(q.get('answer', '')))]
                a = LETTERS[hit[0]] if hit else None
            if a is None:
                errors.append(f'{w}的 answer 要写句子字母（A–{LETTERS[len(statements) - 1]}）')
                continue
            a = a.upper()
            if a != key:
                errors.append(f'第 {i + 1} 段应该对应句子 {key}（派单表指定），现在是 {a}')
                continue
            right = norm(statements[LETTERS.index(a)])
            if len(right.split()) >= 5 and right in transcript:
                errors.append(f'句子 {a} 和录音原话一字不差（要同义转述）')
            elif si >= 0 and isinstance(segs[si], dict) and len(right.split()) >= 3 and right in norm(seg_text(segs[si])):
                warns.append(f'句子 {a} 和第 {i + 1} 段原话一样，最好换个说法')
    if len(set(stems)) != len(stems):
        errors.append('有两道题的题干一样')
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
    keep = {'segments': [[(t.get('s'), t.get('text')) for t in s.get('turns', [])] for s in data.get('segments', [])],
            'statements': data.get('statements'),
            'questions': [(q.get('stem'), q.get('options')) for q in data.get('questions', [])]}
    return hashlib.sha1(json.dumps(keep, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest()[:10]


def cross_checks(done):
    """跨份：开头雷同、段落雷同、题干重复"""
    warns = []
    opens, shingles, owner = {}, [], {}
    stems = {}
    for sid, data in done.items():
        for i, seg in enumerate(data['segments']):
            t = norm(seg_text(seg))
            head = ' '.join(t.split()[:5])
            if len(head.split()) == 5:
                opens.setdefault(head, []).append(f'{sid}#{i + 1}')
            ws = t.split()
            sh = {' '.join(ws[k:k + 4]) for k in range(len(ws) - 3)}
            shingles.append((f'{sid}#{i + 1}', sh))
        for q in data['questions']:
            st = norm(str(q.get('stem', '')))
            if len(st.split()) >= 4:
                stems.setdefault(st, []).append(sid)
    for head, where in opens.items():
        if len(where) >= 5:
            warns.append(f'{len(where)} 段开头都是「{head}…」：{" ".join(where[:6])}{" …" if len(where) > 6 else ""}')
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
        if a[0].split('#')[0] == b[0].split('#')[0]:
            continue
        sim = c / max(1, len(a[1] | b[1]))
        if sim >= 0.25:
            warns.append(f'{a[0]} 和 {b[0]} 内容雷同（重合 {sim:.0%}），换个写法')
    for st, where in stems.items():
        if len(set(where)) >= 3:
            warns.append(f'{len(set(where))} 份用了同一个题干「{st}」：{" ".join(sorted(set(where))[:6])}')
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


def blind_sheet(sid, data):
    slot = SLOTS[sid]
    spec = TASKS[slot['task']]
    g = {'m': '男', 'f': '女'}
    out = [f'# {sid} · DELE {spec["level"]} 听力 Tarea {spec["no"][1:]}（{spec["name"]}）', f'内容指纹：{fingerprint(data)}', '',
           f'卷面说明：{spec["instruction"]}', '', '## 录音稿（考生听到的内容）']
    for i, seg in enumerate(data['segments']):
        who = ' / '.join(f'{x["name"]}，{g.get(x.get("gender"), "?")}' for x in seg['speakers'])
        out.append(f'\n### 段 {i + 1}（{who}）')
        out += [f'{t["s"]}: {plain(t["text"])}' for t in seg['turns']]
    out += ['', '## 题目']
    if spec['kind'] == 'speaker':
        sp = data['segments'][0]['speakers']
        man = next((x['name'] for x in sp if x.get('gender') == 'm'), '?')
        woman = next((x['name'] for x in sp if x.get('gender') == 'f'), '?')
        out.append(f'选项：A = 男（{man}），B = 女（{woman}），C = 两个人都不是。')
        out += [f'{i + 1}. {q["stem"]}' for i, q in enumerate(data['questions'])]
        fmt = 'A / B / C'
    elif spec['kind'] == 'bank':
        st = data['statements']
        out.append('句子：')
        out += [f'{LETTERS[k]}) {x}' for k, x in enumerate(st)]
        out.append(f'\n每段选一个句子，一个句子最多用一次，有 {len(st) - len(data["questions"])} 句用不上。')
        out += [f'{i + 1}. 第 {i + 1} 段' for i in range(len(data['questions']))]
        fmt = '句子字母'
    else:
        for i, q in enumerate(data['questions']):
            out.append(f'{i + 1}. {q["stem"]}')
            out.append('   ' + '   '.join(f'{MC[k]}) {o}' for k, o in enumerate(q['options'])))
        fmt = 'a / b / c'
    n = len(data['questions'])
    out += ['', '## 作答', f'写到 复核/作答/{sid}.json（answer 填 {fmt}）：',
            '{"slot":"%s","hash":"%s","model":"你的模型名","answers":[{"q":1,"answer":"","also":[],"note":""}, …共 %d 项]}' % (sid, fingerprint(data), n)]
    return '\n'.join(out) + '\n'


def key_of(slot, q_index):
    return slot['answers'][q_index]


def main_blind():
    BLIND.mkdir(parents=True, exist_ok=True)
    ANS.mkdir(parents=True, exist_ok=True)
    made, todo = 0, []
    for sid in ORDER:
        data, err = load(sid)
        if data is None or err or check_one(sid, data)[0]:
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


def main_compare():
    rows, stale, missing, agree, total = [], [], [], 0, 0
    for sid in ORDER:
        data, err = load(sid)
        if data is None or err or check_one(sid, data)[0]:
            continue
        total += 1
        slot = SLOTS[sid]
        spec = TASKS[slot['task']]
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
        bad = False
        for i, q in enumerate(data['questions']):
            key = key_of(slot, i)
            r = next((x for x in lst if isinstance(x, dict) and str(x.get('q')) == str(i + 1)), lst[i] if i < len(lst) and isinstance(lst[i], dict) else None)
            allowed = MC if spec['kind'] == 'mc' else 'ABC' if spec['kind'] == 'speaker' else LETTERS[:spec['bank']]
            norm_l = (lambda v: (letter(v, allowed + allowed.upper() + allowed.lower()) or '').lower() if spec['kind'] == 'mc' else (letter(v, allowed + allowed.lower()) or '').upper())
            mine = norm_l(r.get('answer')) if r else ''
            also = [norm_l(x) for x in (r.get('also') or [])] if r and isinstance(r.get('also'), list) else []
            also = [x for x in also if x and x != key]
            note = str(r.get('note', '')).strip() if r else '漏答'
            if mine != key or also:
                bad = True
                rows.append((sid, i + 1, key, mine or '—', note, ','.join(also), q.get('evidence', '')))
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
