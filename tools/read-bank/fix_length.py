#!/usr/bin/env python3
"""选择题“正确项最长”修改包。

  python3 fix_length.py stats <任务包目录…>            各部分正确项最长的比例
  python3 fix_length.py build <任务包目录…>            挑出要改的题，生成修改包 → ../packs/read-fix/*.zip
  python3 fix_length.py merge <修改包目录> <任务包目录…>  修改包检查通过的文件拷回原任务包的 输出/

任务包目录 = 含 派单表.json、check_read.py、输出/ 的完整目录（全部写完的）。
挑题规则：某部分（指代题和理解题分开算）正确项最长的比例超过随机 + 10 个百分点时，
从差距最大的开始挑，直到剩下的比例 ≤ 随机 × 1.1；正确项明显偏长（> 其他平均 1.4 倍）的全部挑上。
"""
import json
import math
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / 'packs' / 'read-fix'
KEYS = 'abcd'
SPLIT = 120  # 一个修改包最多这么多题，超过按份数对半分


def lens(q):
    return [len(str(o).strip()) for o in q['options']]


def scan(pack):
    """[(编号, 题号, 组, 选项数, 正确项最长?, 差距, 明显更长?)]"""
    rows = []
    for p in sorted((pack / '输出').glob('*.json')):
        d = json.loads(p.read_text(encoding='utf-8-sig'))
        task = p.stem.rsplit('-', 1)[0]
        for i, q in enumerate(d.get('questions') or []):
            L = lens(q)
            k = KEYS.index(str(q['answer']).strip().lower())
            others = [x for j, x in enumerate(L) if j != k]
            group = (task, 'ref' if q.get('type') == 'referencia' else 'mc')
            rows.append((p.stem, i + 1, group, len(L), L[k] > max(others), L[k] / max(others), L[k] > 1.4 * sum(others) / len(others)))
    return rows


def pick(rows):
    groups = {}
    for r in rows:
        groups.setdefault(r[2], []).append(r)
    chosen, stats = [], []
    for g, rs in groups.items():
        n, k = len(rs), rs[0][3]
        longest = [r for r in rs if r[4]]
        rate = len(longest) / n
        if rate <= 1 / k + 0.10:
            stats.append((g, n, len(longest), 0))
            continue
        target = round(n / k * 1.1)
        longest.sort(key=lambda r: -r[5])
        need = max(0, len(longest) - target)
        sel = longest[:need] + [r for r in longest[need:] if r[6]]
        chosen += sel
        stats.append((g, n, len(longest), len(sel)))
    return chosen, stats


def show_stats(stats):
    for (t, kind), n, longest, sel in sorted(stats):
        print(f'{t:7} {"指代" if kind == "ref" else "理解"} {n:3} 题  正确项最长 {longest / n:4.0%}  要改 {sel:3}  改完 ≤{(longest - sel) / n:4.0%}')


PROMPT = '''# 阅读题库修改任务 {no}：{title}

这些阅读题已经写好、检查通过，但有个毛病：**正确答案常常是最长的那个选项**，学生挑最长的就能蒙对。你要改选项的长短，让正确项不再是最长的。文章、题干、答案位置都不动。

本包共 {n_slots} 份、{n_q} 道题要改，题号见 `修改单.json`。

## 文件
- `输出/`：要改的题目文件，**直接在这里改**。
- `原件/`：改之前的样子，只读，不要改。
- `修改单.json`：要改哪几份的第几题（q 是题号，lens 是现在四个选项的字符数）。
- `check_fix.py`：检查脚本，会调用 `check_read.py`。两个都不要改。`派单表.json` 是写题时的派单表，检查要用。

## 工作流程
1. 运行 `python check_fix.py`（不行就用 `python3` 或 `py`），它会列出“下一批”和每份要改的题。
2. 打开 `输出/编号.json`，只改修改单里那几题的 `options`（解析 `why` 里提到选项内容的，跟着改）。其他题、文章、题干、`answer`、`evidence` 都不能动，脚本会核对。
3. 每改完 3–5 份运行一次检查。**“错误”必须改到没有**；“提醒”看一眼，确实有问题就改。
4. 重复，直到脚本显示全部完成、0 错误，然后告诉用户“本包完成”。
- 一题一题认真改，**不要写程序批量加长或截短选项**。
- 上下文太长或中途断了：开新对话，说“读 提示词.md，继续”。

## 怎么改
- 正确项必须**不是最长的**（按字符数，脚本会查）；改完四个选项长短接近、结构平行。不要矫枉过正，让正确项变成最短的那个。
- 主要办法：把一两个干扰项写得更长、更具体——加上看起来合理、但和原文不符的细节（时间、原因、对象、范围、程度）。干扰项必须仍然能被文章明确排除，不能改成也说得通。
- 也可以把正确项改得更简洁：换个说法、去掉不必要的修饰，但意思不变、仍由 evidence 证实，也不能照抄原文（脚本会查正确项和 evidence 的实义词重合）。
- 指代题（type 是 referencia）：选项仍然要是文中出现过的名词短语。可以把干扰项换成文中更完整的说法（la barbería → la antigua barbería de la plaza），或把正确项换成文中指同一对象的更短说法（el pueblo gitano → los gitanos，前提是原文里有）。
- `answer` 字母不变：正确项还在原来的位置。
- 改完把这题重读一遍：只读文章，是不是只有一个答案说得通？
'''


