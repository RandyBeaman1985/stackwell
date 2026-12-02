// Offline analysis of sfx recipes without WebAudio (Node has no OfflineAudioContext).
// Renders the voice specs a cue records (tones, noise bursts) the way the WebAudio graph schedules them:
// linear attack then exponential decay to 1e-4, exponential frequency glides, RBJ biquad filters.
// Close enough to compare levels, attacks and spectra between cues; the reverb send, panner and master chain are left out.
import { createRng, type Rng } from '../../src/audio/rng';
import { CUES, recordCue, type CueDef, type VoiceSpec } from '../../src/audio/sfx';
import { FLOOR } from '../../src/audio/synth';
import type { SoundCue } from '../../src/audio/types';

export const SR = 44100;

interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number; x1: number; x2: number; y1: number; y2: number }

function biquad(type: BiquadFilterType, f: number, q: number): Biquad {
  const bq: Biquad = { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0, x1: 0, x2: 0, y1: 0, y2: 0 };
  setCoeffs(bq, type, f, q);
  return bq;
}

function setCoeffs(bq: Biquad, type: BiquadFilterType, f: number, q: number): void {
  const w = (2 * Math.PI * Math.min(f, SR * 0.49)) / SR;
  const cw = Math.cos(w), sw = Math.sin(w);
  // WebAudio reads lowpass/highpass Q in dB; bandpass Q is the usual bandwidth Q
  const qq = type === 'bandpass' ? Math.max(0.0001, q) : Math.pow(10, q / 20);
  const alpha = sw / (2 * qq);
  let b0: number, b1: number, b2: number;
  if (type === 'highpass') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2; }
  else if (type === 'bandpass') { b0 = alpha; b1 = 0; b2 = -alpha; }
  else { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2; }
  const a0 = 1 + alpha;
  bq.b0 = b0 / a0; bq.b1 = b1 / a0; bq.b2 = b2 / a0; bq.a1 = (-2 * cw) / a0; bq.a2 = (1 - alpha) / a0;
}

function run(bq: Biquad, x: number): number {
  const y = bq.b0 * x + bq.b1 * bq.x1 + bq.b2 * bq.x2 - bq.a1 * bq.y1 - bq.a2 * bq.y2;
  bq.x2 = bq.x1; bq.x1 = x; bq.y2 = bq.y1; bq.y1 = y;
  return y;
}

/** Envelope value `tau` seconds after the voice starts. */
function envAt(tau: number, g: number, a: number, dur: number): number {
  if (tau < 0 || tau > dur + 0.03) return 0;
  const peak = Math.max(FLOOR, g);
  if (tau < a) return FLOOR + (peak - FLOOR) * (tau / a);
  if (tau >= dur) return FLOOR;
  return peak * Math.pow(FLOOR / peak, (tau - a) / Math.max(1e-6, dur - a));
}

const expGlide = (f: number, f2: number, t: number, len: number): number => (t >= len ? f2 : f * Math.pow(f2 / f, t / len));

function osc(type: OscillatorType | undefined, phase: number): number {
  const p = phase - Math.floor(phase);
  switch (type) {
    case 'square': return p < 0.5 ? 1 : -1;
    case 'sawtooth': return 2 * p - 1;
    case 'triangle': return 1 - 4 * Math.abs(p - 0.5);
    default: return Math.sin(2 * Math.PI * p);
  }
}

function renderVoice(v: VoiceSpec, out: Float32Array, rng: Rng, scale: number): void {
  const start = Math.max(0, Math.floor(v.t * SR));
  const len = Math.ceil((v.dur + 0.03) * SR);
  if (v.kind === 'tone') {
    const a = Math.min(v.a ?? 0.004, v.dur * 0.8);
    const det = v.det ? Math.pow(2, v.det / 1200) : 1;
    const hp = v.hp ? biquad('highpass', v.hp, 0) : null;
    const lp = v.lp ? biquad('lowpass', v.lp, v.q ?? 0.7) : null;
    let phase = 0;
    for (let i = 0; i < len && start + i < out.length; i++) {
      const tau = i / SR;
      const f = (v.f2 !== undefined ? expGlide(v.f, Math.max(1, v.f2), tau, v.slide ?? v.dur) : v.f) * det;
      phase += f / SR;
      let x = osc(v.type, phase);
      if (hp) x = run(hp, x);
      if (lp) {
        if (v.lpTo && i % 16 === 0) setCoeffs(lp, 'lowpass', expGlide(v.lp ?? 1000, Math.max(20, v.lpTo), tau, v.dur), v.q ?? 0.7);
        x = run(lp, x);
      }
      out[start + i] = (out[start + i] ?? 0) + x * envAt(tau, v.g, a, v.dur) * scale;
    }
  } else {
    const a = Math.min(v.a ?? (v.swell ? v.dur * 0.45 : 0.003), v.dur * 0.9);
    const type = v.type;
    const bq = type ? biquad(type, v.f ?? 1000, v.q ?? 0.8) : null;
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len && start + i < out.length; i++) {
      const tau = i / SR;
      const w = rng.next() * 2 - 1;
      let x: number;
      if (v.pink) {
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        x = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      } else x = w * 0.6;
      if (bq && type) {
        if (v.f2 && i % 16 === 0) setCoeffs(bq, type, expGlide(v.f ?? 1000, Math.max(20, v.f2), tau, v.dur), v.q ?? 0.8);
        x = run(bq, x);
      }
      out[start + i] = (out[start + i] ?? 0) + x * envAt(tau, v.g, a, v.dur) * scale;
    }
  }
}

