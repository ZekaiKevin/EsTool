// DELE 听力：卷面规格与数据结构。
// 规格来自塞万提斯学院官方考纲（2026-10 核实）：
//   A2（Especificaciones DELE A2 2020）：40 分钟，4 个任务 25 题
//   B1（Especificaciones DELE B1）：40 分钟，5 个任务 30 题
// 官方考纲没写的（每段放几遍、读题和停顿多少秒、B1 用哪些口音）做成可调的默认值，见 TIMING。

export type ListenLevel = 'A2' | 'B1';
export type ListenMode = 'exam' | 'practice';
/** 口音：es = 只用西班牙；mix = 西班牙 + 拉美混合（只对 B1 有意义） */
export type Accent = 'es' | 'mix';
/** mc = 三选一；speaker = 句子配“男 / 女 / 都不是”；bank = 从一组句子里给每段挑一句 */
export type TaskKind = 'mc' | 'speaker' | 'bank';
/** each = 每段各放两遍；whole = 整个任务连起来放两遍 */
export type PlayMode = 'each' | 'whole';
export type Variety = 'es-ES' | 'es-MX' | 'es-AR' | 'es-CO';

export interface TaskSpec {
  /** 全局唯一，例如 A2-T1（写进成绩记录，发布后不要改） */
  id: string;
  no: string;
  level: ListenLevel;
  name: string;
  /** 卷面上的一行说明 */
  form: string;
  kind: TaskKind;
  play: PlayMode;
  /** 音频段数（合成时一段一个请求） */
  segments: number;
  questions: number;
  /** bank：句子总数（多出来的是干扰句） */
  bank?: number;
  /** 每段几个人说话 */
  speakers: 1 | 2 | 'mixed';
  /** 每段词数（whole 的任务是整篇词数） */
  words: [number, number];
  /** 给出题模型看的文本类型（西语，照抄考纲） */
  textType: string;
  /** 语速：A2 官方要求慢速、清晰 */
  slow: boolean;
  /** 合成语气的基础描述（英文，给 TTS） */
  voiceStyle: string;
  /** 卷面指令（西语） */
  instruction: string;
  /** 出题要点（中文，进提示词） */
  guide: string;
  /** 话题池：每段抽一个，同一套里不重复 */
  topics: string[];
}

const A2_TOPICS = ['compras en una tienda', 'en la estación o el aeropuerto', 'en un restaurante o una cafetería', 'una cita con el médico', 'planes para el fin de semana', 'la casa y los vecinos', 'el trabajo', 'las clases y los estudios', 'el tiempo libre y los deportes', 'un viaje', 'la familia', 'una fiesta de cumpleaños', 'en el hotel', 'en el banco o en correos', 'el tiempo que hace', 'la ropa'];
const B1_TOPICS = ['una oferta de un gimnasio', 'un mensaje de un amigo que cambia una cita', 'un aviso en un centro comercial', 'una academia de idiomas', 'un museo o una exposición', 'una clínica que confirma una cita', 'un viaje organizado', 'una tienda de muebles', 'un festival de música', 'el transporte público', 'un curso de cocina', 'una biblioteca municipal', 'el alquiler de un piso', 'una oferta de trabajo', 'el voluntariado', 'un restaurante nuevo'];

