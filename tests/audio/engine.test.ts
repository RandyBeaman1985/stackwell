import { afterEach, describe, expect, it } from 'vitest';
import { ALL_CUES, createAudio, POLICY, type DebugAudioEngine, type SceneInfo } from '../../src/audio';
import { CUES } from '../../src/audio/sfx';
import { fakeFactory, type FakeParam } from './fakeContext';

const scene = (o: Partial<SceneInfo> = {}): SceneInfo => ({
  period: 'midday', hour: 12, paused: false, speed: 1, population: 120, visiblePeople: 20,
  visibleBusyFood: 2, visibleFloorMid: 4, zoom: 0.7, incidentActive: false, ...o,
});

const made: DebugAudioEngine[] = [];
function make(opts: Parameters<typeof createAudio>[1] = {}, vols?: Parameters<typeof createAudio>[0]) {
  const f = fakeFactory();
  const e = createAudio(vols, { contextFactory: f.make, seed: 7, autoUnlock: false, ...opts });
  made.push(e);
  return { e, f };
}
afterEach(() => { while (made.length) made.pop()?.dispose(); });

describe('without AudioContext', () => {
  it('constructs and every method is a safe no-op', async () => {
    expect((globalThis as { AudioContext?: unknown }).AudioContext).toBeUndefined();
    const e = createAudio({ master: 0.5 });
    made.push(e);
    await expect(e.unlock()).resolves.toBeUndefined();
    await e.unlock();
    for (const cue of ALL_CUES) expect(() => e.play(cue, { pan: 1, gain: 2, pitch: 3 })).not.toThrow();
    expect(() => e.setScene(scene())).not.toThrow();
    expect(() => e.setVolumes({ music: 0.2 })).not.toThrow();
    expect(() => e.setMuted(true)).not.toThrow();
    expect(e.getVolumes().master).toBe(0.5);
    expect(e.getVolumes().music).toBe(0.2);
    expect(() => e.dispose()).not.toThrow();
    expect(() => e.dispose()).not.toThrow();
    expect(() => e.play('ui.click')).not.toThrow();
  });

  it('survives a context factory that throws or returns null', async () => {
    const a = createAudio(undefined, { contextFactory: () => { throw new Error('nope'); }, autoUnlock: false });
    const b = createAudio(undefined, { contextFactory: () => null, autoUnlock: false });
    await a.unlock(); await b.unlock();
    a.play('ui.click'); b.play('ui.click');
    expect(a.debug.available).toBe(false);
    a.dispose(); b.dispose();
  });
});

