// 语境种子（docs/grammar-v2.md §3）：每个出题位随机抽一个场景 + 一个背景名词，让同一考点的题在内容上分散开。
// 名词只作背景，不挖空；提示词里写作 “la aduana（海关）”。专八可以抽到专四的场景和名词，反之不行。
import type { Level } from './model';

export interface Scene {
  name: string;
  level: Level;
}

export interface Anchor {
  /** 带冠词的西语名词 */
  es: string;
  zh: string;
  level: Level;
  /** 所属场景（SCENES 的 name），抽名词时优先同场景 */
  scene: string;
}

export const SCENES: Scene[] = [
  // 专四：日常、校园、家庭、城市、旅行、节日、西语国家文化
  { name: '校园与学习', level: 4 },
  { name: '家庭与亲友', level: 4 },
  { name: '城市生活与交通', level: 4 },
  { name: '旅行与出行', level: 4 },
  { name: '节日与习俗', level: 4 },
  { name: '饮食与餐厅', level: 4 },
  { name: '购物与消费', level: 4 },
  { name: '健康与运动', level: 4 },
  { name: '工作与实习', level: 4 },
  { name: '西语国家文化', level: 4 },
  { name: '住房与邻里', level: 4 },
  { name: '天气与自然', level: 4 },
  { name: '爱好与娱乐', level: 4 },
  // 专八：外刊语体
  { name: '外刊时评', level: 8 },
  { name: '科技与创新', level: 8 },
  { name: '社会议题', level: 8 },
  { name: '经济与就业', level: 8 },
  { name: '文学与艺术评论', level: 8 },
  { name: '历史与考古', level: 8 },
  { name: '环境与气候', level: 8 },
  { name: '教育与公共政策', level: 8 },
  { name: '医学与公共卫生', level: 8 },
];

/** 同一场景的名词：[西语, 中文] 或 [西语, 中文, 8]（专八才用） */
type Row = [string, string] | [string, string, 8];
const group = (scene: string, level: Level, rows: Row[]): Anchor[] =>
  rows.map((row) => ({ es: row[0], zh: row[1], level: row.length === 3 ? 8 : level, scene }));

