// 能导入的文件长什么样：资料库页“文件格式”显示，也能整段复制给整理文件的 AI。
// 每个示例都在 tests/import.test.ts 里真的导入一遍，格式变了这里要跟着改。
import { SKILLS } from '../ai/skills';
import type { ImportKind } from './index';

export interface FileFormat {
  id: string;
  label: string;
  kind: ImportKind;
  /** 反引号里的是字段名 */
  notes: string[];
  sample: string;
}

const POS = 'm、f、m.pl、f.pl、s、adj、adv、tr、intr、prnl、v.cop、v.imp、pron、prep、conj、interj、num、art、pp、np（专有名词）、perif（动词短语）、loc、loc.adv、loc.prep、loc.conj';

export const FILE_FORMATS: FileFormat[] = [
  {
    id: 'library',
    label: '词库',
    kind: 'library',
    notes: [
      '`id` 不能重复，学习记录跟着它走；改顺序、插词不影响',
      '`cn` 每个意思一条；`fem` 阴性；`alt` 其他也算对的写法；`show` 课本上的写法；`region` 填 Esp 或 Amer',
      `\`pos\` 词性：${POS}`,
      '`verb` 指向 `verbs` 里的动词。命令式 5 个形式（tú、usted、nosotros、vosotros、ustedes），其余 6 个；不存在的写 null',
      '没写的将来时、副动词、过去分词、复合时态按规则推出；不规则的和 `forms` 并列写 `gerund`、`participle`',
      '例句可以写在词的 `ex` 里，写法同“例句”',
      '以前的 .js、.txt 词库也能导入',
    ],
    sample: `{
  "format": "xiyu-library",
  "version": 2,
  "name": "现代西班牙语 第三册",
  "lessons": [
    { "n": 1, "words": [
      { "id": "1-jefe", "es": "jefe", "fem": "jefa", "cn": ["头儿", "长"], "pos": ["m", "f"] },
      { "id": "1-parar", "es": "parar", "cn": ["拦住", "停下"], "pos": ["tr", "intr"], "verb": "parar" },
      { "id": "1-alegrar", "es": "alegrar", "show": "alegrar(se)", "alt": ["alegrarse"], "cn": ["使高兴"], "pos": ["tr", "prnl"] }
    ] }
  ],
  "verbs": {
    "parar": { "cn": "拦住；停下", "forms": {
      "present": ["paro", "paras", "para", "paramos", "paráis", "paran"],
      "preterite": ["paré", "paraste", "paró", "paramos", "parasteis", "pararon"],
      "imperfect": ["paraba", "parabas", "paraba", "parábamos", "parabais", "paraban"],
      "future": ["pararé", "pararás", "parará", "pararemos", "pararéis", "pararán"],
      "subjPresent": ["pare", "pares", "pare", "paremos", "paréis", "paren"],
      "imperative": ["para", "pare", "paremos", "parad", "paren"]
    } }
  }
}`,
  },
  {
    id: 'examples',
    label: '例句',
    kind: 'examples',
    notes: ['`library` 写词库的名字；`items` 的键是词的 `id`', '`w` 是这个词在句子里的写法，用来高亮；`sense` 是第几个意思，从 0 数起'],
    sample: `{
  "format": "xiyu-examples",
  "version": 1,
  "library": "现代西班牙语 第三册",
  "items": {
    "1-parar": [
      { "es": "El autobús no para aquí.", "cn": "公交车不在这儿停。", "w": "para", "sense": 1 }
    ]
  }
}`,
  },
  {
    id: 'confuse',
    label: '易混词',
    kind: 'confuse',
    notes: ['键和值都是词的 `id`', '`confuse` 容易混的词，选择题优先当错误选项；`avoid` 意思太近、不能当错误选项的词'],
    sample: `{
  "format": "xiyu-confuse",
  "version": 1,
  "library": "现代西班牙语 第三册",
  "items": {
    "1-parar": { "confuse": ["1-alegrar"], "avoid": ["1-jefe"] }
  }
}`,
  },
  {
    id: 'fgram',
    label: '语法试卷',
    kind: 'bank',
    notes: [
      '一套一条，`set` 是套号，真题写年份；同一套再导入会更新题目',
      '`prep` 介词，`mix` 综合；只考其中一部分的，另一部分写 []',
      '每题一个空，用 ___ 表示；`options` 3–4 个，必须包含 `answer`',
      '不填冠词或介词的选项写 /',
      `\`skill\` 考点：${SKILLS.map((s) => `${s.id}（${s.name}）`).join('、')}`,
    ],
    sample: `{
  "format": "xiyu-bank",
  "version": 1,
  "kind": "fgram",
  "entries": [
    {
      "set": 2024,
      "course": "专四真题",
      "content": {
        "prep": [
          { "skill": "regimen", "text": "Dedicó toda su vida ___ la investigación.", "gaps": [{ "answer": "a", "options": ["a", "en", "para", "por"] }], "expl": "dedicar algo a algo：把……用于。" }
        ],
        "mix": [
          { "skill": "subj-noun", "text": "Le pedí que me ___ el libro antes del viernes.", "gaps": [{ "answer": "devolviera", "options": ["devolverá", "devolvía", "devolviera", "devuelve"] }], "expl": "pedir que 后用虚拟式；主句是过去时，从句用过去未完成时。" }
        ]
      }
    }
  ]
}`,
  },
  {
    id: 'final',
    label: '听力试卷',
    kind: 'bank',
    notes: [
      '一套一条：`mc` 听力理解，`ty` 听译，`dc` 听写；录音第一次做时合成',
      '`mc.segments` 录音稿，每段 1–2 个说话人；`variety` 口音：es-ES、es-MX、es-AR、es-CO',
      '`mc.qs` 里 `seg` 是第几段，`answer` 是第几个选项，都从 0 数起',
      '`dc.text` 全文，段落之间空一行；`dc.chunks` 按念的顺序分段，`punct` 是念出来的标点',
    ],
    sample: `{
  "format": "xiyu-bank",
  "version": 1,
  "kind": "final",
  "entries": [
    {
      "set": 1,
      "course": "Español III",
      "content": {
        "mc": {
          "segments": [
            { "id": "s1", "variety": "es-ES", "speakers": [{ "name": "Ana", "gender": "f" }, { "name": "Luis", "gender": "m" }], "turns": [
              { "s": "Ana", "text": "¿Has comprado ya las entradas?", "zh": "你票买了吗？" },
              { "s": "Luis", "text": "Todavía no, las compro esta tarde.", "zh": "还没，今天下午买。" }
            ] }
          ],
          "qs": [
            { "seg": 0, "stem": "¿Cuándo va a comprar Luis las entradas?", "choices": ["Ayer", "Esta tarde", "Mañana"], "answer": 1, "why": "他说 las compro esta tarde。" }
          ]
        },
        "ty": [
          { "n": 63, "zh": "我希望你明天能来。", "ref": "Espero que puedas venir mañana.", "point": "esperar que + 虚拟式", "rule": "从句没用虚拟式扣 1 分" }
        ],
        "dc": {
          "title": "El otoño",
          "text": "En otoño, las hojas caen.",
          "zh": "秋天，叶子落下来。",
          "rule": "拼写错一处扣 0.5 分",
          "chunks": [{ "words": "En otoño", "punct": "coma" }, { "words": "las hojas caen", "punct": "punto final" }]
        }
      }
    }
  ]
}`,
  },
  {
    id: 'course',
    label: '课内翻译',
    kind: 'bank',
    notes: [
      '`zh` 照课本抄；`no` 是这一课课后翻译的第几句',
      '`ref` 译文出处：book 课本，teacher 老师给的，ai 课本没有、由 AI 翻译。批改时 book、teacher 的译文当标准答案',
      '`alt` 其他也对的译法，`note` 这句的考点，都可以不写',
    ],
    sample: `{
  "format": "xiyu-bank",
  "version": 1,
  "kind": "course",
  "book": "现代西班牙语 第三册",
  "entries": [
    {
      "lesson": 6,
      "no": 5,
      "zh": "要是你早点告诉我，我就去车站接你了。",
      "es": "Si me lo hubieras dicho antes, habría ido a la estación a buscarte.",
      "alt": ["Si me lo hubieras dicho antes, habría ido a recogerte a la estación."],
      "ref": "book",
      "note": "与过去事实相反的条件句"
    }
  ]
}`,
  },
  {
    id: 'trans',
    label: '翻译句子',
    kind: 'bank',
    notes: ['`dir` 方向：zh-es 中译西，es-zh 西译中；`level` 填 4 或 8', '`points` 1–5 个要点：`k` 要点，`hint` 提示（不写出答案）', '原句相同的跳过'],
    sample: `{
  "sentences": [
    {
      "dir": "zh-es",
      "level": 4,
      "src": "我不觉得图书馆今天晚上还有空座位。",
      "ref": "No creo que queden asientos libres en la biblioteca esta noche.",
      "alt": "Dudo que haya sitios libres en la biblioteca esta noche.",
      "topic": "虚拟式",
      "points": [{ "k": "no creer que + 虚拟式", "hint": "否定看法时，从句用哪种语式？" }]
    }
  ]
}`,
  },
  {
    id: 'corpus',
    label: '文章',
    kind: 'corpus',
    notes: ['`text` 正文，段落之间空一行，不少于 150 词', '`license` 写清授权；网址相同的文章跳过'],
    sample: `{
  "articles": [
    {
      "title": "Leer con atención",
      "author": "Ana Pérez",
      "source": "The Conversation",
      "url": "https://theconversation.com/es/ejemplo",
      "date": "2026-05-01",
      "license": "CC BY-ND 4.0",
      "text": "Primer párrafo…\\n\\nSegundo párrafo…"
    }
  ]
}`,
  },
  {
    id: 'dict',
    label: '词典',
    kind: 'dict',
    notes: ['`p` 词性，`g` 阴阳性，`s` 每个意思一条：`z` 释义，`t` 标签', '变形表是另一个文件：`{ "venga": ["venir"], "fuera": ["ser", "ir"] }`', '.gz 压缩的也能导入；再次导入会替换原来的'],
    sample: `{
  "meta": { "source": "Wiktionary", "license": "CC BY-SA 4.0", "built": "2026-10-28" },
  "d": {
    "primo": [
      { "p": "名", "g": "m", "s": [{ "z": "堂兄弟；表兄弟" }] },
      { "p": "形", "s": [{ "z": "首要的" }] }
    ],
    "venir": [{ "p": "动", "s": [{ "z": "来", "t": ["不及物"] }] }]
  }
}`,
  },
];

/** 整段复制：给 AI 看的格式说明 */
export const formatText = (f: FileFormat) =>
  [`把内容整理成下面这种 JSON 文件（UTF-8，扩展名 .json），用来导入西语助手的“${f.label}”。`, '', ...f.notes.map((n) => `- ${n}`), '', '示例：', '```json', f.sample, '```'].join('\n');
