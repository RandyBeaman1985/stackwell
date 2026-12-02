// Pure control logic: wheel / trackpad classification, smooth key panning, pan limit, tower framing,
// guide hit-testing and drag auto-scroll strength.
import { describe, expect, it } from 'vitest';
import { Camera, intersectRect, isNotchLike, newWheelStream, towerFrame, wheelIntent, WHEEL_BURST_GAP_MS } from '../../src/render/camera';
import type { WheelLike } from '../../src/render/camera';
import { FLOOR_PX, TILE_PX, worldBounds } from '../../src/render/geom';
import { CLICK_SLOP, SCROLL_RISE_S, easeSpeed, edgePush, inGuide, sortForDemolish } from '../../src/render/input';

const ev = (deltaX: number, deltaY: number, extra: Partial<WheelLike> = {}): WheelLike => ({ deltaX, deltaY, deltaMode: 0, ...extra });

/** Run a stream of events at `gapMs` apart; returns the intents. */
function stream(events: WheelLike[], gapMs = 16, mode: 'auto' | 'pan' | 'zoom' = 'auto') {
  const st = newWheelStream();
  return events.map((e, i) => wheelIntent(e, st, 1000 + i * gapMs, mode));
}

describe('wheel: trackpad scroll pans, mouse wheel and pinch zoom', () => {
  it('recognises real mouse-wheel notches', () => {
    expect(isNotchLike(ev(0, 100))).toBe(true); // Chrome / Edge on Windows and Linux
    expect(isNotchLike(ev(0, -120))).toBe(true);
    expect(isNotchLike(ev(0, 3, { deltaMode: 1 }))).toBe(true); // Firefox: lines
    expect(isNotchLike(ev(0, 4.000244140625))).toBe(true); // Chrome / Safari on macOS
    expect(isNotchLike(ev(0, -12.0009765625))).toBe(true);
    expect(isNotchLike(ev(100, 0))).toBe(true); // shift+wheel moved onto the x axis
  });

  it('does not mistake trackpad deltas for notches', () => {
    expect(isNotchLike(ev(0, 3))).toBe(false);
    expect(isNotchLike(ev(0, 12.5))).toBe(false);
    expect(isNotchLike(ev(1, 40))).toBe(false); // two axes
    expect(isNotchLike(ev(0, 37))).toBe(false); // small whole number
    expect(isNotchLike(ev(0, 0))).toBe(false);
  });

  it('a two-finger trackpad scroll pans both axes, 1:1 and in the natural direction', () => {
    const [a, b] = stream([ev(2.5, 9.5), ev(-4, -12.25)]);
    expect(a).toEqual({ kind: 'pan', dx: -2.5, dy: -9.5 });
    expect(b).toEqual({ kind: 'pan', dx: 4, dy: 12.25 });
  });

  it('a trackpad gesture stays a pan through its momentum tail, even when a delta looks like a notch', () => {
    const out = stream([ev(0, 6.5), ev(0, 22), ev(0, 60), ev(0, 100), ev(0, 41), ev(0, 9)]);
    expect(out.every((o) => o.kind === 'pan')).toBe(true);
    expect(out[3]).toEqual({ kind: 'pan', dx: -0, dy: -100 });
  });

  it('a mouse wheel zooms at the cursor: down zooms out, up zooms in, one step per notch', () => {
    const [down, up] = stream([ev(0, 100), ev(0, -100)], 80) as { kind: string; factor: number }[];
    expect(down!.kind).toBe('zoom');
    expect(up!.kind).toBe('zoom');
    expect(down!.factor).toBeLessThan(1);
    expect(up!.factor).toBeGreaterThan(1);
    expect(down!.factor * up!.factor).toBeCloseTo(1, 6);
    expect(up!.factor).toBeLessThan(1.3); // a step, not a jump
    const lines = stream([ev(0, 3, { deltaMode: 1 })])[0]!;
    expect(lines.kind).toBe('zoom');
    const mac = stream([ev(0, -4.000244140625)])[0]!;
    expect(mac).toMatchObject({ kind: 'zoom' });
  });

  it('a mouse burst that turns out to be smooth (a free-spinning or hi-res wheel) falls back to panning', () => {
    const out = stream([ev(0, 100), ev(0, 13.3)], 30);
    expect(out[0]!.kind).toBe('zoom');
    expect(out[1]!.kind).toBe('pan');
  });

  it('after a pause the device is decided afresh', () => {
    const st = newWheelStream();
    expect(wheelIntent(ev(0, 5.5), st, 0).kind).toBe('pan');
    expect(wheelIntent(ev(0, 100), st, 10).kind).toBe('pan'); // same burst: still the trackpad
    expect(wheelIntent(ev(0, 100), st, 10 + WHEEL_BURST_GAP_MS + 50).kind).toBe('zoom'); // new burst: a mouse
  });

  it('pinch (ctrlKey) and Cmd/Ctrl + wheel always zoom; a pinch is continuous, a modifier notch is one step', () => {
    const pinch = stream([ev(0, -3.2, { ctrlKey: true }), ev(0, 2, { ctrlKey: true })]);
    expect(pinch[0]).toMatchObject({ kind: 'zoom' });
    if (pinch[0]!.kind === 'zoom') expect(pinch[0]!.factor).toBeGreaterThan(1);
    if (pinch[1]!.kind === 'zoom') expect(pinch[1]!.factor).toBeLessThan(1);
    const cmd = stream([ev(0, 100, { metaKey: true })])[0]!;
    expect(cmd.kind).toBe('zoom');
    expect((cmd as { factor: number }).factor).toBeGreaterThan(0.7);
    // a pinch even works in "always pan" mode
    expect(stream([ev(0, -3, { ctrlKey: true })], 16, 'pan')[0]!.kind).toBe('zoom');
  });

  it('Shift + mouse wheel pans sideways', () => {
    const [a] = stream([ev(0, 100, { shiftKey: true })]);
    expect(a).toMatchObject({ kind: 'pan', dy: 0 });
    if (a!.kind === 'pan') expect(a!.dx).toBeLessThan(0);
    const [b] = stream([ev(100, 0, { shiftKey: true })]); // the browser already moved it to deltaX
    expect(b).toMatchObject({ kind: 'pan', dy: 0 });
    if (b!.kind === 'pan') expect(b!.dx).toBeLessThan(0);
  });

  it('the Scroll wheel setting forces one behaviour', () => {
    const pan = stream([ev(0, 100)], 16, 'pan')[0]!;
    expect(pan.kind).toBe('pan');
    if (pan.kind === 'pan') expect(pan.dy).toBeLessThan(0);
    expect(stream([ev(0, 3, { deltaMode: 1 })], 16, 'pan')[0]!.kind).toBe('pan');
    const zoom = stream([ev(1.5, 8)], 16, 'zoom')[0]!;
    expect(zoom.kind).toBe('zoom');
  });
});

