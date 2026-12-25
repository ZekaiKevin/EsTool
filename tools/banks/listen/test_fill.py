"""测试用：给每个包的前几份写合格的假内容（只验证检查脚本和转换流程）"""
import json
import shutil
import sys
from pathlib import Path

PACKS = Path(__file__).resolve().parent.parent / 'packs' / 'listen'
TMP = Path(sys.argv[1])
K = int(sys.argv[2]) if len(sys.argv) > 2 else 2
SENT = [
    'Bueno, pues mañana voy al mercado con mi hermana.', 'La tienda abre a las diez y cierra a las ocho.',
    'Prefiero ir en autobús porque es más barato.', 'Mira, el sábado tenemos una comida en casa de mis padres.',
    'Claro, podemos quedar delante del cine a las siete.', 'La verdad es que el examen fue bastante difícil.',
    'Al final compramos unas flores para la abuela.', 'El museo está cerrado los lunes por la mañana.',
    'Mi compañera dice que el restaurante nuevo está muy bien.', 'Hace mucho calor y quiero ir a la piscina.',
    'Este fin de semana no puedo salir porque trabajo.', 'Las entradas cuestan quince euros cada una.',
]
ORD = ['primera', 'segunda', 'tercera', 'cuarta', 'quinta', 'sexta', 'séptima']


def text_of(n_words, start):
    out, k = [], start
    while sum(len(s.split()) for s in out) < n_words:
        out.append(SENT[k % len(SENT)])
        k += 1
    return out


def fill(slot, spec):
    segs = []
    lo, hi = spec['words']
    per = (lo + hi) // 2 if spec['play'] == 'each' else (lo + hi) // 2 // spec['segments']
    for i, g in enumerate(slot['segments']):
        sents = text_of(per, i * 3)
        sp = g['speakers']
        turns = [{'s': sp[k % len(sp)]['name'], 'text': s, 'zh': '测试翻译。'} for k, s in enumerate(sents)]
        segs.append({'speakers': sp, 'turns': turns})
    qs = []
    for i, key in enumerate(slot['answers']):
        si = i if spec['play'] == 'each' or spec['segments'] == spec['questions'] else (0 if spec['segments'] == 1 else min(i // 3, spec['segments'] - 1))
        ev = segs[si]['turns'][0]['text']
        q = {'seg': si + 1, 'answer': key, 'evidence': ev, 'why': '测试解析。'}
        if spec['kind'] == 'mc':
            q.update(stem=f'¿Qué pasa en la {ORD[i]} parte?', options=['Una mesa grande.', 'Un libro nuevo.', 'Una casa bonita.'])
        elif spec['kind'] == 'speaker':
            q['stem'] = f'Ha ido al mercado la {ORD[i]} vez.'
        qs.append(q)
    out = {'slot': slot['slot'], 'model': 'test-model', 'segments': segs, 'questions': qs}
    if spec['kind'] == 'bank':
        out['statements'] = [f'Frase de prueba {w}.' for w in ['alfa', 'beta', 'gamma', 'delta', 'épsilon', 'zeta', 'eta', 'theta', 'iota', 'kappa'][:spec['bank']]]
    return out


if TMP.exists():
    shutil.rmtree(TMP)
for d in sorted(p for p in PACKS.iterdir() if p.is_dir()):
    dst = TMP / d.name
    shutil.copytree(d, dst)
    plan = json.loads((d / '派单表.json').read_text(encoding='utf-8'))
    seen = {}
    for s in plan['slots']:
        seen[s['task']] = seen.get(s['task'], 0) + 1
        if seen[s['task']] > K:
            continue
        (dst / '输出' / f'{s["slot"]}.json').write_text(json.dumps(fill(s, plan['tasks'][s['task']]), ensure_ascii=False, indent=1), encoding='utf-8')
print('ok')
