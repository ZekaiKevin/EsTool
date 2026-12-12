"""把做完的易混词任务包合成一个导入文件（词库管理 → 导入）。
用法：python3 -I convert.py [--model=名字] <输出.json> <词库名> <任务包目录>...
任务包目录里要有 派单表.json、词表.tsv、输出/*.json；先用包里的 check_confuse.py 查过、0 错误再转。
"""
import json
import sys
from pathlib import Path

args = [a for a in sys.argv[1:] if not a.startswith('--model=')]
forced = next((a.split('=', 1)[1] for a in sys.argv[1:] if a.startswith('--model=')), '')
out, library, *packs = args
if not packs:
    sys.exit(__doc__)

items = {}
model = set()
for d in map(Path, packs):
    words = {line.split('\t')[0] for line in (d / '词表.tsv').read_text(encoding='utf-8').splitlines()[1:] if line}
    plan = json.loads((d / '派单表.json').read_text(encoding='utf-8'))
    slots = plan['slots'] if isinstance(plan, dict) else plan
    for s in slots:
        f = d / '输出' / f"{s['slot']}.json"
        if not f.exists():
            sys.exit(f'{d.name}：缺 {f.name}')
        o = json.loads(f.read_text(encoding='utf-8'))
        if o.get('model'):
            model.add(o['model'])
        for it in o['items']:
            wid = it['id']
            confuse = [c['id'] for c in it.get('confuse', []) if c['id'] in words and c['id'] != wid]
            avoid = [x for x in it.get('avoid', []) if x in words and x != wid and x not in confuse]
            if confuse or avoid:
                items[wid] = {'confuse': confuse, **({'avoid': avoid} if avoid else {})}

data = {'format': 'xiyu-confuse', 'version': 1, 'library': library, 'model': forced or '、'.join(sorted(model)), 'items': items}
Path(out).write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
print(f'{out}：{len(items)} 个词，{Path(out).stat().st_size // 1024} KB')
