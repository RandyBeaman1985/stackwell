import { describe, expect, it } from 'vitest';
import { Camera, clampCenter, fitZoom } from '../../src/render/camera';
import { worldBounds } from '../../src/render/geom';

const mk = (): Camera => {
  const c = new Camera({ bounds: worldBounds(), viewW: 1000, viewH: 700 });
  c.setZoom(0.5);
  c.cx = 3000;
  c.cy = -2000;
  return c;
};

describe('camera', () => {
  it('converts screen <-> world', () => {
    const c = mk();
    const w = c.toWorld(500, 350);
    expect(w.x).toBeCloseTo(c.cx);
    expect(w.y).toBeCloseTo(c.cy);
    const s = c.toScreen(c.cx + 100, c.cy - 40);
    expect(s.x).toBeCloseTo(500 + 50);
    expect(s.y).toBeCloseTo(350 - 20);
    const back = c.toWorld(s.x, s.y);
    expect(back.x).toBeCloseTo(c.cx + 100);
  });

  it('zooms to the cursor: the world point under the pointer stays put', () => {
    const c = mk();
    const before = c.toWorld(250, 180);
    c.zoomAt(250, 180, 2);
    for (let i = 0; i < 60; i++) c.update(16);
    expect(c.zoom).toBeCloseTo(1, 2);
    const after = c.toWorld(250, 180);
    expect(after.x).toBeCloseTo(before.x, 0);
    expect(after.y).toBeCloseTo(before.y, 0);
  });

  it('clamps zoom to [minZoom, maxZoom]', () => {
    const c = mk();
    c.zoomAt(0, 0, 1000, true);
    expect(c.zoom).toBe(c.maxZoom);
    c.zoomAt(0, 0, 1e-6, true);
    expect(c.zoom).toBe(c.minZoom);
    expect(c.minZoom).toBeCloseTo(fitZoom(worldBounds(), 1000, 700), 6);
  });

  it('clamps the centre so the view stays inside the bounds', () => {
    const b = worldBounds();
    const c = clampCenter(-1e6, 1e6, 0.5, 1000, 700, b);
    expect(c.cx).toBeCloseTo(b.x0 + 1000 / 2 / 0.5 / 1);
    expect(c.cy).toBeCloseTo(b.y1 - 700 / 2 / 0.5);
    // a view larger than the bounds is centred
    const z = fitZoom(b, 1000, 700) * 0.5;
    const cc = clampCenter(0, 0, z, 1000, 700, b);
    expect(cc.cx).toBeCloseTo((b.x0 + b.x1) / 2);
  });

  it('pan moves opposite to the drag and cancels easing', () => {
    const c = mk();
    c.centerOn(100, 100, undefined, false);
    c.panBy(100, 0);
    expect(c.cx).toBeCloseTo(3000 - 200);
    for (let i = 0; i < 30; i++) c.update(16);
    expect(c.cx).toBeCloseTo(3000 - 200, 0);
  });

  it('centerOn eases to the target and can be instant', () => {
    const c = mk();
    c.centerOn(2000, -1500, 0.8, true);
    expect(c.cx).toBe(2000);
    expect(c.zoom).toBeCloseTo(0.8);
    c.centerOn(4000, -3000, undefined, false);
    for (let i = 0; i < 120; i++) c.update(16);
    expect(c.cx).toBeCloseTo(4000, 0);
    expect(c.cy).toBeCloseTo(-3000, 0);
  });

  it('inertia decays to a stop', () => {
    const c = mk();
    c.fling(600, 0);
    const x0 = c.cx;
    for (let i = 0; i < 200; i++) c.update(16);
    expect(c.cx).toBeLessThan(x0);
    expect(c.vx).toBe(0);
  });

  it('follow tracks a moving target', () => {
    const c = mk();
    c.follow({ x: 3500, y: -1800 });
    for (let i = 0; i < 100; i++) c.update(16);
    expect(c.cx).toBeCloseTo(3500, 0);
    c.panBy(10, 0);
    expect(c.isFollowing).toBe(false);
  });

  it('resize recomputes the minimum zoom and keeps the view legal', () => {
    const c = mk();
    c.resize(400, 300);
    expect(c.viewW).toBe(400);
    expect(c.zoom).toBeGreaterThanOrEqual(c.minZoom);
    const v = c.visible();
    expect(v.x1 - v.x0).toBeCloseTo(400 / c.zoom);
  });
});
