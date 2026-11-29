import { describe, expect, it } from 'vitest';
import { ROOM_KINDS } from '../../src/sim';
import type { Command, LiftMode, Period, RentLevel, RoomKind, ShaftKind } from '../../src/sim';
import { must, newSim, run, smallTower } from './helpers';
import { checkInvariants } from './invariants';

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function randomCommand(sim: ReturnType<typeof newSim>, r: () => number): Command | 'undo' | 'redo' {
  const s = sim.state;
  const pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const roll = r();
  if (roll < 0.4) {
    const kind = pick(ROOM_KINDS) as RoomKind;
    const built = s.slab.map((row, i) => (row.includes(1) ? i - 6 : -99)).filter((f) => f > -99);
    const floor = r() < 0.7 && built.length ? pick(built) + (r() < 0.3 ? 1 : 0) : Math.floor(r() * 18) - 3;
    return { type: 'placeRoom', kind, floor, x: 10 + Math.floor(r() * 90), w: kind === 'concourse' ? 1 + Math.floor(r() * 20) : undefined };
  }
  if (roll < 0.5) {
    const kind = pick(['lift_local', 'lift_local', 'lift_express', 'lift_service'] as ShaftKind[]);
    const bottom = r() < 0.6 ? 0 : Math.floor(r() * 6) - 2;
    return { type: 'placeShaft', kind, x: 10 + Math.floor(r() * 95), bottom, top: bottom + 1 + Math.floor(r() * 10), cars: 1 + Math.floor(r() * 3) };
  }
  if (roll < 0.53 && s.rooms.length > 30) return { type: 'demolishRoom', roomId: pick(s.rooms).id };
  if (roll < 0.545 && s.shafts.length > 2) return { type: 'demolishShaft', shaftId: pick(s.shafts).id };
  if (roll < 0.62) return { type: 'placeRoom', kind: pick(['stairs', 'office_s', 'apartment', 'cafe', 'hotel_room', 'housekeeping', 'security'] as RoomKind[]), floor: Math.floor(r() * 8), x: 10 + Math.floor(r() * 90) };
  if (roll < 0.68 && s.shafts.length) {
    const sh = pick(s.shafts);
    return { type: 'resizeShaft', shaftId: sh.id, bottom: sh.bottom + Math.floor(r() * 5) - 2, top: sh.top + Math.floor(r() * 7) - 3 };
  }
  if (roll < 0.72 && s.shafts.length) return { type: r() < 0.5 ? 'addCar' : 'removeCar', shaftId: pick(s.shafts).id };
  if (roll < 0.76 && s.shafts.length) {
    const sh = pick(s.shafts);
    return { type: 'setLiftServed', shaftId: sh.id, floor: sh.bottom + Math.floor(r() * (sh.top - sh.bottom + 1)), served: r() < 0.5 };
  }
  if (roll < 0.8 && s.shafts.length) {
    return { type: 'setLiftMode', shaftId: pick(s.shafts).id, period: pick(['night', 'morning', 'midday', 'afternoon', 'evening'] as Period[]), mode: pick(['balanced', 'upPeak', 'downPeak', 'lunch', 'off'] as LiftMode[]) };
  }
  if (roll < 0.84 && s.rooms.length) return { type: 'setRent', roomIds: [pick(s.rooms).id], level: pick(['budget', 'fair', 'premium', 'luxe'] as RentLevel[]) };
  if (roll < 0.88) return 'undo';
  if (roll < 0.91) return 'redo';
  if (roll < 0.93) return { type: 'cheat', cheat: 'incident', incident: pick(['fire', 'outage', 'breakdown', 'pipe', 'inspector'] as const) };
  if (roll < 0.95) return { type: 'cheat', cheat: 'fillTenants' };
  return { type: 'cheat', cheat: 'money', amount: 300_000 };
}

describe('command fuzz', () => {
  for (const seed of [11, 23, 42, 77, 1001]) {
    it(`keeps invariants under random commands (seed ${seed})`, () => {
      const sim = newSim(seed);
      must(sim, { type: 'cheat', cheat: 'charter' });
      must(sim, { type: 'cheat', cheat: 'charter' });
      must(sim, { type: 'cheat', cheat: 'charter' });
      must(sim, { type: 'cheat', cheat: 'money', amount: 5_000_000 });
      smallTower(sim, 8, 2);
      must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 10, w: 20 });
      must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 96, w: 20 });
      must(sim, { type: 'cheat', cheat: 'fillTenants' });
      const r = lcg(seed);
      let applied = 0;
      for (let i = 0; i < 400; i++) {
        const c = randomCommand(sim, r);
        const res = c === 'undo' ? sim.undo() : c === 'redo' ? sim.redo() : sim.apply(c);
        if (res.ok) applied++;
        run(sim, 20 + Math.floor(r() * 300));
        if (i % 10 === 0) {
          const errs = checkInvariants(sim);
          expect(errs, `after command ${i}: ${JSON.stringify(c)}`).toEqual([]);
        }
      }
      expect(checkInvariants(sim)).toEqual([]);
      console.log(`fuzz seed ${seed}: ${applied} applied, ${sim.state.rooms.length} rooms, ${sim.state.shafts.length} shafts, ${sim.state.people.length} people, day ${sim.query.clock().label}`);
      expect(applied).toBeGreaterThan(60);
    });
  }
});
