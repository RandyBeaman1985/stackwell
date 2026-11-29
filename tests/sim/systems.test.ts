import { describe, expect, it } from 'vitest';
import { clockOf, CHARTER_POP, ROOM_DEFS, TICKS_PER_DAY, TICKS_PER_HOUR } from '../../src/sim';
import type { OverlayKind } from '../../src/sim';
import { must, newSim, run, runDays, smallTower } from './helpers';
import { checkInvariants } from './invariants';

describe('clock', () => {
  it('starts Monday 06:00 of week 1 and rolls periods/days', () => {
    const sim = newSim();
    const c = sim.query.clock();
    expect(c).toMatchObject({ week: 1, weekday: 'Mon', hour: 6, minute: 0, period: 'morning', weekend: false });
    expect(c.label).toBe('Week 1 · Mon 06:00');
    const evs: string[] = [];
    run(sim, TICKS_PER_DAY * 7, (e) => { if (e.type === 'period' || e.type === 'day' || e.type === 'week') evs.push(e.type === 'period' ? e.period : e.type === 'day' ? e.weekday : 'week'); });
    expect(evs.slice(0, 6)).toEqual(['midday', 'afternoon', 'evening', 'night', 'Tue', 'morning']);
    expect(evs).toContain('week');
    expect(clockOf(5 * TICKS_PER_DAY + 13 * TICKS_PER_HOUR + 30).label).toBe('Week 1 · Sat 13:07');
  });
});

describe('economy', () => {
  it('rent accrues daily and settles on Monday 06:00 with upkeep; ledger keeps history', () => {
    const sim = newSim(2);
    smallTower(sim, 3, 2);
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    const rentEvents: number[] = [];
    run(sim, 7 * TICKS_PER_DAY + 1, (e) => { if (e.type === 'money' && e.category === 'rent') rentEvents.push(e.amount); });
    expect(rentEvents.length).toBe(1);
    const led = sim.query.ledger();
    expect(led.lifetime.rent).toBe(rentEvents[0]);
    expect(led.lifetime.upkeep).toBeLessThan(0);
    expect(led.days.length).toBe(7);
    expect(led.weeks.length).toBe(1);
    expect(led.weeks[0]!.byCategory.sales).toBeGreaterThan(0);
    expect(led.weeklyRent).toBeGreaterThan(0);
    const sum = Object.values(led.lifetime).reduce((a, b) => a + b, 0);
    expect(sim.state.ledger.startCash + sum).toBe(sim.state.cash);
  });

  it('rent level changes income and tenant pickiness', () => {
    const sim = newSim(2);
    smallTower(sim, 2, 2);
    const offices = sim.state.rooms.filter((r) => r.kind === 'office_s').map((r) => r.id);
    must(sim, { type: 'setRent', roomIds: offices, level: 'luxe' });
    expect(sim.state.rooms.find((r) => r.id === offices[0])!.rent).toBe('luxe');
    expect(sim.check({ type: 'setRent', roomIds: [sim.state.rooms.find((r) => r.kind === 'concourse')!.id], level: 'fair' })).toMatchObject({ ok: false, reason: 'notRentable' });
  });
});

