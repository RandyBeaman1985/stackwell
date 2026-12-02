// Scheduling rules for sfx: cooldowns, windows, voice caps, speed/zoom/screen gates, ducking.
// The old engine let a busy tower chime about three times a second; these tests pin the new discipline.
import { afterEach, describe, expect, it } from 'vitest';
import { ALL_CUES, createAudio, type DebugAudioEngine, type PlayOpts, type SceneInfo, type SoundCue } from '../../src/audio';
import {
  densityGain, Governor, MAX_VOICES, PLAYER_CLASSES, POLICY, REPEAT_MAX, REPEAT_PER, repeatGain, WORLD_MAX, WORLD_PER,
} from '../../src/audio/governor';
import { createRng } from '../../src/audio/rng';
import { fakeFactory } from './fakeContext';

const scene = (o: Partial<SceneInfo> = {}): SceneInfo => ({
  period: 'midday', hour: 12, paused: false, speed: 1, population: 400, visiblePeople: 60,
  visibleBusyFood: 0, visibleFloorMid: 6, zoom: 0.5, incidentActive: false, screen: 'game', ...o,
});
/** A lift on screen, near the middle of the view. */
const NEAR: PlayOpts = { pan: 0.1, gain: 1 };

const made: DebugAudioEngine[] = [];
async function engine(s: SceneInfo = scene()) {
  const f = fakeFactory();
  const e = createAudio(undefined, { contextFactory: f.make, seed: 3, autoUnlock: false, tracks: false });
  made.push(e);
  e.setScene(s);
  await e.unlock();
  const ctx = f.ctx();
  ctx.currentTime = 50;
  return { e, ctx };
}
afterEach(() => { while (made.length) made.pop()?.dispose(); });

/** Feed `cue` requests every `every` seconds for `secs`; returns the start times that played. */
function flood(g: Governor, cue: SoundCue, secs: number, every: number, opts?: PlayOpts, t0 = 0): number[] {
  const starts: number[] = [];
  for (let t = t0; t < t0 + secs; t += every) if (g.request(cue, t, opts, 0.8).ok) starts.push(t);
  return starts;
}

/** Most starts inside any window of `per` seconds. */
function maxInWindow(starts: number[], per: number): number {
  let best = 0;
  for (let i = 0; i < starts.length; i++) {
    let n = 0;
    for (let j = i; j < starts.length && (starts[j] ?? 0) < (starts[i] ?? 0) + per; j++) n++;
    best = Math.max(best, n);
  }
  return best;
}

describe('lift arrival chime', () => {
  it('50 arrivals in 10 s produce at most 2 chimes (engine)', async () => {
    const { e, ctx } = await engine();
    for (let i = 0; i < 50; i++) { ctx.currentTime += 0.2; e.play('lift.ding', NEAR); }
    expect(e.debug.played['lift.ding'] ?? 0).toBeGreaterThanOrEqual(1);
    expect(e.debug.played['lift.ding'] ?? 0).toBeLessThanOrEqual(2);
  });

  it('a busy tower for ten minutes: under 5 a minute, at least 9 s apart, never metronomic', () => {
    const g = new Governor(createRng(9));
    g.setScene(scene());
    const starts = flood(g, 'lift.ding', 600, 0.1, NEAR);
    expect(starts.length).toBeLessThanOrEqual(50);
    expect(starts.length).toBeGreaterThanOrEqual(20); // still heard now and then
    const gaps = starts.slice(1).map((t, i) => t - (starts[i] ?? 0));
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(POLICY['lift.ding'].gap - 1e-9);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeGreaterThan(2); // jittered
    expect(maxInWindow(starts, 40)).toBeLessThanOrEqual(3);
  });

  it('is silent at 2x and 4x, zoomed far out, paused, off screen or at the edge of the view', () => {
    const cases: Array<[Partial<SceneInfo>, PlayOpts]> = [
      [{ speed: 2 }, NEAR], [{ speed: 4 }, NEAR], [{ zoom: 0.15 }, NEAR], [{ paused: true }, NEAR],
      [{}, { pan: 0.1, gain: 0.45 }], [{}, { pan: 0.85, gain: 1 }],
    ];
    for (const [s, o] of cases) {
      const g = new Governor(createRng(1));
      g.setScene(scene(s));
      expect(flood(g, 'lift.ding', 60, 0.25, o), JSON.stringify([s, o])).toHaveLength(0);
    }
  });

  it('is quieter at the edge of the view and further out', () => {
    const at = (zoom: number, pan: number): number => {
      const g = new Governor(createRng(1));
      g.setScene(scene({ zoom }));
      const d = g.decide('lift.ding', 0, { pan, gain: 1 });
      return d.ok ? d.gain : 0;
    };
    expect(at(0.9, 0)).toBeGreaterThan(at(0.3, 0));
    expect(at(0.5, 0)).toBeGreaterThan(at(0.5, 0.55));
  });

  it('door sounds need the camera right in close', () => {
    const g = new Governor(createRng(1));
    g.setScene(scene({ zoom: 0.4 }));
    expect(flood(g, 'lift.doorsOpen', 60, 0.2, NEAR)).toHaveLength(0);
    g.setScene(scene({ zoom: 0.8 }));
    const s = flood(g, 'lift.doorsOpen', 60, 0.2, NEAR, 100);
    expect(s.length).toBeGreaterThan(0);
    expect(maxInWindow(s, 30)).toBeLessThanOrEqual(2);
  });
});

