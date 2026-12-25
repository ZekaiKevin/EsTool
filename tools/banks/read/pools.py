# 阅读任务包：文体与话题池（派单用）。话题只是出发点，具体内容由出题模型设计。

# RA2-T1 私人信件 / 邮件：谁写给谁、为什么写
LETTER_A2 = [
    'una chica escribe a su amiga para contarle cómo es su nueva ciudad e invitarla a visitarla',
    'un chico escribe a su primo para contarle su primer mes en un trabajo de verano',
    'una abuela escribe a su nieto, que estudia fuera, para preguntarle por los estudios y contarle novedades del pueblo',
    'una estudiante escribe a su familia de acogida antes de llegar para un intercambio',
    'un amigo escribe para organizar una cena de despedida y repartir las tareas',
    'una vecina escribe a otra para pedirle que cuide sus plantas durante las vacaciones',
    'un chico cuenta a un amigo una excursión a la montaña que empezó mal y terminó bien',
    'una chica escribe a su antigua profesora de español para agradecerle el curso y contarle sus planes',
    'un hermano escribe a su hermana para preparar una sorpresa por el aniversario de sus padres',
    'una amiga escribe para cambiar el plan del fin de semana por el mal tiempo',
    'un chico escribe a su compañero de piso, que está de viaje, para contarle problemas de la casa',
    'una mujer recomienda a una amiga un restaurante y un barrio de su ciudad antes de su visita',
    'un estudiante cuenta a un amigo su nuevo deporte y le propone probarlo',
    'una chica cuenta a su amiga cómo fue la boda de su prima',
    'un chico pide consejo a su hermana mayor sobre qué estudiar el año que viene',
    'una madre escribe a otra madre para organizar juntas la fiesta de cumpleaños de sus hijos',
    'una amiga escribe desde el extranjero para contar sus primeras semanas de Erasmus',
    'un chico escribe a su tía para agradecerle un regalo y contarle cómo lo usa',
    'una chica cuenta su mudanza a un amigo y le pide ayuda con los muebles',
    'un joven escribe a su antiguo profesor para pedirle una carta de recomendación',
    'una amiga invita a otra al festival de música de su pueblo y le explica cómo llegar',
    'un chico cuenta que ha adoptado un perro y cómo ha cambiado su rutina',
    'una chica cuenta a su amiga un curso de cocina y una receta que aprendió',
    'un estudiante escribe a otro para organizar un viaje en tren por varias ciudades',
    'una mujer cuenta a su hermana su nuevo horario de trabajo y propone un día para verse',
    'un chico se disculpa por no ir a una fiesta y propone otro plan',
    'una chica cuenta a su amiga un concierto al que fue y un problema con las entradas',
    'un abuelo cuenta a su nieta que ha empezado a usar internet',
    'un amigo cuenta que ha encontrado trabajo en otra ciudad y está buscando piso allí',
    'una estudiante escribe a su compañera para preparar juntas una presentación de clase',
    'una chica cuenta cómo celebraron una fiesta tradicional en su ciudad',
    'un chico explica a una amiga que va a visitarlo qué ropa traer y qué van a hacer',
    'una mujer cuenta a un amigo que ha dejado el coche y ahora va a todas partes en bicicleta',
    'una chica cuenta su primer día como voluntaria en una protectora de animales',
    'un estudiante cuenta que se ha apuntado a un club de lectura y recomienda un libro',
    'una amiga pide que le devuelvan un libro prestado y propone quedar para tomar algo',
]

