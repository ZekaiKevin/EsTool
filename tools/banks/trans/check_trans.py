#!/usr/bin/env python3
"""翻译题库任务包：检查脚本（只用 Python 标准库）。

  python check_trans.py              检查 输出/ 里全部文件，列出下一批要写的编号
  python check_trans.py ZE4-03 …     只看这几份的错误和提醒
  python check_trans.py --blind      生成审校单：复核/题目/编号.md（给审校对话用）
  python check_trans.py --compare    汇总 复核/审校/ 的意见，写 复核/问题.md
"""
import hashlib
import json
import re
import sys
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding='utf-8')
except Exception:
    pass

ROOT = Path(__file__).resolve().parent
OUT = ROOT / '输出'
SHEET = ROOT / '复核' / '题目'
REV = ROOT / '复核' / '审校'
REPLY = ROOT / '复核' / '答复'
PLAN = json.loads((ROOT / '派单表.json').read_text(encoding='utf-8'))
SLOTS = {s['slot']: s for s in PLAN['slots']}
ORDER = [s['slot'] for s in PLAN['slots']]
DIR = PLAN['dir']
LO, HI = PLAN['len']
ZHES = DIR == 'zh-es'
L = 'A-Za-zÁÉÍÓÚÜÑáéíóúüñ'
CJK = re.compile(r'[一-鿿]')

# ------------------------------------------------------------------ 文本工具（和软件 src/lib/translate 里的 countZh / countEs / sentenceId 一致）


def ws(t):
    return re.sub(r'\s+', ' ', t if isinstance(t, str) else '').strip()


def count_zh(s):
    return len(CJK.findall(s))


def count_es(s):
    return len([w for w in s.split() if re.search(f'[{L}]', w)])


def sentence_id(src):
    return f'{DIR}:{ws(src).lower()[:80]}'


MISSPELL = {
    'tambien': 'también', 'despues': 'después', 'ademas': 'además', 'quizas': 'quizás', 'jamas': 'jamás', 'todavia': 'todavía',
    'aqui': 'aquí', 'alli': 'allí', 'ahi': 'ahí', 'asi': 'así', 'facil': 'fácil', 'dificil': 'difícil', 'util': 'útil',
    'rapido': 'rápido', 'rapida': 'rápida', 'musica': 'música', 'telefono': 'teléfono', 'medico': 'médico', 'medica': 'médica',
    'sabado': 'sábado', 'miercoles': 'miércoles', 'pagina': 'página', 'autobus': 'autobús', 'pelicula': 'película',
    'peliculas': 'películas', 'ultimo': 'último', 'ultima': 'última', 'proximo': 'próximo', 'proxima': 'próxima',
    'jovenes': 'jóvenes', 'examenes': 'exámenes', 'dias': 'días', 'arbol': 'árbol', 'cafe': 'café', 'menu': 'menú',
    'periodico': 'periódico', 'economico': 'económico', 'tecnologia': 'tecnología', 'informatica': 'informática',
    'matematicas': 'matemáticas', 'policia': 'policía', 'cumpleanos': 'cumpleaños', 'anos': 'años', 'manana': 'mañana',
    'espanol': 'español', 'nino': 'niño', 'ninos': 'niños', 'senor': 'señor', 'senora': 'señora', 'pequeno': 'pequeño', 'pequena': 'pequeña',
}
RAE2010 = {'rió': 'rio', 'guión': 'guion', 'crió': 'crio', 'fió': 'fio', 'lió': 'lio', 'fié': 'fie', 'truhán': 'truhan'}
OLD_ACCENT = re.compile(r'\b(sólo|éste|ésta|éstos|éstas|ése|ésa|ésos|ésas|aquél|aquélla|aquéllos|aquéllas)\b')
# 提示里可以出现的西语语法术语（不算泄露）
META = set('subjuntivo indicativo infinitivo gerundio participio imperfecto indefinido pretérito condicional futuro presente perfecto pluscuamperfecto imperativo pasiva voz'.split())


def spanish_issues(s, where, errors, warns):
    if CJK.search(s):
        errors.append(f'{where}里有中文：{s[:40]}')
    if s.count('¿') != s.count('?'):
        errors.append(f'{where}的 ¿ ? 不成对：{s[:60]}')
    if s.count('¡') != s.count('!'):
        errors.append(f'{where}的 ¡ ! 不成对：{s[:60]}')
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


def es_words(s):
    return [w.lower() for w in re.findall(f'[{L}]+', s)]