describe('every repeating sound', () => {
  it('nothing the player did not cause repeats more than twice in 10 s, however hard it is asked', () => {
    for (const cue of ALL_CUES) {
      if (PLAYER_CLASSES.has(POLICY[cue].cls)) continue;
      const g = new Governor(createRng(2));
      g.setScene(scene({ zoom: 1 }));
      const s = flood(g, cue, 120, 0.05, { pan: 0, gain: 1 });
      expect(maxInWindow(s, REPEAT_PER), cue).toBeLessThanOrEqual(REPEAT_MAX);
    }
  });

  it('world sounds together stay inside their shared budget', () => {
    const g = new Governor(createRng(4));
    g.setScene(scene({ zoom: 1 }));
    const starts: number[] = [];
    const world: SoundCue[] = ['lift.ding', 'lift.doorsOpen', 'lift.doorsClose'];
    for (let t = 0; t < 300; t += 0.05) for (const c of world) if (g.request(c, t, { pan: 0, gain: 1 }, 0.5).ok) starts.push(t);
    expect(maxInWindow(starts, WORLD_PER)).toBeLessThanOrEqual(WORLD_MAX);
  });

  it('player actions answer every time, but rapid repeats get softer', () => {
    const g = new Governor(createRng(5));
    g.setScene(scene({ speed: 4, zoom: 0.1 })); // speed and zoom never mute the player's own actions
    const gains: number[] = [];
    for (let i = 0; i < 10; i++) {
      const d = g.request('build.place', i * 0.2, { pan: 0, gain: 1 }, 0.15);
      expect(d.ok, `place ${i}`).toBe(true);
      if (d.ok) gains.push(d.gain);
    }
    expect(gains[gains.length - 1]).toBeLessThan(gains[0] ?? 0);
    expect(Math.min(...gains)).toBeGreaterThanOrEqual(0.5);
    for (let i = 0; i < 10; i++) expect(g.request('ui.click', 10 + i * 0.3, undefined, 0.05).ok).toBe(true);
  });

  it('caps total voices and keeps room for alerts', () => {
    const g = new Governor(createRng(6));
    g.setScene(scene({ zoom: 1 }));
    // long-ringing player sounds from many cues at once
    for (let i = 0; i < 40; i++) for (const c of ['build.place', 'build.placeBig', 'build.demolish', 'build.undo', 'ui.open', 'ui.close', 'ui.toggle', 'ui.click'] as SoundCue[]) {
      g.request(c, i * 0.001, undefined, 5);
    }
    expect(g.active(0.05)).toBeLessThanOrEqual(MAX_VOICES);
    expect(g.request('alert.danger', 0.05, undefined, 1).ok).toBe(true);
    expect(g.active(0.06)).toBeLessThanOrEqual(MAX_VOICES);
  });

  it('stacked events are ducked so they never sum loud', () => {
    expect(densityGain(0, 'event')).toBe(1);
    for (let k = 1; k < 12; k++) expect(densityGain(k, 'event')).toBeLessThanOrEqual(densityGain(k - 1, 'event'));
    expect(densityGain(8, 'event')).toBeLessThanOrEqual(0.5);
    expect(densityGain(8, 'alert')).toBeGreaterThanOrEqual(0.75); // alerts stay clear
    expect(repeatGain(0)).toBe(1);
    expect(repeatGain(20)).toBeGreaterThanOrEqual(0.55);
    // the sum of gains of n stacked voices grows far slower than n
    let sum = 0;
    for (let k = 0; k < 8; k++) sum += densityGain(k, 'event');
    expect(sum).toBeLessThan(5);
  });
});

describe('a synthetic rush hour through the engine (6 shafts, 4x and 1x)', () => {
  async function rush(speed: 1 | 4, zoom: number): Promise<DebugAudioEngine> {
    const { e, ctx } = await engine(scene({ speed, zoom, period: 'morning' }));
    // each shaft: an arrival, doors open, doors close every ~1.5 s; tenants moving every ~3 s
    for (let frame = 0; frame < 60 * 60; frame++) {
      ctx.currentTime += 1 / 60;
      for (let sh = 0; sh < 6; sh++) {
        if ((frame + sh * 13) % 90 === 0) {
          const o = { pan: -0.8 + sh * 0.32, gain: 1 };
          e.play('lift.ding', o); e.play('lift.doorsOpen', o);
        }
        if ((frame + sh * 13) % 90 === 40) e.play('lift.doorsClose', { pan: -0.8 + sh * 0.32, gain: 1 });
      }
      if (frame % 180 === 7) e.play('tenant.moveIn', { pan: 0.2, gain: 1 });
    }
    return e;
  }

  it('4x: no lift sounds at all, tenants sparse', async () => {
    const e = await rush(4, 0.5);
    expect((e.debug.played['lift.ding'] ?? 0) + (e.debug.played['lift.doorsOpen'] ?? 0) + (e.debug.played['lift.doorsClose'] ?? 0)).toBe(0);
    expect(e.debug.played['tenant.moveIn'] ?? 0).toBeLessThanOrEqual(12);
  });

  it('1x mid zoom: a few chimes a minute, no doors', async () => {
    const e = await rush(1, 0.5);
    const dings = e.debug.played['lift.ding'] ?? 0;
    expect(dings).toBeGreaterThanOrEqual(2);
    expect(dings).toBeLessThanOrEqual(6);
    expect((e.debug.played['lift.doorsOpen'] ?? 0) + (e.debug.played['lift.doorsClose'] ?? 0)).toBe(0);
  });
});

describe('audition', () => {
  it('force skips the scheduling rules but not the voice cap', () => {
    const g = new Governor(createRng(1));
    g.setScene(scene({ speed: 4, zoom: 0.05 }));
    for (let i = 0; i < 5; i++) expect(g.request('lift.ding', i * 0.1, { force: true }, 0.2).ok).toBe(true);
    for (let i = 0; i < MAX_VOICES; i++) g.request('ui.click', 10, { force: true }, 5);
    expect(g.request('alert.danger', 10, { force: true }).ok).toBe(false);
  });
});
