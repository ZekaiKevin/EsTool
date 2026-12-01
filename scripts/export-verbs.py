#!/usr/bin/env python3
"""
从 kaikki.org 的西班牙语数据（Wiktionary 英文版导出，JSONL）里导出“带时态和人称标签”的动词变位表，给西语助手的变位练习用。
不需要 AI，不需要联网，只用 Python 自带的库（Python 3.8+）。

用法：
  python3 export-verbs.py 西语数据.jsonl[.gz] [--dict es-zh-dict.json.gz] [--out es-verbs.json.gz]
  python3 export-verbs.py 西语数据.jsonl --inspect tener,reír      # 只打印这几个动词的原始变位和标签（排查用）

  --dict   只保留词典里有的动词（推荐，用的就是之前导入的那个词典包）
  --out    输出文件，默认 es-verbs.json.gz

输出：{"meta":{...,"slots":[槽位名…]},"v":{"tener":["tengo","tienes",…],…}}
  每个动词一个数组，顺序和 meta.slots 一一对应；同一格有两种写法用 "/" 隔开；没有的格是 ""。
跑完会在屏幕上打印一份报告，把报告整段发回来即可（不用发数据文件以外的东西）。
"""
import argparse
import collections
import gzip
import json
import re
import sys
from datetime import date

P6 = ['1s', '2s', '3s', '1p', '2p', '3p']
TENSES6 = [
    ('pi', '陈述式现在时'),
    ('pp', '简单过去时'),
    ('ii', '过去未完成时'),
    ('fi', '将来未完成时'),
    ('c', '条件式'),
    ('ps', '虚拟式现在时'),
    ('sra', '虚拟式过去时 -ra'),
    ('sse', '虚拟式过去时 -se'),
    ('fs', '虚拟式将来时'),
]
IMP = ['imp.2s', 'imp.3s', 'imp.1p', 'imp.2p', 'imp.3p']  # tú / usted / nosotros / vosotros / ustedes
SLOTS = [f'{t}.{p}' for t, _ in TENSES6 for p in P6] + IMP + ['ger', 'part']
INDEX = {s: i for i, s in enumerate(SLOTS)}

# 带这些标签的形式不要：带代词的组合、阿根廷 vos、复合结构、表头等
SKIP_TAGS = {
    'vos-form', 'voseo', 'combined-form', 'with-clitic', 'accusative', 'dative', 'reflexive-pronoun',
    'table-tags', 'inflection-template', 'class', 'romanization', 'multiword-construction',
    'misspelling', 'nonstandard', 'error-unknown-tag',
}
SKIP_PREFIX = ('with-', 'clitic')
SECONDARY = {'archaic', 'obsolete', 'dated', 'rare', 'uncommon', 'proscribed'}

PERSON = {'first-person': '1', 'second-person': '2', 'third-person': '3'}
NUMBER = {'singular': 's', 'plural': 'p'}


def person_of(tags):
    p = next((PERSON[t] for t in tags if t in PERSON), None)
    n = next((NUMBER[t] for t in tags if t in NUMBER), None)
    return f'{p}{n}' if p and n else None


def slot_of(form, tags):
    """标签 → 槽位名；对不上返回 None。-ra / -se 按词尾分。"""
    if 'gerund' in tags:
        return 'ger'
    if 'participle' in tags:
        if 'present' in tags:
            return None
        if 'feminine' in tags or 'plural' in tags:
            return None
        return 'part'
    per = person_of(tags)
    if 'imperative' in tags:
        if 'negative' in tags or not per:
            return None
        if 'formal' in tags and per in ('2s', '2p'):
            per = '3s' if per == '2s' else '3p'
        key = 'imp.' + per
        return key if key in INDEX else None
    if not per:
        return None
    if 'conditional' in tags:
        t = 'c'
    elif 'subjunctive' in tags:
        if 'present' in tags:
            t = 'ps'
        elif 'future' in tags:
            t = 'fs'
        elif 'imperfect' in tags or 'past' in tags:
            if re.search(r'(se|ses|semos|seis|sen)$', form):
                t = 'sse'
            elif re.search(r'(ra|ras|ramos|rais|ran)$', form):
                t = 'sra'
            else:
                return None
        else:
            return None
    else:  # 陈述式（有的条目不写 indicative）
        if 'preterite' in tags:
            t = 'pp'
        elif 'imperfect' in tags:
            t = 'ii'
        elif 'future' in tags:
            t = 'fi'
        elif 'present' in tags:
            t = 'pi'
        else:
            return None
    return f'{t}.{per}'


