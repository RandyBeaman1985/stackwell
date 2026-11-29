import { describe, expect, it } from 'vitest';
import { createAccumulator, MAX_FRAME_MS, MAX_TICKS_PER_FRAME, TICK_MS } from '../../src/app/loop';

describe('fixed-timestep accumulator', () => {
  it('runs 30 ticks per second at 1x', () => {
    const acc = createAccumulator();
    let ticks = 0;
    for (let i = 0; i < 60; i++) ticks += acc.advance(1000 / 60, 1, false); // one second of 60 fps frames
    expect(ticks).toBeGreaterThanOrEqual(29);
    expect(ticks).toBeLessThanOrEqual(30);
  });

  it('scales with speed', () => {
    for (const speed of [2, 4] as const) {
      const acc = createAccumulator();
      let ticks = 0;
      for (let i = 0; i < 60; i++) ticks += acc.advance(1000 / 60, speed, false);
      expect(Math.abs(ticks - 30 * speed)).toBeLessThanOrEqual(1);
    }
  });

  it('does not run while paused and does not bank time', () => {
    const acc = createAccumulator();
    expect(acc.advance(5000, 4, true)).toBe(0);
    expect(acc.advance(10, 1, false)).toBe(0); // paused time was not saved up
  });

  it('caps catch-up after a long stall (no spiral of death)', () => {
    const acc = createAccumulator();
    const n = acc.advance(60_000, 1, false);
    expect(n).toBeLessThanOrEqual(Math.ceil(MAX_FRAME_MS / TICK_MS));
    // the next normal frame is normal again
    expect(acc.advance(16, 1, false)).toBeLessThanOrEqual(1);
  });

  it('never exceeds the per-frame tick ceiling, even at 4x after a stall', () => {
    const acc = createAccumulator();
    expect(acc.advance(10_000, 4, false)).toBeLessThanOrEqual(MAX_TICKS_PER_FRAME);
  });

  it('keeps a fractional alpha between ticks', () => {
    const acc = createAccumulator();
    acc.advance(TICK_MS * 1.5, 1, false);
    expect(acc.alpha()).toBeGreaterThan(0.4);
    expect(acc.alpha()).toBeLessThan(0.6);
  });

  it('ignores zero, negative and NaN deltas', () => {
    const acc = createAccumulator();
    expect(acc.advance(0, 1, false)).toBe(0);
    expect(acc.advance(-5, 1, false)).toBe(0);
    expect(acc.advance(Number.NaN, 1, false)).toBe(0);
  });
});
