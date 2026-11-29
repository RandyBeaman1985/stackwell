// Street life as pure functions of time: cars (two lanes plus kerb parking) and ambient pedestrians.
// Everything is a fixed-period cycle per slot, seeded by hash, so there is no per-frame state or allocation.
import { hash01 } from './geom';

export interface CarOut {
  /** world px centre-x */
  x: number;
  /** -1 left, +1 right */
  dir: 1 | -1;
  /** 0 = far lane .. 1 = near lane .. 2 = kerb (parked / pulling in) */
  y: number;
  variant: number;
  parked: boolean;
  /** brake lights on */
  braking: boolean;
  /** 0..1 how far it is from the start of its pass (for fades) */
  moving: boolean;
}

export const CAR_PERIOD = 96;
export const CAR_SLOTS = 12;
const MIN_SPEED = 170;
const MAX_SPEED = 290;
const BRAKE_DIST = 150;

export interface StreetSpan { x0: number; x1: number }

/**
 * Car for lane (0 far, 1 near) and slot at time `t` seconds. Returns false while the slot is between cars.
 * Near-lane cars sometimes pull in at one of `spots` (kerb parking), wait, and drive off again.
 */
export function carAt(out: CarOut, lane: 0 | 1, slot: number, t: number, span: StreetSpan, spots: readonly number[], parkChance = 0.28): boolean {
  const shifted = t + slot * (CAR_PERIOD / CAR_SLOTS) + hash01(slot, lane, 3) * 2;
  const n = Math.floor(shifted / CAR_PERIOD);
  const lt = shifted - n * CAR_PERIOD;
  const h = (k: number): number => hash01(slot * 2 + lane, n, k);
  const active = h(1) < (lane === 0 ? 0.85 : 0.78);
  if (!active) return false;
  const dir: 1 | -1 = lane === 0 ? 1 : -1;
  const speed = MIN_SPEED + (MAX_SPEED - MIN_SPEED) * h(2);
  const len = span.x1 - span.x0;
  out.dir = dir;
  out.variant = Math.floor(h(3) * 3);
  out.parked = false;
  out.braking = false;
  out.moving = true;
  const start = dir > 0 ? span.x0 : span.x1;
  const parks = lane === 1 && spots.length > 0 && h(4) < parkChance;
  if (!parks) {
    const d = speed * lt;
    if (d > len) return false;
    out.x = start + dir * d;
    out.y = lane;
    return true;
  }
  // choose a spot that lies ahead of the start in the driving direction
  const spot = spots[Math.floor(h(5) * spots.length) % spots.length]!;
  const D = Math.abs(spot - start);
  const tA = Math.max(0, (D - BRAKE_DIST) / speed);
  const tB = (2 * BRAKE_DIST) / speed;
  const wait = 6 + 9 * h(6);
  const tC = wait;
  const tD = (2 * BRAKE_DIST) / speed;
  if (lt < tA) {
    out.x = start + dir * speed * lt;
    out.y = 1;
  } else if (lt < tA + tB) {
    const u = (lt - tA) / tB; // 0..1, ease-out stop
    out.x = start + dir * (Math.max(0, D - BRAKE_DIST) + BRAKE_DIST * (2 * u - u * u));
    out.y = 1 + (2 - 1) * u * u * (3 - 2 * u);
    out.braking = true;
  } else if (lt < tA + tB + tC) {
    out.x = spot;
    out.y = 2;
    out.parked = true;
    out.moving = false;
    out.braking = lt - tA - tB < 0.8;
  } else if (lt < tA + tB + tC + tD) {
    const u = (lt - tA - tB - tC) / tD; // accelerate away
    out.x = spot + dir * BRAKE_DIST * u * u;
    out.y = 2 - u * u * (3 - 2 * u);
  } else {
    const d = speed * (lt - (tA + tB + tC + tD)) + BRAKE_DIST;
    if (spot + dir * d > span.x1 + 400 || spot + dir * d < span.x0 - 400) return false;
    out.x = spot + dir * d;
    out.y = 1;
  }
  return true;
}

export interface WalkerOut {
  x: number;
  dir: 1 | -1;
  speed: number;
  /** people atlas role index 0..3 (civilians) and palette seed */
  role: number;
  pal: number;
  /** 0..1 fade for entering and leaving the street */
  fade: number;
}

export const WALKER_SLOTS = 14;
export const WALKER_PERIOD = 70;

/** Ambient passer-by for a slot at time `t`; `activity` 0..1 scales how many are out (night, rain). */
export function walkerAt(out: WalkerOut, slot: number, t: number, span: StreetSpan, activity: number): boolean {
  const shifted = t + hash01(slot, 8) * WALKER_PERIOD;
  const n = Math.floor(shifted / WALKER_PERIOD);
  const lt = shifted - n * WALKER_PERIOD;
  const h = (k: number): number => hash01(slot + 100, n, k);
  // slots are enabled progressively so activity thins the crowd evenly
  if (h(1) > 0.9 || hash01(slot, 9) >= activity) return false;
  const speed = 34 + 30 * h(2);
  const dist = speed * (WALKER_PERIOD * 0.8);
  const len = span.x1 - span.x0;
  const dir: 1 | -1 = h(3) < 0.5 ? 1 : -1;
  const from = span.x0 + h(4) * Math.max(1, len - dist);
  const life = WALKER_PERIOD * 0.8;
  if (lt > life) return false;
  out.dir = dir;
  out.speed = speed;
  out.x = (dir > 0 ? from : from + dist) + dir * speed * lt;
  out.role = Math.floor(h(5) * 4);
  out.pal = Math.floor(h(6) * 12);
  out.fade = Math.min(1, lt / 1.5, (life - lt) / 1.5);
  return true;
}

/** Fraction of the walker slots that are out, by hour and rain. */
export function walkerActivity(hour: number, rain: number): number {
  const h = ((hour % 24) + 24) % 24;
  const base = h >= 7 && h < 9.5 ? 0.9 : h >= 11.5 && h < 14 ? 0.8 : h >= 16.5 && h < 19.5 ? 0.9 : h >= 6 && h < 22 ? 0.5 : 0.15;
  return base * (1 - 0.65 * rain);
}

/** Traffic density by hour (rush hours busier, small hours quiet): 0..1 chance multiplier for car slots. */
export function trafficDensity(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 7 && h < 9.5) return 1;
  if (h >= 16.5 && h < 19) return 1;
  if (h >= 5 && h < 22) return 0.7;
  return 0.3;
}

/** Whether car slot `slot` is thinned away at this density (stable per slot so cars do not flicker). */
export const slotEnabled = (slot: number, lane: number, density: number): boolean => hash01(slot, lane, 77) < density;