def skip(tags):
    return any(t in SKIP_TAGS or t.startswith(SKIP_PREFIX) for t in tags)


def open_any(path):
    return gzip.open(path, 'rt', encoding='utf-8') if path.endswith('.gz') else open(path, encoding='utf-8')


def dict_lemmas(path):
    with open_any(path) as f:
        d = json.load(f)
    return set(d.get('d', {}).keys())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('jsonl')
    ap.add_argument('--dict')
    ap.add_argument('--out', default='es-verbs.json.gz')
    ap.add_argument('--inspect')
    a = ap.parse_args()

    inspect = set(w.strip() for w in a.inspect.split(',')) if a.inspect else None
    keep = dict_lemmas(a.dict) if a.dict else None

    # lemma -> 槽位 -> [主写法…], [次要写法…]
    best = {}
    unmapped = collections.Counter()
    unmapped_ex = {}
    seen_lines = 0
    with open_any(a.jsonl) as f:
        for line in f:
            seen_lines += 1
            try:
                e = json.loads(line)
            except ValueError:
                continue
            if e.get('lang_code') != 'es' or e.get('pos') != 'verb':
                continue
            w = e.get('word', '')
            if inspect is not None:
                if w in inspect:
                    print(f'=== {w}（{len(e.get("forms") or [])} 个形式）')
                    for fm in e.get('forms') or []:
                        print('  ', fm.get('form'), sorted(fm.get('tags') or []))
                continue
            if ' ' in w or (keep is not None and w not in keep):
                continue
            table = collections.defaultdict(lambda: ([], []))
            for fm in e.get('forms') or []:
                form = (fm.get('form') or '').strip()
                tags = set(fm.get('tags') or [])
                if not form or ' ' in form or form == '-' or skip(tags):
                    continue
                s = slot_of(form, tags)
                if not s:
                    if tags and form != w:
                        key = ' '.join(sorted(tags))
                        unmapped[key] += 1
                        unmapped_ex.setdefault(key, f'{w}: {form}')
                    continue
                main_l, sec_l = table[s]
                target = sec_l if tags & SECONDARY else main_l
                if form not in main_l and form not in sec_l:
                    target.append(form)
            if not table:
                continue
            filled = len(table)
            # 同一个词有多个条目（不同词源）时留格子最全的那个
            if w not in best or filled > best[w][0]:
                best[w] = (filled, table)

    if inspect is not None:
        return

    out = {}
    per_tense = collections.Counter()
    for w, (_, table) in best.items():
        row = []
        for s in SLOTS:
            m, sec = table.get(s, ([], []))
            row.append('/'.join(m + sec))
        if not any(row):
            continue
        out[w] = row
        for t, _ in TENSES6:
            if all(row[INDEX[f'{t}.{p}']] for p in P6):
                per_tense[t] += 1
        if all(row[INDEX[s]] for s in IMP):
            per_tense['imp'] += 1

    meta = {
        'source': 'English Wiktionary via kaikki.org',
        'license': 'CC BY-SA 4.0',
        'built': date.today().isoformat(),
        'slots': SLOTS,
        'verbs': len(out),
    }
    with gzip.open(a.out, 'wt', encoding='utf-8') as f:
        json.dump({'meta': meta, 'v': out}, f, ensure_ascii=False, separators=(',', ':'))

    # ---------------- 报告（整段发回来） ----------------
    print(f'读了 {seen_lines} 行，导出 {len(out)} 个动词 → {a.out}')
    print('六个人称都齐全的动词数：')
    for t, name in TENSES6:
        print(f'  {name:<14} {per_tense[t]}')
    print(f'  {"命令式（5 格）":<14} {per_tense["imp"]}')
    print('抽查：')
    for w in ['tener', 'ser', 'ir', 'reír', 'caber', 'despertar', 'llover']:
        if w in out:
            r = out[w]
            pick = ['pi.1s', 'pp.3s', 'ps.2p', 'sra.1p', 'sse.1p', 'c.1s', 'imp.2s', 'imp.3s', 'ger', 'part']
            print(f'  {w}: ' + ' · '.join(f'{s}={r[INDEX[s]] or "—"}' for s in pick))
    print('没认出来的标签组合（前 25 种，次数 · 例子）：')
    for k, n in unmapped.most_common(25):
        print(f'  {n:>7} · [{k}] · {unmapped_ex[k]}')


if __name__ == '__main__':
    sys.exit(main())
