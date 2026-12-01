// 朗读用的纯函数：清理词条里的注释、给西语声音排序。不碰浏览器 API，方便测试。

export interface VoiceLike {
  name: string;
  lang: string;
  voiceURI: string;
  localService: boolean;
  default?: boolean;
}

const ARTICLE = /^(el|la|los|las|lo)$/i;
const PREP = /^(a|al|de|del|en|con|por|para|sobre|entre|hacia|contra|desde)$/i;

/**
 * 把词条变成适合朗读的文本：
 * - producir(se) → producir；ocurrírsele (a uno una cosa) → ocurrírsele
 * - consistir (en) → consistir en（括号里只有一个介词时保留）
 * - Ilíada (La) → La Ilíada
 * - tratar de + inf. → tratar de；etcétera (etc.) → etcétera
 * - jefe, jefa / ida/vuelta → 中间停顿
 */
export const speechText = (raw: string): string => {
  let s = raw.normalize('NFC');
  s = s.replace(/(\p{L})\((?:se|le|les|la|lo)\)/gu, '$1');
  s = s.replace(/^(.+?)\s*\(([^()]+)\)\s*$/u, (all, head: string, inner: string) => {
    const t = inner.trim();
    if (ARTICLE.test(t)) return `${t} ${head}`;
    if (PREP.test(t)) return `${head} ${t}`;
    return head;
  });
  s = s.replace(/\s*\([^()]*\)/g, '');
  s = s.replace(/\s*\+\s*(inf|infinitivo|subj|subjuntivo|ind|indicativo|n|s|sust|sustantivo|adj|algo|alguien|a\.\s*c\.|a\/c)\.?/gi, '');
  s = s.replace(/\b(etc|sth|sb|a\/c|alg\.)\.?$/i, '');
  s = s.replace(/\s*[\/|;]\s*/g, ', ');
  s = s.replace(/[…~=+*_#\[\]{}<>]/g, ' ');
  s = s.replace(/\s+/g, ' ').replace(/[\s,.;:]+$/, '').replace(/^[\s,.;:]+/, '');
  return s.trim() || raw.trim();
};

const norm = (lang: string) => (lang || '').replace('_', '-').toLowerCase();
export const isSpanish = (v: Pick<VoiceLike, 'lang'>) => norm(v.lang).startsWith('es');

const REGION = ['es-es', 'es-mx', 'es-us', 'es-419'];
const NICE = /natural|neural|premium|enhanced|mejorad|siri/i;

/**
 * 西语声音排序。本地声音优先：在线声音（Chrome 的 Google 声音、Edge 的 Online 声音）
 * 网络一卡就会悄悄换成系统默认声音，通常是英语——这正是“偶尔变成英语念法”的来源。
 */
export const rankSpanishVoices = <V extends VoiceLike>(voices: readonly V[]): V[] => {
  const score = (v: V) => {
    const l = norm(v.lang);
    const r = REGION.indexOf(l);
    return (v.localService ? 0 : 100) + (r < 0 ? 10 : r * 2) - (NICE.test(v.name) ? 1 : 0);
  };
  return voices.filter(isSpanish).sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name));
};

/** 用户选过的声音还在就用它，否则自动挑。没有西语声音时返回 null。 */
export const pickSpanishVoice = <V extends VoiceLike>(voices: readonly V[], preferredURI = ''): V | null => {
  const ranked = rankSpanishVoices(voices);
  if (preferredURI) {
    const hit = ranked.find((v) => v.voiceURI === preferredURI);
    if (hit) return hit;
  }
  return ranked[0] || null;
};

export const voiceLabel = (v: VoiceLike) => {
  const region: Record<string, string> = { 'es-es': '西班牙', 'es-mx': '墨西哥', 'es-us': '美国', 'es-ar': '阿根廷', 'es-co': '哥伦比亚', 'es-419': '拉美' };
  const name = v.name.replace(/^(Microsoft|Google)\s+/i, '').replace(/\s*[-–]\s*Spanish.*$/i, '').replace(/\s*\(.*\)\s*$/, '');
  return `${name} · ${region[norm(v.lang)] || v.lang}${v.localService ? '' : '（在线）'}`;
};