# RA2-T2 短文：类型 → 卷面样式
SHORT_TYPES = [
    ('anuncio', 'ad'), ('cartel', 'poster'), ('aviso', 'poster'), ('folleto', 'ad'), ('nota', 'note'),
    ('mensaje en un foro', 'plain'), ('entrada de blog', 'plain'), ('convocatoria', 'poster'), ('correo breve', 'email'),
]
# RA2-T2 话题（公共生活）
PUBLIC_SHORT = [
    'una biblioteca municipal que amplía su horario', 'un curso gratuito de fotografía', 'un mercado de segunda mano en el barrio',
    'un gimnasio con oferta para estudiantes', 'una academia de idiomas', 'el alquiler de bicicletas', 'un concurso de dibujo infantil',
    'una excursión a la sierra', 'un restaurante con menú del día', 'una tienda de bicicletas que abre', 'un concierto en un parque',
    'una oferta de trabajo de camarero', 'las normas de una piscina municipal', 'un taller de arreglos de ropa', 'unas clases de baile',
    'una exposición de fotografía', 'la fiesta del barrio', 'un servicio de recogida de muebles viejos', 'un campamento de verano',
    'un club de lectura', 'un intercambio de idiomas', 'voluntarios para limpiar una playa', 'cambios en una línea de autobús',
    'un cine con precio reducido los miércoles', 'una feria del libro', 'una visita guiada al casco antiguo', 'un mercado de productos ecológicos',
    'una habitación de alquiler para estudiantes', 'un curso de primeros auxilios', 'un perro perdido', 'una venta de libros de texto usados',
    'el cierre temporal de un museo', 'una carrera solidaria', 'un huerto urbano', 'clases particulares de matemáticas',
    'una tienda de comida para llevar', 'un concurso de cocina', 'un festival de teatro en la calle', 'la farmacia de guardia',
    'una oferta de una agencia de viajes', 'un taller de cerámica', 'un servicio de canguro', 'una ludoteca para niños', 'la donación de sangre',
]

# RA2-T3 三篇同类短文
TRIO_A2 = [
    'tres campamentos de verano', 'tres restaurantes del mismo barrio', 'tres ofertas de trabajo para estudiantes', 'tres academias de baile',
    'tres hoteles de una ciudad de la costa', 'tres museos pequeños', 'tres gimnasios', 'tres excursiones de un día', 'tres pisos de alquiler',
    'tres cursos de idiomas', 'tres tiendas de bicicletas', 'tres parques de la ciudad', 'tres clubes deportivos para niños', 'tres mercados',
    'tres librerías', 'tres planes para el fin de semana', 'tres cafeterías', 'tres escuelas de música', 'tres casas rurales',
    'tres programas de radio', 'tres recetas fáciles', 'tres festivales de verano', 'tres bibliotecas', 'tres playas',
    'tres talleres de manualidades', 'tres ofertas de voluntariado', 'tres cines', 'tres rutas en bicicleta',
    'tres tiendas de ropa de segunda mano', 'tres escuelas infantiles', 'tres piscinas municipales', 'tres albergues juveniles',
]

# RA2-T4 叙事：文体 → 话题
NARR_A2 = {
    'reseña biográfica': [
        'una cocinera que abrió un restaurante en su pueblo', 'un ciclista que recorrió Sudamérica en bicicleta', 'una maestra rural de los años sesenta',
        'un músico callejero que llegó a dar conciertos en teatros', 'una científica que estudia las abejas', 'un fotógrafo de animales salvajes',
        'una arquitecta que diseña casas ecológicas', 'un futbolista que se hizo entrenador de niños',
    ],
    'diario': [
        'la primera semana de un intercambio en el extranjero', 'unas vacaciones en una isla', 'el primer mes en un trabajo nuevo',
        'un viaje en tren por el norte', 'la preparación de una maratón', 'unas semanas de voluntariado en un parque natural',
        'la mudanza a una ciudad grande', 'un curso de surf en verano',
    ],
    'entrada de blog': [
        'vivir sin coche durante un año', 'aprender a cocinar a los cuarenta', 'un barrio con mucha historia', 'cómo organicé un viaje barato',
        'mi huerto en el balcón', 'cambiar de profesión', 'un fin de semana sin móvil', 'adoptar un gato mayor',
    ],
    'cuento': [
        'un niño que encuentra una llave antigua', 'una abuela que aprende a nadar', 'un perro que espera cada día en la estación',
        'dos vecinos que no se hablan', 'una carta que llega con veinte años de retraso', 'un músico que pierde su instrumento',
        'un viaje en autobús que cambia una vida', 'el último día de una tienda de barrio',
    ],
    'noticia': [
        'un pueblo que recupera su escuela', 'unos estudiantes que crean un huerto en el instituto', 'un hombre que devuelve una cartera perdida',
        'un festival que celebra su aniversario', 'una biblioteca que presta herramientas', 'un rescate en la montaña',
        'una tienda que regala la comida que no vende', 'un concurso de cocina entre colegios',
    ],
    'guía de viaje': [
        'un fin de semana en una ciudad del sur', 'una ruta por pueblos de montaña', 'una isla tranquila', 'la costa del norte en otoño',
        'una ciudad con muchos mercados', 'un parque natural para ir en familia', 'un paseo en barco por un río', 'una ciudad universitaria',
    ],
}

