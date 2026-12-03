"""测试用：把任务包解压到临时目录，给每个包的前 K 份写合格的假内容（只验证检查脚本、复核和转换流程）
用法：python3 test_fill.py <临时目录> [K]"""
import json
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

PACKS = Path(__file__).resolve().parent.parent / 'packs' / 'read'
TMP = Path(sys.argv[1])
K = int(sys.argv[2]) if len(sys.argv) > 2 else 2
KEYS = 'abcd'
LETTERS = 'ABCDEFGHIJ'
NUM = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince',
       'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte']


def sent(tag, k):
    return f'La familia {tag} visita la plaza {NUM[k % 21]} cada mañana con sus amigos del barrio.'


def body(tag, n_words, per_para=4):
    out, k = [], 0
    while sum(len(s.split()) for s in out) < n_words:
        out.append(sent(tag, k))
        k += 1
    paras = [' '.join(out[i:i + per_para]) for i in range(0, len(out), per_para)]
    return '\n\n'.join(paras), out


def options(n, i, tag):
    return [f'Respuesta {NUM[j + 1]} de la pregunta {NUM[i + 1]} en {tag}.' for j in range(n)]


def fill(slot, spec):
    sid, kind = slot['slot'], spec['kind']
    tag = sid.replace('-', ' ').split()[-1]
    mid = sum(spec['words']) // 2
    d = {'slot': sid, 'model': 'test-model'}
    if kind == 'passage':
        texts = []
        for t in range(spec['texts']):
            b, ss = body(f'{tag}{t}', mid)
            texts.append((b, ss))
        d['texts'] = [{'title': f'Texto {NUM[t + 1]}', 'look': (slot.get('texts') or [{}] * 9)[t].get('look', 'plain'), 'text': b} for t, (b, _) in enumerate(texts)]
        qs = []
        refs = spec.get('refs') or 0
        if refs:
            # 每段第 2 句换成带 lo 的句子
            b, ss = texts[0]
            marks = []
            ss = list(ss)
            for m in range(refs):
                j = m * 4 + 1
                ss[j] = f'El vecino {NUM[m + 1]} lo compró ayer en el mercado central.'
                marks.append({'n': m + 1, 'word': 'lo', 'context': ss[j]})
            b = '\n\n'.join(' '.join(ss[i:i + 4]) for i in range(0, len(ss), 4))
            d['texts'][0]['text'] = b
            texts[0] = (b, ss)
            d['marks'] = marks
        for i in range(spec['questions']):
            t = i if spec.get('perText') else 0
            ev = texts[t][1][(i * 2) % len(texts[t][1])] if i >= refs else f'El vecino {NUM[i + 1]} lo compró ayer'
            q = {'type': (slot.get('qtypes') or ['detalle'] * 20)[i], 'stem': f'¿Qué dice el texto sobre la pregunta {NUM[i + 1]}?',
                 'options': options(spec['options'], i, tag), 'answer': slot['answers'][i], 'evidence': ev, 'why': '测试解析。'}
            if i < refs:
                q['mark'] = i + 1
            if spec.get('perText'):
                q['text'] = i + 1
            qs.append(q)
        d['questions'] = qs
    elif kind == 'match':
        texts = [body(f'{tag}{LETTERS[t]}', mid) for t in range(spec['texts'])]
        d['texts'] = [{'title': f'Lugar {LETTERS[t]}', 'look': 'ad', 'text': b} for t, (b, _) in enumerate(texts)]
        lo, hi = spec['statementWords']
        n = (lo + hi) // 2
        sts = []
        for i, a in enumerate(slot['answers']):
            words = (f'Esta persona número {NUM[i + 1]} busca algo especial para el fin de semana con amigos ' * 5).split()[:n]
            sts.append({'text': ' '.join(words) + '.', 'answer': a, 'evidence': texts[LETTERS.index(a)][1][i % 3], 'why': '测试解析。'})
        d['statements'] = sts
    elif kind == 'gapped':
        b, ss = body(tag, mid)
        nq = spec['questions']
        picks = [2 + 3 * i for i in range(nq)]
        for k, j in enumerate(picks):
            ss[j] = f'Por eso, la familia {tag} cambió de plan en la parte {NUM[k + 1]}.'
        d['title'] = f'Historia {tag}'
        d['text'] = '\n\n'.join(' '.join(ss[i:i + 4]) for i in range(0, len(ss), 4))
        d['removed'] = [ss[j] for j in picks]
        d['distractors'] = [f'Sin embargo, nadie de la familia {tag} quiso salir en el caso {NUM[k + 1]}.' for k in range(spec['fragments'] - nq)]
        d['why'] = ['测试解析。'] * nq
    else:
        b, ss = body(tag, mid)
        for i in range(spec['questions']):
            ss[i * 2] = ss[i * 2].replace('visita', f'({i + 1})___ visita', 1)
        d['title'] = ''
        d['text'] = ' '.join(ss)
        d['gaps'] = [{'options': [f'opción{j}{i}' for j in range(3)], 'answer': slot['answers'][i], 'why': '测试解析。'} for i in range(spec['questions'])]
    return d


