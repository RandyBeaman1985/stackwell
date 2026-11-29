import { describe, expect, it } from 'vitest';
import { TICKS_PER_DAY, TICKS_PER_HOUR } from '../../src/sim';
import { must, newSim, run, runDays, smallTower } from './helpers';
import { checkInvariants } from './invariants';

describe('edge cases', () => {
  it('demolishing an occupied office sends everyone away cleanly', () => {
    const sim = newSim(4);
    smallTower(sim, 4, 2);
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    run(sim, 28 * TICKS_PER_HOUR); // Tue 10:00
    const office = sim.state.rooms.find((r) => r.kind === 'office_s' && r.occupants > 0)!;
    expect(office).toBeDefined();
    const members = office.members.slice();
    must(sim, { type: 'demolishRoom', roomId: office.id });
    expect(checkInvariants(sim)).toEqual([]);
    expect(sim.state.tenancyLog.some((t) => t.roomId === office.id && t.reason === 'demolished')).toBe(true);
    run(sim, 4 * TICKS_PER_HOUR);
    expect(checkInvariants(sim)).toEqual([]);
    for (const id of members) expect(sim.query.person(id)).toBeNull();
  });

  it('demolishing stairs mid-flight and a café full of customers keeps invariants', () => {
    const sim = newSim(5);
    smallTower(sim, 3, 1);
    must(sim, { type: 'placeRoom', kind: 'stairs', floor: 0, x: 28 });
    must(sim, { type: 'placeRoom', kind: 'stairs', floor: 1, x: 28 });
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    for (let i = 0; i < 40 * TICKS_PER_HOUR; i++) {
      sim.step();
      const onStairs = sim.state.people.find((p) => p.loc === 'flight');
      if (onStairs) {
        must(sim, { type: 'demolishRoom', roomId: onStairs.transit });
        expect(checkInvariants(sim)).toEqual([]);
        break;
      }
    }
    const cafe = sim.state.rooms.find((r) => r.kind === 'cafe')!;
    run(sim, 2 * TICKS_PER_HOUR);
    must(sim, { type: 'demolishRoom', roomId: cafe.id });
    expect(checkInvariants(sim)).toEqual([]);
    run(sim, TICKS_PER_DAY);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('shrinking a shaft with riders and queues re-homes them', () => {
    const sim = newSim(6);
    const { liftId } = smallTower(sim, 6, 1);
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    let done = false;
    for (let i = 0; i < 3 * TICKS_PER_DAY && !done; i++) {
      sim.step();
      const sh = sim.query.shaft(liftId)!;
      const car = sh.cars[0]!;
      if (car.riders.length > 2 && car.pos > 3) {
        must(sim, { type: 'resizeShaft', shaftId: liftId, bottom: 0, top: 2 });
        done = true;
      }
    }
    expect(done).toBe(true);
    expect(checkInvariants(sim)).toEqual([]);
    run(sim, TICKS_PER_DAY);
    expect(checkInvariants(sim)).toEqual([]);
    // floors 3..6 are now unreachable
    const high = sim.state.rooms.find((r) => r.floor === 5 && r.kind === 'office_s')!;
    expect(sim.query.reachable(high.id)).toBe(false);
  });

  it('unreachable rooms get no tenants and say why', () => {
    const sim = newSim(7);
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 20, w: 12 });
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 20 });
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 26 });
    runDays(sim, 3);
    expect(sim.state.rooms.filter((r) => r.tenant).length).toBe(0);
    const rep = sim.query.roomReport(sim.state.rooms.find((r) => r.kind === 'office_s')!.id)!;
    expect(rep.reachable).toBe(false);
    expect(rep.problems.map((p) => p.code)).toContain('unreachable');
    // a stairwell fixes it
    must(sim, { type: 'placeRoom', kind: 'stairs', floor: 0, x: 32 });
    runDays(sim, 2);
    expect(sim.state.rooms.filter((r) => r.tenant).length).toBeGreaterThan(0);
  });

  it('cutting off tenants makes them give notice and leave with a recorded reason', () => {
    const sim = newSim(8);
    const { liftId } = smallTower(sim, 4, 2);
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    runDays(sim, 1);
    must(sim, { type: 'demolishShaft', shaftId: liftId });
    runDays(sim, 8);
    const outs = sim.state.tenancyLog.filter((t) => t.event === 'out');
    expect(outs.length).toBeGreaterThan(0);
    expect(outs.some((t) => t.reason === 'unreachable' || t.reason === 'service')).toBe(true);
    expect(outs[0]!.text.length).toBeGreaterThan(10);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('bankruptcy after 7 days in the red on Standard, never on Relaxed', () => {
    for (const diff of ['standard', 'relaxed'] as const) {
      const sim = newSim(9, diff);
      smallTower(sim, 2, 1);
      must(sim, { type: 'cheat', cheat: 'money', amount: -sim.state.cash - 2_000_000 });
      let over = false;
      for (let d = 0; d < 9 && !over; d++) for (let i = 0; i < TICKS_PER_DAY; i++) if (sim.step().some((e) => e.type === 'gameOver')) over = true;
      if (diff === 'standard') {
        expect(over).toBe(true);
        expect(sim.state.gameOver).not.toBeNull();
        expect(sim.apply({ type: 'placeRoom', kind: 'cafe', floor: 0, x: 0 })).toMatchObject({ ok: false, reason: 'gameOver' });
        expect(sim.step()).toEqual([]);
      } else {
        expect(over).toBe(false);
        expect(sim.state.gameOver).toBeNull();
        expect(sim.check({ type: 'placeRoom', kind: 'cafe', floor: 0, x: 0 })).toMatchObject({ ok: false, reason: 'cash' });
      }
    }
  });

  it('visitors arrive, spend, and leave the state', () => {
    const sim = newSim(10);
    smallTower(sim, 2, 1);
    let spent = 0;
    run(sim, TICKS_PER_DAY, (e) => { if (e.type === 'personArrived') spent++; });
    const cafe = sim.state.rooms.find((r) => r.kind === 'cafe')!;
    expect(sim.state.stats.visitorDays[0]).toBeGreaterThan(10);
    expect(cafe.incomeDays[cafe.incomeDays.length - 1]).toBeGreaterThan(0);
    expect(spent).toBeGreaterThan(10);
    // at 06:00 nearly all visitors have gone home
    expect(sim.state.people.filter((p) => p.role === 'visitor' && p.loc !== 'offsite').length).toBeLessThan(5);
  });
});
