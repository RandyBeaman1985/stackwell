import type { Rng } from './rng';
import { drain, type Steps } from './slices';

export interface SynthEnv {
  c: AudioContext;
  white: AudioBuffer;
  pink: AudioBuffer;
  rng: Rng;
}

export interface ToneSpec {
  t: number;
  f: number;
  /** glide target frequency */
  f2?: number;
  /** seconds taken by the glide (default dur) */
  slide?: number;
  type?: OscillatorType;
  dur: number;
  g: number;
  /** attack seconds */
  a?: number;
  /** detune cents */
  det?: number;
  lp?: number;
  lpTo?: number;
  q?: number;
  hp?: number;
}

export const FLOOR = 0.0001;

/** When a tone or noise burst has fully stopped. */
export const toneEnd = (s: { t: number; dur: number }): number => s.t + s.dur + 0.03;

/** One enveloped oscillator. Returns the time it ends. */
export function tone(env: SynthEnv, dest: AudioNode, s: ToneSpec): number {
  const c = env.c;
  const o = c.createOscillator();
  o.type = s.type ?? 'sine';
  o.frequency.setValueAtTime(s.f, s.t);
  if (s.f2 !== undefined) o.frequency.exponentialRampToValueAtTime(Math.max(1, s.f2), s.t + (s.slide ?? s.dur));
  if (s.det) o.detune.setValueAtTime(s.det, s.t);
  const e = c.createGain();
  const a = Math.min(s.a ?? 0.004, s.dur * 0.8);
  e.gain.setValueAtTime(FLOOR, s.t);
  e.gain.linearRampToValueAtTime(Math.max(FLOOR, s.g), s.t + a);
  e.gain.exponentialRampToValueAtTime(FLOOR, s.t + s.dur);
  let head: AudioNode = o;
  const chain: AudioNode[] = [o, e];
  if (s.hp) {
    const h = c.createBiquadFilter();
    h.type = 'highpass';
    h.frequency.value = s.hp;
    head.connect(h);
    head = h;
    chain.push(h);
  }
  if (s.lp) {
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(s.lp, s.t);
    if (s.lpTo) f.frequency.exponentialRampToValueAtTime(Math.max(20, s.lpTo), s.t + s.dur);
    f.Q.value = s.q ?? 0.7;
    head.connect(f);
    head = f;
    chain.push(f);
  }
  head.connect(e);
  e.connect(dest);
  const end = toneEnd(s);
  o.start(s.t);
  o.stop(end);
  o.onended = () => {
    for (const n of chain) {
      try { n.disconnect(); } catch { /* already gone */ }
    }
  };
  return end;
}

export interface NoiseSpec {
  t: number;
  dur: number;
  g: number;
  a?: number;
  type?: BiquadFilterType;
  f?: number;
  f2?: number;
  q?: number;
  pink?: boolean;
  /** exponent shaping of the decay: true = swell (rise then fall) */
  swell?: boolean;
}

export function noise(env: SynthEnv, dest: AudioNode, s: NoiseSpec): number {
  const c = env.c;
  const src = c.createBufferSource();
  const buf = s.pink ? env.pink : env.white;
  src.buffer = buf;
  src.loop = true;
  const off = env.rng.next() * Math.max(0.1, buf.duration - 0.2);
  const e = c.createGain();
  const a = s.a ?? (s.swell ? s.dur * 0.45 : 0.003);
  e.gain.setValueAtTime(FLOOR, s.t);
  e.gain.linearRampToValueAtTime(Math.max(FLOOR, s.g), s.t + Math.min(a, s.dur * 0.9));
  e.gain.exponentialRampToValueAtTime(FLOOR, s.t + s.dur);
  let head: AudioNode = src;
  const chain: AudioNode[] = [src, e];
  if (s.type) {
    const f = c.createBiquadFilter();
    f.type = s.type;
    f.frequency.setValueAtTime(s.f ?? 1000, s.t);
    if (s.f2) f.frequency.exponentialRampToValueAtTime(Math.max(20, s.f2), s.t + s.dur);
    f.Q.value = s.q ?? 0.8;
    src.connect(f);
    head = f;
    chain.push(f);
  }
  head.connect(e);
  e.connect(dest);
  const end = toneEnd(s);
  src.start(s.t, off);
  src.stop(end);
  src.onended = () => {
    for (const n of chain) {
      try { n.disconnect(); } catch { /* already gone */ }
    }
  };
  return end;
}

