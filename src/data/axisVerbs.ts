// 时态时间轴用的常用动词和短语。变位用 Jehle、UniMorph、verbecc 三份公开数据对过（tests/tense-axis.test.ts 再查一遍规则推出来的时态）。
// 列：原形 | 中文 | 现在时 | 命令式 | 虚拟式现在时 | 简单过去时 | 过去未完成时 | 将来时 | 副动词 | 过去分词

export const AXIS_VERB_TABLE = `
estar|在，处于|estoy, estás, está, estamos, estáis, están|está, esté, estemos, estad, estén|esté, estés, esté, estemos, estéis, estén|estuve, estuviste, estuvo, estuvimos, estuvisteis, estuvieron|estaba, estabas, estaba, estábamos, estabais, estaban|estaré, estarás, estará, estaremos, estaréis, estarán|estando|estado
ser|是|soy, eres, es, somos, sois, son|sé, sea, seamos, sed, sean|sea, seas, sea, seamos, seáis, sean|fui, fuiste, fue, fuimos, fuisteis, fueron|era, eras, era, éramos, erais, eran|seré, serás, será, seremos, seréis, serán|siendo|sido
tener|有|tengo, tienes, tiene, tenemos, tenéis, tienen|ten, tenga, tengamos, tened, tengan|tenga, tengas, tenga, tengamos, tengáis, tengan|tuve, tuviste, tuvo, tuvimos, tuvisteis, tuvieron|tenía, tenías, tenía, teníamos, teníais, tenían|tendré, tendrás, tendrá, tendremos, tendréis, tendrán|teniendo|tenido
venir|来|vengo, vienes, viene, venimos, venís, vienen|ven, venga, vengamos, venid, vengan|venga, vengas, venga, vengamos, vengáis, vengan|vine, viniste, vino, vinimos, vinisteis, vinieron|venía, venías, venía, veníamos, veníais, venían|vendré, vendrás, vendrá, vendremos, vendréis, vendrán|viniendo|venido
llegar|到达|llego, llegas, llega, llegamos, llegáis, llegan|llega, llegue, lleguemos, llegad, lleguen|llegue, llegues, llegue, lleguemos, lleguéis, lleguen|llegué, llegaste, llegó, llegamos, llegasteis, llegaron|llegaba, llegabas, llegaba, llegábamos, llegabais, llegaban|llegaré, llegarás, llegará, llegaremos, llegaréis, llegarán|llegando|llegado
hacer|做|hago, haces, hace, hacemos, hacéis, hacen|haz, haga, hagamos, haced, hagan|haga, hagas, haga, hagamos, hagáis, hagan|hice, hiciste, hizo, hicimos, hicisteis, hicieron|hacía, hacías, hacía, hacíamos, hacíais, hacían|haré, harás, hará, haremos, haréis, harán|haciendo|hecho
decir|说|digo, dices, dice, decimos, decís, dicen|di, diga, digamos, decid, digan|diga, digas, diga, digamos, digáis, digan|dije, dijiste, dijo, dijimos, dijisteis, dijeron|decía, decías, decía, decíamos, decíais, decían|diré, dirás, dirá, diremos, diréis, dirán|diciendo|dicho
saber|知道|sé, sabes, sabe, sabemos, sabéis, saben|sabe, sepa, sepamos, sabed, sepan|sepa, sepas, sepa, sepamos, sepáis, sepan|supe, supiste, supo, supimos, supisteis, supieron|sabía, sabías, sabía, sabíamos, sabíais, sabían|sabré, sabrás, sabrá, sabremos, sabréis, sabrán|sabiendo|sabido
poder|能|puedo, puedes, puede, podemos, podéis, pueden|puede, pueda, podamos, poded, puedan|pueda, puedas, pueda, podamos, podáis, puedan|pude, pudiste, pudo, pudimos, pudisteis, pudieron|podía, podías, podía, podíamos, podíais, podían|podré, podrás, podrá, podremos, podréis, podrán|pudiendo|podido
salir|出去|salgo, sales, sale, salimos, salís, salen|sal, salga, salgamos, salid, salgan|salga, salgas, salga, salgamos, salgáis, salgan|salí, saliste, salió, salimos, salisteis, salieron|salía, salías, salía, salíamos, salíais, salían|saldré, saldrás, saldrá, saldremos, saldréis, saldrán|saliendo|salido
volver|回来|vuelvo, vuelves, vuelve, volvemos, volvéis, vuelven|vuelve, vuelva, volvamos, volved, vuelvan|vuelva, vuelvas, vuelva, volvamos, volváis, vuelvan|volví, volviste, volvió, volvimos, volvisteis, volvieron|volvía, volvías, volvía, volvíamos, volvíais, volvían|volveré, volverás, volverá, volveremos, volveréis, volverán|volviendo|vuelto
dormir|睡觉|duermo, duermes, duerme, dormimos, dormís, duermen|duerme, duerma, durmamos, dormid, duerman|duerma, duermas, duerma, durmamos, durmáis, duerman|dormí, dormiste, durmió, dormimos, dormisteis, durmieron|dormía, dormías, dormía, dormíamos, dormíais, dormían|dormiré, dormirás, dormirá, dormiremos, dormiréis, dormirán|durmiendo|dormido
pedir|请求|pido, pides, pide, pedimos, pedís, piden|pide, pida, pidamos, pedid, pidan|pida, pidas, pida, pidamos, pidáis, pidan|pedí, pediste, pidió, pedimos, pedisteis, pidieron|pedía, pedías, pedía, pedíamos, pedíais, pedían|pediré, pedirás, pedirá, pediremos, pediréis, pedirán|pidiendo|pedido
conocer|认识|conozco, conoces, conoce, conocemos, conocéis, conocen|conoce, conozca, conozcamos, conoced, conozcan|conozca, conozcas, conozca, conozcamos, conozcáis, conozcan|conocí, conociste, conoció, conocimos, conocisteis, conocieron|conocía, conocías, conocía, conocíamos, conocíais, conocían|conoceré, conocerás, conocerá, conoceremos, conoceréis, conocerán|conociendo|conocido
escribir|写|escribo, escribes, escribe, escribimos, escribís, escriben|escribe, escriba, escribamos, escribid, escriban|escriba, escribas, escriba, escribamos, escribáis, escriban|escribí, escribiste, escribió, escribimos, escribisteis, escribieron|escribía, escribías, escribía, escribíamos, escribíais, escribían|escribiré, escribirás, escribirá, escribiremos, escribiréis, escribirán|escribiendo|escrito
leer|读|leo, lees, lee, leemos, leéis, leen|lee, lea, leamos, leed, lean|lea, leas, lea, leamos, leáis, lean|leí, leíste, leyó, leímos, leísteis, leyeron|leía, leías, leía, leíamos, leíais, leían|leeré, leerás, leerá, leeremos, leeréis, leerán|leyendo|leído
comprar|买|compro, compras, compra, compramos, compráis, compran|compra, compre, compremos, comprad, compren|compre, compres, compre, compremos, compréis, compren|compré, compraste, compró, compramos, comprasteis, compraron|compraba, comprabas, compraba, comprábamos, comprabais, compraban|compraré, comprarás, comprará, compraremos, compraréis, comprarán|comprando|comprado
comer|吃|como, comes, come, comemos, coméis, comen|come, coma, comamos, comed, coman|coma, comas, coma, comamos, comáis, coman|comí, comiste, comió, comimos, comisteis, comieron|comía, comías, comía, comíamos, comíais, comían|comeré, comerás, comerá, comeremos, comeréis, comerán|comiendo|comido
ir|去|voy, vas, va, vamos, vais, van|ve, vaya, vayamos, id, vayan|vaya, vayas, vaya, vayamos, vayáis, vayan|fui, fuiste, fue, fuimos, fuisteis, fueron|iba, ibas, iba, íbamos, ibais, iban|iré, irás, irá, iremos, iréis, irán|yendo|ido
dar|给|doy, das, da, damos, dais, dan|da, dé, demos, dad, den|dé, des, dé, demos, deis, den|di, diste, dio, dimos, disteis, dieron|daba, dabas, daba, dábamos, dabais, daban|daré, darás, dará, daremos, daréis, darán|dando|dado
traer|带来|traigo, traes, trae, traemos, traéis, traen|trae, traiga, traigamos, traed, traigan|traiga, traigas, traiga, traigamos, traigáis, traigan|traje, trajiste, trajo, trajimos, trajisteis, trajeron|traía, traías, traía, traíamos, traíais, traían|traeré, traerás, traerá, traeremos, traeréis, traerán|trayendo|traído
ver|看|veo, ves, ve, vemos, veis, ven|ve, vea, veamos, ved, vean|vea, veas, vea, veamos, veáis, vean|vi, viste, vio, vimos, visteis, vieron|veía, veías, veía, veíamos, veíais, veían|veré, verás, verá, veremos, veréis, verán|viendo|visto
abrir|打开|abro, abres, abre, abrimos, abrís, abren|abre, abra, abramos, abrid, abran|abra, abras, abra, abramos, abráis, abran|abrí, abriste, abrió, abrimos, abristeis, abrieron|abría, abrías, abría, abríamos, abríais, abrían|abriré, abrirás, abrirá, abriremos, abriréis, abrirán|abriendo|abierto
jugar|玩|juego, juegas, juega, jugamos, jugáis, juegan|juega, juegue, juguemos, jugad, jueguen|juegue, juegues, juegue, juguemos, juguéis, jueguen|jugué, jugaste, jugó, jugamos, jugasteis, jugaron|jugaba, jugabas, jugaba, jugábamos, jugabais, jugaban|jugaré, jugarás, jugará, jugaremos, jugaréis, jugarán|jugando|jugado
pagar|付钱|pago, pagas, paga, pagamos, pagáis, pagan|paga, pague, paguemos, pagad, paguen|pague, pagues, pague, paguemos, paguéis, paguen|pagué, pagaste, pagó, pagamos, pagasteis, pagaron|pagaba, pagabas, pagaba, pagábamos, pagabais, pagaban|pagaré, pagarás, pagará, pagaremos, pagaréis, pagarán|pagando|pagado
seguir|继续|sigo, sigues, sigue, seguimos, seguís, siguen|sigue, siga, sigamos, seguid, sigan|siga, sigas, siga, sigamos, sigáis, sigan|seguí, seguiste, siguió, seguimos, seguisteis, siguieron|seguía, seguías, seguía, seguíamos, seguíais, seguían|seguiré, seguirás, seguirá, seguiremos, seguiréis, seguirán|siguiendo|seguido
querer|想要|quiero, quieres, quiere, queremos, queréis, quieren|quiere, quiera, queramos, quered, quieran|quiera, quieras, quiera, queramos, queráis, quieran|quise, quisiste, quiso, quisimos, quisisteis, quisieron|quería, querías, quería, queríamos, queríais, querían|querré, querrás, querrá, querremos, querréis, querrán|queriendo|querido
oír|听|oigo, oyes, oye, oímos, oís, oyen|oye, oiga, oigamos, oíd, oigan|oiga, oigas, oiga, oigamos, oigáis, oigan|oí, oíste, oyó, oímos, oísteis, oyeron|oía, oías, oía, oíamos, oíais, oían|oiré, oirás, oirá, oiremos, oiréis, oirán|oyendo|oído
empezar|开始|empiezo, empiezas, empieza, empezamos, empezáis, empiezan|empieza, empiece, empecemos, empezad, empiecen|empiece, empieces, empiece, empecemos, empecéis, empiecen|empecé, empezaste, empezó, empezamos, empezasteis, empezaron|empezaba, empezabas, empezaba, empezábamos, empezabais, empezaban|empezaré, empezarás, empezará, empezaremos, empezaréis, empezarán|empezando|empezado
conducir|开车|conduzco, conduces, conduce, conducimos, conducís, conducen|conduce, conduzca, conduzcamos, conducid, conduzcan|conduzca, conduzcas, conduzca, conduzcamos, conduzcáis, conduzcan|conduje, condujiste, condujo, condujimos, condujisteis, condujeron|conducía, conducías, conducía, conducíamos, conducíais, conducían|conduciré, conducirás, conducirá, conduciremos, conduciréis, conducirán|conduciendo|conducido
terminar|结束|termino, terminas, termina, terminamos, termináis, terminan|termina, termine, terminemos, terminad, terminen|termine, termines, termine, terminemos, terminéis, terminen|terminé, terminaste, terminó, terminamos, terminasteis, terminaron|terminaba, terminabas, terminaba, terminábamos, terminabais, terminaban|terminaré, terminarás, terminará, terminaremos, terminaréis, terminarán|terminando|terminado
levantarse|起床|me levanto, te levantas, se levanta, nos levantamos, os levantáis, se levantan|levántate, levántese, levantémonos, levantaos, levántense|me levante, te levantes, se levante, nos levantemos, os levantéis, se levanten|me levanté, te levantaste, se levantó, nos levantamos, os levantasteis, se levantaron|me levantaba, te levantabas, se levantaba, nos levantábamos, os levantabais, se levantaban|me levantaré, te levantarás, se levantará, nos levantaremos, os levantaréis, se levantarán|levantándose|levantado
acostarse|睡下|me acuesto, te acuestas, se acuesta, nos acostamos, os acostáis, se acuestan|acuéstate, acuéstese, acostémonos, acostaos, acuéstense|me acueste, te acuestes, se acueste, nos acostemos, os acostéis, se acuesten|me acosté, te acostaste, se acostó, nos acostamos, os acostasteis, se acostaron|me acostaba, te acostabas, se acostaba, nos acostábamos, os acostabais, se acostaban|me acostaré, te acostarás, se acostará, nos acostaremos, os acostaréis, se acostarán|acostándose|acostado
`.trim();