# RB1-T1 需求与短文的领域
DOMAINS_B1 = [
    'cursos y talleres', 'alojamiento', 'actividades de tiempo libre', 'ofertas de trabajo', 'servicios para el hogar', 'viajes y excursiones',
    'restaurantes y comida', 'deporte y gimnasios', 'voluntariado', 'tiendas y compras', 'salud y bienestar', 'actividades para niños',
    'cultura y espectáculos', 'transporte', 'mascotas', 'reparaciones y tecnología', 'intercambio de idiomas', 'fiestas y celebraciones',
    'estudios y academias', 'música', 'naturaleza y aire libre', 'libros y lectura', 'mudanzas y muebles', 'peluquería y estética',
    'cocina y gastronomía', 'arte y manualidades', 'empleo de verano', 'campamentos y colonias', 'fotografía', 'baile',
]

# RB1-T2 说明文（公共、教育领域）
INFO_B1 = [
    'un programa de intercambio entre institutos', 'la historia de un mercado tradicional', 'los huertos urbanos', 'un museo que abre de noche',
    'el sueño de los adolescentes', 'aprender a tocar un instrumento de adulto', 'las bibliotecas que prestan objetos', 'cómo funciona un banco de tiempo',
    'un colegio que quiere eliminar el plástico', 'la dieta mediterránea', 'el voluntariado entre los jóvenes', 'las normas de un parque natural',
    'la vida de las abejas', 'el teletrabajo en los pueblos', 'las bicicletas compartidas', 'la historia del chocolate',
    'un festival de cine para jóvenes', 'estudiar un idioma en el extranjero', 'el reciclaje de ropa', 'la importancia del desayuno',
    'los perros de asistencia', 'el turismo rural', 'una escuela de circo', 'la radio en la era de internet', 'el ajedrez en las escuelas',
    'los mercados de agricultores', 'el pan artesanal', 'el ruido en las ciudades', 'los videojuegos en el aula', 'el Camino de Santiago',
    'las tradiciones de Año Nuevo', 'la siesta', 'el aceite de oliva', 'la observación de aves', 'los jóvenes y la lectura', 'el ahorro de agua en casa',
]

# RB1-T3 三篇同主题短文
TRIO_B1 = [
    'tres personas cuentan su primer trabajo', 'tres destinos de montaña', 'tres personas que cambiaron de ciudad', 'tres estudiantes de intercambio',
    'tres personas que aprendieron un idioma de mayores', 'tres viajes en tren', 'tres personas y su deporte favorito',
    'tres personas que dejaron las redes sociales', 'tres pueblos con fiestas conocidas', 'tres personas que trabajan de noche', 'tres voluntarios',
    'tres lectores recomiendan un libro', 'tres personas que viven en el campo', 'tres festivales de música', 'tres cocineros',
    'tres personas que trabajan desde casa', 'tres museos curiosos', 'tres personas y sus mascotas', 'tres rutas a pie',
    'tres personas que abrieron un pequeño negocio', 'tres bodas diferentes', 'tres personas que aprendieron a cocinar', 'tres islas',
    'tres trabajos de verano', 'tres inventores poco conocidos', 'tres anécdotas de viaje', 'tres personas que hicieron el Camino de Santiago',
    'tres profesores recuerdan su primera clase', 'tres músicos', 'tres experiencias de compartir piso', 'tres ciudades para estudiar',
    'tres mercados del mundo hispano',
]