describe('camera: keys, pan limit, framing', () => {
  const mk = (): Camera => {
    const c = new Camera({ bounds: worldBounds(), viewW: 1000, viewH: 700 });
    c.setZoom(0.5);
    c.cx = 3000;
    c.cy = -2000;
    return c;
  };

  it('key panning eases in, holds a steady speed, and glides to a stop on release', () => {
    const c = mk();
    c.keyX = 1;
    const steps: number[] = [];
    for (let i = 0; i < 30; i++) { const x = c.cx; c.update(16); steps.push(c.cx - x); }
    expect(steps[0]!).toBeGreaterThan(0);
    expect(steps[0]!).toBeLessThan(steps[29]! * 0.4); // no jump to full speed on the first frame
    expect(steps[29]!).toBeCloseTo(steps[28]!, 0); // steady
    c.keyX = 0;
    const after: number[] = [];
    for (let i = 0; i < 40; i++) { const x = c.cx; c.update(16); after.push(c.cx - x); }
    expect(after[0]!).toBeGreaterThan(0); // glides
    expect(after[0]!).toBeLessThan(steps[29]!);
    expect(after[39]!).toBe(0); // and stops
    expect(c.keyPanning).toBe(false);
  });

  it('stopKeys ends the glide at once', () => {
    const c = mk();
    c.keyY = -1;
    for (let i = 0; i < 10; i++) c.update(16);
    c.stopKeys();
    const y = c.cy;
    c.update(16);
    expect(c.cy).toBe(y);
  });

  it('the pan limit keeps the view near the tower; zoom limits still come from the world bounds', () => {
    const c = mk();
    const minZoom = c.minZoom;
    c.limit = { x0: -Infinity, x1: Infinity, y0: -30 * FLOOR_PX, y1: Infinity };
    c.cy = -1e6;
    c.clamp();
    const top = c.cy - c.viewH / (2 * c.zoom);
    expect(top).toBeCloseTo(-30 * FLOOR_PX, 3);
    expect(c.minZoom).toBe(minZoom);
    expect(intersectRect({ x0: 0, x1: 10, y0: 0, y1: 10 }, { x0: 20, x1: 30, y0: 0, y1: 10 })).toEqual({ x0: 0, x1: 10, y0: 0, y1: 10 });
  });

  it('towerFrame fits everything built, with headroom, and frames the street when the lot is empty', () => {
    const empty = towerFrame([], [], 1000, 700, TILE_PX, FLOOR_PX, 120);
    expect(empty.cx).toBeCloseTo(60 * TILE_PX);
    const rooms = [{ x: 40, w: 30, floor: 0, h: 1 }, { x: 46, w: 6, floor: 29, h: 1 }];
    const f = towerFrame(rooms, [{ x: 58, w: 2, bottom: 0, top: 30 }], 1000, 700, TILE_PX, FLOOR_PX, 120);
    expect(f.cx).toBeCloseTo(55 * TILE_PX);
    const c = new Camera({ bounds: worldBounds(), viewW: 1000, viewH: 700, minZoom: 0.01 });
    c.centerOn(f.cx, f.cy, f.zoom, true);
    const v = c.visible();
    expect(v.y0).toBeLessThan(-31 * FLOOR_PX); // the roof is in view
    expect(v.y1).toBeGreaterThan(0); // and the street
    expect(f.zoom).toBeLessThanOrEqual(0.5);
  });
});

