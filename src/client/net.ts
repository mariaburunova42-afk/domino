import { io } from 'socket.io-client';

function makeId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
}

export const pid: string = (() => {
  let v = localStorage.getItem('domino.pid');
  if (!v) { v = makeId(); localStorage.setItem('domino.pid', v); }
  return v;
})();

export const socket = io({ transports: ['websocket', 'polling'] });

export function call<T = any>(event: string, data?: unknown): Promise<T> {
  return new Promise(resolve => socket.emit(event, data ?? {}, (res: T) => resolve(res)));
}

// ---------- звук ----------
let ctx: AudioContext | null = null;
export const soundOn = { value: localStorage.getItem('domino.sound') !== '0' };
export function setSound(on: boolean) { soundOn.value = on; localStorage.setItem('domino.sound', on ? '1' : '0'); }

function tone(freq: number, dur: number, type: OscillatorType, vol: number, when = 0) {
  if (!soundOn.value) return;
  try {
    ctx ??= new AudioContext();
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(40, freq * 0.5), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t); o.stop(t + dur);
  } catch { /* звук недоступен */ }
}
export const sfx = {
  place: () => { tone(900, 0.05, 'square', 0.08); tone(180, 0.09, 'triangle', 0.25, 0.01); },
  draw: () => tone(420, 0.12, 'sine', 0.08),
  pass: () => tone(200, 0.18, 'sine', 0.08),
  score: () => { tone(880, 0.18, 'sine', 0.12); tone(1320, 0.3, 'sine', 0.1, 0.1); },
  turn: () => { tone(660, 0.12, 'sine', 0.08); tone(990, 0.16, 'sine', 0.06, 0.09); },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.35, 'triangle', 0.12, i * 0.12)),
  fish: () => { tone(300, 0.3, 'sawtooth', 0.06); tone(220, 0.4, 'sawtooth', 0.06, 0.2); },
};