describe('with a fake AudioContext', () => {
  it('creates no context before unlock, and resumes on unlock', async () => {
    const { e, f } = make();
    expect(() => f.ctx()).toThrow();
    e.play('ui.click');
    await e.unlock();
    expect(f.ctx().resumeCalls).toBe(1);
    expect(e.debug.unlocked).toBe(true);
    await e.unlock();
    expect(f.ctx().resumeCalls).toBe(1);
  });

  it('builds nodes for every cue without throwing', async () => {
    const { e, f } = make();
    await e.unlock();
    const ctx = f.ctx();
    for (const cue of ALL_CUES) {
      ctx.currentTime += 10; // clear every cooldown
      const before = ctx.created.length;
      expect(() => e.play(cue, { pan: -0.5 })).not.toThrow();
      expect(ctx.created.length, cue).toBeGreaterThan(before + 4);
      expect(e.debug.played[cue], cue).toBe(1);
    }
    expect(Object.keys(CUES).sort()).toEqual([...ALL_CUES].sort());
    // every oscillator/buffer source got started and stopped
    for (const n of [...ctx.of('osc'), ...ctx.of('bufsrc')].slice(0, 200)) expect(n.started).toBe(true);
  });

  it('rate-limits floods of lift.ding to an occasional chime', async () => {
    const { e, f } = make();
    e.setScene(scene());
    await e.unlock();
    const ctx = f.ctx();
    ctx.currentTime = 100;
    for (let i = 0; i < 50; i++) e.play('lift.ding');
    expect(e.debug.played['lift.ding']).toBe(1); // same instant
    expect(e.debug.dropped['lift.ding']).toBe(49);
    // a request every 50 ms for a minute: a handful of chimes, never a stream
    for (let i = 0; i < 1200; i++) { ctx.currentTime += 0.05; e.play('lift.ding'); }
    expect(e.debug.activeVoices('lift.ding')).toBeLessThanOrEqual(POLICY['lift.ding'].voices);
    expect(e.debug.played['lift.ding'] ?? 0).toBeLessThanOrEqual(1 + 60 / POLICY['lift.ding'].gap);
    expect(e.debug.played['lift.ding'] ?? 0).toBeGreaterThanOrEqual(3);
    expect(e.debug.dropReasons.gap ?? 0).toBeGreaterThan(0);
  });

  it('caps total voices across a storm of minor cues', async () => {
    const { e, f } = make();
    await e.unlock();
    const ctx = f.ctx();
    for (let i = 0; i < 400; i++) {
      ctx.currentTime += 0.031;
      e.play('ui.click'); e.play('build.place'); e.play('money.income'); e.play('ui.toggle');
    }
    expect(e.debug.totalVoices()).toBeLessThanOrEqual(10);
  });

  it('is deterministic for a given seed (sfx pitch drift)', async () => {
    const freqs = async (): Promise<number[]> => {
      const { e, f } = make({ sfxSeed: 42 });
      await e.unlock();
      f.ctx().currentTime = 5;
      e.play('lift.ding');
      return f.ctx().of('osc').map((o) => (o.frequency as FakeParam).calls.length + (o.frequency as FakeParam).value);
    };
    expect(await freqs()).toEqual(await freqs());
  });

  it('applies volume, mute and clamping', async () => {
    const { e, f } = make({}, { master: 0.5, music: 0.3 });
    await e.unlock();
    const g = e.debug.graph;
    if (!g) throw new Error('no graph');
    const master = g.master.gain as unknown as FakeParam;
    const sfx = g.sfx.gain as unknown as FakeParam;
    expect(master.value).toBeGreaterThan(0);
    e.setVolumes({ sfx: 0.25, master: 7 });
    expect(e.getVolumes()).toEqual({ master: 1, music: 0.3, sfx: 0.25, ambience: 0.6 });
    expect(sfx.value).toBeCloseTo(0.0625, 5);
    const loud = master.value;
    e.setMuted(true);
    expect(master.value).toBe(0);
    e.setMuted(false);
    expect(master.value).toBeCloseTo(loud, 5);
    e.setVolumes({ music: Number.NaN, sfx: -1 });
    expect(e.getVolumes().music).toBe(0.3);
    expect(e.getVolumes().sfx).toBe(0);
    expect(f.ctx().state).toBe('running');
  });

  it('music scheduler advances with the clock, follows mood and speed, and varies', async () => {
    const { e, f } = make();
    e.setScene(scene({ period: 'morning' }));
    await e.unlock();
    const ctx = f.ctx();
    const steps = (): number => e.debug.music()?.stepsScheduled ?? 0;
    e.debug.pump();
    const s0 = steps();
    expect(s0).toBeGreaterThan(0);
    const seen = new Set<string>();
    for (let i = 0; i < 2400; i++) { ctx.currentTime += 0.05; e.debug.pump(); seen.add(e.debug.music()?.progression ?? ''); }
    expect(steps()).toBeGreaterThan(s0 + 100);
    expect(seen.size).toBeGreaterThan(1);
    const bpm1 = e.debug.music()?.bpm ?? 0;
    e.setScene(scene({ period: 'night', speed: 4, incidentActive: true }));
    for (let i = 0; i < 1200; i++) { ctx.currentTime += 0.05; e.debug.pump(); }
    const m = e.debug.music();
    expect(m?.targetMood).toBe('tense');
    expect(m?.mood).toBe('tense');
    expect(m?.bpm ?? 0).toBeGreaterThan(bpm1 * 0.9);
    expect(m?.bpm ?? 0).toBeLessThan(140);
    e.setScene(scene({ period: 'night', speed: 1 }));
    for (let i = 0; i < 2400; i++) { ctx.currentTime += 0.05; e.debug.pump(); }
    expect(e.debug.music()?.bpm ?? 99).toBeLessThan(80);
  });

  it('plays stingers for charter cues and clinks near busy food rooms', async () => {
    const { e, f } = make();
    e.setScene(scene({ visibleBusyFood: 4 }));
    await e.unlock();
    const ctx = f.ctx();
    const before = ctx.created.length;
    e.play('charter.earned');
    e.play('charter.final');
    expect(ctx.created.length - before).toBeGreaterThan(60);
    for (let i = 0; i < 300; i++) { ctx.currentTime += 0.1; e.debug.pump(); }
    // sparse: a clink every few seconds near busy cafés, not a patter
    expect(e.debug.ambienceClinks()).toBeGreaterThanOrEqual(2);
    expect(e.debug.ambienceClinks()).toBeLessThanOrEqual(12);
    e.setScene(scene({ visibleBusyFood: 0 }));
    const c0 = e.debug.ambienceClinks();
    for (let i = 0; i < 50; i++) { ctx.currentTime += 0.1; e.debug.pump(); }
    expect(e.debug.ambienceClinks()).toBe(c0);
  });

  it('dispose stops everything and later calls are no-ops', async () => {
    const { e, f } = make();
    await e.unlock();
    const ctx = f.ctx();
    e.dispose();
    expect(ctx.closeCalls).toBe(1);
    const n = ctx.created.length;
    e.play('ui.click');
    e.setScene(scene());
    e.debug.pump();
    expect(ctx.created.length).toBe(n);
    await e.unlock();
  });

  it('does not play while the context is suspended', async () => {
    const { e, f } = make();
    await e.unlock();
    await f.ctx().suspend();
    e.play('ui.click');
    expect(e.debug.played['ui.click']).toBeUndefined();
    await f.ctx().resume();
    f.ctx().currentTime += 1;
    e.play('ui.click');
    expect(e.debug.played['ui.click']).toBe(1);
  });
});
