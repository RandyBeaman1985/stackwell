import { describe, expect, it } from 'vitest';
import { must, newSim } from './helpers';

function stack(sim: ReturnType<typeof newSim>, floors: number, kind: 'stairs' | 'escalator'): void {
  const w = kind === 'stairs' ? 2 : 4;
  must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 0, w: 10 });
  must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 10 + w, w: 30 });
  for (let f = 0; f < floors; f++) {
    must(sim, { type: 'placeRoom', kind, floor: f, x: 10 });
    // floor above: offices either side of the landing
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: f + 1, x: 4 });
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: f + 1, x: 10 + w });
  }
}

describe('routing', () => {
  it('people climb at most 3 flights of stairs per trip', () => {
    const sim = newSim();
    must(sim, { type: 'cheat', cheat: 'money', amount: 1_000_000 });
    stack(sim, 5, 'stairs');
    const to3 = sim.query.routePreview({ floor: 0, x: 2 }, { floor: 3, x: 6 });
    expect(to3.ok).toBe(true);
    expect(to3.flightsStairs).toBe(3);
    expect(to3.legs.filter((l) => l.k === 'stairs').length).toBe(3);
    expect(sim.query.routePreview({ floor: 0, x: 2 }, { floor: 4, x: 6 }).ok).toBe(false);
    // floor 4 offices are unreachable from the street
    const f4 = sim.state.rooms.find((r) => r.floor === 4 && r.kind === 'office_s')!;
    const f3 = sim.state.rooms.find((r) => r.floor === 3 && r.kind === 'office_s')!;
    expect(sim.query.reachable(f4.id)).toBe(false);
    expect(sim.query.reachable(f3.id)).toBe(true);
    expect(sim.query.roomReport(f4.id)!.problems.some((p) => p.code === 'unreachable')).toBe(true);
  });

  it('escalators allow 5 flights', () => {
    const sim = newSim();
    must(sim, { type: 'cheat', cheat: 'charter' });
    must(sim, { type: 'cheat', cheat: 'money', amount: 1_000_000 });
    stack(sim, 6, 'escalator');
    expect(sim.query.routePreview({ floor: 0, x: 2 }, { floor: 5, x: 6 })).toMatchObject({ ok: true, flightsEscalator: 5 });
    expect(sim.query.routePreview({ floor: 0, x: 2 }, { floor: 6, x: 6 }).ok).toBe(false);
  });

  it('a floor split by a gap is two walk areas', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 0, w: 60 });
    must(sim, { type: 'placeShaft', kind: 'lift_local', x: 20, bottom: 0, top: 2, cars: 1 });
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 14 });
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 30 }); // gap 22..30
    const near = sim.state.rooms.find((r) => r.floor === 1 && r.x === 14)!;
    const far = sim.state.rooms.find((r) => r.floor === 1 && r.x === 30)!;
    expect(sim.query.reachable(near.id)).toBe(true);
    expect(sim.query.reachable(far.id)).toBe(false);
  });

  it('lift changes are only allowed at concourse floors; staff may use service lifts', () => {
    const sim = newSim();
    for (let i = 0; i < 2; i++) must(sim, { type: 'cheat', cheat: 'charter' });
    must(sim, { type: 'cheat', cheat: 'money', amount: 5_000_000 });
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 0, w: 60 });
    const a = must(sim, { type: 'placeShaft', kind: 'lift_local', x: 20, bottom: 0, top: 9, cars: 1 });
    for (let f = 6; f <= 9; f++) must(sim, { type: 'setLiftServed', shaftId: a.id, floor: f, served: false });
    for (let f = 1; f <= 9; f++) {
      must(sim, { type: 'placeRoom', kind: 'office_s', floor: f, x: 14 });
      must(sim, { type: 'placeRoom', kind: 'office_s', floor: f, x: 22 });
      if (f <= 4) must(sim, { type: 'placeRoom', kind: 'office_s', floor: f, x: 28 });
    }
    // second local from 5..9 next door: changing lifts at floor 5 (not a concourse) is not allowed
    must(sim, { type: 'placeShaft', kind: 'lift_local', x: 28, bottom: 5, top: 9, cars: 1 });
    expect(sim.query.routePreview({ floor: 0, x: 2 }, { floor: 8, x: 16 }).ok).toBe(false);
    // staff may transfer anywhere
    expect(sim.query.routePreview({ floor: 0, x: 2 }, { floor: 8, x: 16 }, true).ok).toBe(true);
    // service lift: staff only
    const sv = must(sim, { type: 'placeShaft', kind: 'lift_service', x: 40, bottom: 0, top: 3, cars: 1 });
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 42 });
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 2, x: 42 });
    const svRoom = sim.state.rooms.find((r) => r.floor === 2 && r.x === 42)!;
    expect(sim.query.reachable(svRoom.id)).toBe(false);
    const staff = sim.query.routePreview({ floor: 0, x: 2 }, { floor: 2, x: 45 }, true);
    expect(staff.ok).toBe(true);
    expect(staff.legs.some((l) => l.k === 'lift' && l.id === sv.id)).toBe(true);
  });

  it('express lifts stop only at concourse floors and allow sky-lobby transfers', () => {
    const sim = newSim();
    for (let i = 0; i < 2; i++) must(sim, { type: 'cheat', cheat: 'charter' });
    must(sim, { type: 'cheat', cheat: 'money', amount: 20_000_000 });
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 0, w: 60 });
    const ex = must(sim, { type: 'placeShaft', kind: 'lift_express', x: 0, bottom: 0, top: 12, cars: 1 });
    for (let f = 1; f <= 11; f++) for (const x of [3, 9, 15, 21]) must(sim, { type: 'placeRoom', kind: 'office_s', floor: f, x });
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 12, x: 3, w: 18 });
    must(sim, { type: 'placeShaft', kind: 'lift_local', x: 21, bottom: 12, top: 14, cars: 1 });
    for (const f of [13, 14]) for (const x of [3, 9, 15]) must(sim, { type: 'placeRoom', kind: 'office_s', floor: f, x });
    expect(sim.check({ type: 'setLiftServed', shaftId: ex.id, floor: 5, served: true })).toMatchObject({ ok: false, reason: 'notServable' });
    const r = sim.query.routePreview({ floor: 0, x: 30 }, { floor: 14, x: 6 });
    expect(r.ok).toBe(true);
    expect(r.liftLegs).toBe(2);
    expect(r.legs.find((l) => l.k === 'lift')).toMatchObject({ id: ex.id, from: 0, to: 12 });
    // floor 6 is not served by anything
    expect(sim.query.routePreview({ floor: 0, x: 30 }, { floor: 6, x: 6 }).ok).toBe(false);
  });
});
