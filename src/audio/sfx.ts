import { createRng, mtof, type Rng } from './rng';
import { bell, bellPartials, ep, epPartials, noise, tone, type NoiseSpec, type SynthEnv, type ToneSpec } from './synth';
import type { SoundCue } from './types';

/** What a cue recipe may use. Times given to helpers are offsets from the cue start. */
export interface Kit {
  /** pitch multiplier (cue pitch option x small random drift) */
  p: number;
  rnd(): number;
  tone(at: number, s: Omit<ToneSpec, 't'>): void;
  noise(at: number, s: Omit<NoiseSpec, 't'>): void;
  /** `a` = attack seconds (default 0.002) */
  bell(at: number, f: number, dur: number, g: number, a?: number): void;
  ep(at: number, f: number, dur: number, g: number, bright?: number): void;
}

/**
 * How a cue sounds. When it may play (cooldowns, windows, voice caps, speed and zoom gates) lives in
 * governor.ts so the scheduling rules stay pure and testable.
 */
export interface CueDef {
  /** level in the sfx mix: UI quietest, world texture very low, alerts clearest */
  gain: number;
  /** reverb send 0..1 */
  wet: number;
  /** random pitch drift (fraction) so repeats never sound identical */
  drift: number;
  /** music/ambience dip depth for big cues */
  duck?: { depth: number; hold: number; release: number };
  play(k: Kit): void;
}

const n = (m: number): number => mtof(m);
/** Soft bell attack for sfx (the shared helper defaults to a 2 ms strike). */
const BA = 0.006;

