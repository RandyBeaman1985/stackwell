import { describe, expect, it } from 'vitest';
import { LOT_W } from '../../src/sim';
import { FLOOR_PX, LOT_PX, SCENE_MARGIN_TILES, TILE_PX, feetY, streetGeom } from '../../src/render/geom';
import { streetEdge } from '../../src/render/people';

describe('street layout', () => {
  it('stacks sidewalk, kerb, lanes and road back to front for any sidewalk height', () => {
    for (const sw of [40, 64]) {
      const g = streetGeom(sw);
      expect(g.kerbY).toBe(-sw);
      expect(g.roadBottom).toBeLessThan(g.kerbY);
      expect(g.laneKerb).toBeGreaterThan(g.laneNear); // kerb lane is nearest the viewer (larger y)
      expect(g.laneNear).toBeGreaterThan(g.laneFar);
      expect(g.laneFar).toBeGreaterThan(g.roadTop);
      expect(g.propY).toBeLessThan(0);
      expect(g.propY).toBeGreaterThan(g.kerbY - 1);
      expect(g.walkY).toBe(feetY(0) + -2); // level with the people inside the lobby
      expect(Math.abs(g.roadTop)).toBeLessThan(FLOOR_PX); // the street stays inside the ground floor's height
    }
  });

  it('covers a few tiles beyond what the camera can show', () => {
    expect(SCENE_MARGIN_TILES).toBeGreaterThanOrEqual(20);
    expect(LOT_PX).toBe(LOT_W * TILE_PX);
  });
});

describe('arrivals and departures at the lot edge', () => {
  it('knows which ground-floor positions are at the street edge', () => {
    expect(streetEdge(0.2 * TILE_PX, feetY(0))).toBe(-1);
    expect(streetEdge(LOT_PX - 0.2 * TILE_PX, feetY(0))).toBe(1);
    expect(streetEdge(LOT_PX / 2, feetY(0))).toBe(0);
    expect(streetEdge(0.2 * TILE_PX, feetY(3))).toBe(0);
  });
});