export const TASKS: Record<ListenLevel, TaskSpec[]> = {
  A2: [
    {
      id: 'A2-T1',
      no: 'T1',
      level: 'A2',
      name: '面对面短对话',
      form: '单选 · 6 题',
      kind: 'mc',
      play: 'each',
      segments: 6,
      questions: 6,
      speakers: 2,
      words: [50, 80],
      textType: 'conversaciones cara a cara de carácter informal (personal, público o educativo)',
      slow: true,
      voiceStyle: 'friendly everyday conversation',
      instruction: 'Va a escuchar seis conversaciones. Escuchará cada conversación dos veces. Después debe contestar a la pregunta. Seleccione la opción correcta (a, b o c).',
      guide: '原卷选项是三张图片，这里改成三条很短的文字（名词短语即可，例如 “Un pastel de chocolate.”）。问题问对话里的一个具体事实：买了什么、在哪里见面、几点、怎么去……',
      topics: A2_TOPICS,
    },
    {
      id: 'A2-T2',
      no: 'T2',
      level: 'A2',
      name: '广播短讯',
      form: '单选 · 6 题',
      kind: 'mc',
      play: 'each',
      segments: 6,
      questions: 6,
      speakers: 1,
      words: [40, 60],
      textType: 'titulares o cortes radiofónicos breves de información cotidiana, emitidos a velocidad lenta y articulados con claridad',
      slow: true,
      voiceStyle: 'clear radio announcer',
      instruction: 'Va a escuchar seis noticias o anuncios de la radio. Escuchará cada audio dos veces. Seleccione la opción correcta (a, b o c).',
      guide: '每段是一条电台短讯或广告（商店活动、交通、天气、文化活动、招聘……），问题问其中一个具体信息。',
      topics: ['una tienda que abre', 'el tráfico', 'el tiempo del fin de semana', 'un concierto', 'una exposición', 'un curso gratuito', 'un mercado de segunda mano', 'una carrera popular', 'el horario de la piscina', 'una feria del libro', 'rebajas', 'un cine de verano'],
    },
    {
      id: 'A2-T3',
      no: 'T3',
      level: 'A2',
      name: '两人对话',
      form: '判断 · 6 题',
      kind: 'speaker',
      play: 'whole',
      segments: 1,
      questions: 6,
      speakers: 2,
      words: [225, 275],
      textType: 'conversación entre dos amigos (un hombre y una mujer) para intercambiar información personal sencilla, articulada con claridad y lentitud',
      slow: true,
      voiceStyle: 'two friends chatting',
      instruction: 'Va a escuchar una conversación entre dos amigos. La escuchará dos veces. Indique si los enunciados se refieren al hombre (A), a la mujer (B) o a ninguno de los dos (C).',
      guide: '两个朋友聊近况、计划或建议。6 个句子分别对应男（A）、女（B）、都不是（C），三种答案都要出现。设成 C 的句子要让两个人都谈到相关话题但都不符合。',
      topics: ['las vacaciones', 'un cambio de casa', 'un nuevo trabajo', 'los planes del fin de semana', 'un curso que empiezan', 'la familia'],
    },
    {
      id: 'A2-T4',
      no: 'T4',
      level: 'A2',
      name: '留言与广播',
      form: '匹配 · 7 题',
      kind: 'bank',
      play: 'each',
      segments: 7,
      questions: 7,
      bank: 10,
      speakers: 1,
      words: [30, 50],
      textType: 'avisos, instrucciones o publicidad por megafonía o radio, o mensajes en contestadores automáticos; velocidad lenta, sin ruidos',
      slow: true,
      voiceStyle: 'clear and calm',
      instruction: 'Va a escuchar siete mensajes. Escuchará cada mensaje dos veces. Relacione cada mensaje con un enunciado. Hay diez enunciados; seleccione solo siete.',
      guide: '7 段各不相同：电话留言、商场广播、车站广播、商店广告……10 个句子里 7 个各对应一段（同义转述），另外 3 个是干扰句：话题和某段沾边，但说法不符。',
      topics: ['un mensaje para cambiar una cita', 'megafonía de un supermercado', 'un aviso en la estación', 'un mensaje del dentista', 'publicidad de una academia', 'un mensaje de una amiga', 'instrucciones en un museo', 'un aviso del ayuntamiento', 'un mensaje del taller', 'megafonía de un aeropuerto'],
    },
  ],
  B1: [
    {
      id: 'B1-T1',
      no: 'T1',
      level: 'B1',
      name: '短独白',
      form: '单选 · 6 题',
      kind: 'mc',
      play: 'each',
      segments: 6,
      questions: 6,
      speakers: 1,
      words: [40, 60],
      textType: 'monólogos cortos: anuncios, mensajes personales y avisos (ámbito personal o público)',
      slow: false,
      voiceStyle: 'natural',
      instruction: 'Va a escuchar seis mensajes o anuncios. Escuchará cada audio dos veces. Seleccione la opción correcta (a, b o c).',
      guide: '6 段里广告、私人留言（电话语音）、通知都要有。每段一个问题，问目的、条件、变化或要对方做的事。',
      topics: B1_TOPICS,
    },
    {
      id: 'B1-T2',
      no: 'T2',
      level: 'B1',
      name: '个人经历独白',
      form: '单选 · 6 题',
      kind: 'mc',
      play: 'whole',
      segments: 2,
      questions: 6,
      speakers: 1,
      words: [400, 450],
      textType: 'monólogo en el que una persona cuenta experiencias personales (ámbito personal, público, educativo o profesional)',
      slow: false,
      voiceStyle: 'telling a personal story',
      instruction: 'Va a escuchar a una persona que cuenta su experiencia. La escuchará dos veces. Conteste a las preguntas. Seleccione la opción correcta (a, b o c).',
      guide: '一个人讲自己的经历（换工作、出国、创业、学一门手艺……），分成前后两段（segments 正好 2 项，各约一半）。6 个问题按录音先后排列。',
      topics: ['dejó su trabajo para dedicarse a otra cosa', 'vivió un año en el extranjero', 'abrió un pequeño negocio', 'aprendió un oficio tradicional', 'hizo un viaje largo en bicicleta', 'volvió a estudiar de adulto'],
    },
    {
      id: 'B1-T3',
      no: 'T3',
      level: 'B1',
      name: '广播新闻',
      form: '单选 · 6 题',
      kind: 'mc',
      play: 'whole',
      segments: 6,
      questions: 6,
      speakers: 1,
      words: [350, 400],
      textType: 'programa informativo de radio o televisión con seis noticias breves (ámbito público)',
      slow: false,
      voiceStyle: 'radio news presenter',
      instruction: 'Va a escuchar un programa de radio con seis noticias. Lo escuchará dos veces. Seleccione la opción correcta (a, b o c).',
      guide: '一档新闻节目里的 6 条简讯（社会、天气、文化、就业、交通、体育……），一条一段，每条一个问题，按顺序排列。同一个主播。',
      topics: ['sociedad', 'el tiempo', 'cultura', 'empleo', 'transporte', 'deportes', 'medio ambiente', 'tecnología', 'salud', 'educación'],
    },
    {
      id: 'B1-T4',
      no: 'T4',
      level: 'B1',
      name: '同一话题的经历',
      form: '匹配 · 6 题',
      kind: 'bank',
      play: 'each',
      segments: 6,
      questions: 6,
      bank: 9,
      speakers: 'mixed',
      words: [50, 70],
      textType: 'seis monólogos o conversaciones breves e informales en los que distintas personas cuentan anécdotas sobre un mismo tema',
      slow: false,
      voiceStyle: 'informal anecdote',
      instruction: 'Va a escuchar a seis personas que cuentan una anécdota sobre el mismo tema. Escuchará cada audio dos veces. Relacione a cada persona con un enunciado. Hay nueve enunciados; seleccione solo seis.',
      guide: '6 个人讲同一话题的小故事（大多一个人说，可以有一两段是两人简短对话）。9 个句子里 6 个各对应一人（同义转述），另外 3 个是干扰句。',
      topics: ['una celebración especial', 'un viaje que salió mal', 'su primer trabajo', 'una mudanza', 'un regalo inolvidable', 'un día en que se perdió'],
    },
    {
      id: 'B1-T5',
      no: 'T5',
      level: 'B1',
      name: '两人对话',
      form: '判断 · 6 题',
      kind: 'speaker',
      play: 'whole',
      segments: 1,
      questions: 6,
      speakers: 2,
      words: [250, 300],
      textType: 'conversación entre dos personas (un hombre y una mujer), ámbito personal o público',
      slow: false,
      voiceStyle: 'two friends chatting',
      instruction: 'Va a escuchar una conversación entre dos amigos. La escuchará dos veces. Indique si los enunciados se refieren al hombre (A), a la mujer (B) o a ninguno de los dos (C).',
      guide: '两人聊天。6 个句子分别对应男（A）、女（B）、都不是（C），三种答案都要出现；设成 C 的句子要让两个人都谈到相关话题但都不符合。',
      topics: ['un viaje reciente', 'los estudios', 'un cambio de trabajo', 'la salud', 'una reunión familiar', 'los planes del verano'],
    },
  ],
};

