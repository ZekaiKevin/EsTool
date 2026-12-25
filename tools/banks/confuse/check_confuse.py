#!/usr/bin/env python3
"""易混词任务包：检查脚本（只用 Python 标准库）。

  python check_confuse.py           检查 输出/ 里全部文件，列出下一批要写的编号
  python check_confuse.py C1-03 …   只看这几份
"""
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
PLAN = json.loads((ROOT / '派单表.json').read_text(encoding='utf-8'))
SLOTS = {s['slot']: s for s in PLAN['slots']}
ORDER = [s['slot'] for s in PLAN['slots']]
WORDS = {}
for line in (ROOT / '词表.tsv').read_text(encoding='utf-8').splitlines()[1:]:
    i, es, pos, cn, lesson = line.split('\t')
    WORDS[i] = {'id': i, 'es': es, 'type': pos, 'cn': cn, 'lesson': int(lesson)}
KINDS = {'meaning', 'form', 'both'}

# ------------------------------------------------------------------ 和软件里出干扰项的硬规则一致（src/lib/spanish/choice.ts）


def fold(s):
    return ''.join(c for c in unicodedata.normalize('NFD', s.lower()) if not unicodedata.combining(c)).strip()


def senses(cn):
    out = set()
    for s in re.split(r'[，,；;、/]', re.sub(r'（[^）]*）|\([^)]*\)', '', cn)):
        s = re.sub(r'[的地得]$', '', s.strip())
        if s:
            out.add(s)
    return out


def contains(long, short):
    return len(short) < len(long) and short in long and (len(short) >= 2 or len(long) <= 3)


def overlap(a, b):
    """两个中文释义能不能当同一个答案：有义项相同，或一个义项包含另一个（单字只算三字以内的词：快 / 飞快）"""
    A, B = senses(a), senses(b)
    if A & B:
        return True
    return any(contains(x, y) or contains(y, x) for x in A for y in B)


def group(t):
    """词性大类，和软件的 getVocabCategory 一致"""
    t = (t or '').lower()
    if not t:
        return '其他'
    if 'loc.' in t or 'phr' in t or 'perif' in t:
        return '短语'
    if 'adv.' in t:
        return '副词'
    if any(x in t for x in ('v.', 'tr.', 'intr.', 'prnl.')) and 'adv' not in t:
        return '动词'
    if 'adj.' in t or 'p.p.' in t:
        return '形容词'
    if 'm.' in t or 'f.' in t or 'amb.' in t:
        return '名词'
    return '其他'


# ------------------------------------------------------------------


def label(i):
    w = WORDS[i]
    return f'{w["es"]}（{w["cn"]}）'


