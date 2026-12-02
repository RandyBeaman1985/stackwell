// The per-frame sim tick budget: ticks a frame has no time for run on the next frames, none are lost or doubled.
import { describe, expect, it } from 'vitest';
import { createAccumulator, TICK_BUDGET_MS, TICK_MS } from '../../src/app/loop';
import { createApp } from '../../src/app/store';
import { createSim } from '../../src/sim';
import { fakeAudio, MemoryStorage } from './fakes';

describe('tick budget', () => {
  it('refund hands ticks back to the next advance', () => {
    const acc = createAccumulator();
    expect(acc.advance(TICK_MS * 3, 1, false)).toBe(3);
    acc.refund(2);
    expect(acc.alpha()).toBe(1);
    expect(acc.advance(TICK_MS, 1, false)).toBe(3); // 2 owed + 1 new
  });

  it('a frame stops stepping once the budget is spent and catches up over the next frames', () => {
    let t = 0;
    // every clock read costs 3 ms: the budget allows 3 ticks per frame
    const app = createApp({ audio: fakeAudio(), storage: new MemoryStorage(), demo: false, clock: () => (t += 3) });
    app.newGame({ name: 'Budget', difficulty: 'standard', seed: 3 });
    app.setView({ speed: 4 });
    const start = app.sim.state.tick;
    app.frame(250); // 30 ticks owed at 4x
    const first = app.sim.state.tick - start;
    expect(first).toBeGreaterThanOrEqual(1);
    expect(first).toBeLessThanOrEqual(Math.ceil(TICK_BUDGET_MS / 3) + 1);
    for (let i = 0; i < 20; i++) app.frame(0.0001);
    expect(app.sim.state.tick - start).toBe(30); // all of them ran, none twice
  });

  it('spreading ticks over frames does not change the outcome (determinism)', () => {
    const run = (clock: () => number): string => {
      const app = createApp({ audio: fakeAudio(), storage: new MemoryStorage(), demo: false, clock });
      app.newGame({ name: 'Same', difficulty: 'standard', seed: 11 });
      app.setView({ speed: 4 });
      for (let i = 0; i < 400; i++) app.frame(1000 / 60);
      while (app.sim.state.tick < 3000) app.frame(1000 / 60);
      const s = createSim({ seed: 11, difficulty: 'standard', name: 'Same' });
      while (s.state.tick < app.sim.state.tick) s.step();
      expect(app.sim.serialize()).toBe(s.serialize());
      return app.sim.serialize();
    };
    let t = 0;
    expect(run(() => (t += 5))).toBe(run(() => 0));
  });
});
