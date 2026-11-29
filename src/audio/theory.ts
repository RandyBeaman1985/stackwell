import type { Rng } from './rng';

export type Mood = 'morning' | 'midday' | 'afternoon' | 'evening' | 'night' | 'tense';
export type ModeName = 'lydian' | 'dorian' | 'mixolydian' | 'aeolian' | 'phrygian' | 'locrian';

export const MODES: Record<ModeName, readonly number[]> = {
  lydian: [0, 2, 4, 6, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
};

export type Quality = 'maj7' | 'maj9' | 'm7' | 'm9' | 'dom7' | 'dom9' | 'sus2' | 'm7b5' | 'dim7' | 'mMaj7';

export const QUALITY: Record<Quality, readonly number[]> = {
  maj7: [0, 4, 7, 11],
  maj9: [0, 4, 7, 11, 14],
  m7: [0, 3, 7, 10],
  m9: [0, 3, 7, 10, 14],
  dom7: [0, 4, 7, 10],
  dom9: [0, 4, 7, 10, 14],
  sus2: [0, 2, 7, 14],
  m7b5: [0, 3, 6, 10],
  dim7: [0, 3, 6, 9],
  mMaj7: [0, 3, 7, 11],
};

export interface ChordSpec { root: number; q: Quality }

export interface Progression {
  name: string;
  mode: ModeName;
  /** chord roots are semitones above the tonic */
  chords: readonly ChordSpec[];
  moods: readonly Mood[];
}

const c = (root: number, q: Quality): ChordSpec => ({ root, q });

/** Hand-written original modal progressions (four chords each). */
export const PROGRESSIONS: readonly Progression[] = [
  { name: 'lantern', mode: 'lydian', moods: ['morning', 'midday'], chords: [c(0, 'maj9'), c(2, 'dom7'), c(9, 'm9'), c(7, 'sus2')] },
  { name: 'stairwell', mode: 'dorian', moods: ['midday', 'afternoon'], chords: [c(0, 'm9'), c(5, 'dom9'), c(3, 'maj7'), c(10, 'maj9')] },
  { name: 'awning', mode: 'mixolydian', moods: ['morning', 'midday'], chords: [c(0, 'dom9'), c(10, 'maj9'), c(5, 'maj7'), c(7, 'm7')] },
  { name: 'dusk-rail', mode: 'aeolian', moods: ['evening', 'afternoon'], chords: [c(0, 'm7'), c(8, 'maj9'), c(3, 'maj7'), c(10, 'dom9')] },
  { name: 'terrace', mode: 'lydian', moods: ['afternoon', 'evening'], chords: [c(5, 'maj9'), c(7, 'dom9'), c(4, 'm7'), c(0, 'maj9')] },
  { name: 'cobalt', mode: 'dorian', moods: ['midday', 'afternoon'], chords: [c(2, 'm7'), c(7, 'dom9'), c(0, 'maj9'), c(9, 'm7b5')] },
  { name: 'warm-window', mode: 'lydian', moods: ['evening', 'morning'], chords: [c(0, 'maj9'), c(9, 'm9'), c(5, 'maj7'), c(2, 'm7')] },
  { name: 'slow-lamp', mode: 'phrygian', moods: ['night'], chords: [c(0, 'm9'), c(1, 'maj7'), c(0, 'm9'), c(10, 'maj9')] },
  { name: 'night-shift', mode: 'lydian', moods: ['night', 'evening'], chords: [c(0, 'maj9'), c(0, 'sus2'), c(7, 'm7'), c(0, 'maj9')] },
  { name: 'fault-line', mode: 'locrian', moods: ['tense'], chords: [c(0, 'm7'), c(1, 'maj7'), c(6, 'dom7'), c(0, 'mMaj7')] },
  { name: 'klaxon', mode: 'phrygian', moods: ['tense'], chords: [c(0, 'm9'), c(6, 'dim7'), c(5, 'sus2'), c(1, 'maj7')] },
];

export interface MoodParams {
  bpm: number;
  swing: number;
  pad: number;
  ep: number;
  /** probability scale of melody hits */
  density: number;
  bass: number;
  perc: number;
  /** lowpass cutoff on the music bus */
  bright: number;
  /** lowest midi note of the melody range */
  epBase: number;
  tension: number;
  barsPerChord: number;
}

export const MOODS: Record<Mood, MoodParams> = {
  morning: { bpm: 98, swing: 0.12, pad: 0.5, ep: 0.9, density: 0.45, bass: 0.55, perc: 0.5, bright: 5200, epBase: 66, tension: 0, barsPerChord: 1 },
  midday: { bpm: 108, swing: 0.18, pad: 0.42, ep: 0.9, density: 0.6, bass: 0.75, perc: 0.75, bright: 6500, epBase: 67, tension: 0, barsPerChord: 1 },
  afternoon: { bpm: 84, swing: 0.22, pad: 0.55, ep: 0.85, density: 0.35, bass: 0.6, perc: 0.35, bright: 3800, epBase: 64, tension: 0, barsPerChord: 1 },
  evening: { bpm: 72, swing: 0.2, pad: 0.65, ep: 0.8, density: 0.3, bass: 0.55, perc: 0.2, bright: 3000, epBase: 62, tension: 0, barsPerChord: 1 },
  night: { bpm: 62, swing: 0.1, pad: 0.6, ep: 0.6, density: 0.12, bass: 0.25, perc: 0, bright: 1900, epBase: 69, tension: 0, barsPerChord: 2 },
  tense: { bpm: 104, swing: 0, pad: 0.5, ep: 0.5, density: 0.25, bass: 0.8, perc: 0.4, bright: 2600, epBase: 60, tension: 1, barsPerChord: 1 },
};

export const NUMERIC_KEYS = ['bpm', 'swing', 'pad', 'ep', 'density', 'bass', 'perc', 'bright', 'epBase', 'tension'] as const;

export function periodToMood(period: string, incident: boolean): Mood {
  if (incident) return 'tense';
  switch (period) {
    case 'morning': return 'morning';
    case 'midday': return 'midday';
    case 'afternoon': return 'afternoon';
    case 'evening': return 'evening';
    default: return 'night';
  }
}

/** Pick a progression suited to the mood, never the same as `avoid` when alternatives exist. */
export function pickProgression(rng: Rng, mood: Mood, avoid?: string): Progression {
  const fits = PROGRESSIONS.filter((p) => p.moods.includes(mood));
  const pool = fits.filter((p) => p.name !== avoid);
  const use = pool.length > 0 ? pool : fits.length > 0 ? fits : PROGRESSIONS;
  return rng.pick(use);
}

/** Chord tones as midi notes, voiced around `center` (smooth voice leading comes from the fixed centre). */
export function voiceChord(tonic: number, ch: ChordSpec, center: number, dropRoot: boolean): number[] {
  const out: number[] = [];
  const ints = QUALITY[ch.q];
  ints.forEach((iv, i) => {
    if (dropRoot && i === 0) return;
    const pc = (tonic + ch.root + iv) % 12;
    let m = pc + 12 * Math.floor(center / 12);
    while (m < center - 6) m += 12;
    while (m > center + 6) m -= 12;
    out.push(m);
  });
  return out.sort((a, b) => a - b);
}

export function bassNote(tonic: number, ch: ChordSpec, offset = 0): number {
  let m = 24 + ((tonic + ch.root + offset) % 12);
  if (m < 31) m += 12;
  return m;
}

/** Scale pitches across [lo, hi] for a given tonic and mode. */
export function scaleNotes(tonic: number, mode: ModeName, lo: number, hi: number): number[] {
  const out: number[] = [];
  const deg = MODES[mode];
  for (let m = lo; m <= hi; m++) {
    const pc = (((m - tonic) % 12) + 12) % 12;
    if (deg.includes(pc)) out.push(m);
  }
  return out;
}

export const RHYTHMS = {
  sparse: ['x.......', '..x.....', 'x.....x.', '....x...', 'x...x...', '.x....x.', '......x.'],
  mid: ['x..x..x.', 'x.x...x.', '.x..x.x.', 'x..x.x..', 'x.x.x...', 'x...x.x.'],
  busy: ['x.xx.x.x', 'x.x.xx.x', 'xx.x.x.x', 'x..xx.xx', '.x.xx.x.'],
} as const;

export function pickRhythm(rng: Rng, density: number): string {
  const r = rng.next();
  const set = r < density * 0.55 ? RHYTHMS.busy : r < density * 0.55 + 0.35 + density * 0.2 ? RHYTHMS.mid : RHYTHMS.sparse;
  return rng.pick(set);
}

export interface MelodyState { idx: number }

/** Random-walk melody: prefers chord tones on strong steps, stepwise motion otherwise. */
export function nextMelodyNote(rng: Rng, st: MelodyState, scale: readonly number[], chordPcs: readonly number[], strong: boolean): number {
  const len = scale.length;
  if (len === 0) return 60;
  let idx = Math.min(Math.max(st.idx, 0), len - 1);
  const r = rng.next();
  if (r < 0.15) idx += rng.int(5) - 2 + (rng.chance(0.5) ? 2 : -2);
  else if (r < 0.65) idx += rng.chance(0.5) ? 1 : -1;
  else if (r < 0.8) idx += rng.chance(0.5) ? 2 : -2;
  idx = Math.min(Math.max(idx, 0), len - 1);
  if (strong || rng.chance(0.4)) {
    // snap to nearest chord tone
    let best = idx;
    let bestD = 99;
    for (let d = -3; d <= 3; d++) {
      const j = idx + d;
      const m = scale[j];
      if (m === undefined) continue;
      if (chordPcs.includes(m % 12) && Math.abs(d) < bestD) { best = j; bestD = Math.abs(d); }
    }
    idx = best;
  }
  st.idx = idx;
  return scale[idx] ?? 60;
}