def check_one(sid, data):
    errors, warns = [], []
    if not isinstance(data, dict):
        return ['文件内容不是一个 JSON 对象'], warns
    if data.get('slot') != sid:
        errors.append(f'slot 字段应为 "{sid}"')
    if not str(data.get('model') or '').strip():
        errors.append('model 字段是空的（写你的模型名）')
    want = SLOTS[sid]['ids']
    items = data.get('items')
    if not isinstance(items, list):
        return errors + ['items 应是列表'], warns
    got = [it.get('id') if isinstance(it, dict) else None for it in items]
    if got != want:
        missing = [i for i in want if i not in got]
        extra = [i for i in got if i not in want]
        errors.append('items 要和派单表一致、顺序相同' + (f'；缺 {" ".join(missing[:5])}' if missing else '') + (f'；多 {" ".join(map(str, extra[:5]))}' if extra else ''))
    for it in items:
        if not isinstance(it, dict) or it.get('id') not in WORDS:
            continue
        me = WORDS[it['id']]
        w = me['es']
        avoid = it.get('avoid', [])
        if not isinstance(avoid, list):
            errors.append(f'{w}：avoid 应是列表')
            avoid = []
        for a in avoid:
            if a not in WORDS:
                errors.append(f'{w}：avoid 里的 id「{a}」词表里没有')
        cs = it.get('confuse')
        if not isinstance(cs, list) or not 5 <= len(cs) <= 8:
            errors.append(f'{w}：confuse 要有 5–8 个，现在 {len(cs) if isinstance(cs, list) else 0} 个')
            continue
        seen, n_meaning, off_group = set(), 0, []
        for c in cs:
            c = c if isinstance(c, dict) else {}
            ci, kind = c.get('id'), c.get('kind')
            if ci not in WORDS:
                errors.append(f'{w}：id「{ci}」词表里没有')
                continue
            if kind not in KINDS:
                errors.append(f'{w}：{label(ci)} 的 kind 要写 meaning / form / both')
            n_meaning += kind in ('meaning', 'both')
            if ci == me['id'] or fold(WORDS[ci]['es']) == fold(me['es']):
                errors.append(f'{w}：不能挑自己或同一个西语词（{label(ci)}）')
            if ci in seen:
                errors.append(f'{w}：{label(ci)} 重复')
            seen.add(ci)
            if ci in avoid:
                errors.append(f'{w}：{label(ci)} 同时在 avoid 里')
            if overlap(me['cn'], WORDS[ci]['cn']):
                errors.append(f'{w}（{me["cn"]}）：{label(ci)} 意思重叠，可能也是正确答案，换掉（确实同义就放进 avoid）')
            if group(WORDS[ci]['type']) != group(me['type']):
                off_group.append(label(ci))
        if off_group:
            warns.append(f'{w}（{group(me["type"])}）：{"、".join(off_group)} 词性不同，学生只看词性就能排除')
        if n_meaning < len(cs) / 2:
            warns.append(f'{w}：意思相关的（meaning / both）不到一半')
    return errors, warns


def load(sid):
    p = OUT / f'{sid}.json'
    if not p.exists():
        return None, None
    try:
        return json.loads(p.read_text(encoding='utf-8-sig')), None
    except Exception as e:
        return None, f'JSON 解析失败：{e}'


def main(only):
    print(f"包 {PLAN['pack']}  {PLAN['library']} 第 {PLAN['lessons'][0]}–{PLAN['lessons'][1]} 课  编号 {ORDER[0]} 到 {ORDER[-1]}")
    print(f'文件夹：{ROOT}')
    done, bad, missing = 0, [], []
    tot_err = tot_warn = 0
    stray = sorted(p.name for p in OUT.glob('*.json') if p.stem not in SLOTS) if OUT.exists() else []
    if stray:
        tot_err += len(stray)
        print('\n错误：输出/ 里有不属于本包的文件（本包编号是 ' + ORDER[0] + ' 到 ' + ORDER[-1] + '），删掉或移回原来的包：' + ' '.join(stray))
    for sid in (only or ORDER):
        if sid not in SLOTS:
            print(f'派单表里没有 {sid}')
            continue
        data, err = load(sid)
        if data is None and err is None:
            missing.append(sid)
            continue
        errors, warns = ([err], []) if err else check_one(sid, data)
        tot_err += len(errors)
        tot_warn += len(warns)
        if errors:
            bad.append(sid)
        else:
            done += 1
        if errors or warns:
            print(f'\n■ {sid}')
            for e in errors:
                print(f'  错误：{e}')
            for x in warns:
                print(f'  提醒：{x}')
    if not only:
        print('\n' + '=' * 60)
        print(f'进度：{done}/{len(ORDER)} 份通过')
        print(f'错误 {tot_err} 条（{len(bad)} 份要改），提醒 {tot_warn} 条')
        if bad:
            print('先改有错误的：' + ' '.join(bad))
        if missing:
            print('下一批：' + ' '.join(missing[:3]) + (f'（还剩 {len(missing)} 份）' if len(missing) > 3 else ''))
        elif not bad:
            print(f"包 {PLAN['pack']}（{PLAN['library']} 第 {PLAN['lessons'][0]}–{PLAN['lessons'][1]} 课）全部完成，0 错误。")
    return 1 if tot_err else 0


if __name__ == '__main__':
    sys.exit(main([a for a in sys.argv[1:] if not a.startswith('-')]))
