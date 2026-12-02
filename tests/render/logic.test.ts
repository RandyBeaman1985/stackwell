import { describe, expect, it } from 'vitest';
import type { Person } from '../../src/sim';
import { LOT_W } from '../../src/sim';
import { cellBottom, feetY } from '../../src/render/geom';
import {
  bodyArc, clothesIndex, daylight, heatColor, hourOfDay, inView, nightAmount, personLod, placePerson, roomNightAmount, roomSpriteState,
  runXs, shaftSpan, skyColors, snapLeft, stretchSpan, twilight, visibleFloors,
} from '../../src/render/logic';
import type { Placed, RoomStateInput } from '../../src/render/logic';

describe('time of day', () => {
  it('is bright at noon and dark at midnight with smooth ends', () => {
    expect(daylight(12)).toBe(1);
    expect(daylight(0)).toBe(0);
    expect(nightAmount(23)).toBeCloseTo(1);
    const a = daylight(6.2), b = daylight(6.6);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(twilight(18.5)).toBeGreaterThan(0.9);
    expect(twilight(12)).toBeLessThan(0.01);
  });

  it('converts ticks to hours with alpha', () => {
    expect(hourOfDay(0)).toBe(0);
    expect(hourOfDay(240 * 6)).toBe(6);
    expect(hourOfDay(240 * 6, 0.5)).toBeCloseTo(6 + 0.5 / 240);
    expect(hourOfDay(5760 + 240)).toBe(1);
  });

  it('sky colours interpolate and wrap', () => {
    const noon = skyColors(13);
    const night = skyColors(1);
    expect(noon.top[2]).toBeGreaterThan(night.top[2]);
    const wrap = skyColors(24);
    expect(wrap.top[0]).toBe(skyColors(0).top[0]);
  });

  it('sun and moon take turns', () => {
    expect(bodyArc(12).sun).not.toBeNull();
    expect(bodyArc(12).moon).toBeNull();
    expect(bodyArc(2).sun).toBeNull();
    expect(bodyArc(2).moon).not.toBeNull();
    expect(bodyArc(12).sun!.y).toBeGreaterThan(0.95);
  });

  it('per-room night jitter stays in range and only blends mid transition', () => {
    for (let id = 0; id < 50; id++) {
      const n = roomNightAmount(id, 0.5);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(1);
    }
    expect(roomNightAmount(3, 0)).toBe(0);
    expect(roomNightAmount(3, 1)).toBe(1);
  });
});

describe('sprite state selection', () => {
  const base: RoomStateInput = { kind: 'office_s', tenant: null, members: [], dirty: false, closedUntil: 0 };
  const all = ['day', 'night', 'vacant', 'dirty', 'closed'];
  it('vacant when rentable has no tenant', () => {
    expect(roomSpriteState(base, 100, 12, all)).toBe('vacant');
    expect(roomSpriteState({ ...base, tenant: { name: 'x' } }, 100, 12, all)).toBe('day');
  });
  it('hotel rooms: dirty > vacant > day', () => {
    const h: RoomStateInput = { ...base, kind: 'hotel_room' };
    expect(roomSpriteState({ ...h, dirty: true }, 0, 12, all)).toBe('dirty');
    expect(roomSpriteState(h, 0, 12, all)).toBe('vacant');
    expect(roomSpriteState({ ...h, members: [1] }, 0, 12, all)).toBe('day');
  });
  it('shops close outside opening hours', () => {
    const c: RoomStateInput = { ...base, kind: 'cafe' };
    expect(roomSpriteState(c, 0, 9, all)).toBe('day');
    expect(roomSpriteState(c, 0, 19, all)).toBe('closed');
    expect(roomSpriteState(c, 0, 5, all)).toBe('closed');
    expect(roomSpriteState({ ...c, kind: 'diner' }, 0, 22.5, all, true)).toBe('closed');
    expect(roomSpriteState({ ...c, kind: 'diner' }, 0, 22.5, all, false)).toBe('day');
  });
  it('incident closure uses closed, else vacant, else day', () => {
    expect(roomSpriteState({ ...base, kind: 'cafe', closedUntil: 500 }, 100, 12, all)).toBe('closed');
    expect(roomSpriteState({ ...base, closedUntil: 500, tenant: {} }, 100, 12, ['day', 'night', 'vacant'])).toBe('vacant');
    expect(roomSpriteState({ ...base, kind: 'gym', closedUntil: 500 }, 100, 12, ['day', 'night'])).toBe('day');
    expect(roomSpriteState({ ...base, closedUntil: 50, tenant: {} }, 100, 12, all)).toBe('day');
  });
  it('infrastructure always shows day', () => {
    expect(roomSpriteState({ ...base, kind: 'stairs' }, 0, 3, ['day', 'night'])).toBe('day');
  });
});