/** Render a cue (at its table gain) to a mono buffer. */
export function renderCue(cue: SoundCue, opts: { pitch?: number; seed?: number; defs?: Record<SoundCue, CueDef> } = {}): Float32Array {
  const defs = opts.defs ?? CUES;
  const rng = createRng(opts.seed ?? 1);
  const specs = recordCue(cue, opts.pitch ?? 1, rng, defs);
  const end = specs.reduce((m, s) => Math.max(m, s.t + s.dur + 0.05), 0.1);
  const out = new Float32Array(Math.ceil(end * SR));
  const gain = defs[cue].gain;
  for (const s of specs) renderVoice(s, out, rng, gain);
  return out;
}

export interface Metrics {
  /** sample peak */
  peak: number;
  /** loudest 50 ms RMS: a rough momentary loudness */
  loud: number;
  /** seconds from onset to half the peak envelope: short = clicky/harsh */
  attack: number;
  /** share of energy above 4 kHz */
  hf: number;
  /** spectral centroid, Hz */
  centroid: number;
  /** seconds until the envelope stays under -40 dB of peak */
  length: number;
}

export function metrics(x: Float32Array): Metrics {
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const win = Math.floor(SR * 0.05);
  let loud = 0;
  for (let i = 0; i + win <= x.length; i += Math.floor(win / 4)) {
    let s = 0;
    for (let j = i; j < i + win; j++) s += (x[j] ?? 0) ** 2;
    loud = Math.max(loud, Math.sqrt(s / win));
  }
  // envelope: max |x| over 0.5 ms blocks
  const blk = Math.floor(SR * 0.0005);
  const env: number[] = [];
  for (let i = 0; i < x.length; i += blk) {
    let m = 0;
    for (let j = i; j < Math.min(x.length, i + blk); j++) m = Math.max(m, Math.abs(x[j] ?? 0));
    env.push(m);
  }
  const envPeak = Math.max(...env, 1e-12);
  const onset = env.findIndex((v) => v > envPeak * 0.01);
  const half = env.findIndex((v) => v >= envPeak * 0.5);
  const attack = onset < 0 || half < 0 ? 0 : (half - onset) * (blk / SR);
  let lastLoud = 0;
  env.forEach((v, i) => { if (v > envPeak * 0.01) lastLoud = i; });
  const length = lastLoud * (blk / SR);
  const { hf, centroid } = spectrum(x);
  return { peak, loud, attack, hf, centroid, length };
}

function spectrum(x: Float32Array): { hf: number; centroid: number } {
  let n = 1;
  while (n < x.length) n <<= 1;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < x.length; i++) re[i] = x[i] ?? 0;
  fft(re, im);
  let tot = 0, high = 0, wsum = 0;
  for (let k = 1; k < n / 2; k++) {
    const p = (re[k] ?? 0) ** 2 + (im[k] ?? 0) ** 2;
    const f = (k * SR) / n;
    tot += p; wsum += p * f;
    if (f > 4000) high += p;
  }
  return { hf: tot > 0 ? high / tot : 0, centroid: tot > 0 ? wsum / tot : 0 };
}

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i] ?? 0; re[i] = re[j] ?? 0; re[j] = tr;
      const ti = im[i] ?? 0; im[i] = im[j] ?? 0; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = i + j, b = i + j + len / 2;
        const xr = (re[b] ?? 0) * cr - (im[b] ?? 0) * ci;
        const xi = (re[b] ?? 0) * ci + (im[b] ?? 0) * cr;
        re[b] = (re[a] ?? 0) - xr; im[b] = (im[a] ?? 0) - xi;
        re[a] = (re[a] ?? 0) + xr; im[a] = (im[a] ?? 0) + xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

export const db = (x: number): number => 20 * Math.log10(Math.max(1e-9, x));