export const LEVELS: { id: ListenLevel; name: string; es: string }[] = [
  { id: 'A2', name: 'A2', es: 'DELE A2 · Comprensión auditiva' },
  { id: 'B1', name: 'B1', es: 'DELE B1 · Comprensión auditiva' },
];

export const totalQuestions = (level: ListenLevel) => TASKS[level].reduce((n, t) => n + t.questions, 0);
export const taskById = (id: string) => [...TASKS.A2, ...TASKS.B1].find((t) => t.id === id);

/**
 * 播放节奏（秒）。官方考纲没写具体秒数，这是按真题录音大致的节奏定的默认值，可以改。
 * read：开始放之前的读题时间；pause：两遍之间；answer：放完后留给作答
 */
export const TIMING: Record<PlayMode, { read: number; pause: number; answer: number }> = {
  each: { read: 10, pause: 5, answer: 8 },
  whole: { read: 30, pause: 10, answer: 20 },
};

export const VARIETY_LABEL: Record<Variety, string> = { 'es-ES': '西班牙', 'es-MX': '墨西哥', 'es-AR': '阿根廷', 'es-CO': '哥伦比亚' };
/** 给出题模型的地区用语提示 */
export const VARIETY_HINT: Record<Variety, string> = {
  'es-ES': '西班牙本土用语（vosotros、coger el autobús、el ordenador、vale）',
  'es-MX': '墨西哥用语（ustedes、carro、platicar、ahorita、¿mande?；不用 vosotros）',
  'es-AR': '阿根廷用语（voseo：vos tenés / querés、ustedes、colectivo、che、re-；不用 vosotros）',
  'es-CO': '哥伦比亚用语（ustedes、carro、chévere、con mucho gusto；不用 vosotros）',
};
/** 给 TTS 的口音描述（只放进单次请求的 style） */
export const VARIETY_VOICE: Record<Variety, string> = { 'es-ES': 'Castilian Spanish from Spain', 'es-MX': 'Mexican Spanish', 'es-AR': 'Rioplatense Spanish from Buenos Aires', 'es-CO': 'Colombian Spanish from Bogotá' };

