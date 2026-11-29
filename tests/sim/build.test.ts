import { describe, expect, it } from 'vitest';
import { ROOM_DEFS } from '../../src/sim';
import { must, newSim } from './helpers';

const reason = (r: { ok: boolean; reason?: string }): string | undefined => (r.ok ? undefined : (r as { reason: string }).reason);

describe('building rules', () => {
  it('needs a street-level lobby before going up or down', () => {
    const sim = newSim();
    expect(reason(sim.check({ type: 'placeRoom', kind: 'office_s', floor: 1, x: 10 }))).toBe('needsLobby');
    expect(sim.check({ type: 'placeRoom', kind: 'cafe', floor: 0, x: 10 }).ok).toBe(true);
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 10, w: 20 });
    expect(sim.check({ type: 'placeRoom', kind: 'office_s', floor: 1, x: 10 }).ok).toBe(true);
  });

  it('forbids overhang above ground and wider basements, with precise text', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 10, w: 20 });
    const r = sim.check({ type: 'placeRoom', kind: 'office_s', floor: 1, x: 26 });
    expect(reason(r)).toBe('overhang');
    expect(r.ok ? '' : r.text).toMatch(/tile 30/);
    expect(reason(sim.check({ type: 'placeRoom', kind: 'office_s', floor: 2, x: 10 }))).toBe('overhang');
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 10 });
    expect(sim.check({ type: 'placeRoom', kind: 'office_s', floor: 2, x: 10 }).ok).toBe(true);
    must(sim, { type: 'cheat', cheat: 'charter' });
    expect(reason(sim.check({ type: 'placeRoom', kind: 'parking', floor: -1, x: 5 }))).toBe('widerThanAbove');
  });

  it('enforces zones, floor limits and occupancy', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 0, w: 120 });
    expect(reason(sim.check({ type: 'placeRoom', kind: 'concourse', floor: 3, x: 0, w: 4 }))).toBe('zoneConcourseFloor');
    expect(reason(sim.check({ type: 'placeRoom', kind: 'office_s', floor: -1, x: 0 }))).toBe('zoneAboveGroundOnly');
    expect(reason(sim.check({ type: 'placeRoom', kind: 'cafe', floor: 0, x: 0 }))).toBe('occupied');
    expect(reason(sim.check({ type: 'placeRoom', kind: 'office_s', floor: 1, x: 117 }))).toBe('outOfBounds');
    expect(reason(sim.check({ type: 'placeRoom', kind: 'office_s', floor: 1, x: 1.5 }))).toBe('invalidArgs');
    expect(reason(sim.check({ type: 'placeRoom', kind: 'office_l', floor: 1, x: 0 }))).toBe('locked');
    for (let i = 0; i < 4; i++) must(sim, { type: 'cheat', cheat: 'charter' });
    expect(reason(sim.check({ type: 'placeRoom', kind: 'penthouse', floor: 1, x: 0 }))).toBe('floorTooLow');
    expect(reason(sim.check({ type: 'placeRoom', kind: 'waste', floor: 1, x: 0 }))).toBe('zoneBasementOnly');
    expect(reason(sim.check({ type: 'placeRoom', kind: 'ramp', floor: -2, x: 0 }))).toBe('zoneB1Only');
    expect(reason(sim.check({ type: 'placeRoom', kind: 'stairs', floor: 60, x: 0 }))).toBe('floorTooHigh');
  });

  it('charges room + slab and refuses when broke', () => {
    const sim = newSim(1, 'tight');
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 0, w: 12 });
    const before = sim.state.cash;
    const r = must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 0 });
    expect(r.cost).toBe(ROOM_DEFS.office_s.cost + 6 * 120);
    expect(sim.state.cash).toBe(before - r.cost);
    must(sim, { type: 'cheat', cheat: 'money', amount: -sim.state.cash + 100 });
    expect(reason(sim.check({ type: 'placeRoom', kind: 'office_s', floor: 1, x: 6 }))).toBe('cash');
  });

  it('parking must connect to a ramp', () => {
    const sim = newSim();
    must(sim, { type: 'cheat', cheat: 'charter' });
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 0, w: 60 });
    must(sim, { type: 'placeRoom', kind: 'shop', floor: -1, x: 30 });
    expect(reason(sim.check({ type: 'placeRoom', kind: 'parking', floor: -1, x: 20 }))).toBe('parkingNotConnected');
    must(sim, { type: 'placeRoom', kind: 'ramp', floor: -1, x: 10 });
    expect(sim.check({ type: 'placeRoom', kind: 'parking', floor: -1, x: 18 }).ok).toBe(true);
    must(sim, { type: 'placeRoom', kind: 'parking', floor: -1, x: 18 });
    expect(sim.check({ type: 'placeRoom', kind: 'parking', floor: -2, x: 18 }).ok).toBe(true);
    expect(reason(sim.check({ type: 'placeRoom', kind: 'parking', floor: -2, x: 50 }))).toBe('widerThanAbove');
  });

  it('validates shafts: span, express rules, cars; shafts carve the lobby', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 0, w: 120 });
    expect(reason(sim.check({ type: 'placeShaft', kind: 'lift_local', x: 10, bottom: 0, top: 20 }))).toBe('shaftTooTall');
    expect(reason(sim.check({ type: 'placeShaft', kind: 'lift_local', x: 10, bottom: 0, top: 0 }))).toBe('shaftTooShort');
    expect(reason(sim.check({ type: 'placeShaft', kind: 'lift_local', x: 10, bottom: 0, top: 5, cars: 7 }))).toBe('tooManyCars');
    expect(reason(sim.check({ type: 'placeShaft', kind: 'lift_express', x: 10, bottom: 0, top: 5 }))).toBe('locked');
    for (let i = 0; i < 2; i++) must(sim, { type: 'cheat', cheat: 'charter' });
    expect(reason(sim.check({ type: 'placeShaft', kind: 'lift_express', x: 10, bottom: -1, top: 5 }))).toBe('expressBasement');
    const cashBefore = sim.state.cash;
    const lift = must(sim, { type: 'placeShaft', kind: 'lift_local', x: 50, bottom: 0, top: 9, cars: 2 });
    // 30k + 10 floors × 4k + 2 cars × 12k + new slab (9 floors × 2 tiles) − carved lobby refund (2 tiles)
    expect(lift.cost).toBe(30_000 + 40_000 + 24_000 + 18 * 120);
    expect(sim.state.cash).toBe(cashBefore - lift.cost + 2 * 400);
    const lobby = sim.state.rooms.filter((r) => r.kind === 'concourse');
    expect(lobby.map((r) => [r.x, r.w]).sort((a, b) => a[0]! - b[0]!)).toEqual([[0, 50], [52, 68]]);
    expect(sim.query.hit(0, 50).shaftId).toBe(lift.id);
  });

  it('resizes shafts and adds/removes cars with refunds', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 0, w: 40 });
    const lift = must(sim, { type: 'placeShaft', kind: 'lift_local', x: 50, bottom: 0, top: 3, cars: 1 });
    const ext = must(sim, { type: 'resizeShaft', shaftId: lift.id, bottom: 0, top: 6 });
    expect(ext.cost).toBe(3 * 4000 + 3 * 2 * 120);
    expect(sim.query.shaft(lift.id)!.served.length).toBe(7);
    const shrink = must(sim, { type: 'resizeShaft', shaftId: lift.id, bottom: 0, top: 4 });
    expect(shrink.cost).toBe(-Math.round(2 * 4000 * 0.4));
    must(sim, { type: 'addCar', shaftId: lift.id });
    expect(sim.query.shaft(lift.id)!.cars.length).toBe(2);
    must(sim, { type: 'removeCar', shaftId: lift.id });
    must(sim, { type: 'removeCar', shaftId: lift.id });
    expect(sim.query.shaft(lift.id)!.cars.length).toBe(0);
    expect(reason(sim.check({ type: 'removeCar', shaftId: lift.id }))).toBe('tooFewCars');
  });

  it('ghost checks a drag run cumulatively', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 0, w: 30 });
    const g = sim.query.ghost({ kind: 'office_s', floor: 1, xs: [0, 6, 12, 18, 24, 30, 3] });
    expect(g.map((r) => r.ok)).toEqual([true, true, true, true, true, false, false]);
    expect(g[5]!.reason).toBe('overhang');
    expect(g[6]!.reason).toBe('occupied');
    expect(g[4]!.runningCost).toBe(5 * (20_000 + 720));
    // a run on floor 2 may rest on pending floor-1 rooms? no: pending rooms only support within the same run
    const g2 = sim.query.ghost({ kind: 'concourse', floor: 0, xs: [30], w: 10 });
    expect(g2[0]!.ok).toBe(true);
    expect(g2[0]!.cost).toBe(4000 + 1200);
  });

  it('undo refunds a build in full; redo re-applies; demolish refunds 40% and undo restores', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 0, w: 30 });
    const cash0 = sim.state.cash;
    const r = must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 0 });
    expect(sim.undo().ok).toBe(true);
    expect(sim.state.cash).toBe(cash0);
    expect(sim.query.room(r.id)).toBeNull();
    expect(sim.redo().ok).toBe(true);
    expect(sim.state.rooms.filter((x) => x.kind === 'office_s').length).toBe(1);
    const off = sim.state.rooms.find((x) => x.kind === 'office_s')!;
    const cash1 = sim.state.cash;
    const d = must(sim, { type: 'demolishRoom', roomId: off.id });
    expect(d.cost).toBe(-Math.round(off.cost * 0.4));
    expect(sim.state.cash).toBe(cash1 + Math.round(off.cost * 0.4));
    expect(sim.undo().ok).toBe(true);
    expect(sim.query.room(off.id)).not.toBeNull();
    expect(sim.state.cash).toBe(cash1);
    // nothing left to redo after a fresh command
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 6 });
    expect(sim.redo().ok).toBe(false);
    let n = 0;
    while (sim.undo().ok) n++;
    expect(n).toBeGreaterThanOrEqual(3);
    expect(sim.undo()).toMatchObject({ ok: false, reason: 'nothingToUndo' });
  });

  it('cheats are debug-only', () => {
    const sim = newSim(1, 'standard', false);
    expect(reason(sim.check({ type: 'cheat', cheat: 'money', amount: 5 }))).toBe('debugOnly');
  });
});
