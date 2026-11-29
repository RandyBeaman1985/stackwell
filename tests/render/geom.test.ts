import { describe, expect, it } from 'vitest';
import { FLOOR_PX, LOT_PX, TILE_PX, cellBottom, cellTop, feetY, floorAt, floorF, hash01, rectsOverlap, worldBounds, worldToCell } from '../../src/render/geom';

describe('coordinates', () => {
  it('maps tiles and floors to world px (64 / 192)', () => {
    expect(TILE_PX).toBe(64);
    expect(FLOOR_PX).toBe(192);
    expect(cellBottom(0)).toBeCloseTo(0);
    expect(cellTop(0)).toBe(-192);
    expect(cellTop(3)).toBe(-768);
    expect(cellBottom(-1)).toBe(192);
    expect(feetY(2)).toBe(-2 * 192 - 22);
  });

  it('round-trips world y to floor', () => {
    for (const f of [-6, -1, 0, 1, 12, 60]) {
      expect(floorAt(cellBottom(f) - 1)).toBe(f);
      expect(floorAt(cellTop(f) + 1)).toBe(f);
      expect(floorF(cellBottom(f))).toBe(f);
    }
  });

  it('worldToCell returns null off the lot', () => {
    expect(worldToCell(10, -10)).toEqual({ floor: 0, x: 0 });
    expect(worldToCell(-1, -10)).toBeNull();
    expect(worldToCell(LOT_PX, -10)).toBeNull();
    expect(worldToCell(100, cellTop(61))).toBeNull();
    expect(worldToCell(100, cellBottom(-7) + 5)).toBeNull();
    expect(worldToCell(64 * 5 + 3, cellTop(-1) + 3)).toEqual({ floor: -1, x: 5 });
  });

  it('bounds cover the whole tower and basements', () => {
    const b = worldBounds();
    expect(b.x0).toBeLessThan(0);
    expect(b.x1).toBeGreaterThan(LOT_PX);
    expect(b.y0).toBeLessThan(cellTop(60));
    expect(b.y1).toBeGreaterThan(cellBottom(-6));
  });

  it('rect overlap and hash', () => {
    expect(rectsOverlap({ x0: 0, y0: 0, x1: 10, y1: 10 }, { x0: 9, y0: 9, x1: 20, y1: 20 })).toBe(true);
    expect(rectsOverlap({ x0: 0, y0: 0, x1: 10, y1: 10 }, { x0: 10, y0: 0, x1: 20, y1: 10 })).toBe(false);
    expect(hash01(3, 4, 5)).toBe(hash01(3, 4, 5));
    const v = hash01(9, 1);
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThan(1);
  });
});