// ------------------------------------------------------------------ 内容

export interface Turn {
  /** 说话人名字（显示用；合成时换成 S1 / S2） */
  s: string;
  text: string;
  /** 中文翻译 */
  zh: string;
}
export interface Speaker {
  name: string;
  gender: 'm' | 'f';
}
export interface Segment {
  id: string;
  speakers: Speaker[];
  turns: Turn[];
  variety: Variety;
}
/** 统一的题目：三选一的 choices 是三个选项；speaker 是 A / B / C；bank 是整组句子 */
export interface ListenQ {
  id: string;
  /** 证据所在的段（复盘时重听这一段） */
  seg: number;
  stem: string;
  choices: string[];
  answer: number;
  /** 录音里的证据句（原文照抄，复盘时高亮） */
  evidence: string;
  /** 中文：为什么选这个、干扰项错在哪 */
  why: string;
  /** 审题给出了另一个答案、几轮都没修好：两个都给分 */
  alt?: number;
  /** 审题有疑问但没给出别的答案 */
  unsure?: boolean;
}
export interface TaskContent {
  segments: Segment[];
  qs: ListenQ[];
  /** speaker 任务：A = 男，B = 女 */
  pair?: [Speaker, Speaker];
}

export const LETTERS = 'ABCDEFGHIJ';
export const MC_KEYS = ['a', 'b', 'c'];

/** 显示用：去掉合成用的 <short pause> 之类的标签和 |附和| */
export const plainText = (t: string) => t.replace(/<[^>]{1,30}>/g, ' ').replace(/\|[^|]{1,40}\|/g, ' ').replace(/\s+/g, ' ').replace(/\s+([,.;:!?…»])/g, '$1').trim();
export const segmentText = (seg: Segment) => seg.turns.map((t) => plainText(t.text)).join(' ');
export const wordCount = (t: string) => plainText(t).split(/\s+/).filter((w) => /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(w)).length;
