// Fixed-timestep accumulator: 30 ticks/s x speed, with a capped catch-up so a background tab
// (or a long GC pause) cannot cause a spiral of death.
export const TICK_RATE = 30;
export const TICK_MS = 1000 / TICK_RATE;
/** Longest real-time slice we will honour in one frame. Anything beyond is dropped, not replayed. */
export const MAX_FRAME_MS = 250;
/** Hard ceiling on sim ticks in one frame (4x speed at 250 ms = 30; keep headroom). */
export const MAX_TICKS_PER_FRAME = 32;
/**
 * Wall-clock budget for sim ticks in one frame. Once it is spent the remaining ticks are handed back to the
 * accumulator (`refund`) and run over the next frames, so catching up after a stall or a run of heavy ticks
 * stretches over a few smooth frames instead of one long one. Ticks are identical whichever frame runs them.
 */
export const TICK_BUDGET_MS = 8;

export interface Accumulator {
  /** Feed real elapsed ms; returns how many ticks to run now. */
  advance(dtMs: number, speed: number, paused: boolean): number;
  /** Progress to the next tick, 0..1. */
  alpha(): number;
  /** Give back ticks that `advance` granted but the frame had no time to run; they run on later frames. */
  refund(ticks: number): void;
  reset(): void;
}

export function createAccumulator(): Accumulator {
  let acc = 0;
  return {
    advance(dtMs, speed, paused) {
      if (paused || !(dtMs > 0)) return 0;
      acc += Math.min(dtMs, MAX_FRAME_MS) * speed;
      let n = Math.floor(acc / TICK_MS);
      if (n > MAX_TICKS_PER_FRAME) n = MAX_TICKS_PER_FRAME;
      acc -= n * TICK_MS;
      // if we are still more than a few ticks behind, forgive the debt
      if (acc > TICK_MS * 4) acc = acc % TICK_MS;
      return n;
    },
    alpha() { return Math.max(0, Math.min(1, acc / TICK_MS)); },
    refund(ticks) { if (ticks > 0) acc += ticks * TICK_MS; },
    reset() { acc = 0; },
  };
}