def combined_plan(plans):
    """几个任务包的派单表合成一个（专八上下合成一个修改包时用）"""
    if len(plans) == 1:
        return plans[0]
    tasks = {}
    for p in plans:
        tasks.update(p['tasks'])
    title = plans[0]['title'].split('（')[0]
    return {**plans[0], 'pack': [p['pack'] for p in plans], 'title': title, 'tasks': tasks, 'slots': [s for p in plans for s in p['slots']]}


def zip_dir(root):
    z = root.parent / f'{root.name}.zip'
    with zipfile.ZipFile(z, 'w', zipfile.ZIP_DEFLATED) as zf:
        for p in sorted(root.rglob('*')):
            if '__pycache__' in p.parts:
                continue
            arc = str(p.relative_to(root.parent)).replace('\\', '/')
            zf.writestr(arc + '/', '') if p.is_dir() else zf.write(p, arc)
    return z


def build(packs):
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    all_stats, found = [], []
    for pack in map(Path, packs):
        plan = json.loads((pack / '派单表.json').read_text(encoding='utf-8'))
        chosen, stats = pick(scan(pack))
        all_stats += stats
        by_slot = {}
        for r in chosen:
            by_slot.setdefault(r[0], []).append(r[1])
        if by_slot:
            found.append({'plans': [plan], 'src': {sid: pack for sid in by_slot}, 'by_slot': by_slot})
    groups = []  # 部分相同、加起来不超过 SPLIT 的相邻任务包合成一个修改包
    for f in found:
        g = groups[-1] if groups else None
        n = lambda x: sum(len(v) for v in x['by_slot'].values())
        if g and set(g['plans'][0]['tasks']) == set(f['plans'][0]['tasks']) and n(g) + n(f) <= SPLIT:
            g['plans'] += f['plans']
            g['src'].update(f['src'])
            g['by_slot'].update(f['by_slot'])
        else:
            groups.append(f)
    no = 0
    for g in groups:
        plan = combined_plan(g['plans'])
        by_slot = g['by_slot']
        order = [s['slot'] for s in plan['slots'] if s['slot'] in by_slot]
        total = sum(len(v) for v in by_slot.values())
        parts = [order]
        if total > SPLIT:  # 按题数对半分
            acc, cut = 0, len(order)
            for i, sid in enumerate(order):
                acc += len(by_slot[sid])
                if acc >= total / 2:
                    cut = i + 1 if acc - total / 2 < len(by_slot[sid]) / 2 else i
                    break
            parts = [order[:cut], order[cut:]]
        for k, part in enumerate(parts):
            no += 1
            title = plan['title'] + ('' if len(parts) == 1 else ['（上）', '（下）'][k])
            root = OUT / f'阅读题库修改-{no}-{title}'
            for d in ('原件', '输出'):
                (root / d).mkdir(parents=True)
            items = []
            for sid in part:
                data = json.loads((g['src'][sid] / '输出' / f'{sid}.json').read_text(encoding='utf-8-sig'))
                text = json.dumps(data, ensure_ascii=False, indent=1) + '\n'
                (root / '原件' / f'{sid}.json').write_text(text, encoding='utf-8')
                (root / '输出' / f'{sid}.json').write_text(text, encoding='utf-8')
                for q in sorted(by_slot[sid]):
                    qq = data['questions'][q - 1]
                    items.append({'slot': sid, 'q': q, 'type': qq.get('type'), 'answer': qq['answer'], 'lens': lens(qq)})
            head = {'format': 'xiyu-read-fix', 'version': 1, 'pack': plan['pack'], 'title': title}
            (root / '修改单.json').write_text('{' + json.dumps(head, ensure_ascii=False)[1:-1] + ',\n "items": [\n'
                                            + ',\n'.join('  ' + json.dumps(x, ensure_ascii=False) for x in items) + '\n ]\n}\n', encoding='utf-8')
            (root / '派单表.json').write_text(json.dumps(plan, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
            shutil.copy(HERE / 'check_read.py', root)
            shutil.copy(HERE / 'check_fix.py', root)
            (root / '提示词.md').write_text(PROMPT.format(no=no, title=title, n_slots=len(part), n_q=len(items)), encoding='utf-8')
            r = subprocess.run([sys.executable, '-I', 'check_fix.py'], cwd=root, capture_output=True, text=True)
            assert f'0/{len(items)} 题改好' in r.stdout, r.stdout[-800:]
            z = zip_dir(root)
            print(f'{z.name}: {len(part)} 份 {len(items)} 题')
    show_stats(all_stats)


def merge(fixdir, *packs):
    """用本目录（可信）的检查脚本核对修改包，通过的文件拷回原任务包的 输出/"""
    fixdir = Path(fixdir)
    fix = json.loads((fixdir / '修改单.json').read_text(encoding='utf-8'))
    slots = sorted({x['slot'] for x in fix['items']})
    plans, src = [], {}
    for pack in map(Path, packs):
        plan = json.loads((pack / '派单表.json').read_text(encoding='utf-8'))
        mine = [s['slot'] for s in plan['slots'] if s['slot'] in slots]
        if mine:
            plans.append(plan)
            src.update({sid: pack for sid in mine})
    missing = [s for s in slots if s not in src]
    assert not missing, f'这些编号不在给的任务包里：{missing}'
    tmp = Path(tempfile.mkdtemp(prefix='read-fix-'))
    for d in ('原件', '输出'):
        (tmp / d).mkdir()
    for sid in slots:
        shutil.copy(src[sid] / '输出' / f'{sid}.json', tmp / '原件' / f'{sid}.json')  # 原件以任务包里的为准
        shutil.copy(fixdir / '输出' / f'{sid}.json', tmp / '输出' / f'{sid}.json')
    (tmp / '派单表.json').write_text(json.dumps(combined_plan(plans), ensure_ascii=False), encoding='utf-8')
    (tmp / '修改单.json').write_text(json.dumps(fix, ensure_ascii=False), encoding='utf-8')
    shutil.copy(HERE / 'check_read.py', tmp)
    shutil.copy(HERE / 'check_fix.py', tmp)
    r = subprocess.run([sys.executable, '-I', 'check_fix.py'], cwd=tmp, capture_output=True, text=True)
    print(r.stdout.strip().split('=' * 60)[-1].strip())
    probe = "import json, sys; sys.path.insert(0, '.'); import check_fix as f; print(json.dumps([s for s in f.ORDER if f.check_slot(s)[0]]))"
    bad = set(json.loads(subprocess.run([sys.executable, '-I', '-c', probe], cwd=tmp, capture_output=True, text=True, check=True).stdout))
    copied = 0
    for sid in slots:
        if sid not in bad:
            shutil.copy(tmp / '输出' / f'{sid}.json', src[sid] / '输出' / f'{sid}.json')
            copied += 1
    shutil.rmtree(tmp)
    print(f'拷回 {copied}/{len(slots)} 份' + (f'；没通过：{" ".join(sorted(bad))}' if bad else ''))


if __name__ == '__main__':
    cmd, args = sys.argv[1], sys.argv[2:]
    if cmd == 'stats':
        stats = []
        for p in args:
            stats += pick(scan(Path(p)))[1]
        show_stats(stats)
    elif cmd == 'build':
        build(args)
    elif cmd == 'merge':
        merge(*args)
