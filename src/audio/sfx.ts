import { mtof } from './rng';
import { bell, ep, noise, tone, type NoiseSpec, type SynthEnv, type ToneSpec } from './synth';
import type { SoundCue } from './types';

/** What a cue recipe may use. Times given to helpers are offsets from the cue start. */
export interface Kit {
  /** pitch multiplier (cue pitch option x small random drift) */
  p: number;
  rnd(): number;
  tone(at: number, s: Omit<ToneSpec, 't'>): void;
  noise(at: number, s: Omit<NoiseSpec, 't'>): void;
  bell(at: number, f: number, dur: number, g: number): void;
  ep(at: number, f: number, dur: number, g: number, bright?: number): void;
}

export interface CueDef {
  /** minimum seconds between two plays */
  cooldown: number;
  /** max simultaneous voices of this cue */
  voices: number;
  gain: number;
  /** reverb send 0..1 */
  wet: number;
  /** random pitch drift (fraction) */
  drift: number;
  /** music/ambience dip depth for big cues */
  duck?: { depth: number; hold: number; release: number };
  /** drop first when the global voice cap is hit */
  minor?: boolean;
  play(k: Kit): void;
}

const n = (m: number): number => mtof(m);

export const CUES: Record<SoundCue, CueDef> = {
  'ui.click': {
    cooldown: 0.03, voices: 4, gain: 0.5, wet: 0.05, drift: 0.04, minor: true,
    play: (k) => {
      k.tone(0, { f: 1500 * k.p, f2: 900 * k.p, dur: 0.045, g: 0.35, type: 'triangle' });
      k.noise(0, { dur: 0.02, g: 0.12, type: 'highpass', f: 4000 });
    },
  },
  'ui.hover': {
    cooldown: 0.07, voices: 2, gain: 0.25, wet: 0.05, drift: 0.05, minor: true,
    play: (k) => k.tone(0, { f: 2100 * k.p, dur: 0.03, g: 0.22, a: 0.004 }),
  },
  'ui.open': {
    cooldown: 0.08, voices: 2, gain: 0.5, wet: 0.2, drift: 0.02,
    play: (k) => {
      k.tone(0, { f: n(76) * k.p, f2: n(79) * k.p, dur: 0.12, g: 0.25, a: 0.01 });
      k.tone(0.06, { f: n(81) * k.p, dur: 0.18, g: 0.25, a: 0.008 });
      k.noise(0, { dur: 0.16, g: 0.07, type: 'bandpass', f: 800, f2: 3500, q: 1.2, swell: true });
    },
  },
  'ui.close': {
    cooldown: 0.08, voices: 2, gain: 0.5, wet: 0.2, drift: 0.02,
    play: (k) => {
      k.tone(0, { f: n(81) * k.p, dur: 0.1, g: 0.22, a: 0.006 });
      k.tone(0.06, { f: n(76) * k.p, f2: n(72) * k.p, dur: 0.16, g: 0.24, a: 0.008 });
      k.noise(0, { dur: 0.15, g: 0.06, type: 'bandpass', f: 3500, f2: 800, q: 1.2, swell: true });
    },
  },
  'ui.error': {
    cooldown: 0.15, voices: 2, gain: 0.55, wet: 0.1, drift: 0.02,
    play: (k) => {
      k.tone(0, { f: 196 * k.p, dur: 0.14, g: 0.35, type: 'triangle', lp: 900 });
      k.tone(0.1, { f: 147 * k.p, dur: 0.24, g: 0.38, type: 'triangle', lp: 700 });
      k.tone(0, { f: 98 * k.p, dur: 0.3, g: 0.2, type: 'sine' });
    },
  },
  'ui.toggle': {
    cooldown: 0.05, voices: 3, gain: 0.5, wet: 0.08, drift: 0.01, minor: true,
    play: (k) => {
      k.tone(0, { f: n(79) * k.p, dur: 0.05, g: 0.3, type: 'triangle' });
      k.tone(0.045, { f: n(84) * k.p, dur: 0.08, g: 0.3, type: 'triangle' });
    },
  },
  'build.place': {
    cooldown: 0.06, voices: 4, gain: 0.7, wet: 0.12, drift: 0.05,
    play: (k) => {
      k.tone(0, { f: 190 * k.p, f2: 70 * k.p, dur: 0.14, g: 0.7, a: 0.002 });
      k.noise(0, { dur: 0.06, g: 0.3, type: 'bandpass', f: 1400, q: 1.5 });
      k.tone(0.02, { f: 1040 * k.p, dur: 0.22, g: 0.1, type: 'triangle' });
      k.tone(0.02, { f: 520 * k.p, dur: 0.12, g: 0.18, type: 'square', lp: 1200 });
    },
  },
  'build.placeBig': {
    cooldown: 0.2, voices: 2, gain: 0.8, wet: 0.3, drift: 0.03,
    duck: { depth: 0.3, hold: 0.25, release: 0.7 },
    play: (k) => {
      k.tone(0, { f: 110 * k.p, f2: 38 * k.p, dur: 0.45, g: 0.9, a: 0.003 });
      k.noise(0, { dur: 0.35, g: 0.35, type: 'lowpass', f: 900, f2: 120, q: 0.6, pink: true });
      k.noise(0, { dur: 0.08, g: 0.3, type: 'bandpass', f: 1200, q: 1.2 });
      const chord = [60, 64, 67, 71];
      chord.forEach((m, i) => k.bell(0.05 + i * 0.045, n(m + 12) * k.p, 0.9, 0.12));
    },
  },
  'build.demolish': {
    cooldown: 0.15, voices: 2, gain: 0.8, wet: 0.2, drift: 0.04,
    duck: { depth: 0.25, hold: 0.3, release: 0.8 },
    play: (k) => {
      k.noise(0, { dur: 0.6, g: 0.55, type: 'bandpass', f: 2200, f2: 180, q: 0.9, a: 0.01 });
      k.tone(0, { f: 120 * k.p, f2: 35 * k.p, dur: 0.5, g: 0.8, a: 0.004 });
      for (let i = 0; i < 9; i++) {
        const at = 0.05 + k.rnd() * 0.5;
        k.noise(at, { dur: 0.035, g: 0.18 * (1 - at), type: 'bandpass', f: 600 + k.rnd() * 2600, q: 3 });
      }
    },
  },
  'build.invalid': {
    cooldown: 0.12, voices: 2, gain: 0.55, wet: 0.08, drift: 0.02,
    play: (k) => {
      k.tone(0, { f: 230 * k.p, f2: 170 * k.p, dur: 0.09, g: 0.5, type: 'triangle', lp: 800 });
      k.tone(0.1, { f: 215 * k.p, f2: 150 * k.p, dur: 0.12, g: 0.5, type: 'triangle', lp: 700 });
      k.noise(0, { dur: 0.03, g: 0.1, type: 'lowpass', f: 700 });
    },
  },
  'build.undo': {
    cooldown: 0.08, voices: 2, gain: 0.55, wet: 0.15, drift: 0.03,
    play: (k) => {
      k.noise(0, { dur: 0.2, g: 0.2, type: 'bandpass', f: 2200, f2: 500, q: 1.1, swell: true });
      k.tone(0, { f: n(76) * k.p, f2: n(67) * k.p, dur: 0.18, g: 0.3, type: 'triangle' });
    },
  },
  'money.income': {
    cooldown: 0.07, voices: 3, gain: 0.5, wet: 0.3, drift: 0.04,
    play: (k) => {
      k.bell(0, n(88) * k.p, 0.35, 0.28);
      k.bell(0.07, n(93) * k.p, 0.6, 0.3);
    },
  },
  'money.expense': {
    cooldown: 0.08, voices: 2, gain: 0.5, wet: 0.2, drift: 0.03,
    play: (k) => {
      k.tone(0, { f: n(72) * k.p, dur: 0.16, g: 0.3, type: 'triangle', lp: 1800 });
      k.tone(0.1, { f: n(67) * k.p, dur: 0.28, g: 0.3, type: 'triangle', lp: 1500 });
    },
  },
  'money.rentDay': {
    cooldown: 0.8, voices: 1, gain: 0.55, wet: 0.45, drift: 0.01,
    duck: { depth: 0.2, hold: 0.4, release: 0.8 },
    play: (k) => {
      [74, 77, 81, 86, 89].forEach((m, i) => k.bell(i * 0.085, n(m) * k.p, 0.9 - i * 0.05, 0.22));
      k.ep(0, n(50) * k.p, 0.7, 0.18, 0.2);
    },
  },
  'lift.ding': {
    cooldown: 0.12, voices: 3, gain: 0.55, wet: 0.3, drift: 0.015,
    play: (k) => {
      k.tone(0, { f: 1568 * k.p, dur: 1.0, g: 0.5, a: 0.002 });
      k.tone(0, { f: 3136 * k.p * 1.005, dur: 0.5, g: 0.14, a: 0.002 });
      k.tone(0, { f: 4310 * k.p, dur: 0.2, g: 0.06, a: 0.001 });
      k.tone(0.001, { f: 784 * k.p, dur: 0.6, g: 0.18, a: 0.004 });
    },
  },
  'lift.doorsOpen': {
    cooldown: 0.25, voices: 2, gain: 0.5, wet: 0.12, drift: 0.04,
    play: (k) => {
      k.noise(0, { dur: 0.45, g: 0.16, type: 'bandpass', f: 380, f2: 900, q: 1.4, swell: true, pink: true });
      k.tone(0, { f: 85 * k.p, f2: 120 * k.p, dur: 0.45, g: 0.16, type: 'sawtooth', lp: 260, a: 0.12 });
      k.noise(0.43, { dur: 0.03, g: 0.15, type: 'lowpass', f: 1500 });
    },
  },
  'lift.doorsClose': {
    cooldown: 0.25, voices: 2, gain: 0.5, wet: 0.12, drift: 0.04,
    play: (k) => {
      k.noise(0, { dur: 0.45, g: 0.16, type: 'bandpass', f: 900, f2: 380, q: 1.4, swell: true, pink: true });
      k.tone(0, { f: 120 * k.p, f2: 85 * k.p, dur: 0.45, g: 0.16, type: 'sawtooth', lp: 260, a: 0.12 });
      k.tone(0.44, { f: 100 * k.p, f2: 60 * k.p, dur: 0.1, g: 0.35 });
      k.noise(0.44, { dur: 0.05, g: 0.18, type: 'lowpass', f: 1200 });
    },
  },
  'lift.breakdown': {
    cooldown: 1.0, voices: 1, gain: 0.7, wet: 0.25, drift: 0.02,
    duck: { depth: 0.35, hold: 0.8, release: 1.2 },
    play: (k) => {
      k.tone(0, { f: 140 * k.p, f2: 32 * k.p, dur: 1.3, g: 0.55, type: 'sawtooth', lp: 500, lpTo: 80, a: 0.02 });
      k.tone(0, { f: 71 * k.p, f2: 26 * k.p, dur: 1.3, g: 0.4, type: 'square', lp: 220 });
      k.noise(0, { dur: 1.1, g: 0.2, type: 'bandpass', f: 700, f2: 120, q: 2, a: 0.02 });
      for (let i = 0; i < 5; i++) k.noise(0.1 + i * 0.2 + k.rnd() * 0.05, { dur: 0.05, g: 0.25, type: 'bandpass', f: 300 + k.rnd() * 400, q: 4 });
      k.tone(1.0, { f: 233 * k.p, dur: 0.3, g: 0.22, type: 'triangle', lp: 900 });
      k.tone(1.15, { f: 185 * k.p, dur: 0.5, g: 0.22, type: 'triangle', lp: 800 });
    },
  },
  'tenant.moveIn': {
    cooldown: 0.25, voices: 2, gain: 0.55, wet: 0.35, drift: 0.02,
    play: (k) => {
      k.noise(0, { dur: 0.05, g: 0.2, type: 'bandpass', f: 500, q: 2 });
      k.noise(0.09, { dur: 0.05, g: 0.2, type: 'bandpass', f: 520, q: 2 });
      [67, 71, 74, 79].forEach((m, i) => k.ep(0.2 + i * 0.1, n(m) * k.p, 0.6, 0.22, 0.6));
    },
  },
  'tenant.moveOut': {
    cooldown: 0.25, voices: 2, gain: 0.5, wet: 0.35, drift: 0.02,
    play: (k) => {
      k.tone(0, { f: 90 * k.p, f2: 55 * k.p, dur: 0.18, g: 0.55 });
      k.noise(0, { dur: 0.08, g: 0.15, type: 'lowpass', f: 600 });
      [74, 69, 65].forEach((m, i) => k.ep(0.18 + i * 0.13, n(m) * k.p, 0.55, 0.2, 0.3));
    },
  },
  'alert.info': {
    cooldown: 0.2, voices: 2, gain: 0.5, wet: 0.35, drift: 0.01,
    play: (k) => {
      k.bell(0, n(83) * k.p, 0.7, 0.3);
      k.bell(0.14, n(90) * k.p, 0.9, 0.26);
    },
  },
  'alert.warning': {
    cooldown: 0.4, voices: 1, gain: 0.6, wet: 0.2, drift: 0.01,
    duck: { depth: 0.15, hold: 0.3, release: 0.5 },
    play: (k) => {
      for (let i = 0; i < 2; i++) {
        k.tone(i * 0.22, { f: 659 * k.p, dur: 0.18, g: 0.38, type: 'triangle', lp: 2400, a: 0.006 });
        k.tone(i * 0.22, { f: 988 * k.p, dur: 0.14, g: 0.12, a: 0.004 });
      }
    },
  },
  'alert.danger': {
    cooldown: 0.6, voices: 1, gain: 0.7, wet: 0.2, drift: 0.005,
    duck: { depth: 0.4, hold: 0.7, release: 0.8 },
    play: (k) => {
      for (let i = 0; i < 3; i++) {
        const f = (i % 2 === 0 ? 740 : 554) * k.p;
        k.tone(i * 0.18, { f, dur: 0.16, g: 0.4, type: 'square', lp: 1800, a: 0.005 });
        k.tone(i * 0.18, { f: f * 0.5, dur: 0.18, g: 0.3, type: 'triangle' });
      }
    },
  },
  'incident.fire': {
    cooldown: 1.5, voices: 1, gain: 0.7, wet: 0.2, drift: 0.01,
    duck: { depth: 0.4, hold: 1.0, release: 1.2 },
    play: (k) => {
      k.noise(0, { dur: 1.4, g: 0.35, type: 'lowpass', f: 300, f2: 1400, q: 0.7, swell: true, pink: true });
      for (let i = 0; i < 26; i++) {
        const at = k.rnd() * 1.3;
        k.noise(at, { dur: 0.02 + k.rnd() * 0.03, g: 0.12 + k.rnd() * 0.18, type: 'highpass', f: 2500 + k.rnd() * 3000 });
      }
      for (let i = 0; i < 3; i++) {
        k.tone(0.15 + i * 0.4, { f: 880 * k.p, dur: 0.3, g: 0.2, type: 'triangle', lp: 2400 });
        k.tone(0.3 + i * 0.4, { f: 698 * k.p, dur: 0.3, g: 0.2, type: 'triangle', lp: 2400 });
      }
    },
  },
  'incident.outage': {
    cooldown: 1.5, voices: 1, gain: 0.7, wet: 0.25, drift: 0.01,
    duck: { depth: 0.4, hold: 0.8, release: 1.2 },
    play: (k) => {
      k.tone(0, { f: 400 * k.p, f2: 40 * k.p, dur: 1.4, g: 0.45, type: 'sawtooth', lp: 1800, lpTo: 80, a: 0.01 });
      k.tone(0, { f: 120 * k.p, f2: 28 * k.p, dur: 1.5, g: 0.4 });
      k.noise(0, { dur: 0.06, g: 0.3, type: 'bandpass', f: 2000, q: 1 });
      k.noise(0.1, { dur: 1.2, g: 0.1, type: 'lowpass', f: 600, f2: 80, pink: true });
      k.tone(1.4, { f: 60 * k.p, dur: 0.12, g: 0.3 });
    },
  },
  'incident.resolved': {
    cooldown: 0.5, voices: 1, gain: 0.6, wet: 0.4, drift: 0.01,
    duck: { depth: 0.2, hold: 0.4, release: 0.8 },
    play: (k) => {
      [64, 67, 71, 76, 79].forEach((m, i) => k.ep(i * 0.1, n(m) * k.p, 0.9, 0.22, 0.7));
      k.bell(0.5, n(88) * k.p, 1.0, 0.18);
    },
  },
  'charter.earned': {
    cooldown: 1.0, voices: 1, gain: 0.7, wet: 0.5, drift: 0,
    duck: { depth: 0.45, hold: 1.2, release: 1.2 },
    play: (k) => {
      [65, 69, 72, 76, 79, 83].forEach((m, i) => k.bell(i * 0.11, n(m + 12) * k.p, 1.2, 0.2));
      k.noise(0.4, { dur: 1.3, g: 0.07, type: 'highpass', f: 6000, swell: true });
      k.tone(0.7, { f: n(53) * k.p, dur: 1.4, g: 0.25, a: 0.05 });
    },
  },
  'charter.final': {
    cooldown: 3.0, voices: 1, gain: 0.8, wet: 0.6, drift: 0,
    duck: { depth: 0.55, hold: 3.0, release: 2.0 },
    play: (k) => {
      [60, 65, 69, 72, 76, 79, 83, 88].forEach((m, i) => k.bell(i * 0.13, n(m + 12) * k.p, 2.0, 0.2));
      [53, 60, 65, 69, 76].forEach((m) => k.tone(1.0, { f: n(m) * k.p, dur: 3.0, g: 0.13, type: 'triangle', lp: 2000, a: 0.25 }));
      k.noise(0.6, { dur: 2.4, g: 0.09, type: 'highpass', f: 5500, swell: true });
      k.tone(1.0, { f: n(41) * k.p, dur: 3.0, g: 0.35, a: 0.1 });
    },
  },
  'time.newDay': {
    cooldown: 1.0, voices: 1, gain: 0.5, wet: 0.5, drift: 0.01,
    play: (k) => {
      [79, 86, 83].forEach((m, i) => k.bell(i * 0.22, n(m) * k.p, 1.2, 0.25));
    },
  },
  'time.speedChange': {
    cooldown: 0.06, voices: 2, gain: 0.5, wet: 0.08, drift: 0.01, minor: true,
    play: (k) => {
      k.tone(0, { f: 520 * k.p, dur: 0.06, g: 0.3, type: 'triangle', lp: 2500 });
      k.tone(0.05, { f: 780 * k.p, dur: 0.07, g: 0.25, type: 'triangle', lp: 2500 });
    },
  },
};

/** Build a Kit bound to a voice destination and start time. Returns [kit, getEnd]. */
export function makeKit(env: SynthEnv, dest: AudioNode, t0: number, pitch: number): { kit: Kit; end: () => number } {
  let end = t0;
  const kit: Kit = {
    p: pitch,
    rnd: () => env.rng.next(),
    tone: (at, s) => { end = Math.max(end, tone(env, dest, { ...s, t: t0 + at })); },
    noise: (at, s) => { end = Math.max(end, noise(env, dest, { ...s, t: t0 + at })); },
    bell: (at, f, dur, g) => { end = Math.max(end, bell(env, dest, t0 + at, f, dur, g)); },
    ep: (at, f, dur, g, bright = 0.5) => { end = Math.max(end, ep(env, dest, t0 + at, f, dur, g, bright)); },
  };
  return { kit, end: () => end };
}
