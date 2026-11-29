// Pure helpers for effect sizing and staging: fire scale, fireworks plan, guide rectangle, mood dots, lanterns.
import { FLOOR_PX, TILE_PX, cellTop, hash01 } from './geom';

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ───────── fire ─────────

export interface FireLayout {
  /** number of flame tongues across the span */
  tongues: number;
  /** flame height in world px for the tallest tongue */
  maxH: number;
  /** world px width of one tongue */
  tongueW: number;
}

/** Fire sized to the span it burns on: a few modest tongues, never taller than ~45% of a floor. */
export function fireLayout(spanPx: number, intensity = 1): FireLayout {
  const tongueW = Math.max(56, Math.min(92, spanPx / 3));
  const tongues = Math.max(2, Math.round(spanPx / (tongueW * 0.85)));
  const maxH = FLOOR_PX * (0.4 + 0.22 * Math.min(1, Math.max(0, intensity)));
  return { tongues, maxH, tongueW };
}

// ───────── fireworks ─────────

export type BurstKind = 'peony' | 'ring' | 'willow' | 'crackle' | 'palm';
export interface Burst {
  /** seconds from show start */
  t: number;
  /** -1..1 across the tower width (plus margin) */
  dx: number;
  /** 0..1 height band over the roofline */
  h: number;
  kind: BurstKind;
  hue: number;
  finale: boolean;
}

export const SHOW_SECONDS = 15;

/** Staged show: slow opening bursts, a building middle, and a finale cluster. Pure and deterministic. */
export function fireworkPlan(seed: number, count = 26): Burst[] {
  const kinds: BurstKind[] = ['peony', 'ring', 'willow', 'crackle', 'palm'];
  const out: Burst[] = [];
  const finaleN = 7;
  const mainN = Math.max(4, count - finaleN);
  for (let i = 0; i < mainN; i++) {
    const u = i / mainN;
    out.push({
      t: 0.6 + u * (SHOW_SECONDS - 5.2) + hash01(seed, i, 1) * 0.5,
      dx: (hash01(seed, i, 2) * 2 - 1) * (0.55 + 0.4 * u),
      h: 0.25 + 0.7 * hash01(seed, i, 3),
      kind: kinds[Math.floor(hash01(seed, i, 4) * kinds.length) % kinds.length]!,
      hue: hash01(seed, i, 5),
      finale: false,
    });
  }
  const f0 = SHOW_SECONDS - 3.8;
  for (let i = 0; i < finaleN; i++) {
    out.push({
      t: f0 + i * 0.32 + hash01(seed, 90 + i, 1) * 0.15,
      dx: -0.9 + (1.8 * i) / (finaleN - 1),
      h: 0.45 + 0.5 * hash01(seed, 90 + i, 3),
      kind: i % 2 ? 'peony' : 'willow',
      hue: hash01(seed, 90 + i, 5),
      finale: true,
    });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

/** Burst radius multiplier: bigger over wide towers, and kept readable when zoomed far out. */
export function fireworkScale(towerWidthTiles: number, zoom: number): number {
  const w = Math.min(2, 0.75 + towerWidthTiles / 70);
  const z = Math.min(2.4, Math.max(1, 0.5 / Math.max(zoom, 0.05)));
  return w * z;
}

/** Brief sky dim during the show: ramps up in 1.2 s, holds, eases out over the last 2 s. 0..1. */
export function skyDimAt(tSec: number, total = SHOW_SECONDS): number {
  if (tSec < 0 || tSec > total + 2) return 0;
  return smooth(0, 1.2, tSec) * (1 - smooth(total - 1, total + 2, tSec));
}

// ───────── guide ─────────

export interface GuideRegion { floor: number; x: number; w: number; h: number; label: string }

/** World rectangle of a tutorial guide region (tiles x, floor at the bottom, h floors tall). */
export function guideRect(g: GuideRegion): { x: number; y: number; w: number; h: number } {
  const h = Math.max(1, g.h);
  return { x: g.x * TILE_PX, y: cellTop(g.floor + h - 1), w: Math.max(1, g.w) * TILE_PX, h: h * FLOOR_PX };
}

/** Read the optional `guide` field defensively (it may not exist in ViewState yet). */
export function readGuide(view: unknown): GuideRegion | null {
  const g = (view as { guide?: Partial<GuideRegion> | null }).guide;
  if (!g || typeof g.floor !== 'number' || typeof g.x !== 'number' || typeof g.w !== 'number') return null;
  return { floor: g.floor, x: g.x, w: g.w, h: typeof g.h === 'number' ? g.h : 1, label: typeof g.label === 'string' ? g.label : '' };
}

/** Label scale so text stays ~14 screen px at any zoom (within limits). */
export const guideLabelScale = (zoom: number): number => Math.min(6, Math.max(1, 15 / (28 * Math.max(zoom, 0.02))));

// ───────── mood dots ─────────

export interface MoodDot { size: number; alpha: number; ring: boolean }

/**
 * Mood marker above a head: world-px size and alpha from zoom and mood band (0 calm, 1 uneasy, 2 fuming).
 * Calm dots shrink and fade as the view closes in; uneasy and fuming stay readable; the mood overlay shows all.
 */
export function moodDot(zoom: number, band: number, overlayOn: boolean, out: MoodDot = { size: 0, alpha: 1, ring: false }): MoodDot {
  const base = band === 2 ? 10 : band === 1 ? 7.5 : 5.5;
  const k = smooth(0.55, 1, zoom);
  let px: number;
  let alpha: number;
  if (overlayOn) { px = base + 1; alpha = 1; }
  else if (band === 0) { px = base * (1 - 0.5 * k); alpha = 0.9 - 0.62 * k; }
  else if (band === 1) { px = base * (1 - 0.25 * k); alpha = 1 - 0.15 * k; }
  else { px = base * (1 - 0.1 * k); alpha = 1; }
  out.size = px / Math.max(zoom, 0.02);
  out.alpha = alpha;
  out.ring = band === 2;
  return out;
}

// ───────── lanterns ─────────

/** Paper lanterns wanted aloft for a festival, by tower width; capped. */
export const lanternBudget = (towerWidthTiles: number, reduced: boolean): number => Math.min(reduced ? 14 : 70, Math.round(14 + towerWidthTiles * 0.6));
