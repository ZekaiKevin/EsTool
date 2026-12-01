// 阅读理解：卷面规格与数据结构。
// DELE A2 / B1 来自塞万提斯学院官方考纲（2026-10 核实）。
// 专四 / 专八 用户还没确认，按 Gemini 调研报告做成默认值（verified: false，界面上标“默认”）。

export type ReadPaper = 'A2' | 'B1' | 'EEE4' | 'EEE8';
export type ReadMode = 'exam' | 'practice';
/** passage：一篇或几篇文章 + 选择题（含专四指代题）；match：句子配短文；gapped：段落还原；cloze：完形三选一 */
export type ReadKind = 'passage' | 'match' | 'gapped' | 'cloze';
/** 题型（复盘按题型统计） */
export type QType = 'detalle' | 'inferencia' | 'idea' | 'vocabulario' | 'referencia' | 'interpretacion' | 'cohesion' | 'gramatica';
export const QTYPE_LABEL: Record<QType, string> = { detalle: '细节', inferencia: '推断', idea: '主旨', vocabulario: '词义', referencia: '指代', interpretacion: '释义', cohesion: '衔接', gramatica: '语法' };
export type Band = 'A2' | 'B1' | 'B2' | 'C1';
/** 文章从哪来：corpus = 优先用导入的真实文章，没有合适的再让 AI 写 */
export type Source = 'ai' | 'corpus';

export interface ReadTaskSpec {
  /** 全局唯一（写进成绩记录，发布后不要改） */
  id: string;
  no: string;
  paper: ReadPaper;
  name: string;
  form: string;
  kind: ReadKind;
  /** 几篇文章 */
  texts: number;
  /** 每篇词数 */
  words: [number, number];
  questions: number;
  options: 3 | 4;
  /** 专四：斜体词指代题数（算在 questions 里，排在前面） */
  refs?: number;
  /** 每篇短文各一题（A2 T2） */
  perText?: boolean;
  /** match：一篇短文能不能配多个句子（3 篇配 6 句 = 能；9 篇配 6 句 = 不能，多 3 篇干扰） */
  reuse?: boolean;
  /** match：句子长度提示 */
  statementWords?: [number, number];
  /** gapped：片段总数（多出来的是干扰） */
  fragments?: number;
  /** 题目的固定题型顺序（专四理解题、专八五题） */
  qtypes?: QType[];
  /** 计分：每题分值（专四指代 0.5、理解 1）；没有就按题数 */
  points?: { ref?: number; other: number };
  /** 难度（给出题模型和挑文章用） */
  band: Band;
  source: Source;
  /** 文本类型（西语，照抄考纲） */
  textType: string;
  /** 卷面指令（西语） */
  instruction: string;
  /** 出题要点（中文） */
  guide: string;
  /** AI 写文章时的话题池 */
  topics: string[];
}

export interface PaperSpec {
  id: ReadPaper;
  name: string;
  es: string;
  /** 官方时长（分钟）；专四 / 专八没核实，不设 */
  minutes: number | null;
  unit: '题' | '分';
  verified: boolean;
  tasks: ReadTaskSpec[];
}

const DAILY = ['la vida en la ciudad', 'un viaje de fin de semana', 'el trabajo y los compañeros', 'los estudios', 'una mudanza', 'la comida y los restaurantes', 'el deporte', 'una fiesta familiar', 'las compras', 'el tiempo libre', 'los vecinos', 'las vacaciones', 'un curso nuevo', 'la salud'];
const PUBLIC = ['una biblioteca municipal', 'un museo', 'el transporte público', 'un festival', 'una academia de idiomas', 'un gimnasio', 'una tienda de segunda mano', 'un mercado', 'un concurso de fotografía', 'el voluntariado', 'un parque natural', 'una oferta de empleo', 'un curso de cocina', 'el alquiler de bicicletas'];
const ESSAY = ['la tecnología y la privacidad', 'el turismo masivo', 'la soledad en las ciudades', 'el cambio climático y la agricultura', 'la lectura en la era digital', 'el trabajo a distancia', 'la memoria histórica', 'la inteligencia artificial en la educación', 'el consumo responsable', 'la despoblación rural', 'la ciencia y la desinformación', 'el valor de las lenguas minoritarias', 'el ocio y las redes sociales', 'la vivienda de los jóvenes'];

