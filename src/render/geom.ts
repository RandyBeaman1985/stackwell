// Pure coordinate helpers. World space = sprite pixels: 64 px per tile, 192 px per floor, y grows downward.
// Floor f occupies world y in [-(f+1)*FLOOR_PX, -f*FLOOR_PX]; floor 0's bottom edge is the ground line y = 0.
import { LOT_W, MAX_FLOOR, MIN_FLOOR } from '../sim';

export const TILE_PX = 64;
export const FLOOR_PX = 192;
/** pixels above a sprite's bottom edge where feet go (front edge 14, back wall 36 -> middle). */
export const FEET_PX = 22;
export const SLAB_PX = 14;
export const LOT_PX = LOT_W * TILE_PX;

export const tileX = (tile: number): number => tile * TILE_PX;
/** world y of the top edge of floor `f`'s cell. */
export const cellTop = (f: number): number => -(f + 1) * FLOOR_PX;
/** world y of the bottom edge of floor `f`'s cell (fractional floors allowed). */
export const cellBottom = (f: number): number => -f * FLOOR_PX;
/** world y where feet stand on (fractional) floor `f`. */
export const feetY = (f: number): number => -f * FLOOR_PX - FEET_PX;
export const worldToTileX = (wx: number): number => wx / TILE_PX;
/** integer floor under a world y. */
export const floorAt = (wy: number): number => Math.floor(-wy / FLOOR_PX);
/** fractional floor coordinate: floor + 0 at the bottom edge. */
export const floorF = (wy: number): number => -wy / FLOOR_PX;

export interface Rect { x0: number; y0: number; x1: number; y1: number }

/** World bounds the camera is allowed to see (lot, sky headroom and the basements), in world px. */
export function worldBounds(marginTiles = 14): Rect {
  const m = marginTiles * TILE_PX;
  return {
    x0: -m,
    x1: LOT_PX + m,
    y0: cellTop(MAX_FLOOR) - 4 * FLOOR_PX,
    y1: -MIN_FLOOR * FLOOR_PX + 1.5 * FLOOR_PX,
  };
}

export const rectsOverlap = (a: Rect, b: Rect): boolean => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

/** Integer tile + floor under a world point; null when off the lot. */
export function worldToCell(wx: number, wy: number): { floor: number; x: number } | null {
  const x = Math.floor(wx / TILE_PX);
  const floor = floorAt(wy);
  if (x < 0 || x >= LOT_W || floor < MIN_FLOOR || floor > MAX_FLOOR) return null;
  return { floor, x };
}

/** Deterministic 0..1 hash from ints (for per-room/person variety without Math.random). */
export function hash01(a: number, b = 0, c = 0): number {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Vertical layout of the street in front of floor 0, from the sidewalk texture height `sw` (world px). */
export interface StreetGeom {
  sw: number;
  /** top surface of the sidewalk (back edge, against the kerb) */
  kerbY: number;
  roadBottom: number;
  roadTop: number;
  /** wheel baselines (car sprite bottoms) */
  laneFar: number;
  laneNear: number;
  laneKerb: number;
  /** y where props (lamps, trees, benches) stand, toward the back of the sidewalk */
  propY: number;
  /** y where passers-by walk (level with the people inside the lobby) */
  walkY: number;
  standY: number;
}

export function streetGeom(sw = 40): StreetGeom {
  const kerbY = -sw;
  const roadBottom = kerbY - 7;
  return {
    sw, kerbY, roadBottom, roadTop: roadBottom - 92,
    laneFar: roadBottom - 58, laneNear: roadBottom - 24, laneKerb: roadBottom - 8,
    propY: -Math.round(sw * 0.58),
    walkY: -24,
    standY: -Math.round(sw * 0.55),
  };
}

/** Extent of the world scenery on each side of the lot (the camera only ever shows 14 tiles beyond it). */
export const SCENE_MARGIN_TILES = 26;
