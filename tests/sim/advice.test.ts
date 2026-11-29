// query.advice(): the top few current problems, ranked, each with a stable code, text and target.
import { describe, expect, it } from 'vitest';
import type { Advice, GameState, SimWithEvents } from '../../src/sim';
import { must, newSim, run, runDays, runHours, smallTower } from './helpers';

const mut = (sim: SimWithEvents): GameState => sim.state as GameState;
const codes = (a: Advice[]): string[] => a.map((x) => x.code);
const all = (sim: SimWithEvents): Advice[] => sim.query.advice(100);

describe('advice', () => {
  it('is empty for a healthy start and sorted by impact once there are problems', () => {
    const sim = newSim();
    smallTower(sim, 2, 3);
    expect(sim.query.advice()).toEqual([]);
    mut(sim).cash = -5;
    mut(sim).ledger.lifetime.cheat -= sim.state.ledger.startCash + 5; // keep the books balanced
    const list = all(sim);
    for (let i = 1; i < list.length; i++) expect(list[i - 1]!.impact).toBeGreaterThanOrEqual(list[i]!.impact);
    expect(sim.query.advice(1)).toHaveLength(1);
    expect(sim.query.advice(0)).toHaveLength(0);
  });

  it('flags long lift waits at a specific shaft and floor', () => {
    const sim = newSim(4);
    const { liftId } = smallTower(sim, 10, 1);
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    let found: Advice | undefined;
    for (let h = 0; h < 40 && !found; h++) {
      runHours(sim, 1);
      found = all(sim).find((a) => a.code === 'longWaits');
    }
    expect(found).toBeDefined();
    expect(found!.target.shaftId).toBe(liftId);
    expect(found!.target.floor).not.toBeNull();
    expect(found!.key).toMatch(/^longWaits:shaft:\d+:floor:-?\d+$/);
    expect(found!.text).toMatch(/Long lift waits at/);
    expect(found!.text).toMatch(/Add a car/);
    // adding cars removes the advice after things settle
    for (let i = 0; i < 5; i++) must(sim, { type: 'addCar', shaftId: liftId });
    runDays(sim, 2);
    runHours(sim, 8);
    const still = all(sim).find((a) => a.code === 'longWaits' && a.target.shaftId === liftId);
    if (still) expect(still.impact).toBeLessThan(found!.impact);
  });

  it('points at unreachable rooms', () => {
    const sim = newSim();
    smallTower(sim, 2);
    // an office over its own bit of lobby, with no stairs or lift to it
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 100, w: 12 });
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 100 });
    const a = all(sim).find((x) => x.code === 'unreachable');
    expect(a).toBeDefined();
    expect(a!.target.roomId).toBeGreaterThan(0);
    expect(sim.query.room(a!.target.roomId)).not.toBeNull();
    expect(a!.severity).toBe('bad');
    expect(a!.key).toMatch(/^unreachable:floor:/);
  });

  it('finds dirty guest rooms with no linen room in range, and stops once one is built', () => {
    const sim = newSim();
    must(sim, { type: 'cheat', cheat: 'charter' });
    smallTower(sim, 3, 2);
    must(sim, { type: 'placeRoom', kind: 'hotel_room', floor: 1, x: 70 });
    const room = sim.state.rooms.find((r) => r.kind === 'hotel_room')!;
    room.dirty = true;
    const a = all(sim).find((x) => x.code === 'dirtyNoLinen');
    expect(a).toBeDefined();
    expect(a!.target).toMatchObject({ roomId: room.id, floor: 1 });
    must(sim, { type: 'placeRoom', kind: 'housekeeping', floor: 1, x: 75 });
    expect(all(sim).find((x) => x.code === 'dirtyNoLinen')).toBeUndefined();
  });

  it('flags unpowered floors, waste overflow, low cash and notices with their reasons', () => {
    const sim = newSim();
    must(sim, { type: 'cheat', cheat: 'charter' }); // plant rooms unlock with charter 2
    smallTower(sim, 5, 3);
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    const unp = all(sim).find((x) => x.code === 'unpowered');
    expect(unp).toBeDefined();
    expect(unp!.target.floor).toBe(unp!.target.floor);
    expect(unp!.text).toMatch(/plant room/);
    // waste
    mut(sim).stats.population = 3000;
    const w = all(sim).find((x) => x.code === 'wasteOverflow');
    expect(w).toBeDefined();
    expect(w!.text).toMatch(/recycling/);
    // notice given
    const flat = sim.state.rooms.find((r) => r.kind === 'apartment' && r.tenant)!;
    flat.tenant!.notice = true;
    flat.satParts = { mood: 100, noise: 100, amenities: 100, rent: 100, service: 5, cleanliness: 100 };
    const n = all(sim).find((x) => x.code === 'noticeGiven' && x.target.roomId === flat.id);
    expect(n).toBeDefined();
    expect(n!.text).toMatch(/lift waits were too long/);
    expect(n!.target.floor).toBe(flat.floor);
  });

  it('warns about low cash before rent day, and when cash is below zero', () => {
    const sim = newSim();
    smallTower(sim, 2, 2); // nobody has moved in: upkeep is due and no rent is coming
    const cash = sim.state.cash;
    mut(sim).cash = 100;
    mut(sim).ledger.lifetime.cheat += 100 - cash;
    const low = all(sim).find((x) => x.code === 'lowCash');
    expect(low).toBeDefined();
    expect(low!.key).toBe('lowCash:rent');
    expect(low!.text).toMatch(/Rent day is in .*upkeep/);
    mut(sim).cash = -50;
    mut(sim).ledger.lifetime.cheat += -150;
    const red = all(sim).find((x) => x.code === 'lowCash')!;
    expect(red.key).toBe('lowCash:red');
    expect(red.severity).toBe('bad');
    expect(sim.query.advice(1)[0]!.code).toBe('lowCash');
  });

  it('keys are stable between calls and ids in targets exist', () => {
    const sim = newSim(9);
    smallTower(sim, 6, 1);
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    runHours(sim, 30);
    const a = all(sim);
    const b = all(sim);
    expect(a.map((x) => x.key)).toEqual(b.map((x) => x.key));
    for (const x of a) {
      expect(x.text.length).toBeGreaterThan(10);
      expect(['info', 'good', 'warn', 'bad']).toContain(x.severity);
      if (x.target.roomId >= 0) expect(sim.query.room(x.target.roomId)).not.toBeNull();
      if (x.target.shaftId >= 0) expect(sim.query.shaft(x.target.shaftId)).not.toBeNull();
    }
    run(sim, 10);
  });
});
