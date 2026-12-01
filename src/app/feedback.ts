// 音效（Web Audio 现场合成，无外部文件）、西语朗读、撒花。
import { store } from '../lib/db/store';
import { toast } from '../components/ui';
import { isSpanish, pickSpanishVoice, rankSpanishVoices, speechText } from '../lib/spanish/speech';

let ctx: AudioContext | null = null;
const audio = () => {
  try {
    if (!ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) ctx = new AC();
    }
    if (ctx?.state === 'suspended') void ctx.resume();
  } catch {
    ctx = null;
  }
  return ctx;
};

const tone = (freq: number, type: OscillatorType, duration: number, gain = 0.1, delay = 0) => {
  const c = audio();
  if (!c || !store.settings.sound) return;
  try {
    const t = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(g).connect(c.destination);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  } catch {
    /* ignore */
  }
};

export const sfx = {
  right: () => {
    tone(659.25, 'sine', 0.14, 0.09);
    tone(987.77, 'sine', 0.26, 0.1, 0.09);
  },
  almost: () => {
    tone(587.33, 'triangle', 0.18, 0.08);
    tone(554.37, 'triangle', 0.22, 0.07, 0.1);
  },
  wrong: () => {
    tone(246.94, 'triangle', 0.2, 0.12);
    tone(196, 'triangle', 0.28, 0.1, 0.11);
  },
  done: () => [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, 'triangle', 0.36, 0.09, i * 0.11)),
};

let voices: SpeechSynthesisVoice[] = [];
const voiceListeners = new Set<() => void>();
const loadVoices = () => {
  try {
    voices = window.speechSynthesis?.getVoices() || [];
  } catch {
    voices = [];
  }
  voiceListeners.forEach((l) => l());
};
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  loadVoices();
  window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
}

/** 声音列表是异步加载的（Chrome 首次调用常常是空的），等一下再用。 */
const ensureVoices = (ms = 1200): Promise<SpeechSynthesisVoice[]> => {
  if (voices.length) return Promise.resolve(voices);
  loadVoices();
  if (voices.length) return Promise.resolve(voices);
  return new Promise((resolve) => {
    const done = () => {
      voiceListeners.delete(done);
      clearTimeout(timer);
      resolve(voices);
    };
    const timer = setTimeout(() => {
      loadVoices();
      done();
    }, ms);
    voiceListeners.add(done);
  });
};

export const subscribeVoices = (fn: () => void) => {
  voiceListeners.add(fn);
  return () => void voiceListeners.delete(fn);
};
export const getSpanishVoices = () => rankSpanishVoices(voices);
export const hasSpanishVoice = () => voices.some(isSpanish);
export const voiceCount = () => voices.length;

let warned = false;
let seq = 0;

/** 停止正在朗读的内容（换题时用） */
export const stopSpeaking = () => {
  seq++;
  try {
    window.speechSynthesis?.cancel();
  } catch {
    /* ignore */
  }
};

/**
 * 朗读西语。传数组时依次读（单词，再读例句）。
 * force=true 表示用户主动点了“朗读”按钮，不受“自动朗读”开关影响。
 */
export const speak = (input: string | string[], force = false) => {
  const parts = (Array.isArray(input) ? input : [input]).filter(Boolean);
  if (!parts.length || (!force && !store.settings.autoSpeak)) return;
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  if (!synth) return;
  const id = ++seq;
  try {
    synth.cancel();
  } catch {
    /* ignore */
  }
  void ensureVoices().then((list) => {
    if (id !== seq) return; // 等声音期间又点了别的词
    const voice = pickSpanishVoice(list, store.settings.voice);
    // 列表非空却没有西语声音：浏览器只能用英语念，宁可不念。
    if (!voice && list.length) {
      if (!warned || force) toast('此设备没有西语朗读声音');
      warned = true;
      return;
    }
    try {
      for (const text of parts) {
        const u = new SpeechSynthesisUtterance(speechText(text));
        if (voice) {
          u.voice = voice;
          u.lang = voice.lang.replace('_', '-');
        } else {
          u.lang = 'es-ES'; // 少数浏览器拿不到声音列表，只能按语言让系统挑
        }
        u.rate = 0.9;
        synth.speak(u); // 浏览器会排队，读完一句再读下一句
      }
    } catch {
      /* ignore */
    }
  });
};

/** 结果页撒花（系统开启“减少动态效果”时不播放）。 */
export const confetti = () => {
  try {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  } catch {
    /* ignore */
  }
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '60' });
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  canvas.style.width = `${innerWidth}px`;
  canvas.style.height = `${innerHeight}px`;
  document.body.appendChild(canvas);
  const c = canvas.getContext('2d');
  if (!c) return canvas.remove();
  c.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement);
  const colors = ['--accent', '--ok', '--warn', '--bad', '--hero-accent'].map((v) => css.getPropertyValue(v).trim() || '#2A44C9');
  const pieces = Array.from({ length: 110 }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * 120,
    y: innerHeight * 0.35,
    vx: (Math.random() - 0.5) * 14,
    vy: -Math.random() * 14 - 4,
    w: Math.random() * 6 + 4,
    h: Math.random() * 10 + 6,
    rot: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.3,
    color: colors[Math.floor(Math.random() * colors.length)],
  }));
  let frame = 0;
  const tick = () => {
    c.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of pieces) {
      p.vy += 0.38;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.globalAlpha = Math.max(0, 1 - frame / 150);
      c.fillStyle = p.color;
      c.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.rot * 2)));
      c.restore();
    }
    if (++frame < 150) requestAnimationFrame(tick);
    else canvas.remove();
  };
  requestAnimationFrame(tick);
};