/** Partials of a soft struck bell: inharmonic, upper ones decay sooner. `a` = attack seconds. */
export function bellPartials(t: number, f: number, dur: number, g: number, a = 0.002, maxF = 14000): ToneSpec[] {
  const parts: Array<[number, number, number]> = [[1, 1, 1], [2.01, 0.34, 0.55], [2.76, 0.22, 0.38], [5.4, 0.08, 0.2]];
  const out: ToneSpec[] = [];
  for (const [r, amp, dm] of parts) {
    if (f * r > maxF) continue;
    out.push({ t, f: f * r, dur: dur * dm, g: g * amp, a });
  }
  return out;
}

/** Soft struck-bell: inharmonic partials with shorter decay for the upper ones. */
export function bell(env: SynthEnv, dest: AudioNode, t: number, f: number, dur: number, g: number, a = 0.002, maxF = 14000): number {
  let end = t;
  for (const s of bellPartials(t, f, dur, g, a, maxF)) end = Math.max(end, tone(env, dest, s));
  return end;
}

/** Partials of a warm electric-piano-ish note. `bright` 0..1 */
export function epPartials(t: number, f: number, dur: number, g: number, bright: number): ToneSpec[] {
  return [
    { t, f, dur, g, a: 0.004 },
    { t, f: f * 2, dur: dur * 0.45, g: g * (0.12 + 0.3 * bright), a: 0.003 },
    { t, f: f * 7.02, dur: 0.12, g: g * 0.07 * bright, a: 0.001 },
    { t, f: f * 1.003, dur: dur * 0.8, g: g * 0.35, a: 0.006, type: 'triangle' },
  ];
}

/** Warm electric-piano-ish note. `bright` 0..1 */
export function ep(env: SynthEnv, dest: AudioNode, t: number, f: number, dur: number, g: number, bright: number): number {
  let end = t;
  for (const s of epPartials(t, f, dur, g, bright)) end = Math.max(end, tone(env, dest, s));
  return end;
}

/** Samples generated between two yields of the sliced buffer builders (well under a millisecond of work). */
export const CHUNK = 8192;

/** Generate a reverb impulse: warm, stereo, exponentially decaying noise. */
export function makeImpulse(c: AudioContext, rng: Rng, seconds: number, decay: number): AudioBuffer {
  return drain(impulseSteps(c, rng, seconds, decay));
}

/** makeImpulse as a generator that yields every CHUNK samples (see slices.ts). */
export function* impulseSteps(c: AudioContext, rng: Rng, seconds: number, decay: number): Steps<AudioBuffer> {
  const len = Math.max(1, Math.floor(c.sampleRate * seconds));
  const buf = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const n = rng.next() * 2 - 1;
      lp += (n - lp) * 0.35 * (1 - (i / len) * 0.6);
      const env = Math.pow(1 - i / len, decay);
      d[i] = lp * env * 1.6;
      if ((i & (CHUNK - 1)) === CHUNK - 1) yield;
    }
  }
  return buf;
}

export function makeNoise(c: AudioContext, rng: Rng, seconds: number, kind: 'white' | 'pink'): AudioBuffer {
  return drain(noiseSteps(c, rng, seconds, kind));
}

/** makeNoise as a generator that yields every CHUNK samples (see slices.ts). */
export function* noiseSteps(c: AudioContext, rng: Rng, seconds: number, kind: 'white' | 'pink'): Steps<AudioBuffer> {
  const x = Math.floor(c.sampleRate * 0.05);
  const total = Math.floor(c.sampleRate * seconds) + x;
  const d = new Float32Array(total);
  if (kind === 'white') {
    for (let i = 0; i < total; i++) {
      d[i] = (rng.next() * 2 - 1) * 0.6;
      if ((i & (CHUNK - 1)) === CHUNK - 1) yield;
    }
  } else {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < total; i++) {
      const w = rng.next() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
      if ((i & (CHUNK - 1)) === CHUNK - 1) yield;
    }
  }
  // Seamless loop: the first x samples blend into the discarded tail.
  const len = total - x;
  const buf = c.createBuffer(1, len, c.sampleRate);
  const out = buf.getChannelData(0);
  out.set(d.subarray(0, len));
  for (let i = 0; i < x; i++) {
    const k = i / x;
    out[i] = (d[i] ?? 0) * k + (d[len + i] ?? 0) * (1 - k);
  }
  return buf;
}