describe('drag runs', () => {
  it('snaps a piece centred on the tile and keeps it in the lot', () => {
    expect(snapLeft(10, 6)).toBe(7);
    expect(snapLeft(0, 6)).toBe(0);
    expect(snapLeft(LOT_W - 1, 6)).toBe(LOT_W - 6);
  });
  it('runs extend toward the cursor in whole pieces', () => {
    expect(runXs(20, 20, 6)).toEqual([17]);
    expect(runXs(20, 22, 6)).toEqual([17]);
    expect(runXs(20, 23, 6)).toEqual([17, 23]);
    expect(runXs(20, 36, 6)).toEqual([17, 23, 29, 35]);
    expect(runXs(20, 16, 6)).toEqual([17, 11]);
    expect(runXs(20, 5, 6)).toEqual([17, 11, 5]);
  });
  it('stops at the lot edges', () => {
    const r = runXs(115, 300, 6);
    expect(r[r.length - 1]! + 6).toBeLessThanOrEqual(LOT_W);
    expect(runXs(3, -50, 6).every((x) => x >= 0)).toBe(true);
  });
  it('concourse stretch: click is 4 wide from the pressed tile, drag is exact', () => {
    // the click preview starts on the pressed tile, so a drag from that tile keeps the same left edge
    expect(stretchSpan(30, 30, false)).toEqual({ x: 30, w: 4 });
    expect(stretchSpan(0, 0, false)).toEqual({ x: 0, w: 4 });
    expect(stretchSpan(LOT_W - 1, LOT_W - 1, false)).toEqual({ x: LOT_W - 4, w: 4 }); // shifted in at the lot edge
    expect(stretchSpan(30, 40, true)).toEqual({ x: 30, w: 11 });
    expect(stretchSpan(40, 30, true)).toEqual({ x: 30, w: 11 });
    expect(stretchSpan(30, 30, true)).toEqual({ x: 30, w: 1 });
  });
  it('shaft span: click gives two floors, drag orders and clamps', () => {
    expect(shaftSpan(3, 3, -6, 60)).toEqual({ bottom: 3, top: 4 });
    expect(shaftSpan(8, 2, -6, 60)).toEqual({ bottom: 2, top: 8 });
    expect(shaftSpan(60, 60, -6, 60)).toEqual({ bottom: 59, top: 60 });
    expect(shaftSpan(-9, -2, -6, 60).bottom).toBe(-6);
  });
});

describe('lod and culling', () => {
  it('chooses a level by on-screen tile size', () => {
    expect(personLod(1)).toBe('full');
    expect(personLod(0.35)).toBe('full');
    expect(personLod(0.2)).toBe('mid');
    expect(personLod(0.15)).toBe('mid');
    expect(personLod(0.1)).toBe('dots');
  });
  it('inView honours the margin', () => {
    const v = { x0: 0, y0: 0, x1: 100, y1: 100 };
    expect(inView(50, 50, v)).toBe(true);
    expect(inView(150, 50, v)).toBe(false);
    expect(inView(150, 50, v, 60)).toBe(true);
  });
  it('visibleFloors clamps to the building range', () => {
    expect(visibleFloors(-192 * 10, -192 * 4, -6, 60)).toEqual({ lo: 4, hi: 10 });
    expect(visibleFloors(-192 * 100, 192 * 100, -6, 60)).toEqual({ lo: -6, hi: 60 });
  });
});