# RB1-T4 段落还原：文体 → 话题
GAP_B1 = {
    'catálogo': [
        'una tienda de muebles para pisos pequeños', 'material de acampada', 'juguetes educativos', 'ropa de deporte',
        'los productos de una cooperativa de agricultores', 'bicicletas para la ciudad',
    ],
    'instrucciones': [
        'cómo usar la bicicleta pública', 'cómo plantar tomates en el balcón', 'cómo preparar la mochila para una excursión',
        'cómo hacerse socio de la biblioteca', 'cómo cuidar un acuario pequeño', 'cómo montar una tienda de campaña',
    ],
    'receta sencilla': ['una tortilla de patatas', 'un gazpacho', 'unas galletas de avena', 'una ensalada de lentejas', 'arroz con verduras', 'un bizcocho de yogur'],
    'consejos': [
        'cómo estudiar para los exámenes', 'cómo ahorrar energía en casa', 'cómo dormir mejor', 'cómo preparar una entrevista de trabajo',
        'cómo viajar con poco dinero', 'cómo empezar a correr',
    ],
    'narración': [
        'un viaje que empezó mal', 'el primer día en una ciudad nueva', 'una noche sin luz en el pueblo', 'cómo nació una pequeña librería',
        'un concierto inolvidable', 'una excursión en kayak',
    ],
}

# RB1-T5 书信完形：文体 → 情境
LETTER_B1 = {
    'carta al director': [
        'quejarse del ruido de un bar nocturno', 'pedir más carriles bici', 'agradecer el trabajo de los bomberos del pueblo',
        'lamentar el cierre de un cine de barrio', 'proponer más actividades para jóvenes', 'protestar por la suciedad de un parque',
        'defender los mercados tradicionales', 'pedir más autobuses a los pueblos', 'opinar sobre los deberes escolares', 'apoyar una biblioteca que puede cerrar',
    ],
    'carta formal básica': [
        'reclamar por un producto defectuoso', 'pedir información sobre un curso', 'solicitar un trabajo de verano', 'quejarse del retraso de un vuelo',
        'pedir que devuelvan el dinero de unas entradas', 'solicitar una beca', 'reservar una sala para una reunión', 'pedir un cambio de horario en una academia',
        'avisar de un error en una factura', 'pedir un presupuesto para una mudanza',
    ],
    'correo personal': [
        'contar una mudanza a una amiga', 'invitar a un amigo a una boda', 'disculparse por haber olvidado un cumpleaños', 'contar las vacaciones',
        'pedir un favor a un vecino', 'felicitar a un amigo por su nuevo trabajo', 'contar el primer mes en el extranjero',
        'organizar un viaje con amigos', 'dar las gracias por una visita', 'contar un cambio de trabajo',
    ],
}

# R4-T1 专四篇一：叙事、人物特写
PORTRAIT_4 = [
    'un pastor que vuelve a su pueblo después de jubilarse', 'una abuela que aprendió a leer a los setenta años',
    'un relojero que mantiene abierto el último taller de su ciudad', 'una médica rural en una zona de montaña',
    'un maestro que recorre aldeas en bicicleta con una maleta de libros', 'una joven que dejó la ciudad para hacerse panadera',
    'un pescador y los cambios de su puerto', 'una intérprete que trabaja en un hospital', 'el portero de un edificio antiguo y sus vecinos',
    'un emigrante que regresa después de treinta años', 'una actriz de un grupo de teatro de pueblo', 'el cartero de una isla pequeña',
    'una inventora de juguetes', 'el dueño de un cine de verano', 'una niña que escribe cartas a su abuelo', 'un taxista nocturno y sus clientes',
    'una bibliotecaria que organiza un club de lectura en un hospital', 'un cocinero que recupera recetas olvidadas',
    'una deportista que volvió a competir después de una lesión', 'el vendedor de un quiosco de prensa', 'una familia que lleva una pensión desde hace tres generaciones',
    'un violinista que toca en el metro', 'un guarda forestal', 'una enfermera del turno de noche', 'un profesor jubilado que da clases gratis',
    'un fotógrafo de bodas que se cansó de las bodas', 'una costurera y su pequeño taller', 'un joven que vuelve al campo a cultivar la tierra de su abuelo',
    'un pintor que pierde la vista poco a poco', 'una mujer que recorre el país en autocaravana', 'un niño que quería ser astronauta y se hizo meteorólogo',
    'un librero de viejo',
]

