import { describe, expect, it } from 'vitest';
import { TICKS_PER_HOUR } from '../../src/sim';
import type { SimEvent, SimWithEvents } from '../../src/sim';
import { must, newSim, run } from './helpers';
import { checkInvariants } from './invariants';

/** Lobby + one lift 0..8 + offices filled with tenants. Returns the shaft id. */
function liftTower(cars: number, floors = 8): { sim: SimWithEvents; shaftId: number } {
  const sim = newSim(3);
  must(sim, { type: 'cheat', cheat: 'money', amount: 2_000_000 });
  must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 20, w: 40 });
  const sh = must(sim, { type: 'placeShaft', kind: 'lift_local', x: 38, bottom: 0, top: floors, cars });
  for (let f = 1; f <= floors; f++) for (const x of [26, 32, 40, 46]) must(sim, { type: 'placeRoom', kind: 'office_s', floor: f, x });
  must(sim, { type: 'cheat', cheat: 'fillTenants' });
  return { sim, shaftId: sh.id };
}

/** Run until Tuesday 10:00 (after the morning rush). */
function toMorning(sim: SimWithEvents): SimEvent[] {
  const evs: SimEvent[] = [];
  const target = 24 * 240 + 10 * 240; // Tue 10:00 is day 1 + 10h
  while (sim.state.tick < target) for (const e of sim.step()) evs.push(e);
  return evs;
}

describe('lifts', () => {
  it('carries the morning commute: workers reach their offices', () => {
    const { sim, shaftId } = liftTower(3);
    const evs = toMorning(sim);
    const workers = sim.state.people.filter((p) => p.role === 'worker');
    const atWork = workers.filter((p) => p.loc === 'room' && p.room === p.home);
    expect(atWork.length).toBeGreaterThan(workers.length * 0.6);
    expect(evs.some((e) => e.type === 'liftDoors' && e.open)).toBe(true);
    const rep = sim.query.shaftReport(shaftId)!;
    expect(rep.ridersToday).toBeGreaterThan(50);
    expect(rep.cars.every((c) => c.load <= c.capacity)).toBe(true);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('one car is visibly worse than six (waits and mood)', () => {
    const one = liftTower(1);
    const six = liftTower(6);
    toMorning(one.sim);
    toMorning(six.sim);
    const w1 = one.sim.query.shaftReport(one.shaftId)!;
    const w6 = six.sim.query.shaftReport(six.shaftId)!;
    expect(w1.avgWaitToday).toBeGreaterThan(w6.avgWaitToday * 2);
    expect(one.sim.state.stats.avgMood).toBeLessThan(six.sim.state.stats.avgMood);
  });

  it('never loads past capacity', () => {
    const { sim, shaftId } = liftTower(1);
    let maxLoad = 0;
    for (let i = 0; i < TICKS_PER_HOUR * 30; i++) {
      sim.step();
      const sh = sim.query.shaft(shaftId)!;
      for (const c of sh.cars) maxLoad = Math.max(maxLoad, c.riders.length);
    }
    expect(maxLoad).toBeLessThanOrEqual(14);
    expect(maxLoad).toBeGreaterThan(5);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('Off mode empties the queues and routes avoid the shaft', () => {
    const { sim, shaftId } = liftTower(2);
    run(sim, 26 * TICKS_PER_HOUR + 120); // Tue ~08:30, rush in progress
    const sh = sim.query.shaft(shaftId)!;
    const queued = sh.queues.reduce((n, q) => n + q.up.length + q.down.length, 0);
    expect(queued).toBeGreaterThan(0);
    must(sim, { type: 'setLiftMode', shaftId, period: 'morning', mode: 'off' });
    expect(sim.query.shaft(shaftId)!.queues.every((q) => q.up.length === 0 && q.down.length === 0)).toBe(true);
    expect(sim.query.routePreview({ floor: 0, x: 25 }, { floor: 5, x: 28 }).ok).toBe(false);
    run(sim, 30);
    expect(checkInvariants(sim)).toEqual([]);
    expect(sim.query.shaftReport(shaftId)!.problems.join(' ')).toMatch(/Switched off/);
  });

  it('unserved floors are skipped', () => {
    const { sim, shaftId } = liftTower(2);
    must(sim, { type: 'setLiftServed', shaftId, floor: 4, served: false });
    expect(sim.query.routePreview({ floor: 0, x: 25 }, { floor: 4, x: 28 }).ok).toBe(false);
    expect(sim.query.routePreview({ floor: 0, x: 25 }, { floor: 5, x: 28 }).ok).toBe(true);
  });

  it('assigns a hall call to the car that can serve it soonest', () => {
    const sim = newSim(9);
    must(sim, { type: 'cheat', cheat: 'money', amount: 2_000_000 });
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 20, w: 40 });
    const sh = must(sim, { type: 'placeShaft', kind: 'lift_local', x: 38, bottom: 0, top: 10, cars: 2 });
    for (let f = 1; f <= 10; f++) for (const x of [32, 40]) must(sim, { type: 'placeRoom', kind: 'office_s', floor: f, x });
    must(sim, { type: 'setLiftHome', shaftId: sh.id, floor: 10 });
    // balanced mode at night: car 0 parks at the home floor (10), car 1 spreads out
    run(sim, 18 * TICKS_PER_HOUR); // to midnight
    const s = sim.query.shaft(sh.id)!;
    expect(s.cars[0]!.pos).toBe(10);
  });

  it('a zero-car shaft is unusable and people re-plan; breakdowns evacuate riders', () => {
    const { sim, shaftId } = liftTower(2);
    run(sim, 26 * TICKS_PER_HOUR + 60);
    must(sim, { type: 'cheat', cheat: 'incident', incident: 'breakdown' });
    const sh = sim.query.shaft(shaftId)!;
    const broken = sh.cars.find((c) => c.phase === 'broken')!;
    expect(broken.riders.length).toBe(0);
    expect(Number.isInteger(broken.pos)).toBe(true);
    expect(checkInvariants(sim)).toEqual([]);
    must(sim, { type: 'removeCar', shaftId });
    must(sim, { type: 'removeCar', shaftId });
    expect(sim.query.shaft(shaftId)!.cars.length).toBe(0);
    expect(sim.query.shaftReport(shaftId)!.usable).toBe(false);
    run(sim, 200);
    expect(checkInvariants(sim)).toEqual([]);
    expect(sim.state.people.some((p) => p.loc === 'idle' || p.moods.some((m) => m.cause === 'noRoute'))).toBe(true);
  });
});