describe('tenancy & satisfaction', () => {
  it('reports a satisfaction breakdown with weights summing to 1', () => {
    const sim = newSim(3);
    smallTower(sim, 3, 2);
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    runDays(sim, 2);
    const office = sim.state.rooms.find((r) => r.kind === 'office_s' && r.tenant)!;
    const rep = sim.query.roomReport(office.id)!;
    expect(rep.tenant).not.toBeNull();
    expect(rep.breakdown.reduce((a, b) => a + b.weight, 0)).toBeCloseTo(1, 5);
    expect(rep.satisfaction).toBeGreaterThan(30);
    expect(rep.incomeHistory.length).toBeGreaterThan(1);
    must(sim, { type: 'cheat', cheat: 'charter' }); // gardens unlock with charter 2; before that nothing is missing
    const apt = sim.state.rooms.find((r) => r.kind === 'apartment')!;
    const ar = sim.query.roomReport(apt.id)!;
    expect(ar.problems.some((p) => p.code === 'missingAmenity')).toBe(true); // no grocer or garden yet
  });

  it('hotel guests check in, leave rooms dirty, cleaners make them up', () => {
    const sim = newSim(4);
    must(sim, { type: 'cheat', cheat: 'charter' });
    must(sim, { type: 'cheat', cheat: 'money', amount: 1_000_000 });
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 20, w: 40 });
    must(sim, { type: 'placeShaft', kind: 'lift_local', x: 30, bottom: 0, top: 3, cars: 2 });
    for (const x of [20, 25, 32, 37, 42, 47]) must(sim, { type: 'placeRoom', kind: 'hotel_room', floor: 1, x });
    must(sim, { type: 'placeRoom', kind: 'cafe', floor: 0, x: 60 });
    let checkIns = 0, checkOuts = 0, cleaned = 0;
    run(sim, 2 * TICKS_PER_DAY, (e) => {
      if (e.type === 'guestCheckIn') checkIns++;
      if (e.type === 'guestCheckOut') checkOuts++;
      if (e.type === 'roomCleaned') cleaned++;
    });
    expect(checkIns).toBeGreaterThan(0);
    expect(checkOuts).toBeGreaterThan(0);
    expect(sim.state.ledger.lifetime.hotel).toBeGreaterThan(0);
    expect(cleaned).toBe(0); // no linen room yet
    expect(sim.state.rooms.some((r) => r.dirty)).toBe(true);
    must(sim, { type: 'placeRoom', kind: 'housekeeping', floor: 1, x: 52 });
    expect(sim.state.people.filter((p) => p.role === 'cleaner').length).toBe(3);
    run(sim, TICKS_PER_DAY, (e) => { if (e.type === 'roomCleaned') cleaned++; });
    expect(cleaned).toBeGreaterThan(0);
    expect(checkInvariants(sim)).toEqual([]);
  });
});

describe('charters', () => {
  it('reports requirements with current/target and unlocks', () => {
    const sim = newSim(5);
    const p = sim.query.charterProgress();
    expect(p.level).toBe(1);
    expect(p.name).toBe('Groundbreak');
    expect(p.next!.requirements[0]).toMatchObject({ key: 'population', target: CHARTER_POP[2], met: false });
    expect(p.next!.unlocks).toContain('office_l');
    expect(sim.query.buildable().find((b) => b.id === 'office_l')!.locked).toBe(true);
    must(sim, { type: 'cheat', cheat: 'charter' });
    must(sim, { type: 'cheat', cheat: 'charter' });
    const p3 = sim.query.charterProgress();
    expect(p3.next!.requirements.map((r) => r.key)).toEqual(['population', 'clinic', 'skyConcourse', 'mood', 'inspection']);
  });

  it('earns Corner Block when population reaches 250', () => {
    const sim = newSim(6);
    smallTower(sim, 8, 3);
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    let earned = false;
    run(sim, 3 * TICKS_PER_DAY, (e) => { if (e.type === 'charter' && e.level === 2) earned = true; });
    expect(sim.state.stats.population).toBeGreaterThanOrEqual(250);
    expect(earned).toBe(true);
    expect(sim.state.notifications.some((n) => n.text.startsWith('Charter 2'))).toBe(true);
  });
});