describe('input helpers', () => {
  it('a press inside the tutorial outline is found, one outside is not', () => {
    const g = { floor: 0, x: 47, w: 26, h: 1 };
    expect(inGuide(g, { floor: 0, x: 47 })).toBe(true);
    expect(inGuide(g, { floor: 0, x: 72 })).toBe(true);
    expect(inGuide(g, { floor: 0, x: 73 })).toBe(false);
    expect(inGuide(g, { floor: 1, x: 50 })).toBe(false);
    expect(inGuide({ floor: 0, x: 59, w: 2, h: 5 }, { floor: 4, x: 60 })).toBe(true);
  });

  it('drag auto-scroll pushes harder the closer to (and past) the edge', () => {
    expect(edgePush(500, 1000)).toBe(0);
    expect(edgePush(40, 1000)).toBeLessThan(0);
    expect(edgePush(0, 1000)).toBeLessThan(edgePush(40, 1000));
    expect(edgePush(-200, 1000)).toBe(-2);
    expect(edgePush(990, 1000)).toBeGreaterThan(0);
  });

  it('scroll speed eases in gently (no lurch at the edge) and stops quickly', () => {
    const run = (v: number, target: number, ms: number): number => { for (let t = 0; t < ms; t += 16) v = easeSpeed(v, target, 0.016); return v; };
    // first frame at the edge: a small fraction of full speed, not a jump to it
    const first = easeSpeed(0, 900, 0.016);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(900 * 0.06);
    // gentle run-up: about two thirds of full speed after one rise time, nearly all of it after three
    expect(run(0, 900, SCROLL_RISE_S * 1000)).toBeGreaterThan(900 * 0.55);
    expect(run(0, 900, SCROLL_RISE_S * 1000)).toBeLessThan(900 * 0.72);
    expect(run(0, 900, 3 * SCROLL_RISE_S * 1000)).toBeGreaterThan(900 * 0.93);
    // speed grows monotonically (no overshoot, no stutter)
    let v = 0;
    for (let i = 0; i < 60; i++) { const n = easeSpeed(v, -600, 0.016); expect(n).toBeLessThanOrEqual(v); expect(n).toBeGreaterThanOrEqual(-600); v = n; }
    // leaving the edge: stopped within a quarter second
    expect(run(900, 0, 250)).toBe(0);
    // turning round goes through zero quickly rather than gliding on the wrong way
    expect(run(900, -900, 150)).toBeLessThan(0);
  });

  it('click slop forgives a shaky click, more for fingers', () => {
    expect(CLICK_SLOP.mouse).toBeGreaterThanOrEqual(5);
    expect(CLICK_SLOP.touch).toBeGreaterThan(CLICK_SLOP.mouse);
  });
});

describe('demolish drag order', () => {
  it('runs the top floor first above ground, the deepest first below ground, the street last', () => {
    const items = [
      { id: 'lobby', lo: 0, hi: 0 },
      { id: 'f1', lo: 1, hi: 1 },
      { id: 'b1', lo: -1, hi: -1 },
      { id: 'f3', lo: 3, hi: 3 },
      { id: 'lift', lo: -2, hi: 4 },
      { id: 'b3', lo: -3, hi: -3 },
      { id: 'f2', lo: 2, hi: 2 },
      { id: 'f2b', lo: 2, hi: 2 },
    ];
    expect(sortForDemolish(items).map((i) => i.id)).toEqual(['lift', 'f3', 'f2', 'f2b', 'f1', 'b3', 'b1', 'lobby']);
  });
});
