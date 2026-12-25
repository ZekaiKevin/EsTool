"""测试用：把任务包解压到临时目录，给每个包的前 K 份写合格的假内容（第 1 份第 1 句用提示词里的示范句），
再模拟审校（第 1 份第 2 句标问题、第 2 份第 3 句标问题但写了答复），验证检查脚本、审校和转换流程。
用法：python3 test_fill.py <临时目录> [K]"""
import json
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
PACKS = HERE.parent / 'packs' / 'trans'
TMP = Path(sys.argv[1])
K = int(sys.argv[2]) if len(sys.argv) > 2 else 2
sys.path.insert(0, str(HERE))
from build import EXAMPLE  # noqa: E402

CN = '零一二三四五六七八九'
ES = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince',
      'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro']


def cn(n):
    return ''.join(CN[int(c)] for c in str(n))


def fake(d, level, slot_no, n, topic):
    if d == 'zh-es':
        src = f'小王第{cn(n)}次在{cn(slot_no)}号教室里认真准备明天的西班牙语考试' + ('，老师也一直在旁边耐心地帮助他' if level == 8 else '') + '。'
        ref = f'Es la vez número {ES[n]} que Wang prepara en el aula {ES[slot_no]} el examen de español de mañana.'
        pts = [{'k': f'la vez número {ES[n]}', 'hint': '“第几次”的说法'}, {'k': 'preparar el examen', 'hint': '“准备考试”的动词'}]
    else:
        src = f'La estudiante número {ES[n]} del grupo {ES[slot_no]} repasa con calma todas las lecciones antes del examen final' + (' que tendrá lugar dentro de dos semanas en la facultad' if level == 8 else '') + '.'
        ref = f'{cn(slot_no)}组的第{cn(n)}个学生在期末考试前从容地复习所有课程。'
        pts = [{'k': 'repasar：复习', 'hint': '注意 repasar 的意思'}, {'k': 'con calma：从容地', 'hint': 'con calma 修饰动词'}]
    return {'n': n, 'src': src, 'ref': ref, 'alt': '', 'points': pts, 'topic': topic}


if TMP.exists():
    shutil.rmtree(TMP)
TMP.mkdir(parents=True)
for z in sorted(PACKS.glob('*.zip')):
    with zipfile.ZipFile(z) as zf:
        zf.extractall(TMP)
for root in sorted(p for p in TMP.iterdir() if p.is_dir()):
    plan = json.loads((root / '派单表.json').read_text(encoding='utf-8'))
    d, level = plan['dir'], plan['level']
    for k, slot in enumerate(plan['slots'][:K]):
        ss = [fake(d, level, k + 1, i + 1, slot['topic']) for i in range(len(slot['items']))]
        if k == 0:
            ss[0] = {**EXAMPLE[(d, level)], 'topic': slot['topic']}
        (root / '输出' / f'{slot["slot"]}.json').write_text(json.dumps({'slot': slot['slot'], 'model': 'test-model', 'sentences': ss}, ensure_ascii=False, indent=1), encoding='utf-8')
    r = subprocess.run([sys.executable, 'check_trans.py'], cwd=root, capture_output=True, text=True)
    print(root.name, '| exit', r.returncode, '|', [l for l in r.stdout.splitlines() if l.startswith('进度') or l.startswith('错误 ')])
    for l in [l for l in r.stdout.splitlines() if '错误：' in l or '提醒：' in l][:6]:
        print('   ', l)
    subprocess.run([sys.executable, 'check_trans.py', '--blind'], cwd=root, capture_output=True, text=True)
    sys.modules.pop('check_trans', None)
    sys.path.insert(0, str(root))
    import check_trans as c
    for k, slot in enumerate(plan['slots'][:K]):
        data, _ = c.load(slot['slot'])
        items = [{'n': i + 1, 'ok': True, 'note': ''} for i in range(len(data['sentences']))]
        if k == 0:
            items[1] = {'n': 2, 'ok': False, 'note': '测试：参考译文有错'}
        if k == 1:
            items[2] = {'n': 3, 'ok': False, 'note': '测试：审校意见不成立'}
            (root / '复核' / '答复' / f'{slot["slot"]}.json').write_text(json.dumps({'3': '测试答复：原句没问题'}, ensure_ascii=False), encoding='utf-8')
        (root / '复核' / '审校' / f'{slot["slot"]}.json').write_text(json.dumps({'slot': slot['slot'], 'hash': c.fingerprint(data), 'model': 'review-model', 'items': items}, ensure_ascii=False), encoding='utf-8')
    sys.path.pop(0)
    r = subprocess.run([sys.executable, 'check_trans.py', '--compare'], cwd=root, capture_output=True, text=True)
    print('   compare:', r.stdout.strip().splitlines()[0])