describe('person placement', () => {
  const look = {
    room: (id: number) => (id === 7 ? { id: 7, kind: 'escalator', x: 10, w: 4, floor: 2 } as never : id === 8 ? { id: 8, kind: 'stairs', x: 20, w: 2, floor: 2 } as never : null),
    car: (id: number) => (id === 3 ? { shaft: { x: 50, w: 2 } as never, car: { pos: 4.5 } as never } : null),
  };
  const out = (): Placed => ({ x: 0, y: 0, dir: 1, visible: true, moving: false, inCar: false });
  const person = (o: Partial<Person>): Person => ({ id: 1, seed: 0, floor: 3, x: 12.5, loc: 'walk', dir: -1, prog: 0, route: null, leg: 0, transit: -1, car: -1, mood: 50, ...o } as Person);

  it('offsite is hidden', () => {
    expect(placePerson(person({ loc: 'offsite' }), look, out()).visible).toBe(false);
  });
  it('walk stands on the floor facing dir and animates', () => {
    const p = placePerson(person({}), look, out());
    expect(p.x).toBe(12.5 * 64);
    expect(p.y).toBe(feetY(3));
    expect(p.dir).toBe(-1);
    expect(p.moving).toBe(true);
  });
  it('room/idle/queue stand still', () => {
    for (const loc of ['room', 'idle', 'queue'] as const) expect(placePerson(person({ loc }), look, out()).moving).toBe(false);
  });
  it('flight interpolates the floor along the leg', () => {
    const route = [{ k: 'esc', id: 7, from: 2, to: 3, x: 12 }] as never;
    const a = placePerson(person({ loc: 'flight', transit: 7, route, leg: 0, prog: 0 }), look, out());
    const b = placePerson(person({ loc: 'flight', transit: 7, route, leg: 0, prog: 0.5 }), look, out());
    expect(a.y).toBe(feetY(2));
    expect(b.y).toBe(feetY(2.5));
    expect(b.x).toBeGreaterThan(a.x);
    const down = [{ k: 'esc', id: 7, from: 3, to: 2, x: 12 }] as never;
    const d0 = placePerson(person({ loc: 'flight', transit: 7, route: down, prog: 0 }), look, out());
    const d1 = placePerson(person({ loc: 'flight', transit: 7, route: down, prog: 1 }), look, out());
    expect(d0.x).toBeGreaterThan(d1.x);
    expect(d0.dir).toBe(-1);
  });
  it('riders sit at the car position inside the shaft', () => {
    const p = placePerson(person({ loc: 'car', car: 3, transit: 5, seed: 4 }), look, out());
    expect(p.inCar).toBe(true);
    expect(Math.abs(p.x - 51 * 64)).toBeLessThan(30);
    expect(p.y).toBeLessThan(feetY(4.5) + 1);
    expect(p.y).toBeGreaterThan(feetY(4.5) - 20);
    void cellBottom;
  });
  it('clothes index is stable and in range', () => {
    for (let i = 0; i < 100; i++) {
      const c = clothesIndex(i, 12);
      expect(c).toBe(clothesIndex(i, 12));
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThan(12);
    }
  });
});

describe('heat ramp', () => {
  it('goes good to bad and has a colour-blind variant', () => {
    expect(heatColor(0, false)).toBe(0x2fb8a6);
    expect(heatColor(1, false)).toBe(0xd9366f);
    expect(heatColor(0, true)).toBe(0x3b8fd9);
    expect(heatColor(1, true)).toBe(0x5a2a82);
    expect(heatColor(0.5, false)).not.toBe(heatColor(0.25, false));
    expect(heatColor(-5, false)).toBe(heatColor(0, false));
  });
});
