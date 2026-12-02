// Audio unlock without a freeze: the context is created and resumed inside the gesture, and the heavy buffers
// (noise, reverb, crickets) are built afterwards in short slices.
import { afterEach, describe, expect, it } from 'vitest';
import { createAudio, type DebugAudioEngine } from '../../src/audio';
import { buildGraph, buildGraphSteps } from '../../src/audio/graph';
import { createRng } from '../../src/audio/rng';
import { drain, runSliced, SliceAborted, SLICE_BUDGET_MS, type Steps } from '../../src/audio/slices';
import { makeNoise, noiseSteps } from '../../src/audio/synth';
import { FakeContext, fakeFactory } from './fakeContext';

function* busyWork(steps: number, msEach: number, log: number[]): Steps<string> {
  for (let i = 0; i < steps; i++) {
    const t0 = performance.now();
    while (performance.now() - t0 < msEach) { /* spin */ }
    log.push(performance.now());
    yield;
  }
  return 'done';
}

describe('runSliced', () => {
  it('runs a generator to the end in bursts no longer than the budget, yielding to the event loop between', async () => {
    const log: number[] = [];
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 0);
    const out = await runSliced(busyWork(40, 1, log), { budgetMs: SLICE_BUDGET_MS });
    clearInterval(timer);
    expect(out).toBe('done');
    expect(log).toHaveLength(40);
    expect(ticks).toBeGreaterThan(3); // other tasks ran in between
    expect(SLICE_BUDGET_MS).toBeLessThanOrEqual(8);
  });

  it('stops when aborted', async () => {
    let stop = false;
    const log: number[] = [];
    const p = runSliced(busyWork(200, 1, log), { aborted: () => stop });
    stop = true;
    await expect(p).rejects.toBeInstanceOf(SliceAborted);
    expect(log.length).toBeLessThan(200);
  });

  it('the sliced builders make exactly what the synchronous ones do', () => {
    const c = new FakeContext() as unknown as AudioContext;
    const a = makeNoise(c, createRng(5), 1, 'pink').getChannelData(0);
    const b = drain(noiseSteps(c, createRng(5), 1, 'pink')).getChannelData(0);
    expect(Array.from(b)).toEqual(Array.from(a));
    const g1 = buildGraph(c, createRng(9));
    const g2 = drain(buildGraphSteps(c, createRng(9)));
    expect(Array.from(g2.env.white.getChannelData(0).slice(0, 500))).toEqual(Array.from(g1.env.white.getChannelData(0).slice(0, 500)));
  });

  it('builds in many small steps, not one long one', () => {
    let steps = 0;
    const it = buildGraphSteps(new FakeContext() as unknown as AudioContext, createRng(1));
    while (!it.next().done) steps++;
    expect(steps).toBeGreaterThan(6); // at the fake 8 kHz rate; about 6x as many at 48 kHz
  });
});

describe('engine unlock', () => {
  const made: DebugAudioEngine[] = [];
  afterEach(() => { while (made.length) made.pop()?.dispose(); });

  it('creates and resumes the context inside the gesture; the graph is ready once unlock settles', async () => {
    const f = fakeFactory();
    const e = createAudio(undefined, { contextFactory: f.make, autoUnlock: false, tracks: false, people: false });
    made.push(e);
    const p = e.unlock(); // the synchronous part of this call is what runs inside the click
    expect(f.ctx().resumeCalls).toBe(1);
    expect(e.debug.graph).toBeNull(); // the heavy build has not happened inside the gesture
    await p;
    expect(e.debug.graph).not.toBeNull();
    expect(e.debug.unlocked).toBe(true);
  });

  it('disposing mid-build closes the context and never starts', async () => {
    const f = fakeFactory();
    const e = createAudio(undefined, { contextFactory: f.make, autoUnlock: false, tracks: false, people: false });
    const p = e.unlock();
    e.dispose();
    await p;
    expect(e.debug.graph).toBeNull();
    expect(e.debug.unlocked).toBe(false);
    expect(f.ctx().closeCalls).toBe(1);
  });
});