export const ANCHORS: Anchor[] = [
  ...group('校园与学习', 4, [
    ['el carné de estudiante', '学生证'],
    ['la residencia', '学生宿舍'],
    ['el aula', '教室'],
    ['la beca', '奖学金'],
    ['el horario', '课程表'],
    ['la matrícula', '注册；学费'],
    ['los apuntes', '课堂笔记'],
    ['la tutoría', '辅导课'],
    ['el comedor universitario', '大学食堂'],
    ['la sala de estudio', '自习室'],
    ['el trabajo de fin de grado', '毕业论文'],
    ['el diccionario', '词典'],
  ]),
  ...group('家庭与亲友', 4, [
    ['la sobremesa', '饭后闲谈'],
    ['el álbum de fotos', '相册'],
    ['la cuna', '摇篮'],
    ['el cumpleaños', '生日'],
    ['la suegra', '婆婆；岳母'],
    ['el nieto', '孙子；外孙'],
    ['la boda', '婚礼'],
    ['el bautizo', '洗礼'],
    ['el sofá', '沙发'],
    ['la herencia', '遗产', 8],
  ]),
  ...group('城市生活与交通', 4, [
    ['el semáforo', '红绿灯'],
    ['el abono de transporte', '交通月票'],
    ['la parada de autobús', '公交车站'],
    ['el atasco', '堵车'],
    ['el ayuntamiento', '市政厅'],
    ['la acera', '人行道'],
    ['el paso de cebra', '斑马线'],
    ['el aparcamiento', '停车场'],
    ['el barrio', '街区'],
    ['el carril bici', '自行车道'],
  ]),
  ...group('旅行与出行', 4, [
    ['la aduana', '海关'],
    ['el pasaporte', '护照'],
    ['la tarjeta de embarque', '登机牌'],
    ['el albergue', '青年旅舍'],
    ['la maleta', '行李箱'],
    ['el andén', '站台'],
    ['el mapa', '地图'],
    ['la consigna', '行李寄存处'],
    ['la reserva', '预订'],
    ['el billete de ida y vuelta', '往返票'],
    ['el itinerario', '行程', 8],
  ]),
  ...group('节日与习俗', 4, [
    ['la piñata', '皮纳塔彩罐'],
    ['la Nochevieja', '跨年夜'],
    ['el desfile', '游行'],
    ['la ofrenda', '供品'],
    ['el villancico', '圣诞颂歌'],
    ['el turrón', '杜隆糖'],
    ['la feria', '集市；节庆'],
    ['los fuegos artificiales', '烟花'],
    ['el disfraz', '化装服'],
    ['el farolillo', '灯笼'],
    ['la cabalgata', '彩车游行'],
  ]),
  ...group('饮食与餐厅', 4, [
    ['la carta', '菜单'],
    ['la propina', '小费'],
    ['el aceite de oliva', '橄榄油'],
    ['la paella', '西班牙海鲜饭'],
    ['el delantal', '围裙'],
    ['la receta', '菜谱'],
    ['la sartén', '平底锅'],
    ['el mantel', '桌布'],
    ['la cuenta', '账单'],
    ['el horno', '烤箱'],
  ]),
  ...group('购物与消费', 4, [
    ['el probador', '试衣间'],
    ['el recibo', '收据'],
    ['la talla', '尺码'],
    ['el escaparate', '橱窗'],
    ['las rebajas', '打折季'],
    ['el carrito', '购物车'],
    ['la tarjeta de crédito', '信用卡'],
    ['el mercadillo', '跳蚤市场'],
    ['el paquete', '包裹'],
    ['la garantía', '保修'],
  ]),
  ...group('健康与运动', 4, [
    ['el jarabe', '糖浆'],
    ['la consulta', '诊室'],
    ['el gimnasio', '健身房'],
    ['la venda', '绷带'],
    ['el termómetro', '体温计'],
    ['la farmacia', '药店'],
    ['el esguince', '扭伤'],
    ['la camilla', '担架'],
    ['el vestuario', '更衣室'],
    ['la pista de tenis', '网球场'],
    ['la radiografía', 'X 光片'],
  ]),
  ...group('工作与实习', 4, [
    ['la entrevista', '面试'],
    ['el currículum', '简历'],
    ['la nómina', '工资单'],
    ['el contrato', '合同'],
    ['la fotocopiadora', '复印机'],
    ['el becario', '实习生'],
    ['la reunión', '会议'],
    ['el plazo', '期限'],
    ['el despacho', '办公室'],
    ['el sindicato', '工会', 8],
  ]),
  ...group('西语国家文化', 4, [
    ['el flamenco', '弗拉门戈'],
    ['el tango', '探戈'],
    ['la siesta', '午睡'],
    ['el mate', '马黛茶'],
    ['la tapa', '下酒小菜'],
    ['el Camino de Santiago', '圣地亚哥朝圣之路'],
    ['la pirámide', '金字塔'],
    ['el mariachi', '马里亚奇乐队'],
    ['la catedral', '大教堂'],
    ['la plaza mayor', '主广场'],
    ['el retablo', '祭坛装饰屏', 8],
  ]),
  ...group('住房与邻里', 4, [
    ['el alquiler', '房租'],
    ['el portero', '门卫'],
    ['la fianza', '押金'],
    ['el ascensor', '电梯'],
    ['la calefacción', '暖气'],
    ['el balcón', '阳台'],
    ['la comunidad de vecinos', '业主委员会'],
    ['el enchufe', '插座'],
    ['la mudanza', '搬家'],
    ['el casero', '房东'],
  ]),
  ...group('天气与自然', 4, [
    ['la tormenta', '暴风雨'],
    ['el paraguas', '雨伞'],
    ['el arcoíris', '彩虹'],
    ['la niebla', '雾'],
    ['el bosque', '森林'],
    ['la ola de calor', '热浪'],
    ['el volcán', '火山'],
    ['la orilla', '岸边'],
    ['el amanecer', '黎明'],
    ['la cascada', '瀑布'],
    ['el clima', '气候'],
  ]),
  ...group('爱好与娱乐', 4, [
    ['la entrada', '门票'],
    ['el concierto', '音乐会'],
    ['la guitarra', '吉他'],
    ['el ajedrez', '国际象棋'],
    ['la serie', '电视剧'],
    ['el estreno', '首映'],
    ['la novela policíaca', '侦探小说'],
    ['el cuadro', '画作'],
    ['la acampada', '露营'],
    ['el programa de radio', '广播节目'],
  ]),
  ...group('外刊时评', 8, [
    ['el editorial', '社论'],
    ['la encuesta', '民意调查'],
    ['el titular', '新闻标题'],
    ['la columna de opinión', '评论专栏'],
    ['el portavoz', '发言人'],
    ['la polémica', '争议'],
    ['la rueda de prensa', '新闻发布会'],
    ['el desmentido', '辟谣声明'],
    ['la hemeroteca', '报刊资料库'],
    ['la tirada', '发行量'],
  ]),
  ...group('科技与创新', 8, [
    ['el algoritmo', '算法'],
    ['la patente', '专利'],
    ['el prototipo', '原型机'],
    ['el laboratorio', '实验室'],
    ['la inteligencia artificial', '人工智能'],
    ['el satélite', '卫星'],
    ['el chip', '芯片'],
    ['la ciberseguridad', '网络安全'],
    ['la base de datos', '数据库'],
    ['el sistema operativo', '操作系统'],
  ]),
  ...group('社会议题', 8, [
    ['la brecha digital', '数字鸿沟'],
    ['el envejecimiento', '老龄化'],
    ['la vivienda asequible', '可负担住房'],
    ['la desigualdad', '不平等'],
    ['el voluntariado', '志愿服务'],
    ['la natalidad', '出生率'],
    ['la conciliación laboral', '工作与家庭的平衡'],
    ['el éxodo rural', '农村人口外流'],
    ['la integración', '社会融入'],
    ['el acoso escolar', '校园霸凌'],
  ]),
  ...group('经济与就业', 8, [
    ['el presupuesto', '预算'],
    ['la inflación', '通货膨胀'],
    ['el desempleo', '失业'],
    ['la subvención', '补贴'],
    ['el arancel', '关税'],
    ['la deuda pública', '公共债务'],
    ['el sector servicios', '服务业'],
    ['la pyme', '中小企业'],
    ['el poder adquisitivo', '购买力'],
    ['la temporalidad', '临时用工'],
  ]),
  ...group('文学与艺术评论', 8, [
    ['el manuscrito', '手稿'],
    ['el narrador', '叙述者'],
    ['la metáfora', '隐喻'],
    ['el soneto', '十四行诗'],
    ['el ensayo', '随笔；论说文'],
    ['la vanguardia', '先锋派'],
    ['el realismo mágico', '魔幻现实主义'],
    ['la reseña', '书评'],
    ['el protagonista', '主人公'],
    ['la trilogía', '三部曲'],
  ]),
  ...group('历史与考古', 8, [
    ['el yacimiento', '遗址'],
    ['la crónica', '编年史'],
    ['el virreinato', '总督辖区'],
    ['la conquista', '征服'],
    ['el códice', '古抄本'],
    ['la muralla', '城墙'],
    ['el monasterio', '修道院'],
    ['la dinastía', '王朝'],
    ['el tratado', '条约'],
    ['el pergamino', '羊皮纸'],
  ]),
  ...group('环境与气候', 8, [
    ['la sequía', '干旱'],
    ['el reciclaje', '回收利用'],
    ['la deforestación', '森林砍伐'],
    ['el embalse', '水库'],
    ['la huella de carbono', '碳足迹'],
    ['el vertedero', '垃圾填埋场'],
    ['la biodiversidad', '生物多样性'],
    ['el deshielo', '冰雪消融'],
    ['la energía eólica', '风能'],
    ['el incendio forestal', '森林火灾'],
    ['el agua potable', '饮用水'],
  ]),
  ...group('教育与公共政策', 8, [
    ['la reforma educativa', '教育改革'],
    ['el temario', '考试大纲'],
    ['la selectividad', '西班牙高考'],
    ['el profesorado', '教师队伍'],
    ['el abandono escolar', '辍学'],
    ['el ministerio', '部委'],
    ['la normativa', '规章'],
    ['el decreto', '法令'],
    ['las oposiciones', '公务员考试'],
    ['el programa de becas', '奖学金项目'],
  ]),
  ...group('医学与公共卫生', 8, [
    ['la vacuna', '疫苗'],
    ['el brote', '疫情暴发'],
    ['la epidemia', '流行病'],
    ['el quirófano', '手术室'],
    ['la sanidad pública', '公共医疗'],
    ['el diagnóstico', '诊断'],
    ['la lista de espera', '候诊名单'],
    ['el fármaco', '药物'],
    ['la salud mental', '心理健康'],
    ['el ensayo clínico', '临床试验'],
  ]),
];

type Rand = () => number;
const pick = <T>(list: T[], rand: Rand): T => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];

/** 专四只抽专四场景；专八约六成抽专八场景，其余从全部场景里抽 */
export const pickScene = (level: Level, rand: Rand = Math.random): Scene => {
  const own = SCENES.filter((s) => s.level === level);
  if (level === 4) return pick(own, rand);
  return rand() < 0.6 ? pick(own, rand) : pick(SCENES, rand);
};

/** 抽一个该难度可用的背景名词：给了场景就在同场景里抽（同场景没有可用的再退回全部） */
export const pickAnchor = (level: Level, scene?: Scene | string, rand: Rand = Math.random): Anchor => {
  const usable = ANCHORS.filter((a) => a.level <= level);
  const name = typeof scene === 'string' ? scene : scene?.name;
  const same = name ? usable.filter((a) => a.scene === name) : [];
  return pick(same.length ? same : usable, rand);
};