def longest_cjk_common(a, b):
    """两段文字最长的共同汉字串"""
    best = ''
    for seg in re.findall(r'[一-鿿]+', a):
        for i in range(len(seg)):
            for j in range(i + len(best) + 1, len(seg) + 1):
                if seg[i:j] in b:
                    best = seg[i:j]
                else:
                    break
    return best


def check_len(n, where, errors, warns, unit):
    if n < LO * 0.75 or n > HI * 1.3:
        errors.append(f'{where} {n} 个{unit}（要求 {LO}–{HI}）')
    elif n < LO or n > HI:
        warns.append(f'{where} {n} 个{unit}，略超出 {LO}–{HI}')


# ------------------------------------------------------------------ 单份检查


def check_one(slot_id, data):
    errors, warns = [], []
    slot = SLOTS[slot_id]
    if not isinstance(data, dict):
        return ['文件内容不是一个 JSON 对象'], warns
    if data.get('slot') != slot_id:
        errors.append(f'slot 字段应为 "{slot_id}"')
    if not ws(data.get('model')):
        errors.append('model 字段是空的（写你的模型名）')
    ss = data.get('sentences')
    want = len(slot['items'])
    if not isinstance(ss, list) or len(ss) != want:
        return errors + [f'sentences 应有 {want} 句，实际 {len(ss) if isinstance(ss, list) else 0} 句'], warns
    seen = {}
    for i, s in enumerate(ss):
        w = f'第 {i + 1} 句'
        if not isinstance(s, dict):
            errors.append(f'{w}不是对象')
            continue
        if str(s.get('n')) != str(i + 1):
            errors.append(f'{w}的 n 应为 {i + 1}')
        src, ref, alt = ws(s.get('src')), ws(s.get('ref')), ws(s.get('alt'))
        if not src or not ref:
            errors.append(f'{w}缺 src 或 ref')
            continue
        if ws(s.get('topic')) != slot['topic']:
            errors.append(f'{w}的 topic 应为「{slot["topic"]}」')
        sid = sentence_id(src)
        if sid in seen:
            errors.append(f'{w}和第 {seen[sid]} 句原句重复')
        seen[sid] = i + 1
        if ZHES:
            if not CJK.search(src):
                errors.append(f'{w}的 src 应是中文')
            elif re.search(f'[{L}]{{2,}}', src):
                warns.append(f'{w}的中文原句里有字母')
            check_len(count_zh(src), f'{w}原句', errors, warns, '汉字')
            if not re.search(r'[。！？…”」]$', src):
                warns.append(f'{w}原句结尾没有句号')
            spanish_issues(ref, f'{w}参考译文', errors, warns)
            if alt:
                spanish_issues(alt, f'{w} alt', errors, warns)
            if not re.search(r'[.!?…»"]$', ref):
                warns.append(f'{w}参考译文结尾没有句号')
        else:
            spanish_issues(src, f'{w}原句', errors, warns)
            check_len(count_es(src), f'{w}原句', errors, warns, '词')
            if not re.search(r'[.!?…»"]$', src):
                warns.append(f'{w}原句结尾没有句号')
            for x, nm in ((ref, '参考译文'), (alt, 'alt')):
                if x and not CJK.search(x):
                    errors.append(f'{w}的{nm}应是中文')
                elif x and len(es_words(x)) > 3:
                    warns.append(f'{w}的{nm}里西语词太多')
            if not re.search(r'[。！？…”」]$', ref):
                warns.append(f'{w}参考译文结尾没有句号')
        if alt and alt == ref:
            warns.append(f'{w}的 alt 和 ref 一样（没有就写 ""）')
        pts = s.get('points')
        if not isinstance(pts, list) or not 2 <= len(pts) <= 4:
            errors.append(f'{w}要有 2–4 个要点 points')
            continue
        refs_words = es_words(ref + ' ' + alt)
        ref_stems = {x[:5] for x in refs_words if len(x) >= 3}
        for k, p in enumerate(pts):
            pw = f'{w}要点 {k + 1} '
            p = p if isinstance(p, dict) else {}
            key, hint = ws(p.get('k')), ws(p.get('hint'))
            if not key:
                errors.append(f'{pw}缺 k')
                continue
            if not hint:
                errors.append(f'{pw}缺 hint')
                continue
            if ZHES:
                hw = es_words(hint)
                pairs = {f'{a} {b}' for a, b in zip(refs_words, refs_words[1:])}
                leak2 = [f'{a} {b}' for a, b in zip(hw, hw[1:]) if f'{a} {b}' in pairs]
                if leak2:
                    errors.append(f'{pw}的 hint 泄露了答案「{leak2[0]}」（hint 只用中文点出要注意什么）')
                else:
                    one = [x for x in hw if len(x) >= 3 and x[:5] in ref_stems and x not in META]
                    if one:
                        warns.append(f'{pw}的 hint 里有参考译文的词「{one[0]}」，确认没有泄露答案')
                if not [x for x in es_words(key) if len(x) >= 3 and x[:5] in ref_stems]:
                    warns.append(f'{pw}的 k 里没有参考译文里的西语，批改时不好核对')
            else:
                c = longest_cjk_common(hint, ref + alt)
                if len(c) >= 4:
                    errors.append(f'{pw}的 hint 泄露了译法「{c}」（hint 只点出要注意的西语词或结构）')
                elif len(c) == 3:
                    warns.append(f'{pw}的 hint 和参考译文有相同的「{c}」，确认没有泄露译法')
                if len(longest_cjk_common(key, ref + alt)) < 2:
                    warns.append(f'{pw}的 k 里没有参考译文的中文译法，批改时不好核对')
            if ZHES:
                spanish_issues(re.sub(r'[一-鿿：，。、“”（）《》；！？]', ' ', key), f'{pw}的 k', [], warns)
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
    keep = [(ws(s.get('src')), ws(s.get('ref')), ws(s.get('alt')), [(ws(p.get('k')), ws(p.get('hint'))) for p in s.get('points') or [] if isinstance(p, dict)])
            for s in data.get('sentences') or [] if isinstance(s, dict)]
    return hashlib.sha1(json.dumps(keep, ensure_ascii=False).encode('utf-8')).hexdigest()[:10]


