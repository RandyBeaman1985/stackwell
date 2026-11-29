import { describe, expect, it } from 'vitest';
import {
  SHOW_SECONDS, fireLayout, fireworkPlan, fireworkScale, guideLabelScale, guideRect, lanternBudget, moodDot, readGuide, skyDimAt,
} from '../../src/render/effects';
import { FLOOR_PX, TILE_PX, cellTop } from '../../src/render/geom';

describe('fire scaled to the room', () => {
  it('stays well under a floor tall and grows with the span', () => {
    for (const span of [2, 6, 12, 40]) {
      const f = fireLayout(span * TILE_PX, 1);
      expect(f.maxH).toBeLessThan(FLOOR_PX * 0.65);
      expect(f.tongues).toBeGreaterThanOrEqual(2);
      expect(f.tongues * f.tongueW).toBeGreaterThan(span * TILE_PX * 0.6);
    }
    expect(fireLayout(10 * TILE_PX, 1).tongues).toBeGreaterThan(fireLayout(3 * TILE_PX, 1).tongues);
    expect(fireLayout(5 * TILE_PX, 0).maxH).toBeLessThan(fireLayout(5 * TILE_PX, 1).maxH);
  });
});

describe('fireworks', () => {
  it('plans a deterministic, ordered, staged show with a finale that is long enough to notice', () => {
    const a = fireworkPlan(5), b = fireworkPlan(5);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThanOrEqual(20);
    for (let i = 1; i < a.length; i++) expect(a[i]!.t).toBeGreaterThanOrEqual(a[i - 1]!.t);
    expect(a[0]!.t).toBeLessThan(2);
    expect(a[a.length - 1]!.t).toBeGreaterThan(SHOW_SECONDS - 3);
    expect(SHOW_SECONDS).toBeGreaterThanOrEqual(12);
    const fin = a.filter((x) => x.finale);
    expect(fin.length).toBeGreaterThanOrEqual(5);
    expect(Math.min(...fin.map((x) => x.t))).toBeGreaterThan(SHOW_SECONDS - 5);
    for (const x of a) { expect(Math.abs(x.dx)).toBeLessThanOrEqual(1); expect(x.h).toBeGreaterThan(0); expect(x.h).toBeLessThanOrEqual(1); }
    expect(fireworkPlan(6)).not.toEqual(a);
  });

  it('scales up with the tower width and when zoomed out, within limits', () => {
    expect(fireworkScale(60, 0.3)).toBeGreaterThan(fireworkScale(10, 0.3));
    expect(fireworkScale(30, 0.1)).toBeGreaterThan(fireworkScale(30, 1));
    expect(fireworkScale(200, 0.01)).toBeLessThanOrEqual(2 * 2.4);
    expect(fireworkScale(1, 5)).toBeGreaterThan(0.7);
  });

  it('dims the sky briefly: up quickly, held, back to zero at the end', () => {
    expect(skyDimAt(-1)).toBe(0);
    expect(skyDimAt(0)).toBe(0);
    expect(skyDimAt(2)).toBeGreaterThan(0.95);
    expect(skyDimAt(SHOW_SECONDS / 2)).toBeCloseTo(1);
    expect(skyDimAt(SHOW_SECONDS + 3)).toBe(0);
  });
});

describe('guide region', () => {
  it('maps tiles and floors to a world rectangle', () => {
    const r = guideRect({ floor: 2, x: 10, w: 6, h: 1, label: 'x' });
    expect(r).toEqual({ x: 10 * TILE_PX, y: cellTop(2), w: 6 * TILE_PX, h: FLOOR_PX });
    const t = guideRect({ floor: -1, x: 0, w: 3, h: 2, label: '' });
    expect(t.y).toBe(cellTop(0));
    expect(t.h).toBe(2 * FLOOR_PX);
    expect(guideRect({ floor: 0, x: 1, w: 0, h: 0, label: '' }).w).toBe(TILE_PX);
  });

  it('is read defensively from the view', () => {
    expect(readGuide({})).toBeNull();
    expect(readGuide({ guide: null })).toBeNull();
    expect(readGuide({ guide: { floor: 1 } })).toBeNull();
    expect(readGuide({ guide: { floor: 1, x: 2, w: 3, label: 'Hi' } })).toEqual({ floor: 1, x: 2, w: 3, h: 1, label: 'Hi' });
  });

  it('keeps the label readable at any zoom, within limits', () => {
    expect(guideLabelScale(0.05)).toBeGreaterThan(guideLabelScale(0.5));
    expect(guideLabelScale(0.5)).toBeGreaterThanOrEqual(1);
    expect(guideLabelScale(0.0001)).toBeLessThanOrEqual(6);
  });
});

describe('mood dots', () => {
  it('shrink and fade at close zoom when calm, but stay readable when uneasy or fuming', () => {
    const far = moodDot(0.35, 0, false), close = moodDot(1, 0, false);
    expect(close.size * 1).toBeLessThan(far.size * 0.35 * 1.2); // world size per screen px falls faster than zoom rises
    expect(close.alpha).toBeLessThan(far.alpha);
    expect(close.alpha).toBeLessThan(0.4);
    expect(moodDot(1, 2, false).alpha).toBe(1);
    expect(moodDot(1, 1, false).alpha).toBeGreaterThan(0.8);
    expect(moodDot(1, 2, false).size).toBeGreaterThan(moodDot(1, 0, false).size);
    expect(moodDot(1, 2, false).ring).toBe(true);
    expect(moodDot(1, 0, false).ring).toBe(false);
  });

  it('are never larger than ~12 screen px and are prominent when the mood overlay is on', () => {
    for (const z of [0.2, 0.35, 0.6, 1]) for (const band of [0, 1, 2]) {
      const d = moodDot(z, band, false);
      expect(d.size * z).toBeLessThanOrEqual(11.01);
    }
    expect(moodDot(1, 0, true).alpha).toBe(1);
    expect(moodDot(1, 0, true).size).toBeGreaterThan(moodDot(1, 0, false).size);
  });
});

describe('lanterns', () => {
  it('are capped and scale with the tower', () => {
    expect(lanternBudget(120, false)).toBeLessThanOrEqual(70);
    expect(lanternBudget(20, false)).toBeLessThan(lanternBudget(80, false));
    expect(lanternBudget(120, true)).toBeLessThanOrEqual(14);
  });
});
