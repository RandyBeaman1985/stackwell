// Interpolating moving things (people, lift cars) between sim snapshots.

/** Most ticks between two snapshots that motion is still interpolated across; beyond this (a stall) it snaps. */
export const MAX_LERP_TICKS = 6;

/**
 * Interpolation factor between the previous snapshot (k ticks before the current one) and the current one.
 * Things are drawn one tick behind the sim plus `alpha` (the accumulator's progress to the next tick), so
 * u = (k - 1 + alpha) / k: plain `alpha` when one tick separates the snapshots. The drawn time then advances
 * evenly with real time whether a frame ran 0, 1, 2 or 3 ticks (2x/4x speed, a dropped frame, a 120 Hz display);
 * snapping to the newest snapshot whenever k > 1 made motion lurch by up to a tick on those frames.
 */
export function lerpU(k: number, alpha: number): number {
  if (k <= 1) return alpha;
  if (k > MAX_LERP_TICKS) return 1;
  return (k - 1 + alpha) / k;
}
