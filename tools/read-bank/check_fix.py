#!/usr/bin/env python3
"""阅读题库修改包：检查脚本（只用 Python 标准库）。

  python check_fix.py              检查 输出/ 里的修改，列出下一批要改的编号
  python check_fix.py R4-T2-007 …  只看这几份
"""
import json
import sys
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding='utf-8')
except Exception:
    pass

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
import check_read as c  # noqa: E402

ORIG = ROOT / '原件'
OUT = ROOT / '输出'
FIX = json.loads((ROOT / '修改单.json').read_text(encoding='utf-8'))
TODO = {}
for it in FIX['items']:
    TODO.setdefault(it['slot'], []).append(it['q'])
ORDER = list(TODO)
KEYS = 'abcd'


def load(p):
    try:
        return json.loads(p.read_text(encoding='utf-8-sig')), None
    except Exception as e:
        return None, f'JSON 解析失败：{e}'


def lens(q):
    return [len(c.s_(o)) for o in q.get('options') or []]


def still_longest(q):
    L = lens(q)
    k = KEYS.find(str(q.get('answer', '')).strip().lower())
    if k < 0 or k >= len(L):
        return None
    others = [x for j, x in enumerate(L) if j != k]
    return (L[k], max(others)) if L[k] > max(others) else None


def check_slot(sid):
    orig, _ = load(ORIG / f'{sid}.json')
    cur, err = load(OUT / f'{sid}.json')
    if err:
        return [err], [], 0
    errors, warns = c.check_one(sid, cur)
    for k in set(orig) | set(cur):
        if k != 'questions' and orig.get(k) != cur.get(k):
            errors.append(f'{k} 不能改（只改修改单里那几题的 options 和 why）')
    oq, cq = orig.get('questions') or [], cur.get('questions') or []
    if len(oq) != len(cq):
        return errors + ['题目数量变了'], warns, 0
    done = 0
    for i, (a, b) in enumerate(zip(oq, cq)):
        listed = (i + 1) in TODO[sid]
        for f in set(a) | set(b):
            if listed and f in ('options', 'why'):
                continue
            if a.get(f) != b.get(f):
                errors.append(f'第 {i + 1} 题的 {f} 不能改' + ('' if listed else '（这题不在修改单里）'))
        if not listed:
            continue
        hit = still_longest(b)
        if hit:
            errors.append(f'第 {i + 1} 题正确项还是最长（{hit[0]} 个字符，其他选项最长 {hit[1]}）')
            continue
        done += 1
        L = lens(b)
        k = KEYS.index(str(b['answer']).strip().lower())
        others = [x for j, x in enumerate(L) if j != k]
        if L[k] < 0.6 * min(others):
            warns.append(f'第 {i + 1} 题正确项比其他选项短很多，长短要接近')
        if max(L) > 1.8 * min(L):
            warns.append(f'第 {i + 1} 题选项长短差太多（{min(L)}–{max(L)} 个字符）')
    return errors, warns, done


def main(only):
    report, bad, total_done = [], [], 0
    total = sum(len(v) for v in TODO.values())
    for sid in (only or ORDER):
        if sid not in TODO:
            print(f'修改单里没有 {sid}')
            continue
        errors, warns, done = check_slot(sid)
        total_done += done
        if errors:
            bad.append(sid)
        if errors or warns:
            report.append((sid, errors, warns))
    for sid, errors, warns in report:
        print(f'\n■ {sid}（要改第 {"、".join(str(q) for q in TODO[sid])} 题）')
        for e in errors:
            print(f'  错误：{e}')
        for w in warns:
            print(f'  提醒：{w}')
    if not only:
        print('\n' + '=' * 60)
        print(f'进度：{total_done}/{total} 题改好；{len(ORDER) - len(bad)}/{len(ORDER)} 份通过')
        rate = {}
        for sid in ORDER:
            cur, err = load(OUT / f'{sid}.json')
            if err:
                continue
            t = sid.rsplit('-', 1)[0]
            for q in cur.get('questions') or []:
                k = 'ref' if q.get('type') == 'referencia' else 'mc'
                r = rate.setdefault((t, k), [0, 0])
                r[0] += 1
                r[1] += still_longest(q) is not None
        print('这些份里正确项最长的比例：' + '；'.join(f'{t}{" 指代" if k == "ref" else ""} {a / n:.0%}' for (t, k), (n, a) in rate.items()))
        if bad:
            print('下一批：' + ' '.join(bad[:5]) + (f'（还剩 {len(bad)} 份）' if len(bad) > 5 else ''))
        else:
            print('全部完成，0 错误。')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main([a for a in sys.argv[1:] if not a.startswith('-')]))
