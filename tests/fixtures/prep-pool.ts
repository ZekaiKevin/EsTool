/** 不同情节的介词填空 */
export const POOL: [string, string][] = [
  ['Mañana salimos ___ Valencia en el tren de las siete.', 'para'],
  ['El regalo es ___ mi abuela, que cumple ochenta años.', 'para'],
  ['Paseamos ___ el parque hasta que se hizo de noche.', 'por'],
  ['Mi hermano trabaja ___ camarero en un hotel de la costa.', 'de'],
  ['La reunión empieza ___ las diez en la sala grande.', 'a'],
  ['Gracias ___ tu ayuda con la mudanza del piso.', 'por'],
  ['Vamos ___ pie porque la estación está muy cerca.', 'a'],
  ['Esta mesa es ___ madera de roble y pesa muchísimo.', 'de'],
  ['Pienso ___ mis amigos del colegio cada verano.', 'en'],
  ['El autobús ___ Toledo llega con veinte minutos de retraso.', 'de'],
  ['Compré un cuaderno ___ apuntar las palabras nuevas.', 'para'],
  ['Los niños juegan ___ la arena de la playa toda la tarde.', 'en'],
  ['Nos vemos ___ la puerta del cine media hora antes.', 'en'],
  ['Mi prima se casó ___ un arquitecto chileno en primavera.', 'con'],
  ['Este jarabe es bueno ___ la tos y el dolor de garganta.', 'para'],
  ['Cambié mi bicicleta vieja ___ una guitarra eléctrica.', 'por'],
  ['La biblioteca abre ___ nueve de la mañana los sábados.', 'a las'],
  ['Mi vecino siempre sueña ___ viajar a Islandia.', 'con'],
];

/** 一段文字 → 流式回复 */
export const sse = (text: string) => {
  let out = '';
  for (let i = 0; i < text.length; i += 40) out += `data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + 40) } }] })}\n\n`;
  return `${out}data: [DONE]\n\n`;
};
