import { describe, expect, it } from 'vitest';
import { LEGIBLE_ZOOM, safeFrame } from '../../src/render/camera';
import { FAMILY_COLOR, PLAN_FULL, PLAN_NONE, bandPx, floorShort, mixInt, planAmount, roomInUse } from '../../src/render/legend';
import { FAMILY_HEX } from '../../src/render/familyColors';
import { ROOM_DEFS } from '../../src/sim';
import { readFileSync } from 'node:fs';

describe('plan view level of detail', () => {
  it('is fully on far out, off close in, and never rises as you zoom in', () => {
    expect(planAmount(PLAN_FULL * 0.5)).toBe(1);
    expect(planAmount(PLAN_NONE)).toBe(0);
    expect(planAmount(1)).toBe(0);
    let last = 1;
    for (let z = 0.02; z < 1; z += 0.01) { const a = planAmount(z); expect(a).toBeLessThanOrEqual(last + 1e-9); last = a; }
  });
  it('shows the family strip only at middle zooms', () => {
    expect(bandPx(0.2)).toBeGreaterThan(2);
    expect(bandPx(0.6)).toBe(0);
  });
});

describe('room family colours', () => {
  it('cover every family in the room table, all distinct', () => {
    const fams = new Set(Object.values(ROOM_DEFS).map((d) => d.family));
    for (const f of fams) expect(FAMILY_COLOR[f]).toBeTypeOf('number');
    expect(new Set(Object.values(FAMILY_COLOR)).size).toBe(Object.keys(FAMILY_COLOR).length);
  });
  it('are the same values as the --fam-* tokens the DOM UI and the minimap use', () => {
    const css = readFileSync(new URL('../../src/ui/tokens.css', import.meta.url), 'utf8');
    for (const [fam, hex] of Object.entries(FAMILY_HEX)) {
      const m = css.match(new RegExp(`--fam-${fam}:\\s*(#[0-9a-fA-F]{6})`));
      expect(m?.[1]?.toLowerCase(), fam).toBe(hex);
    }
  });
  it('mixes colours', () => {
    expect(mixInt(0x000000, 0xffffff, 0.5)).toBe(0x808080);
    expect(mixInt(0x123456, 0xabcdef, 0)).toBe(0x123456);
  });
});

describe('in use', () => {
  const room = (kind: 'office_s' | 'hotel_room' | 'cafe' | 'concourse', tenant: unknown, members: unknown[] = [], closedUntil = 0) => ({ kind, tenant, members, closedUntil });
  it('rentable rooms by tenant, hotel rooms by guests, the rest always, nothing while closed', () => {
    expect(roomInUse(room('office_s', null), 10)).toBe(false);
    expect(roomInUse(room('office_s', { id: 1 }), 10)).toBe(true);
    expect(roomInUse(room('hotel_room', null, []), 10)).toBe(false);
    expect(roomInUse(room('hotel_room', null, [1]), 10)).toBe(true);
    expect(roomInUse(room('concourse', null), 10)).toBe(true);
    expect(roomInUse(room('cafe', null, [], 20), 10)).toBe(false);
  });
  it('names floors like the UI', () => {
    expect([floorShort(-2), floorShort(0), floorShort(12)]).toEqual(['B2', 'G', '12']);
  });
});

describe('safeFrame', () => {
  const rooms = (floors: number) => Array.from({ length: floors }, (_, f) => ({ x: 40, w: 30, floor: f, h: 1 }));
  const safe = { l: 300, t: 64, r: 0, b: 50 };
  const screen = (f: { cx: number; cy: number; zoom: number }, wx: number, wy: number) => ({ x: (wx - f.cx) * f.zoom + 640, y: (wy - f.cy) * f.zoom + 360 });

  it('centres a small tower in the open area, not the whole canvas', () => {
    const f = safeFrame(rooms(4), [], 1280, 720, safe, 64, 192, 120, 0.5, false);
    const c = screen(f, 55 * 64, 0);
    expect(c.x).toBeCloseTo(300 + 980 / 2, 0);
  });
  it('a tall tower opens at a readable zoom with the street at the bottom of the open area', () => {
    const f = safeFrame(rooms(50), [], 1280, 720, safe, 64, 192, 120, 0.5, false);
    expect(f.zoom).toBe(LEGIBLE_ZOOM);
    const g = screen(f, 55 * 64, 0);
    expect(g.y).toBeGreaterThan(64);
    expect(g.y).toBeLessThan(720 - 50);
    expect(g.y).toBeGreaterThan(720 - 50 - 80);
  });
  it('whole = everything, however far out', () => {
    const f = safeFrame(rooms(50), [], 1280, 720, safe, 64, 192, 120, 0.5, true);
    expect(f.zoom).toBeLessThan(LEGIBLE_ZOOM);
    const top = screen(f, 55 * 64, -50 * 192);
    expect(top.y).toBeGreaterThan(64);
  });
});

describe('mood overlay colours agree with the legend', () => {
  const dist = (a: number, b: number): number => Math.hypot(((a >> 16) & 255) - ((b >> 16) & 255), ((a >> 8) & 255) - ((b >> 8) & 255), (a & 255) - (b & 255));
  it('a Calm room is drawn from the calm end of the ramp, Uneasy from its middle, Fuming from its bad end', async () => {
    const { moodHeat, moodBand } = await import('../../src/sim/mood');
    const { heatColor } = await import('../../src/render/logic');
    const { HEAT_RAMP } = await import('../../src/app/contract');
    for (const cb of [false, true]) {
      const ramp = cb ? HEAT_RAMP.colorBlind : HEAT_RAMP.normal;
      const [calm, , mid, , bad] = ramp;
      for (let m = 0; m <= 100; m++) {
        const c = heatColor(moodHeat(m), cb);
        const near = [calm!, mid!, bad!].map((k) => dist(c, k));
        const want = moodBand(m) === 'calm' ? 0 : moodBand(m) === 'uneasy' ? 1 : 2;
        expect(near.indexOf(Math.min(...near)), `mood ${m}`).toBe(want);
      }
      // the QA case: "Calm (64)" was yellow-green
      expect(dist(heatColor(moodHeat(64), cb), calm!)).toBeLessThan(dist(heatColor(moodHeat(64), cb), mid!) / 2);
    }
    // better mood is never drawn worse
    for (let m = 1; m <= 100; m++) expect(moodHeat(m)).toBeLessThanOrEqual(moodHeat(m - 1));
  });
  it('the legend bar is the same ramp, in the same order', async () => {
    const { HEAT_RAMP } = await import('../../src/app/contract');
    const { heatColor } = await import('../../src/render/logic');
    expect(heatColor(0, false)).toBe(HEAT_RAMP.normal[0]);
    expect(heatColor(0.5, false)).toBe(HEAT_RAMP.normal[2]);
    expect(heatColor(1, true)).toBe(HEAT_RAMP.colorBlind[4]);
  });
});
