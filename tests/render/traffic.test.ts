import { describe, expect, it } from 'vitest';
import { CAR_PERIOD, CAR_SLOTS, WALKER_SLOTS, carAt, slotEnabled, trafficDensity, walkerActivity, walkerAt } from '../../src/render/traffic';
import type { CarOut, WalkerOut } from '../../src/render/traffic';

const span = { x0: -1500, x1: 9000 };
const spots = [-600, 400, 8400];
const mk = (): CarOut => ({ x: 0, dir: 1, y: 0, variant: 0, parked: false, braking: false, moving: true });

describe('car schedule', () => {
  it('is deterministic and stays within the street', () => {
    const a = mk(), b = mk();
    for (let t = 0; t < 400; t += 1.7) {
      for (const lane of [0, 1] as const) for (let s = 0; s < CAR_SLOTS; s++) {
        const ra = carAt(a, lane, s, t, span, spots);
        const rb = carAt(b, lane, s, t, span, spots);
        expect(ra).toBe(rb);
        if (ra) {
          expect(a).toEqual(b);
          expect(a.x).toBeGreaterThanOrEqual(span.x0 - 450);
          expect(a.x).toBeLessThanOrEqual(span.x1 + 450);
          expect(a.y).toBeGreaterThanOrEqual(0);
          expect(a.y).toBeLessThanOrEqual(2);
          expect(a.dir).toBe(lane === 0 ? 1 : -1);
        }
      }
    }
  });

  it('keeps traffic moving the right way and has cars on the road most of the time', () => {
    let present = 0;
    const o = mk();
    for (let t = 0; t < CAR_PERIOD * 2; t += 2) for (let s = 0; s < CAR_SLOTS; s++) if (carAt(o, 0, s, t, span, spots)) present++;
    expect(present / ((CAR_PERIOD) * CAR_SLOTS)).toBeGreaterThan(0.2);
  });

  it('some near-lane cars park at the kerb, stand still, then drive off', () => {
    const o = mk();
    let parkedFrames = 0;
    let leftAgain = false;
    for (let s = 0; s < CAR_SLOTS; s++) {
      let wasParked = false;
      for (let t = 0; t < CAR_PERIOD * 4; t += 0.5) {
        if (!carAt(o, 1, s, t, span, spots, 1)) continue;
        if (o.parked) { parkedFrames++; wasParked = true; expect(spots).toContain(o.x); expect(o.y).toBe(2); expect(o.moving).toBe(false); }
        else if (wasParked && o.y < 2) leftAgain = true;
      }
    }
    expect(parkedFrames).toBeGreaterThan(20);
    expect(leftAgain).toBe(true);
  });

  it('far lane never parks and thins out with density', () => {
    const o = mk();
    for (let t = 0; t < 300; t += 1) for (let s = 0; s < CAR_SLOTS; s++) if (carAt(o, 0, s, t, span, spots, 1)) expect(o.parked).toBe(false);
    const on = (d: number): number => { let n = 0; for (let s = 0; s < CAR_SLOTS; s++) if (slotEnabled(s, 0, d)) n++; return n; };
    expect(on(0.3)).toBeLessThanOrEqual(on(1));
    expect(on(1)).toBe(CAR_SLOTS);
    expect(trafficDensity(8)).toBeGreaterThan(trafficDensity(3));
  });
});

describe('ambient pedestrians', () => {
  const w: WalkerOut = { x: 0, dir: 1, speed: 0, role: 0, pal: 0, fade: 1 };
  it('are deterministic, walk at a gentle pace and fade in and out', () => {
    let seen = 0;
    for (let t = 0; t < 300; t += 0.5) for (let s = 0; s < WALKER_SLOTS; s++) {
      if (walkerAt(w, s, t, span, 1)) {
        seen++;
        expect(w.speed).toBeGreaterThan(20);
        expect(w.speed).toBeLessThan(80);
        expect(w.fade).toBeGreaterThanOrEqual(0);
        expect(w.fade).toBeLessThanOrEqual(1);
        expect(w.role).toBeGreaterThanOrEqual(0);
        expect(w.role).toBeLessThan(4);
        const x1 = w.x;
        walkerAt(w, s, t, span, 1);
        expect(w.x).toBe(x1);
      }
    }
    expect(seen).toBeGreaterThan(100);
  });

  it('thin out in rain and at night', () => {
    const count = (act: number): number => { let n = 0; for (let s = 0; s < WALKER_SLOTS; s++) if (walkerAt(w, s, 33, span, act) || walkerAt(w, s, 61, span, act)) n++; return n; };
    expect(count(0)).toBe(0);
    expect(count(0.3)).toBeLessThanOrEqual(count(1));
    expect(walkerActivity(8, 0)).toBeGreaterThan(walkerActivity(8, 1));
    expect(walkerActivity(8, 0)).toBeGreaterThan(walkerActivity(3, 0));
  });
});