// Design notes. All recipes are original: sine/triangle partials and filtered noise, no samples.
// - attacks of 3 ms or more (8 ms or more on tonal cues), no raw square/saw above 1.5 kHz, bells capped at 9 kHz
// - levels: ui ~ -32 dB RMS, build ~ -24, world ~ -34, events ~ -27, alerts -24..-19, fanfares ~ -19
export const CUES: Record<SoundCue, CueDef> = {
  'ui.click': {
    gain: 0.2, wet: 0.04, drift: 0.05,
    play: (k) => {
      k.tone(0, { f: 950 * k.p, f2: 640 * k.p, dur: 0.045, g: 0.4, a: 0.003 });
      k.noise(0, { dur: 0.018, g: 0.05, type: 'bandpass', f: 2200, q: 1.4, a: 0.002 });
    },
  },
  'ui.hover': {
    gain: 0.1, wet: 0.04, drift: 0.05,
    play: (k) => k.tone(0, { f: 1320 * k.p, dur: 0.035, g: 0.22, a: 0.006 }),
  },
  'ui.open': {
    gain: 0.24, wet: 0.18, drift: 0.02,
    play: (k) => {
      k.tone(0, { f: n(72) * k.p, f2: n(76) * k.p, dur: 0.12, g: 0.24, a: 0.012 });
      k.tone(0.06, { f: n(79) * k.p, dur: 0.18, g: 0.22, a: 0.012 });
      k.noise(0, { dur: 0.14, g: 0.04, type: 'bandpass', f: 700, f2: 2400, q: 1.1, swell: true });
    },
  },
  'ui.close': {
    gain: 0.22, wet: 0.18, drift: 0.02,
    play: (k) => {
      k.tone(0, { f: n(79) * k.p, dur: 0.1, g: 0.22, a: 0.01 });
      k.tone(0.06, { f: n(76) * k.p, f2: n(72) * k.p, dur: 0.16, g: 0.22, a: 0.012 });
      k.noise(0, { dur: 0.13, g: 0.035, type: 'bandpass', f: 2400, f2: 700, q: 1.1, swell: true });
    },
  },
  'ui.error': {
    gain: 0.25, wet: 0.08, drift: 0.02,
    play: (k) => {
      k.tone(0, { f: 220 * k.p, dur: 0.13, g: 0.32, type: 'triangle', lp: 750, a: 0.008 });
      k.tone(0.1, { f: 165 * k.p, dur: 0.22, g: 0.34, type: 'triangle', lp: 600, a: 0.008 });
    },
  },
  'ui.toggle': {
    gain: 0.2, wet: 0.06, drift: 0.02,
    play: (k) => {
      k.tone(0, { f: n(76) * k.p, dur: 0.05, g: 0.3, type: 'triangle', lp: 2400, a: 0.004 });
      k.tone(0.045, { f: n(81) * k.p, dur: 0.08, g: 0.28, type: 'triangle', lp: 2400, a: 0.004 });
    },
  },
  'build.place': {
    gain: 0.22, wet: 0.1, drift: 0.06,
    play: (k) => {
      k.tone(0, { f: 175 * k.p, f2: 72 * k.p, dur: 0.15, g: 0.7, a: 0.004 });
      k.noise(0, { dur: 0.05, g: 0.16, type: 'bandpass', f: 1100, q: 1.2, a: 0.003 });
      k.tone(0.012, { f: 760 * k.p, dur: 0.14, g: 0.08, type: 'triangle', lp: 1600, a: 0.004 });
    },
  },
  'build.placeBig': {
    gain: 0.21, wet: 0.28, drift: 0.03,
    duck: { depth: 0.25, hold: 0.25, release: 0.7 },
    play: (k) => {
      k.tone(0, { f: 105 * k.p, f2: 42 * k.p, dur: 0.42, g: 0.8, a: 0.006 });
      k.noise(0, { dur: 0.32, g: 0.26, type: 'lowpass', f: 800, f2: 120, q: 0.6, pink: true, a: 0.006 });
      [60, 64, 67, 71].forEach((m, i) => k.bell(0.05 + i * 0.05, n(m + 12) * k.p, 0.9, 0.1, BA));
    },
  },
  'build.demolish': {
    gain: 0.22, wet: 0.18, drift: 0.05,
    duck: { depth: 0.2, hold: 0.3, release: 0.8 },
    play: (k) => {
      k.noise(0, { dur: 0.55, g: 0.42, type: 'bandpass', f: 1600, f2: 180, q: 0.8, a: 0.012 });
      k.tone(0, { f: 115 * k.p, f2: 38 * k.p, dur: 0.48, g: 0.7, a: 0.006 });
      for (let i = 0; i < 6; i++) {
        const at = 0.06 + k.rnd() * 0.45;
        k.noise(at, { dur: 0.04, g: 0.1 * (1 - at), type: 'bandpass', f: 500 + k.rnd() * 1500, q: 2.2, a: 0.004 });
      }
    },
  },
  'build.invalid': {
    gain: 0.3, wet: 0.06, drift: 0.02,
    play: (k) => {
      k.tone(0, { f: 230 * k.p, f2: 180 * k.p, dur: 0.09, g: 0.45, type: 'triangle', lp: 700, a: 0.006 });
      k.tone(0.1, { f: 210 * k.p, f2: 160 * k.p, dur: 0.12, g: 0.45, type: 'triangle', lp: 600, a: 0.006 });
    },
  },
  'build.undo': {
    gain: 0.28, wet: 0.14, drift: 0.03,
    play: (k) => {
      k.noise(0, { dur: 0.2, g: 0.14, type: 'bandpass', f: 1800, f2: 500, q: 1.0, swell: true });
      k.tone(0, { f: n(74) * k.p, f2: n(67) * k.p, dur: 0.18, g: 0.3, type: 'triangle', lp: 2000, a: 0.008 });
    },
  },
  'money.income': {
    gain: 0.28, wet: 0.28, drift: 0.03,
    play: (k) => {
      k.bell(0, n(84) * k.p, 0.35, 0.26, BA);
      k.bell(0.08, n(88) * k.p, 0.55, 0.26, BA);
    },
  },
  'money.expense': {
    gain: 0.26, wet: 0.18, drift: 0.03,
    play: (k) => {
      k.tone(0, { f: n(72) * k.p, dur: 0.16, g: 0.3, type: 'triangle', lp: 1500, a: 0.008 });
      k.tone(0.1, { f: n(67) * k.p, dur: 0.28, g: 0.3, type: 'triangle', lp: 1300, a: 0.008 });
    },
  },
  'money.rentDay': {
    gain: 0.36, wet: 0.42, drift: 0.01,
    duck: { depth: 0.15, hold: 0.4, release: 0.8 },
    play: (k) => {
      [74, 77, 81, 84, 86].forEach((m, i) => k.bell(i * 0.09, n(m) * k.p, 0.9 - i * 0.05, 0.2, BA));
      k.ep(0, n(50) * k.p, 0.7, 0.18, 0.2);
    },
  },
  // A single soft, rounded tone with a short body: a hint that a lift arrived, not a doorbell.
  // The note is picked from three neighbours so the occasional repeat never sounds identical.
  'lift.ding': {
    gain: 0.07, wet: 0.22, drift: 0.008,
    play: (k) => {
      const f = [n(72), n(74), n(76)][Math.floor(k.rnd() * 3)] ?? n(74);
      k.tone(0, { f: f * k.p, dur: 0.75, g: 0.5, a: 0.014 });
      k.tone(0, { f: f * 2.003 * k.p, dur: 0.22, g: 0.06, a: 0.012 });
      k.tone(0, { f: f * 0.5 * k.p, dur: 0.4, g: 0.08, a: 0.02 });
    },
  },
  'lift.doorsOpen': {
    gain: 0.16, wet: 0.1, drift: 0.05,
    play: (k) => {
      k.noise(0, { dur: 0.4, g: 0.14, type: 'bandpass', f: 320, f2: 720, q: 1.0, swell: true, pink: true });
      k.tone(0, { f: 80 * k.p, f2: 110 * k.p, dur: 0.4, g: 0.12, type: 'triangle', lp: 240, a: 0.1 });
    },
  },
  'lift.doorsClose': {
    gain: 0.16, wet: 0.1, drift: 0.05,
    play: (k) => {
      k.noise(0, { dur: 0.4, g: 0.14, type: 'bandpass', f: 720, f2: 320, q: 1.0, swell: true, pink: true });
      k.tone(0, { f: 110 * k.p, f2: 80 * k.p, dur: 0.4, g: 0.12, type: 'triangle', lp: 240, a: 0.1 });
      k.tone(0.39, { f: 95 * k.p, f2: 60 * k.p, dur: 0.1, g: 0.22, a: 0.008 });
    },
  },
  'lift.breakdown': {
    gain: 0.36, wet: 0.22, drift: 0.02,
    duck: { depth: 0.3, hold: 0.8, release: 1.2 },
    play: (k) => {
      k.tone(0, { f: 130 * k.p, f2: 34 * k.p, dur: 1.2, g: 0.5, type: 'sawtooth', lp: 420, lpTo: 80, a: 0.03 });
      k.tone(0, { f: 68 * k.p, f2: 28 * k.p, dur: 1.2, g: 0.35, type: 'triangle', lp: 220, a: 0.02 });
      k.noise(0, { dur: 1.0, g: 0.14, type: 'bandpass', f: 600, f2: 120, q: 1.5, a: 0.03 });
      for (let i = 0; i < 4; i++) k.noise(0.1 + i * 0.22 + k.rnd() * 0.05, { dur: 0.05, g: 0.14, type: 'bandpass', f: 300 + k.rnd() * 300, q: 3, a: 0.004 });
      k.tone(1.0, { f: 233 * k.p, dur: 0.3, g: 0.22, type: 'triangle', lp: 900, a: 0.012 });
      k.tone(1.15, { f: 185 * k.p, dur: 0.5, g: 0.22, type: 'triangle', lp: 800, a: 0.012 });
    },
  },
  'tenant.moveIn': {
    gain: 0.3, wet: 0.32, drift: 0.02,
    play: (k) => {
      k.noise(0, { dur: 0.05, g: 0.14, type: 'bandpass', f: 480, q: 2, a: 0.004 });
      k.noise(0.09, { dur: 0.05, g: 0.14, type: 'bandpass', f: 500, q: 2, a: 0.004 });
      [67, 71, 74, 79].forEach((m, i) => k.ep(0.2 + i * 0.1, n(m) * k.p, 0.6, 0.2, 0.4));
    },
  },
  'tenant.moveOut': {
    gain: 0.28, wet: 0.32, drift: 0.02,
    play: (k) => {
      k.tone(0, { f: 90 * k.p, f2: 55 * k.p, dur: 0.18, g: 0.45, a: 0.01 });
      k.noise(0, { dur: 0.08, g: 0.1, type: 'lowpass', f: 600, a: 0.004 });
      [74, 69, 65].forEach((m, i) => k.ep(0.18 + i * 0.13, n(m) * k.p, 0.55, 0.2, 0.25));
    },
  },
  'alert.info': {
    gain: 0.42, wet: 0.32, drift: 0.01,
    play: (k) => {
      k.bell(0, n(81) * k.p, 0.7, 0.3, BA);
      k.bell(0.14, n(88) * k.p, 0.9, 0.26, BA);
    },
  },
  'alert.warning': {
    gain: 0.66, wet: 0.2, drift: 0.01,
    duck: { depth: 0.15, hold: 0.3, release: 0.5 },
    play: (k) => {
      for (let i = 0; i < 2; i++) {
        k.tone(i * 0.24, { f: 659 * k.p, dur: 0.2, g: 0.38, type: 'triangle', lp: 2000, a: 0.012 });
        k.tone(i * 0.24, { f: 988 * k.p, dur: 0.15, g: 0.1, a: 0.01 });
      }
    },
  },
  'alert.danger': {
    gain: 0.62, wet: 0.2, drift: 0.005,
    duck: { depth: 0.35, hold: 0.7, release: 0.8 },
    play: (k) => {
      for (let i = 0; i < 3; i++) {
        const f = (i % 2 === 0 ? 740 : 554) * k.p;
        k.tone(i * 0.2, { f, dur: 0.18, g: 0.4, type: 'triangle', lp: 1600, a: 0.012 });
        k.tone(i * 0.2, { f: f * 0.5, dur: 0.2, g: 0.28, a: 0.012 });
      }
    },
  },
  'incident.fire': {
    gain: 0.75, wet: 0.2, drift: 0.01,
    duck: { depth: 0.35, hold: 1.0, release: 1.2 },
    play: (k) => {
      k.noise(0, { dur: 1.4, g: 0.3, type: 'lowpass', f: 300, f2: 1100, q: 0.7, swell: true, pink: true });
      for (let i = 0; i < 14; i++) {
        const at = k.rnd() * 1.3;
        k.noise(at, { dur: 0.025 + k.rnd() * 0.03, g: 0.06 + k.rnd() * 0.08, type: 'bandpass', f: 1500 + k.rnd() * 2000, q: 1.5, a: 0.003 });
      }
      for (let i = 0; i < 3; i++) {
        k.tone(0.15 + i * 0.4, { f: 880 * k.p, dur: 0.3, g: 0.2, type: 'triangle', lp: 1800, a: 0.015 });
        k.tone(0.3 + i * 0.4, { f: 698 * k.p, dur: 0.3, g: 0.2, type: 'triangle', lp: 1800, a: 0.015 });
      }
    },
  },
  'incident.outage': {
    gain: 0.38, wet: 0.24, drift: 0.01,
    duck: { depth: 0.35, hold: 0.8, release: 1.2 },
    play: (k) => {
      k.tone(0, { f: 360 * k.p, f2: 40 * k.p, dur: 1.4, g: 0.42, type: 'sawtooth', lp: 1200, lpTo: 80, a: 0.02 });
      k.tone(0, { f: 120 * k.p, f2: 28 * k.p, dur: 1.5, g: 0.36, a: 0.01 });
      k.noise(0, { dur: 0.06, g: 0.12, type: 'bandpass', f: 1500, q: 1, a: 0.004 });
      k.noise(0.1, { dur: 1.2, g: 0.08, type: 'lowpass', f: 600, f2: 80, pink: true });
      k.tone(1.4, { f: 60 * k.p, dur: 0.12, g: 0.26, a: 0.008 });
    },
  },
  'incident.resolved': {
    gain: 0.46, wet: 0.38, drift: 0.01,
    duck: { depth: 0.2, hold: 0.4, release: 0.8 },
    play: (k) => {
      [64, 67, 71, 76, 79].forEach((m, i) => k.ep(i * 0.1, n(m) * k.p, 0.9, 0.22, 0.6));
      k.bell(0.5, n(88) * k.p, 1.0, 0.16, BA);
    },
  },
  'charter.earned': {
    gain: 0.55, wet: 0.48, drift: 0,
    duck: { depth: 0.45, hold: 1.2, release: 1.2 },
    play: (k) => {
      [65, 69, 72, 76, 79, 83].forEach((m, i) => k.bell(i * 0.11, n(m + 12) * k.p, 1.2, 0.2, BA));
      k.noise(0.4, { dur: 1.3, g: 0.04, type: 'bandpass', f: 5000, q: 0.7, swell: true });
      k.tone(0.7, { f: n(53) * k.p, dur: 1.4, g: 0.25, a: 0.05 });
    },
  },
  'charter.final': {
    gain: 0.5, wet: 0.55, drift: 0,
    duck: { depth: 0.55, hold: 3.0, release: 2.0 },
    play: (k) => {
      [60, 65, 69, 72, 76, 79, 83, 88].forEach((m, i) => k.bell(i * 0.13, n(m + 12) * k.p, 2.0, 0.2, BA));
      [53, 60, 65, 69, 76].forEach((m) => k.tone(1.0, { f: n(m) * k.p, dur: 3.0, g: 0.13, type: 'triangle', lp: 2000, a: 0.25 }));
      k.noise(0.6, { dur: 2.4, g: 0.05, type: 'bandpass', f: 5000, q: 0.7, swell: true });
      k.tone(1.0, { f: n(41) * k.p, dur: 3.0, g: 0.35, a: 0.1 });
    },
  },
  // People. Original designs: hummed, voice-like contours and soft hand claps from sines and filtered noise.
  // A friendly "mm-hm!" from someone you are looking at: two short rising syllables, picked from three contours.
  'people.hello': {
    gain: 0.14, wet: 0.16, drift: 0.04,
    play: (k) => {
      const v = Math.floor(k.rnd() * 3);
      const f = [392, 440, 415][v] ?? 415;
      const lift = [1.26, 1.19, 1.33][v] ?? 1.26;
      k.tone(0, { f: f * k.p, f2: f * 1.12 * k.p, dur: 0.1, g: 0.3, a: 0.014 });
      k.tone(0, { f: f * 2 * k.p, f2: f * 2.24 * k.p, dur: 0.08, g: 0.04, a: 0.012 });
      k.tone(0.12, { f: f * 1.06 * k.p, f2: f * lift * k.p, dur: 0.17, g: 0.32, a: 0.016, slide: 0.12 });
      k.tone(0.12, { f: f * 2.12 * k.p, f2: f * 2 * lift * k.p, dur: 0.12, g: 0.035, a: 0.014, slide: 0.1 });
      k.noise(0.1, { dur: 0.04, g: 0.025, type: 'bandpass', f: 1300, q: 1.6, a: 0.006 });
    },
  },
  // A low, closed-mouth "hrrm-mm" falling away: a tenant who is not happy. Triangle behind a low-pass, wobbling.
  'people.grumble': {
    gain: 0.2, wet: 0.12, drift: 0.04,
    play: (k) => {
      k.tone(0, { f: 150 * k.p, f2: 128 * k.p, dur: 0.22, g: 0.4, type: 'triangle', lp: 520, a: 0.03 });
      k.tone(0.16, { f: 138 * k.p, f2: 104 * k.p, dur: 0.42, g: 0.38, type: 'triangle', lp: 460, lpTo: 260, a: 0.04 });
      k.tone(0.16, { f: 69 * k.p, f2: 52 * k.p, dur: 0.4, g: 0.16, a: 0.05 });
      k.noise(0.02, { dur: 0.45, g: 0.05, type: 'bandpass', f: 340, f2: 240, q: 1.2, pink: true, a: 0.04 });
    },
  },
  // A light ripple of hand claps and a soft "ahh" from the tower when a charter is earned; follows the fanfare.
  'people.applause': {
    gain: 1.5, wet: 0.3, drift: 0.02,
    play: (k) => {
      const start = 0.55;
      const span = 1.5;
      for (let i = 0; i < 26; i++) {
        const u = k.rnd();
        const at = start + u * span;
        // swells in, then thins out
        const env = Math.sin(Math.PI * Math.min(1, u * 1.15)) * 0.8 + 0.2;
        k.noise(at, { dur: 0.02 + k.rnd() * 0.014, g: (0.5 + k.rnd() * 0.4) * env, type: 'bandpass', f: 800 + k.rnd() * 900, q: 2.5, pink: true, a: 0.003 });
      }
      k.noise(start - 0.1, { dur: span + 0.3, g: 0.3, type: 'bandpass', f: 560, f2: 760, q: 1.6, pink: true, swell: true });
    },
  },
  'time.newDay': {
    gain: 0.3, wet: 0.45, drift: 0.01,
    play: (k) => {
      [79, 86, 83].forEach((m, i) => k.bell(i * 0.22, n(m) * k.p, 1.2, 0.24, BA));
    },
  },
  'time.speedChange': {
    gain: 0.2, wet: 0.06, drift: 0.01,
    play: (k) => {
      k.tone(0, { f: 520 * k.p, dur: 0.06, g: 0.3, type: 'triangle', lp: 2200, a: 0.004 });
      k.tone(0.05, { f: 780 * k.p, dur: 0.07, g: 0.25, type: 'triangle', lp: 2200, a: 0.004 });
    },
  },
};