def cross_checks(done):
    warns = []
    ids, opens, grams = {}, {}, []
    for sid, data in done.items():
        for s in data['sentences']:
            src = ws(s.get('src'))
            ids.setdefault(sentence_id(src), []).append(f'{sid}#{s.get("n")}')
            head = src[:6] if ZHES else ' '.join(src.lower().split()[:3])
            opens.setdefault(head, []).append(f'{sid}#{s.get("n")}')
            toks = list(re.sub(r'[^一-鿿]', '', src)) if ZHES else re.findall(f'[{L}]+', src.lower())
            k = 3 if ZHES else 3
            grams.append((f'{sid}#{s.get("n")}', {''.join(toks[j:j + k]) if ZHES else ' '.join(toks[j:j + k]) for j in range(len(toks) - k + 1)}))
    for i, where in ids.items():
        if len(where) > 1:
            warns.append(f'原句重复（只会留一句）：{" ".join(where)}')
    for h, where in opens.items():
        if len(where) >= 4 and len(h) >= 3:
            warns.append(f'{len(where)} 句开头都是「{h}…」：{" ".join(where[:6])}')
    index = {}
    for k, (_, g) in enumerate(grams):
        for x in g:
            index.setdefault(x, []).append(k)
    pairs = {}
    for k, (_, g) in enumerate(grams):
        for x in g:
            for j in index[x]:
                if j > k:
                    pairs[(k, j)] = pairs.get((k, j), 0) + 1
    for (k, j), c in pairs.items():
        a, b = grams[k], grams[j]
        sim = c / max(1, min(len(a[1]), len(b[1])))
        if sim >= 0.6:
            warns.append(f'{a[0]} 和 {b[0]} 太像（重合 {sim:.0%}），换一句')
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
        n = sum(len(d['sentences']) for d in done.values())
        print(f'进度：{len(done)}/{len(ORDER)} 份通过（{n} 句）')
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


# ------------------------------------------------------------------ 审校


def passed(sid):
    data, err = load(sid)
    return data if data is not None and not err and not check_one(sid, data)[0] else None