if TMP.exists():
    shutil.rmtree(TMP)
TMP.mkdir(parents=True)
for z in sorted(PACKS.glob('*.zip')):
    with zipfile.ZipFile(z) as zf:
        zf.extractall(TMP)
for root in sorted(p for p in TMP.iterdir() if p.is_dir()):
    plan = json.loads((root / '派单表.json').read_text(encoding='utf-8'))
    done = {}
    for slot in plan['slots']:
        t = slot['task']
        if done.get(t, 0) >= K:
            continue
        done[t] = done.get(t, 0) + 1
        (root / '输出' / f'{slot["slot"]}.json').write_text(json.dumps(fill(slot, plan['tasks'][t]), ensure_ascii=False, indent=1), encoding='utf-8')
    r = subprocess.run([sys.executable, 'check_read.py'], cwd=root, capture_output=True, text=True)
    errs = [l for l in r.stdout.splitlines() if '错误：' in l]
    print(root.name, '| exit', r.returncode, '|', [l for l in r.stdout.splitlines() if l.startswith('进度') or l.startswith('错误 ')])
    for l in errs[:8]:
        print('   ', l)
    # 盲答：照标准答案答，第一份第 1 题故意答错，测 alt
    subprocess.run([sys.executable, 'check_read.py', '--blind'], cwd=root, capture_output=True, text=True)
    sys.path.insert(0, str(root))
    sys.modules.pop('check_read', None)
    import check_read as c
    for k, sid in enumerate(sorted(p.stem for p in (root / '输出').glob('*.json'))):
        data, _ = c.load(sid)
        if c.check_one(sid, data)[0]:
            continue
        keys = c.keys_of(sid, data)
        ans = [{'q': i + 1, 'answer': a, 'also': [], 'note': ''} for i, a in enumerate(keys)]
        if k == 0:
            spec = c.TASKS[c.SLOTS[sid]['task']]
            pool = KEYS[:spec['options']] if spec['kind'] in ('passage', 'cloze') else LETTERS[:spec['texts'] if spec['kind'] == 'match' else spec['fragments']]
            ans[0] = {'q': 1, 'answer': next(x for x in pool if x != keys[0]), 'also': [], 'note': '测试分歧'}
        (root / '复核' / '作答' / f'{sid}.json').write_text(json.dumps({'slot': sid, 'hash': c.fingerprint(data), 'model': 'review-model', 'answers': ans}, ensure_ascii=False), encoding='utf-8')
    sys.path.pop(0)
    r = subprocess.run([sys.executable, 'check_read.py', '--compare'], cwd=root, capture_output=True, text=True)
    print('   compare:', r.stdout.strip().splitlines()[0])
