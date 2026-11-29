import { describe, expect, it } from 'vitest';
import { ambienceLevels, daylight } from '../../src/audio/ambience';
import { createRng } from '../../src/audio/rng';
import {
  MOODS, PROGRESSIONS, QUALITY, bassNote, nextMelodyNote, pickProgression, pickRhythm, scaleNotes, voiceChord, type Mood,
} from '../../src/audio/theory';
import type { SceneInfo } from '../../src/audio';

const base: SceneInfo = {
  period: 'midday', hour: 12, paused: false, speed: 1, population: 200, visiblePeople: 20,
  visibleBusyFood: 0, visibleFloorMid: 2, zoom: 1, incidentActive: false,
};

describe('theory', () => {
  it('has a valid progression for every mood', () => {
    const moods: Mood[] = ['morning', 'midday', 'afternoon', 'evening', 'night', 'tense'];
    for (const m of moods) {
      expect(PROGRESSIONS.some((p) => p.moods.includes(m)), m).toBe(true);
      expect(MOODS[m].bpm).toBeGreaterThan(40);
    }
    for (const p of PROGRESSIONS) {
      expect(p.chords).toHaveLength(4);
      for (const ch of p.chords) expect(QUALITY[ch.q].length).toBeGreaterThanOrEqual(3);
    }
  });

  it('voices chords in a sensible range and bass notes low', () => {
    for (const p of PROGRESSIONS) for (const ch of p.chords) for (let tonic = 0; tonic < 12; tonic++) {
      for (const m of voiceChord(tonic, ch, 62, true)) { expect(m).toBeGreaterThanOrEqual(56); expect(m).toBeLessThanOrEqual(68); }
      const b = bassNote(tonic, ch);
      expect(b).toBeGreaterThanOrEqual(31);
      expect(b).toBeLessThanOrEqual(43);
    }
  });

  it('never picks the avoided progression when there are alternatives', () => {
    const rng = createRng(1);
    for (let i = 0; i < 50; i++) expect(pickProgression(rng, 'midday', 'stairwell').name).not.toBe('stairwell');
  });

  it('melody stays inside the scale and different seeds diverge', () => {
    const run = (seed: number): number[] => {
      const rng = createRng(seed);
      const scale = scaleNotes(5, 'dorian', 64, 81);
      const st = { idx: 6 };
      const out: number[] = [];
      for (let i = 0; i < 64; i++) out.push(nextMelodyNote(rng, st, scale, [5, 9, 0], i % 4 === 0));
      for (const n of out) expect(scale).toContain(n);
      return out;
    };
    expect(run(3)).toEqual(run(3));
    expect(run(3)).not.toEqual(run(4));
    const r = createRng(9);
    const rhythms = new Set(Array.from({ length: 40 }, () => pickRhythm(r, 0.5)));
    expect(rhythms.size).toBeGreaterThan(3);
  });
});

describe('ambience mapping', () => {
  it('street at low floors, wind high up', () => {
    const low = ambienceLevels({ ...base, visibleFloorMid: 1 });
    const high = ambienceLevels({ ...base, visibleFloorMid: 45 });
    expect(low.street).toBeGreaterThan(high.street * 5);
    expect(high.wind).toBeGreaterThan(low.wind * 5);
  });
  it('crowd scales with visible people and chatter with busy food', () => {
    expect(ambienceLevels({ ...base, visiblePeople: 40 }).crowd).toBeGreaterThan(ambienceLevels({ ...base, visiblePeople: 2 }).crowd);
    expect(ambienceLevels({ ...base, visibleBusyFood: 3 }).chatter).toBeGreaterThan(ambienceLevels(base).chatter);
  });
  it('crickets only at night', () => {
    expect(daylight(12)).toBe(1);
    expect(daylight(2)).toBe(0);
    expect(ambienceLevels({ ...base, hour: 2, period: 'night' }).crickets).toBeGreaterThan(0.2);
    expect(ambienceLevels({ ...base, hour: 12 }).crickets).toBe(0);
  });
  it('all levels are finite and bounded', () => {
    for (const hour of [0, 6, 12, 19, 23.9]) for (const floor of [0, 10, 100]) for (const zoom of [0, 1]) {
      for (const v of Object.values(ambienceLevels({ ...base, hour, visibleFloorMid: floor, zoom }))) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(1);
      }
    }
  });
});
