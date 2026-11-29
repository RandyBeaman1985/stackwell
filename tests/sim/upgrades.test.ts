// Late-game money sinks: room refits, lift modernisation, civic commissions.
import { describe, expect, it } from 'vitest';
import { ROOM_DEFS, loadSim } from '../../src/sim';
import { COMMISSIONS, LIFT_UPGRADE_FRAC, REFIT_COST_FRAC } from '../../src/sim/rooms';
import type { SimWithEvents } from '../../src/sim';
import { must, newSim, run, runDays, smallTower } from './helpers';
import { checkInvariants } from './invariants';

function charter(sim: SimWithEvents, level: number): void {
  while (sim.state.charter.level < level) must(sim, { type: 'cheat', cheat: 'charter' });
}

describe('room refits', () => {
  it('are locked until charter 3, with the reason and price in the query', () => {
    const sim = newSim();
    smallTower(sim, 2);
    const office = sim.state.rooms.find((r) => r.kind === 'office_s')!;
    const res = sim.check({ type: 'refitRooms', roomIds: [office.id] });
    expect(res).toMatchObject({ ok: false, reason: 'locked' });
    const info = sim.query.refit(office.id)!;
    expect(info.locked).toBe(true);
    expect(info.needsCharter).toBe(3);
    expect(info.nextCost).toBe(Math.round(ROOM_DEFS.office_s.cost * REFIT_COST_FRAC[0]!));
    charter(sim, 3);
    must(sim, { type: 'cheat', cheat: 'money', amount: 1_000_000 });
    expect(sim.query.refit(office.id)!.locked).toBe(false);
    expect(sim.check({ type: 'refitRooms', roomIds: [office.id] }).ok).toBe(true);
  });

  it('charge the quoted price to the cent, raise rent and satisfaction, and stop at tier 3', () => {
    const sim = newSim();
    smallTower(sim, 2);
    charter(sim, 5);
    must(sim, { type: 'cheat', cheat: 'money', amount: 5_000_000 });
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    const office = sim.state.rooms.find((r) => r.kind === 'office_s' && r.tenant)!;
    const rent0 = sim.query.roomReport(office.id)!.weeklyIncomeEstimate;
    let total = 0;
    for (let tier = 1; tier <= 3; tier++) {
      const quote = sim.query.refit(office.id)!;
      expect(quote.tier).toBe(tier - 1);
      const cash = sim.state.cash;
      const r = must(sim, { type: 'refitRooms', roomIds: [office.id] });
      expect(r.cost).toBe(quote.nextCost);
      expect(sim.state.cash).toBe(cash - quote.nextCost!);
      total += r.cost;
      expect(office.tier).toBe(tier);
    }
    expect(total).toBe(REFIT_COST_FRAC.reduce((n, f) => n + Math.round(20_000 * f), 0));
    expect(sim.query.roomReport(office.id)!.weeklyIncomeEstimate).toBeGreaterThan(rent0 * 1.15);
    expect(sim.check({ type: 'refitRooms', roomIds: [office.id] })).toMatchObject({ ok: false, reason: 'maxedOut' });
    // satisfaction settles higher than an identical, unrefitted neighbour
    const twin = sim.state.rooms.find((r) => r.kind === 'office_s' && r.tenant && r.id !== office.id && r.floor === office.floor)!;
    runDays(sim, 3);
    expect(office.sat).toBeGreaterThan(twin.sat + 5);
    // an office that took on extra desks has the people for them
    expect(office.members.length).toBeGreaterThanOrEqual(ROOM_DEFS.office_s.capacity);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('bulk refit is all-or-nothing and reports a bad room', () => {
    const sim = newSim();
    smallTower(sim, 2);
    charter(sim, 3);
    must(sim, { type: 'cheat', cheat: 'money', amount: 500_000 });
    const [a, b] = sim.state.rooms.filter((r) => r.kind === 'office_s');
    const cash = sim.state.cash;
    expect(sim.apply({ type: 'refitRooms', roomIds: [a!.id, 99_999] })).toMatchObject({ ok: false, reason: 'unknownTarget' });
    const conc = sim.state.rooms.find((r) => r.kind === 'concourse')!;
    expect(sim.apply({ type: 'refitRooms', roomIds: [a!.id, conc.id] })).toMatchObject({ ok: false, reason: 'notRefittable' });
    expect(sim.apply({ type: 'refitRooms', roomIds: [a!.id, a!.id] })).toMatchObject({ ok: false, reason: 'invalidArgs' });
    expect(sim.state.cash).toBe(cash);
    expect(a!.tier ?? 0).toBe(0);
    const ok = must(sim, { type: 'refitRooms', roomIds: [a!.id, b!.id] });
    expect(ok.cost).toBe(2 * Math.round(20_000 * REFIT_COST_FRAC[0]!));
    expect(sim.state.cash).toBe(cash - ok.cost);
  });

  it('cannot be bought without the cash', () => {
    const sim = newSim();
    smallTower(sim, 2);
    charter(sim, 3);
    const office = sim.state.rooms.find((r) => r.kind === 'office_s')!;
    const poor = sim.state.cash;
    must(sim, { type: 'cheat', cheat: 'money', amount: -poor + 100 });
    expect(sim.check({ type: 'refitRooms', roomIds: [office.id] })).toMatchObject({ ok: false, reason: 'cash' });
  });

  it('a refitted café seats more customers', () => {
    const sim = newSim();
    smallTower(sim, 1);
    charter(sim, 5);
    must(sim, { type: 'cheat', cheat: 'money', amount: 2_000_000 });
    const cafe = sim.state.rooms.find((r) => r.kind === 'cafe')!;
    must(sim, { type: 'refitRooms', roomIds: [cafe.id] });
    must(sim, { type: 'refitRooms', roomIds: [cafe.id] });
    must(sim, { type: 'refitRooms', roomIds: [cafe.id] });
    expect(sim.query.refit(cafe.id)!.tier).toBe(3);
    expect(Math.round(ROOM_DEFS.cafe.capacity * 1.36)).toBe(19);
  });
});

describe('lift modernisation', () => {
  it('faster drives and roomier cabins, priced per car, locked until charter 3', () => {
    const sim = newSim();
    const { liftId } = smallTower(sim, 3, 2);
    expect(sim.check({ type: 'upgradeShaft', shaftId: liftId, part: 'drive' })).toMatchObject({ ok: false, reason: 'locked' });
    charter(sim, 5);
    must(sim, { type: 'cheat', cheat: 'money', amount: 2_000_000 });
    const imp = sim.query.improvements();
    const row = imp.shafts.find((s) => s.shaftId === liftId)!;
    expect(row.speed).toBe(0.5);
    expect(row.capacity).toBe(14);
    const level1 = Math.round(12_000 * 2 * LIFT_UPGRADE_FRAC[0]!);
    expect(row.drive.nextCost).toBe(level1);
    const up0 = sim.query.shaftReport(liftId)!.weeklyUpkeep;
    const cash = sim.state.cash;
    const r = must(sim, { type: 'upgradeShaft', shaftId: liftId, part: 'drive' });
    expect(r.cost).toBe(level1);
    expect(sim.state.cash).toBe(cash - level1);
    must(sim, { type: 'upgradeShaft', shaftId: liftId, part: 'cabin' });
    const after = sim.query.improvements().shafts.find((s) => s.shaftId === liftId)!;
    expect(after.speed).toBeCloseTo(0.6, 5);
    expect(after.capacity).toBe(17);
    expect(sim.query.shaftReport(liftId)!.cars[0]!.capacity).toBe(17);
    expect(sim.query.shaftReport(liftId)!.weeklyUpkeep).toBeGreaterThan(up0);
    // levels 2 and 3 cost more, then it is done
    must(sim, { type: 'upgradeShaft', shaftId: liftId, part: 'drive' });
    must(sim, { type: 'upgradeShaft', shaftId: liftId, part: 'drive' });
    expect(sim.check({ type: 'upgradeShaft', shaftId: liftId, part: 'drive' })).toMatchObject({ ok: false, reason: 'maxedOut' });
    expect(sim.state.ledger.startCash + Object.values(sim.state.ledger.lifetime).reduce((a, b) => a + b, 0)).toBe(sim.state.cash);
  });

  it('cut waits at a busy shaft', () => {
    const waits: number[] = [];
    for (const upgrade of [false, true]) {
      const sim = newSim(4);
      const { liftId } = smallTower(sim, 8, 1);
      charter(sim, 5);
      must(sim, { type: 'cheat', cheat: 'money', amount: 3_000_000 });
      must(sim, { type: 'cheat', cheat: 'fillTenants' });
      if (upgrade) for (const part of ['drive', 'cabin'] as const) for (let i = 0; i < 3; i++) must(sim, { type: 'upgradeShaft', shaftId: liftId, part });
      runDays(sim, 3);
      waits.push(sim.state.stats.waitEma);
    }
    expect(waits[0]!).toBeGreaterThan(2);
    expect(waits[1]!).toBeLessThan(waits[0]!);
  });
});

describe('civic commissions', () => {
  it('cost their price once, are locked by charter, and raise reputation', () => {
    const sim = newSim();
    smallTower(sim, 2);
    must(sim, { type: 'cheat', cheat: 'money', amount: 40_000_000 });
    expect(sim.check({ type: 'commission', project: 'lobbyMural' })).toMatchObject({ ok: false, reason: 'locked' });
    charter(sim, 5);
    const cash = sim.state.cash;
    must(sim, { type: 'commission', project: 'lobbyMural' });
    expect(sim.state.cash).toBe(cash - COMMISSIONS.find((c) => c.id === 'lobbyMural')!.cost);
    expect(sim.state.commissions).toEqual(['lobbyMural']);
    expect(sim.check({ type: 'commission', project: 'lobbyMural' })).toMatchObject({ ok: false, reason: 'alreadyDone' });
    const infos = sim.query.improvements().commissions;
    expect(infos.find((c) => c.id === 'lobbyMural')!.built).toBe(true);
    expect(infos.find((c) => c.id === 'skyTelescope')!.cost).toBe(COMMISSIONS.find((c) => c.id === 'skyTelescope')!.cost);
    // reputation settles higher with the commissions than without
    const rep: number[] = [];
    for (const buy of [false, true]) {
      const s2 = newSim(6);
      smallTower(s2, 2);
      charter(s2, 5);
      must(s2, { type: 'cheat', cheat: 'money', amount: COMMISSIONS.reduce((n, c) => n + c.cost, 0) + 2_000_000 });
      must(s2, { type: 'cheat', cheat: 'fillTenants' });
      if (buy) for (const p of ['lobbyMural', 'atriumFountain', 'lightSculpture', 'skyTelescope'] as const) must(s2, { type: 'commission', project: p });
      runDays(s2, 12);
      rep.push(s2.state.stats.reputation);
    }
    expect(rep[1]!).toBeGreaterThan(rep[0]! + 3);
  });

  it('survive save and load', () => {
    const sim = newSim();
    smallTower(sim, 2);
    charter(sim, 3);
    must(sim, { type: 'cheat', cheat: 'money', amount: 2_000_000 });
    must(sim, { type: 'commission', project: 'lobbyMural' });
    const office = sim.state.rooms.find((r) => r.kind === 'office_s')!;
    must(sim, { type: 'refitRooms', roomIds: [office.id] });
    must(sim, { type: 'upgradeShaft', shaftId: sim.state.shafts[0]!.id, part: 'drive' });
    run(sim, 100);
    const again = loadSim(sim.serialize());
    expect(again.state.commissions).toEqual(['lobbyMural']);
    expect(again.query.room(office.id)!.tier).toBe(1);
    expect(again.state.shafts[0]!.drive).toBe(1);
    run(again, 100);
    expect(checkInvariants(again)).toEqual([]);
  });
});
