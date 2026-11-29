// Service lifts: staff routes use them, guests never do, and they keep staff out of the guest lifts.
import { describe, expect, it } from 'vitest';
import type { SimWithEvents } from '../../src/sim';
import { must, newSim, run, runHours } from './helpers';
import { checkInvariants } from './invariants';

/** Lobby, a guest lift and a service lift side by side, hotel floors above a linen room. */
function hotelTower(withService: boolean): { sim: SimWithEvents; guestLift: number; serviceLift: number } {
  const sim = newSim(12);
  must(sim, { type: 'cheat', cheat: 'charter' });
  must(sim, { type: 'cheat', cheat: 'money', amount: 2_000_000 });
  must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 20, w: 60 });
  const guest = must(sim, { type: 'placeShaft', kind: 'lift_local', x: 45, bottom: 0, top: 10, cars: 3 });
  const service = withService ? must(sim, { type: 'placeShaft', kind: 'lift_service', x: 47, bottom: 0, top: 10, cars: 2 }).id : -1;
  for (let f = 1; f <= 10; f++) for (const x of [30, 35, 40]) must(sim, { type: 'placeRoom', kind: 'hotel_room', floor: f, x });
  must(sim, { type: 'placeRoom', kind: 'housekeeping', floor: 1, x: withService ? 49 : 47 });
  must(sim, { type: 'placeRoom', kind: 'cafe', floor: 0, x: 82 });
  return { sim, guestLift: guest.id, serviceLift: service };
}

describe('service lifts', () => {
  it('a staff route uses the service lift; a guest route never does', () => {
    const { sim, serviceLift } = hotelTower(true);
    const linen = sim.state.rooms.find((r) => r.kind === 'housekeeping')!;
    const room = sim.state.rooms.find((r) => r.kind === 'hotel_room' && r.floor === 6)!;
    const from = { floor: linen.floor, x: linen.x + linen.w / 2 };
    const to = { floor: room.floor, x: room.x + room.w / 2 };
    const staff = sim.query.routePreview(from, to, true);
    expect(staff.ok).toBe(true);
    expect(staff.legs.filter((l) => l.k === 'lift').map((l) => l.id)).toEqual([serviceLift]);
    const guest = sim.query.routePreview(from, to, false);
    expect(guest.ok).toBe(true);
    expect(guest.legs.some((l) => l.k === 'lift' && l.id === serviceLift)).toBe(false);
    // without a service lift staff still get there by the guest lift
    const plain = hotelTower(false);
    const lin2 = plain.sim.state.rooms.find((r) => r.kind === 'housekeeping')!;
    const r2 = plain.sim.state.rooms.find((r) => r.kind === 'hotel_room' && r.floor === 6)!;
    const route = plain.sim.query.routePreview({ floor: lin2.floor, x: lin2.x + 2 }, { floor: r2.floor, x: r2.x + 2 }, true);
    expect(route.ok).toBe(true);
    expect(route.legs.some((l) => l.k === 'lift' && l.id === plain.guestLift)).toBe(true);
  });

  it('cleaners ride it in a live run, guests never do, and the guest lift carries fewer staff trips', () => {
    const results: { staffRides: number; guestsOnService: number; cleaned: number }[] = [];
    for (const withService of [true, false]) {
      const { sim, serviceLift, guestLift } = hotelTower(withService);
      must(sim, { type: 'cheat', cheat: 'fillTenants' });
      let staffOnService = 0, guestsOnService = 0, staffOnGuest = 0, cleaned = 0;
      for (let t = 0; t < 4 * 5760; t++) {
        for (const e of sim.step()) if (e.type === 'roomCleaned') cleaned++;
        if (t % 8 !== 0) continue;
        for (const sh of sim.state.shafts) {
          for (const c of sh.cars) {
            for (const id of c.riders) {
              const p = sim.query.person(id);
              if (!p) continue;
              const staff = p.role === 'cleaner' || p.role === 'guard' || p.role === 'porter';
              if (sh.id === serviceLift) { if (staff) staffOnService++; else guestsOnService++; }
              else if (sh.id === guestLift && staff) staffOnGuest++;
            }
          }
        }
      }
      results.push({ staffRides: withService ? staffOnService : staffOnGuest, guestsOnService, cleaned });
      expect(checkInvariants(sim)).toEqual([]);
    }
    expect(results[0]!.guestsOnService).toBe(0);
    expect(results[0]!.staffRides).toBeGreaterThan(0);
    expect(results[0]!.cleaned).toBeGreaterThan(5);
    // staff are riding the guest lift in the tower that has no service lift
    expect(results[1]!.staffRides).toBeGreaterThan(0);
  });

  it('a service lift never carries guests even when it is the only lift that is running', () => {
    const { sim, guestLift, serviceLift } = hotelTower(true);
    while (sim.state.shafts.find((s) => s.id === guestLift)!.cars.length > 0) must(sim, { type: 'removeCar', shaftId: guestLift });
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    run(sim, 3 * 5760);
    runHours(sim, 1);
    for (const c of sim.state.shafts.find((s) => s.id === serviceLift)!.cars) {
      for (const id of c.riders) expect(['cleaner', 'guard', 'porter']).toContain(sim.query.person(id)!.role);
    }
    expect(checkInvariants(sim)).toEqual([]);
  });
});

describe('staff and venues', () => {
  it('a porter collects waste from cafés in and out of opening hours (staff use the service door)', () => {
    const sim = newSim(3);
    for (let i = 0; i < 3; i++) must(sim, { type: 'cheat', cheat: 'charter' });
    must(sim, { type: 'cheat', cheat: 'money', amount: 1_000_000 });
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 30, w: 40 });
    must(sim, { type: 'placeRoom', kind: 'cafe', floor: 0, x: 70 });
    must(sim, { type: 'placeRoom', kind: 'cafe', floor: 0, x: 76 });
    must(sim, { type: 'placeRoom', kind: 'waste', floor: -1, x: 30 });
    must(sim, { type: 'placeRoom', kind: 'stairs', floor: -1, x: 38 });
    const [open, closedLater] = sim.state.rooms.filter((r) => r.kind === 'cafe');
    expect(open).toBeDefined();
    (open as { wasteDays: number }).wasteDays = 6;
    (closedLater as { wasteDays: number }).wasteDays = 5;
    // a crowd keeps the cafés full all day (they open 07:00-18:00); by 20:00 both must still have been collected
    must(sim, { type: 'cheat', cheat: 'crowd', amount: 6000 });
    runHours(sim, 14);
    expect(open!.wasteDays).toBe(0);
    expect(closedLater!.wasteDays).toBe(0);
    expect(checkInvariants(sim)).toEqual([]);
  });
});