const t = (x: Omit<ReadTaskSpec, 'topics'> & { topics?: string[] }): ReadTaskSpec => ({ topics: DAILY, ...x });

export const PAPERS: Record<ReadPaper, PaperSpec> = {
  A2: {
    id: 'A2',
    name: 'DELE A2',
    es: 'DELE A2 · Comprensión de lectura',
    minutes: 60,
    unit: '题',
    verified: true,
    tasks: [
      t({ id: 'RA2-T1', no: 'T1', paper: 'A2', name: '书信邮件', form: '单选 · 5 题', kind: 'passage', texts: 1, words: [250, 300], questions: 5, options: 3, band: 'A2', source: 'ai', textType: 'carta personal o correo electrónico', instruction: 'Lea el texto y responda a las preguntas. Seleccione la opción correcta (a, b o c).', guide: '一封私人信件或邮件：讲近况、计划、邀请或请求。5 题按文章顺序，问具体信息和写信目的。' }),
      t({ id: 'RA2-T2', no: 'T2', paper: 'A2', name: '短文', form: '单选 · 8 题', kind: 'passage', texts: 8, perText: true, words: [50, 80], questions: 8, options: 3, band: 'A2', source: 'ai', textType: 'material informativo o promocional breve: anuncios, folletos, carteles, avisos, convocatorias, blogs o foros', instruction: 'Lea los textos y responda a las preguntas. Seleccione la opción correcta (a, b o c).', guide: '8 则互不相关的短文（广告、告示、海报、通知、论坛帖子……），每则一题，问一个具体信息（时间、地点、条件、价格、对象）。', topics: PUBLIC }),
      t({ id: 'RA2-T3', no: 'T3', paper: 'A2', name: '短文配对', form: '匹配 · 6 题', kind: 'match', texts: 3, reuse: true, words: [100, 120], questions: 6, options: 3, statementWords: [8, 15], band: 'A2', source: 'ai', textType: 'material informativo o promocional: artículos breves, anuncios, blogs, foros, avisos, recetas, programaciones u ofertas de trabajo', instruction: 'Lea los tres textos y relacione cada enunciado con el texto correspondiente (A, B o C).', guide: '同一类型的 3 篇短文（例如 3 个夏令营、3 家餐厅、3 份招聘），6 个句子各说一个特点，每句只对应其中一篇；每篇至少对应一句。', topics: PUBLIC }),
      t({ id: 'RA2-T4', no: 'T4', paper: 'A2', name: '叙事', form: '单选 · 6 题', kind: 'passage', texts: 1, words: [375, 425], questions: 6, options: 3, band: 'B1', source: 'corpus', textType: 'texto narrativo: reseña biográfica, diario, entrada de blog, cuento, noticia o guía de viaje', instruction: 'Lea el texto y responda a las preguntas. Seleccione la opción correcta (a, b o c).', guide: '一篇叙事性文章（人物简介、日记、博客、新闻……）。6 题按文章顺序。' }),
    ],
  },
  B1: {
    id: 'B1',
    name: 'DELE B1',
    es: 'DELE B1 · Comprensión de lectura',
    minutes: 70,
    unit: '题',
    verified: true,
    tasks: [
      t({ id: 'RB1-T1', no: 'T1', paper: 'B1', name: '短文配需求', form: '匹配 · 6 题', kind: 'match', texts: 9, reuse: false, words: [40, 60], questions: 6, options: 3, statementWords: [20, 30], band: 'B1', source: 'ai', textType: 'anuncios, carteles, mensajes personales y avisos', instruction: 'Lea los textos y relacione cada enunciado con el texto correspondiente. Hay nueve textos; seleccione solo seis.', guide: '6 个人各描述一个需求（20–30 词，第一人称），9 则短文（广告、告示、留言、通知）里 6 则各满足一个人，另外 3 则是干扰：话题沾边但条件不符。', topics: PUBLIC }),
      t({ id: 'RB1-T2', no: 'T2', paper: 'B1', name: '说明文', form: '单选 · 6 题', kind: 'passage', texts: 1, words: [400, 450], questions: 6, options: 3, band: 'B1', source: 'corpus', textType: 'texto informativo (ámbito público o educativo)', instruction: 'Lea el texto y responda a las preguntas. Seleccione la opción correcta (a, b o c).', guide: '一篇说明性文章。6 题按文章顺序，细节、推断、作者意图都要有。', topics: ESSAY }),
      t({ id: 'RB1-T3', no: 'T3', paper: 'B1', name: '短文配对', form: '匹配 · 6 题', kind: 'match', texts: 3, reuse: true, words: [100, 120], questions: 6, options: 3, statementWords: [8, 18], band: 'B1', source: 'ai', textType: 'textos descriptivos, narrativos o informativos: anécdotas, guías de viaje, noticias, biografías u ofertas de trabajo', instruction: 'Lea los tres textos y relacione cada pregunta con el texto correspondiente (A, B o C).', guide: '3 篇同一主题的短文（例如 3 个人讲同一种经历、3 个旅游目的地），6 个句子或问题各只对应一篇；每篇至少对应一句。' }),
      t({ id: 'RB1-T4', no: 'T4', paper: 'B1', name: '段落还原', form: '段落还原 · 6 空', kind: 'gapped', texts: 1, words: [400, 450], questions: 6, options: 3, fragments: 8, band: 'B1', source: 'corpus', textType: 'catálogos, instrucciones, recetas sencillas, consejos o narraciones', instruction: 'Lea el texto y elija el fragmento que falta en cada hueco. Hay ocho fragmentos; seleccione solo seis.', guide: '从完整文章里挖掉 6 句，另写 2 个干扰片段。', topics: ESSAY }),
      t({ id: 'RB1-T5', no: 'T5', paper: 'B1', name: '书信完形', form: '完形 · 6 空', kind: 'cloze', texts: 1, words: [150, 200], questions: 6, options: 3, band: 'B1', source: 'ai', textType: 'carta al director, carta formal básica o correo personal', instruction: 'Lea el texto y rellene los huecos con la opción correcta (a, b o c).', guide: '一封信，6 个空考语法和固定搭配（介词、连接词、时态语式、代词、冠词），每空三选一。' }),
    ],
  },
  EEE4: {
    id: 'EEE4',
    name: '专四',
    es: 'EEE-4 · Comprensión de lectura',
    minutes: null,
    unit: '分',
    verified: false,
    tasks: ['一', '二'].map((n, i) =>
      t({
        id: `R4-T${i + 1}`,
        no: `T${i + 1}`,
        paper: 'EEE4',
        name: `篇${n}`,
        form: '单选 · 15 题',
        kind: 'passage',
        texts: 1,
        words: [650, 750],
        questions: 15,
        options: 4,
        refs: 10,
        qtypes: ['interpretacion', 'interpretacion', 'detalle', 'inferencia', 'idea'],
        points: { ref: 0.5, other: 1 },
        band: 'B2',
        source: 'corpus',
        textType: i === 0 ? 'texto narrativo o retrato de una persona (crónica, columna, relato)' : 'texto expositivo sobre historia, cultura o sociedad',
        instruction: '¿A qué se refieren o modifican las palabras en cursiva? Si es un verbo, ¿cuál es el sujeto? Después, marque las opciones correctas de acuerdo con el texto.',
        guide: '前 10 题是斜体词指代题：在文中选 10 个代词、物主词、关系词、指示词或省略主语的变位动词，问它指代什么（动词问主语）。后 5 题是理解题，题型依次为：难句释义、难句释义、细节、推断、主旨（最佳标题或写作目的）。',
        topics: ESSAY,
      }),
    ),
  },
  EEE8: {
    id: 'EEE8',
    name: '专八',
    es: 'EEE-8 · Comprensión de lectura',
    minutes: null,
    unit: '题',
    verified: false,
    tasks: [
      ...['一', '二'].map((n, i) =>
        t({
          id: `R8-T${i + 1}`,
          no: `T${i + 1}`,
          paper: 'EEE8',
          name: `篇${n}`,
          form: '单选 · 5 题',
          kind: 'passage',
          texts: 1,
          words: [700, 750],
          questions: 5,
          options: 4,
          qtypes: ['referencia', 'interpretacion', 'detalle', 'inferencia', 'idea'],
          band: 'C1',
          source: 'corpus',
          textType: 'artículo de opinión o ensayo de prensa (sociedad, ciencia, cultura, economía)',
          instruction: 'Lea el texto y marque la opción correcta.',
          guide: '一篇外刊评论或随笔。5 题依次考：指代（长难句里的代词或抽象名词指什么）、释义（隐喻、习语或复杂句的言外之意）、细节（可以出 NO 反向题）、推断（作者态度或逻辑推论）、主旨。',
          topics: ESSAY,
        }),
      ),
      t({ id: 'R8-T3', no: 'T3', paper: 'EEE8', name: '段落还原', form: '段落还原 · 5 空', kind: 'gapped', texts: 1, words: [650, 750], questions: 5, options: 4, fragments: 8, band: 'C1', source: 'corpus', textType: 'artículo de opinión o ensayo de prensa', instruction: 'Elija el fragmento que corresponde a cada hueco. Sobran tres fragmentos.', guide: '从完整文章里挖掉 5 句，另写 3 个干扰片段。', topics: ESSAY }),
    ],
  },
};

