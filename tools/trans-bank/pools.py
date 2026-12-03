# 翻译任务包：各考点的细分点和内容场景（派单用）。考点名和软件 src/lib/translate/model.ts 的 TOPICS 一致。

POINTS = {
    '虚拟式': [
        '愿望、请求、建议后的名词从句（querer / pedir / aconsejar que…）', '情感、评价后的名词从句（alegrarse de que / es una pena que…）',
        '怀疑、否定后的名词从句（no creer que / dudar que…）', '先行词不确定或否定的形容词从句（busco a alguien que…, no hay nada que…）',
        '将来时间的副词从句（cuando / en cuanto / hasta que + 虚拟式）', '目的从句（para que / a fin de que）', '让步从句（aunque + 虚拟式，表假设）',
        '条件和例外（a no ser que / con tal de que / siempre que）', '独立句里的虚拟式（ojalá / quizá / que + 虚拟式表祝愿）', '方式和比较（como si + 虚拟式过去时）',
    ],
    '时态配合': [
        '主句过去时 + 从句虚拟式过去时（le pedí que viniera）', '间接引语的时态后移（dijo que vendría / que había llegado）', '过去完成时表示更早的动作',
        '条件式表示过去的将来', '简单过去时和未完成过去时的对比（背景与事件）', '现在完成时和简单过去时的区分',
        '主句现在或将来 + 从句虚拟式现在时或现在完成时', '时间说法带出的时态（hacía … que, llevaba … + 副动词）',
    ],
    '条件句': [
        '真实条件（si + 现在时，将来时或命令式）', '与现在事实相反（si + 虚拟式过去时，条件式）', '与过去事实相反（si + 虚拟式过去完成时，条件式完成时）',
        '混合条件（过去的条件影响现在）', 'de + 不定式表示条件', 'como + 虚拟式表示带警告的条件', 'en caso de que / siempre que / con tal de que',
        'a no ser que / salvo que 表示例外', '“要不是……”（si no fuera por / de no ser por）',
    ],
    '关系从句': [
        'que 引导的限定性从句', '解释性从句（逗号隔开）', '前置词 + 冠词 + que / cual（en el que, con la cual）', 'quien / quienes 指人',
        'lo que / lo cual 指代前面整句', 'cuyo / cuya 表示所属', 'donde / cuando / como 作关系副词', '先行词不确定时从句用虚拟式',
    ],
    '无人称与被动 se': [
        '被动 se（se venden pisos）', '无人称 se（se vive bien aquí）', 'ser + 过去分词的被动语态', 'estar + 过去分词表示状态',
        '第三人称复数表示无人称（dicen que…）', '表示意外的 se（se me olvidó, se le rompió）', '中文“被……”句的处理', '中文无主句的处理',
    ],
    '前置词': [
        'por 和 para 的区分', '直接宾语指人时的 a', '动词支配的前置词（pensar en, soñar con, depender de, tardar en, acordarse de）',
        '时间前置词（desde, hace, dentro de, a lo largo de）', '方位和移动（en / a / hacia / hasta）', '形容词后的前置词（contento con, harto de, capaz de）',
        '复合前置词（a pesar de, en vez de, a causa de, gracias a）', 'de 构成的名词修饰',
    ],
    '代词': [
        '直接、间接宾语代词连用（se lo, me la）', '宾语代词重复（a ella le…, el libro lo…）', 'gustar 类动词（me encanta, le duele, nos preocupa）',
        '代词式动词（acordarse, quejarse, darse cuenta）', '中性代词 lo（lo sé, lo importante）', '代词位置（不定式、副动词、命令式后）',
        '身体部位、衣物用定冠词而不用物主词（se lavó las manos）', '泛指代词（alguien, nadie, cualquiera, ninguno）',
    ],
    '比较与程度': [
        'más / menos … que', 'tan … como / tanto … como', '不规则比较级（mejor, peor, mayor, menor）', 'cuanto más …, más …',
        '绝对最高级（-ísimo）', 'de lo que 引导的比较从句', '最高级（el más … de）', '程度说法（demasiado, bastante, cada vez más）',
    ],
    '动词短语': [
        'ir a / acabar de + 不定式', 'volver a / dejar de + 不定式', 'llevar / seguir + 副动词', 'ponerse a / echarse a + 不定式',
        'estar a punto de + 不定式', 'soler + 不定式', 'tener que / hay que / deber', 'empezar a / terminar de / tardar en', 'ir / andar + 副动词表示持续',
    ],
    '常用句型': [
        'lo + 形容词 + es que', 'es + 形容词 + que（虚拟式 / 陈述式）', 'hace … que / desde hace', 'cada vez más / menos', 'no … sino …',
        'no solo … sino también …', 'por mucho que / por más que', 'tan … que / tanto … que 表示结果', 'ni siquiera / ni … ni …', 'lo que pasa es que / el caso es que',
    ],
    '习语与搭配': [
        '动词和名词的固定搭配（tomar una decisión, dar un paseo, hacer caso, poner en marcha）', '常用习语（echar de menos, tener en cuenta, llevarse bien）',
        '形象化的习语（costar un ojo de la cara, estar en las nubes, meter la pata）', '成语、四字格和西语习语之间的意译',
        '固定的副词短语（de repente, a menudo, en cambio, de todos modos）', '和身体部位有关的说法（echar una mano, no pegar ojo）',
        '量词和名词搭配（una barra de pan, un ramo de flores）', '口语里的常用说法（qué va, no pasa nada, menos mal）',
    ],
    '长句拆分': {
        'zh-es': [
            '中文流水句译成西语主从复合句', '用关系从句合并两个分句', '用副动词表示方式、原因或同时', '用过去分词短语或独立结构',
            '用连接词理顺因果、让步、转折', '中文多个动词连用的处理', '中文长定语的处理', '中文话题句（话题在前）的处理',
        ],
        'es-zh': [
            '西语多层从句拆成中文短句', '插入语和同位语的处理', '名词化结构译成中文动词', '长关系从句的拆分或前置',
            '副动词、分词结构的译法', '被动和无人称结构译成中文主动句', '连接词表达的逻辑关系在中文里的体现', '西语长主语的处理',
        ],
    },
}

SCENES = {
    4: [
        '校园生活', '宿舍与室友', '考试和学习', '家庭', '朋友', '旅行', '城市交通', '购物', '饮食', '健康与运动', '天气与季节', '节日',
        '兼职和实习', '找工作', '租房', '邻居', '网络和手机', '读书', '电影和音乐', '体育比赛', '环境保护', '志愿活动', '留学', '语言学习',
        '宠物', '社交媒体', '医院和银行等公共服务', '假期计划', '博物馆和展览', '餐馆',
    ],
    8: [
        '社会现象', '经济与消费', '城市化', '教育', '科技与伦理', '人工智能', '环境与气候', '文化遗产', '文学与阅读', '历史',
        '国际交流', '中西文化对比', '媒体与舆论', '医疗与健康', '人口与老龄化', '就业与职场', '旅游业', '艺术', '体育精神', '家庭观念',
        '代际关系', '乡村发展', '传统节日', '饮食文化', '语言与身份', '互联网生活', '公益与慈善', '科学研究', '人生感悟', '城市与自然',
    ],
}