# R4-T2 专四篇二：历史、文化、社会说明文
EXPO_4 = [
    'la llegada del chocolate a Europa', 'el origen y el presente de la siesta', 'el flamenco como patrimonio', 'el Camino de Santiago a lo largo de los siglos',
    'las lenguas de España', 'la cultura del café en las ciudades', 'el origen de las fiestas populares', 'la evolución de la familia en las últimas décadas',
    'los mercados tradicionales frente a los supermercados', 'la emigración española en el siglo veinte', 'las palabras de origen árabe en el español',
    'las tertulias en la vida cultural', 'la imprenta y la difusión de los libros', 'la historia del tango', 'la gastronomía como patrimonio',
    'los refranes y la sabiduría popular', 'la arquitectura de los pueblos blancos', 'la vida cotidiana en una ciudad medieval', 'el origen de los apellidos',
    'los cambios en el ocio de los jóvenes', 'la historia de la radio', 'el Día de Muertos en México', 'la cerámica tradicional',
    'las rutas comerciales del Mediterráneo antiguo', 'la despoblación del interior', 'el fútbol como fenómeno social', 'las bibliotecas públicas',
    'los carnavales', 'las mujeres en la historia de la ciencia', 'el turismo y el patrimonio', 'el aceite de oliva en la cultura mediterránea',
    'la música folclórica latinoamericana',
]

# R8 专八：评论、随笔
ESSAY_8 = [
    'la tecnología y la privacidad', 'el turismo masivo', 'la soledad en las ciudades', 'el cambio climático y la agricultura', 'la lectura en la era digital',
    'el trabajo a distancia', 'la inteligencia artificial en la educación', 'el consumo responsable', 'la despoblación rural', 'la ciencia y la desinformación',
    'el valor de las lenguas minoritarias', 'el ocio y las redes sociales', 'la vivienda de los jóvenes', 'la cultura de la prisa', 'el elogio del aburrimiento',
    'la transformación de los barrios', 'la meritocracia', 'el culto a la productividad', 'la nostalgia como negocio', 'la moda rápida',
    'el deporte como espectáculo', 'la traducción automática', 'la educación emocional en la escuela', 'el silencio en la vida moderna',
    'la obsolescencia programada', 'la comida como identidad', 'la longevidad y la jubilación', 'el papel de las humanidades', 'la ciudad de los quince minutos',
    'los museos en la era digital', 'la cultura del esfuerzo', 'las series y el ocio compartido', 'la economía colaborativa', 'el miedo al fracaso',
    'la amistad en la era digital', 'el valor del error', 'la publicidad dirigida a los niños', 'la fama efímera', 'los libros en papel',
    'el urbanismo y los coches', 'la ciencia ciudadana', 'el sentido del humor', 'la paciencia', 'la escritura a mano', 'el arte de regalar',
    'la puntualidad', 'la memoria y los teléfonos móviles', 'el turismo de experiencias', 'la jardinería urbana', 'el bilingüismo',
    'la vejez en la ciudad', 'cocinar en casa', 'el arte callejero', 'el periodismo local', 'la cultura del ruido', 'el valor de la lentitud',
    'los rankings universitarios', 'los emojis y la escritura', 'el deporte aficionado', 'la vida sin coche',
]