export const ALL_TASKS = Object.values(PAPERS).flatMap((p) => p.tasks);
export const taskById = (id: string) => ALL_TASKS.find((x) => x.id === id);
export const paperTotal = (p: PaperSpec) => {
  const count = p.tasks.reduce((n, x) => n + x.questions, 0);
  const points = p.unit === '分' ? p.tasks.reduce((n, x) => n + (x.refs || 0) * (x.points?.ref ?? 1) + (x.questions - (x.refs || 0)) * (x.points?.other ?? 1), 0) : null;
  return { count, points };
};

// ------------------------------------------------------------------ 内容

export interface TextSource {
  title?: string;
  author?: string;
  source?: string;
  url?: string;
  date?: string;
  license?: string;
  /** 出处其实是 AI 改写（旧语料里“百科全书”那批） */
  rewritten?: boolean;
}
export interface ReadText {
  id: string;
  title: string;
  /**
   * 正文。段落之间空一行。占位符：
   *   ⟦g:3⟧        第 3 个空（段落还原 / 完形）
   *   ⟦m:61:lo⟧    斜体标出的指代词（61 = 全卷题号由界面换算，这里存题目下标 + 1）
   */
  body: string;
  /** 卷面样式：海报、便签、邮件、广告、普通 */
  look?: 'poster' | 'note' | 'email' | 'ad' | 'plain';
  src?: TextSource;
}
export interface ReadQ {
  id: string;
  type: QType;
  stem: string;
  choices: string[];
  answer: number;
  /** 原文证据句（复盘高亮） */
  evidence: string;
  why: string;
  /** 证据所在的文章下标 */
  text: number;
  /** 分值 */
  points: number;
  alt?: number;
  unsure?: boolean;
}
export interface ReadContent {
  texts: ReadText[];
  qs: ReadQ[];
  /** 真实文章（来自语料库）还是 AI 写的 */
  origin: 'corpus' | 'ai';
  /** 用到的语料文章 id */
  articleId?: string;
}

export const LETTERS = 'ABCDEFGHIJ';
export const KEYS = ['a', 'b', 'c', 'd'];
export const wordCount = (t: string) => t.replace(/⟦[^⟧]*⟧/g, ' ').split(/\s+/).filter((w) => /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(w)).length;
/** 去掉占位符的纯文本（指代词保留原词） */
export const plainBody = (t: string) => t.replace(/⟦m:\d+:([^⟧]*)⟧/g, '$1').replace(/⟦g:\d+⟧/g, '_____');