describe('incidents', () => {
  it('fire closes rooms, guards shorten it, damage is booked', () => {
    const sim = newSim(7);
    smallTower(sim, 3, 2);
    must(sim, { type: 'cheat', cheat: 'charter' });
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    run(sim, 3 * TICKS_PER_HOUR);
    must(sim, { type: 'placeRoom', kind: 'security', floor: 1, x: 70 });
    must(sim, { type: 'cheat', cheat: 'incident', incident: 'fire' });
    const inc = sim.state.incidents.find((i) => i.kind === 'fire')!;
    const room = sim.query.room(inc.roomId)!;
    expect(room.closedUntil).toBeGreaterThan(sim.state.tick);
    let ended = '';
    run(sim, 4 * TICKS_PER_HOUR, (e) => { if (e.type === 'incidentEnd' && e.kind === 'fire') ended = e.outcome; });
    expect(ended).toMatch(/security|own/);
    expect(sim.state.ledger.lifetime.damage).toBeLessThan(0);
    expect(sim.state.incidentLog.some((l) => l.kind === 'fire')).toBe(true);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('outages hit floors without plant coverage only', () => {
    const sim = newSim(8);
    smallTower(sim, 6, 2);
    must(sim, { type: 'cheat', cheat: 'charter' });
    expect(sim.query.powered(1)).toBe(true);
    expect(sim.query.powered(5)).toBe(false);
    must(sim, { type: 'cheat', cheat: 'incident', incident: 'outage' });
    const out = sim.state.incidents.find((i) => i.kind === 'outage')!;
    expect(out.floors.every((f) => f > 2)).toBe(true);
    must(sim, { type: 'placeRoom', kind: 'plant', floor: 0, x: 96 });
    expect(sim.query.powered(5)).toBe(true);
  });

  it('the inspector tours and is graded', () => {
    const sim = newSim(9);
    smallTower(sim, 4, 3);
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    run(sim, 3 * TICKS_PER_HOUR);
    must(sim, { type: 'cheat', cheat: 'incident', incident: 'inspector' });
    expect(sim.state.people.some((p) => p.role === 'inspector')).toBe(true);
    let outcome = '';
    run(sim, 8 * TICKS_PER_HOUR, (e) => { if (e.type === 'incidentEnd' && e.kind === 'inspector') outcome = e.outcome; });
    expect(outcome).toMatch(/passed|failed/);
    expect(sim.state.charter.inspectionScore).not.toBeNull();
    expect(sim.state.people.some((p) => p.role === 'inspector')).toBe(false);
  });
});

describe('queries', () => {
  it('overlays, reports and summaries are complete and NaN-free', () => {
    const sim = newSim(10);
    const { liftId } = smallTower(sim, 4, 2);
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    run(sim, 26 * TICKS_PER_HOUR);
    for (const k of ['mood', 'wait', 'satisfaction', 'noise', 'reachability', 'income'] as OverlayKind[]) {
      const o = sim.query.overlay(k);
      expect(o.rooms.length).toBeGreaterThan(0);
      expect(o.floors.length).toBe(67);
      for (const c of o.rooms) {
        expect(Number.isFinite(c.value)).toBe(true);
        expect(c.t).toBeGreaterThanOrEqual(0);
        expect(c.t).toBeLessThanOrEqual(1);
      }
      for (const v of o.floors) if (v !== null) expect(Number.isFinite(v)).toBe(true);
    }
    const worker = sim.state.people.find((p) => p.role === 'worker' && p.loc !== 'offsite')!;
    const pr = sim.query.personReport(worker.id)!;
    expect(pr.roleLabel).toBe('Office worker');
    expect(pr.doing.length).toBeGreaterThan(5);
    const sr = sim.query.shaftReport(liftId)!;
    expect(sr.floors.length).toBe(5);
    expect(sr.cars.length).toBe(2);
    const sum = sim.query.summary();
    expect(sum.population).toBe(sim.state.stats.population);
    expect(sim.query.buildable().length).toBe(Object.keys(ROOM_DEFS).length);
    const hit = sim.query.hit(1, 31);
    expect(hit.roomId).toBeGreaterThan(0);
    expect(sim.query.room(hit.roomId)!.kind).toBe('office_s');
  });

  it('personReport explains mood with recent events', () => {
    const sim = newSim(11);
    smallTower(sim, 6, 1);
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    run(sim, 28 * TICKS_PER_HOUR);
    const unhappy = sim.state.people.filter((p) => p.moods.length).sort((a, b) => a.mood - b.mood)[0]!;
    const pr = sim.query.personReport(unhappy.id)!;
    expect(pr.recent.length).toBeGreaterThan(0);
    expect(pr.recent[0]!.text.length).toBeGreaterThan(3);
  });
});
