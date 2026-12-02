// Motion interpolation across frames that run 0, 1, 2 or more sim ticks: the drawn time must advance evenly.
import { describe, expect, it } from 'vitest';
import { createAccumulator, TICK_MS } from '../../src/app/loop';
import { MAX_LERP_TICKS, lerpU } from '../../src/render/interp';

/** Drive the real accumulator with a frame cadence and return the worst drawn-time error per frame (in ticks). */
function worstStep(cadence: number[], speed: 1 | 2 | 4, frames = 2000): number {
  const acc = createAccumulator();
  let tick = 0, lastSnap = 0, k = 1, prevDrawn = NaN, worst = 0;
  for (let f = 0; f < frames; f++) {
    const dt = cadence[f % cadence.length]!;
    const n = acc.advance(dt, speed, false);
    if (n > 0) { k = tick + n - lastSnap; tick += n; lastSnap = tick; }
    const drawn = tick - k * (1 - lerpU(k, acc.alpha()));
    if (f > 10) worst = Math.max(worst, Math.abs(drawn - prevDrawn - (dt * speed) / TICK_MS));
    prevDrawn = drawn;
  }
  return worst;
}

describe('lerpU', () => {
  it('is plain alpha for one tick, ends at the newest snapshot, snaps after a stall', () => {
    expect(lerpU(1, 0.3)).toBeCloseTo(0.3);
    expect(lerpU(2, 1)).toBe(1);
    expect(lerpU(2, 0)).toBe(0.5);
    expect(lerpU(MAX_LERP_TICKS + 1, 0.2)).toBe(1);
  });

  it('keeps motion even at 2x/4x with jittery frames, dropped frames and high refresh rates', () => {
    expect(worstStep([16.6, 16.7, 16.8, 16.7], 2)).toBeLessThan(0.02);
    expect(worstStep([16.7, 16.6, 16.7, 16.8, 16.7, 33.4, 16.7], 4)).toBeLessThan(0.02);
    expect(worstStep([6.8, 7.1, 6.9, 7.0], 4)).toBeLessThan(0.02);
    expect(worstStep([8.3, 8.4, 8.2], 2)).toBeLessThan(0.02);
  });
});