def sheet(sid, data):
    slot = SLOTS[sid]
    lv = '专八' if PLAN['level'] == 8 else '专四'
    out = [f'# {sid} · {lv}{"中译西" if ZHES else "西译中"} · 考点：{slot["topic"]}', f'内容指纹：{fingerprint(data)}', '',
           f'长度要求：原句 {LO}–{HI} 个{PLAN["unit"]}。']
    for s, it in zip(data['sentences'], slot['items']):
        out += ['', f'## {s["n"]}', f'原句：{ws(s.get("src"))}', f'参考译文：{ws(s.get("ref"))}', f'另一种译法：{ws(s.get("alt")) or "（无）"}', '要点（k ｜ 给学生看的提示 hint）：']
        out += [f'- {ws(p.get("k"))} ｜ {ws(p.get("hint"))}' for p in s['points']]
        out.append(f'派单的细分考点：{it["point"]}；场景：{it["scene"]}')
    out += ['', '## 审校', f'写到 复核/审校/{sid}.json：',
            '{"slot":"%s","hash":"%s","model":"你的模型名","items":[{"n":1,"ok":true,"note":""}, …共 %d 项]}' % (sid, fingerprint(data), len(data['sentences']))]
    return '\n'.join(out) + '\n'


def review_of(sid, data):
    """这一份的审校状态：none 没审 / stale 改过要重审 / fresh；flagged = {句号: 意见}（没答复的）；replied = {句号: 理由}"""
    p = REV / f'{sid}.json'
    if not p.exists():
        return {'state': 'none', 'flagged': {}, 'replied': {}, 'model': ''}
    try:
        r = json.loads(p.read_text(encoding='utf-8-sig'))
    except Exception:
        return {'state': 'none', 'flagged': {}, 'replied': {}, 'model': ''}
    if r.get('hash') != fingerprint(data):
        return {'state': 'stale', 'flagged': {}, 'replied': {}, 'model': ''}
    replies = {}
    q = REPLY / f'{sid}.json'
    if q.exists():
        try:
            replies = {str(k): ws(v) for k, v in json.loads(q.read_text(encoding='utf-8-sig')).items() if ws(v)}
        except Exception:
            pass
    items = r.get('items') if isinstance(r.get('items'), list) else []
    flagged, replied = {}, {}
    for it in items:
        if isinstance(it, dict) and it.get('ok') is False:
            n = str(it.get('n'))
            (replied if n in replies else flagged)[n] = replies.get(n) or ws(it.get('note')) or '（没写意见）'
    return {'state': 'fresh', 'flagged': flagged, 'replied': replied, 'model': ws(r.get('model'))}


def main_blind():
    SHEET.mkdir(parents=True, exist_ok=True)
    REV.mkdir(parents=True, exist_ok=True)
    REPLY.mkdir(parents=True, exist_ok=True)
    made, todo = 0, []
    for sid in ORDER:
        data = passed(sid)
        if data is None:
            continue
        (SHEET / f'{sid}.md').write_text(sheet(sid, data), encoding='utf-8')
        made += 1
        if review_of(sid, data)['state'] != 'fresh':
            todo.append(sid)
    print(f'已生成 {made} 份审校单（复核/题目/）。要审校的 {len(todo)} 份：')
    print(' '.join(todo) if todo else '（没有）')


def main_compare():
    rows, stale, missing, clean, total = [], [], [], 0, 0
    for sid in ORDER:
        data = passed(sid)
        if data is None:
            continue
        total += 1
        r = review_of(sid, data)
        if r['state'] == 'none':
            missing.append(sid)
            continue
        if r['state'] == 'stale':
            stale.append(sid)
            continue
        if not r['flagged']:
            clean += 1
        by_n = {str(s.get('n')): s for s in data['sentences']}
        for n, note in r['flagged'].items():
            rows.append((sid, n, ws(by_n.get(n, {}).get('src'))[:60], note.replace('|', '／')))
    lines = ['# 审校问题', '',
             f'没有未处理问题的 {clean} / {total} 份；待处理 {len(rows)} 句；没审校 {len(missing)} 份；改过要重审 {len(stale)} 份。', '']
    if rows:
        lines += ['| 编号 | 句 | 原句 | 审校意见 |', '|---|---|---|---|']
        lines += [f'| {a} | {b} | {c} | {d} |' for a, b, c, d in rows]
    if missing:
        lines += ['', '没审校：' + ' '.join(missing)]
    if stale:
        lines += ['', '句子改过、要重新审校：' + ' '.join(stale)]
    (ROOT / '复核').mkdir(exist_ok=True)
    (ROOT / '复核' / '问题.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print('\n'.join(lines[2:3]))
    print('详情见 复核/问题.md' if rows or missing or stale else '全部没有问题。')


if __name__ == '__main__':
    args = sys.argv[1:]
    if '--blind' in args:
        main_blind()
    elif '--compare' in args:
        main_compare()
    else:
        sys.exit(main_check([a for a in args if not a.startswith('-')]))