export interface AxisPhrase {
  verb: string;
  /** 动词后面的成分；pl = 主语是复数时的写法 */
  es: string;
  pl?: string;
  /** 中文：cn 放在“会 / 能”后面用（~ 是它的位置，没有 ~ 就不加）；past 已经发生；now 正在；done 到某时为止做完（没有的不出现在“……前”那一站） */
  cn: string;
  past: string;
  now: string;
  done?: string;
  /** 说的是习惯，配“现在 / 那时候”别扭：练习时不出 */
  habit?: boolean;
}

export const AXIS_PHRASES: AxisPhrase[] = [
  { verb: 'estar', es: 'en casa', cn: '~在家', past: '在家', now: '在家' },
  { verb: 'ser', es: 'puntual', pl: 'puntuales', cn: '~很准时', past: '很准时', now: '很准时', habit: true },
  { verb: 'tener', es: 'clase', cn: '~有课', past: '有课', now: '有课' },
  { verb: 'venir', es: 'a clase', cn: '~来上课', past: '来上课了', now: '来上课' },
  { verb: 'llegar', es: 'a casa', cn: '~到家', past: '到家了', now: '到家', done: '~到家' },
  { verb: 'hacer', es: 'los deberes', cn: '~做作业', past: '做了作业', now: '在做作业', done: '~做完作业' },
  { verb: 'decir', es: 'la verdad', cn: '~说实话', past: '说了实话', now: '在说实话' },
  { verb: 'saber', es: 'la respuesta', cn: '~知道答案', past: '知道了答案', now: '知道答案' },
  { verb: 'poder', es: 'venir', cn: '能来', past: '能来', now: '能来' },
  { verb: 'salir', es: 'de viaje', cn: '~出门旅行', past: '出门旅行了', now: '出门旅行' },
  { verb: 'volver', es: 'a casa', cn: '~回家', past: '回家了', now: '回家', done: '~回到家' },
  { verb: 'dormir', es: 'bien', cn: '~睡得好', past: '睡得好', now: '睡得好', habit: true },
  { verb: 'pedir', es: 'ayuda', cn: '~请人帮忙', past: '请人帮忙了', now: '在请人帮忙' },
  { verb: 'conocer', es: 'a Marta', cn: '~认识 Marta', past: '认识了 Marta', now: '认识 Marta' },
  { verb: 'escribir', es: 'la carta', cn: '~写那封信', past: '写了那封信', now: '在写那封信', done: '~写完那封信' },
  { verb: 'leer', es: 'el libro', cn: '~看那本书', past: '看了那本书', now: '在看那本书', done: '~看完那本书' },
  { verb: 'comprar', es: 'las entradas', cn: '~买票', past: '买了票', now: '在买票', done: '~买好票' },
  { verb: 'comer', es: 'en casa', cn: '~在家吃饭', past: '在家吃了饭', now: '在家吃饭' },
  { verb: 'ir', es: 'al cine', cn: '~去看电影', past: '去看电影了', now: '去看电影' },
  { verb: 'dar', es: 'clase', cn: '~讲课', past: '讲了课', now: '在讲课' },
  { verb: 'traer', es: 'el libro', cn: '~把书带来', past: '把书带来了', now: '带着书来' },
  { verb: 'ver', es: 'la película', cn: '~看那部电影', past: '看了那部电影', now: '在看那部电影', done: '~看完那部电影' },
  { verb: 'abrir', es: 'la ventana', cn: '~开窗', past: '开了窗', now: '在开窗' },
  { verb: 'jugar', es: 'al fútbol', cn: '~踢足球', past: '踢了足球', now: '在踢足球' },
  { verb: 'pagar', es: 'la cena', cn: '~付晚饭钱', past: '付了晚饭钱', now: '在付晚饭钱' },
  { verb: 'seguir', es: 'en Madrid', cn: '还~在马德里', past: '还在马德里', now: '还在马德里' },
  { verb: 'querer', es: 'ir', cn: '~想去', past: '想去', now: '想去' },
  { verb: 'oír', es: 'la radio', cn: '~听广播', past: '听了广播', now: '在听广播' },
  { verb: 'empezar', es: 'el curso', cn: '~开学', past: '开学了', now: '开学' },
  { verb: 'conducir', es: 'el coche', cn: '~开车', past: '开了车', now: '在开车' },
  { verb: 'terminar', es: 'el trabajo', cn: '~做完工作', past: '做完了工作', now: '正好做完工作', done: '~做完工作' },
  { verb: 'levantarse', es: 'temprano', cn: '~早起', past: '起得很早', now: '起得很早', habit: true },
  { verb: 'acostarse', es: 'tarde', cn: '~睡得很晚', past: '睡得很晚', now: '睡得很晚', habit: true },
];