/** Sfx partials above this are skipped (the sfx bus also low-passes). */
export const SFX_MAX_F = 9000;

/** Build a Kit bound to a voice destination and start time. Returns [kit, getEnd]. */
export function makeKit(env: SynthEnv, dest: AudioNode, t0: number, pitch: number): { kit: Kit; end: () => number } {
  let end = t0;
  const kit: Kit = {
    p: pitch,
    rnd: () => env.rng.next(),
    tone: (at, s) => { end = Math.max(end, tone(env, dest, { ...s, t: t0 + at })); },
    noise: (at, s) => { end = Math.max(end, noise(env, dest, { ...s, t: t0 + at })); },
    bell: (at, f, dur, g, a) => { end = Math.max(end, bell(env, dest, t0 + at, f, dur, g, a, SFX_MAX_F)); },
    ep: (at, f, dur, g, bright = 0.5) => { end = Math.max(end, ep(env, dest, t0 + at, f, dur, g, bright)); },
  };
  return { kit, end: () => end };
}

/** One oscillator or noise burst of a cue, with `t` relative to the cue start. */
export type VoiceSpec = ({ kind: 'tone' } & ToneSpec) | ({ kind: 'noise' } & NoiseSpec);

/** The voices a cue recipe would build, without WebAudio (for analysis and tests). */
export function recordCue(cue: SoundCue, pitch = 1, rng: Rng = createRng(1), defs: Record<SoundCue, CueDef> = CUES): VoiceSpec[] {
  const out: VoiceSpec[] = [];
  const kit: Kit = {
    p: pitch,
    rnd: () => rng.next(),
    tone: (at, s) => { out.push({ kind: 'tone', ...s, t: at }); },
    noise: (at, s) => { out.push({ kind: 'noise', ...s, t: at }); },
    bell: (at, f, dur, g, a) => { for (const s of bellPartials(at, f, dur, g, a, SFX_MAX_F)) out.push({ kind: 'tone', ...s }); },
    ep: (at, f, dur, g, bright = 0.5) => { for (const s of epPartials(at, f, dur, g, bright)) out.push({ kind: 'tone', ...s }); },
  };
  defs[cue].play(kit);
  return out;
}
