// Undo / redo of builds that change more than the thing built: lobby tiles carved by lift shafts,
// and the floor slab a build laid. Money must come back to the cent.
import { describe, expect, it } from 'vitest';
import { loadSim } from '../../src/sim';
import type { SimWithEvents } from '../../src/sim';
import { must, newSim, run } from './helpers';
import { checkInvariants } from './invariants';

const lobbyShape = (sim: SimWithEvents): string =>
  JSON.stringify(sim.state.rooms.filter((r) => r.kind === 'concourse').map((r) => [r.floor, r.x, r.w, r.cost]).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!));
const slabCount = (sim: SimWithEvents): number => sim.state.slab.reduce((n, row) => n + row.reduce((a, b) => a + b, 0), 0);
const ledgerSum = (sim: SimWithEvents): number => Object.values(sim.state.ledger.lifetime).reduce((a, b) => a + b, 0);

function lobby(sim: SimWithEvents): void {
  must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 30, w: 60 });
}

describe('undo restores what a build carved and laid', () => {
  it('undo of a lift shaft puts the carved lobby tiles back and returns every cent', () => {
    const sim = newSim();
    lobby(sim);
    const cash0 = sim.state.cash, shape0 = lobbyShape(sim), slab0 = slabCount(sim), rooms0 = sim.state.rooms.length;
    const r = must(sim, { type: 'placeShaft', kind: 'lift_local', x: 54, bottom: 0, top: 6, cars: 2 });
    expect(lobbyShape(sim)).not.toBe(shape0); // the doorway was carved out of the lobby
    expect(sim.state.rooms.filter((x) => x.kind === 'concourse').length).toBe(2);
    expect(sim.undo().ok).toBe(true);
    expect(sim.query.shaft(r.id)).toBeNull();
    expect(lobbyShape(sim)).toBe(shape0);
    expect(sim.state.rooms.length).toBe(rooms0);
    expect(sim.state.cash).toBe(cash0);
    expect(slabCount(sim)).toBe(slab0);
    expect(ledgerSum(sim) + sim.state.ledger.startCash).toBe(sim.state.cash);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('redo carves again and costs exactly what the first build did; a second undo restores again', () => {
    const sim = newSim();
    lobby(sim);
    const cash0 = sim.state.cash, shape0 = lobbyShape(sim);
    must(sim, { type: 'placeShaft', kind: 'lift_local', x: 54, bottom: 0, top: 6, cars: 2 });
    const cash1 = sim.state.cash, shape1 = lobbyShape(sim);
    expect(sim.undo().ok).toBe(true);
    expect(sim.redo().ok).toBe(true);
    expect(sim.state.cash).toBe(cash1);
    expect(lobbyShape(sim)).toBe(shape1);
    expect(sim.undo().ok).toBe(true);
    expect(sim.state.cash).toBe(cash0);
    expect(lobbyShape(sim)).toBe(shape0);
    expect(sim.redo().ok).toBe(true);
    expect(sim.state.cash).toBe(cash1);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('demolish then undo brings the shaft back; undoing the build then restores the lobby', () => {
    const sim = newSim();
    lobby(sim);
    const cash0 = sim.state.cash, shape0 = lobbyShape(sim);
    const r = must(sim, { type: 'placeShaft', kind: 'lift_local', x: 54, bottom: 0, top: 6, cars: 2 });
    const cash1 = sim.state.cash, shape1 = lobbyShape(sim);
    must(sim, { type: 'demolishShaft', shaftId: r.id });
    expect(sim.state.cash).toBeGreaterThan(cash1);
    expect(sim.undo().ok).toBe(true); // shaft restored
    expect(sim.query.shaft(r.id)).not.toBeNull();
    expect(sim.state.cash).toBe(cash1);
    expect(lobbyShape(sim)).toBe(shape1);
    expect(sim.undo().ok).toBe(true); // build undone: lobby whole again
    expect(sim.state.cash).toBe(cash0);
    expect(lobbyShape(sim)).toBe(shape0);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('a shaft at the edge of the lobby and one spanning two lobby rooms both restore', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 30, w: 20 });
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 50, w: 20 });
    const cash0 = sim.state.cash, shape0 = lobbyShape(sim);
    must(sim, { type: 'placeShaft', kind: 'lift_local', x: 49, bottom: 0, top: 3, cars: 1 }); // straddles the join
    must(sim, { type: 'placeShaft', kind: 'lift_local', x: 30, bottom: 0, top: 3, cars: 1 }); // eats the left edge
    expect(lobbyShape(sim)).not.toBe(shape0);
    expect(sim.undo().ok).toBe(true);
    expect(sim.undo().ok).toBe(true);
    expect(lobbyShape(sim)).toBe(shape0);
    expect(sim.state.cash).toBe(cash0);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('extending a shaft through a sky lobby carves it, and undoing the resize restores it', () => {
    const sim = newSim();
    must(sim, { type: 'cheat', cheat: 'money', amount: 3_000_000 });
    lobby(sim);
    const lift = must(sim, { type: 'placeShaft', kind: 'lift_local', x: 54, bottom: 0, top: 11, cars: 1 });
    for (let f = 1; f <= 11; f++) for (const x of [48, 56]) must(sim, { type: 'placeRoom', kind: 'office_s', floor: f, x });
    // a sky lobby on 12 whose middle sits over the shaft column
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 12, x: 52, w: 6 });
    const cash0 = sim.state.cash, shape0 = lobbyShape(sim), slab0 = slabCount(sim);
    must(sim, { type: 'resizeShaft', shaftId: lift.id, bottom: 0, top: 13 });
    expect(lobbyShape(sim)).not.toBe(shape0);
    expect(sim.undo().ok).toBe(true);
    expect(lobbyShape(sim)).toBe(shape0);
    expect(sim.state.cash).toBe(cash0);
    expect(slabCount(sim)).toBe(slab0);
    expect(sim.query.shaft(lift.id)!.top).toBe(11);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('undoing a room takes its floor slab back, so undo and redo are both exact', () => {
    const sim = newSim();
    lobby(sim);
    const cash0 = sim.state.cash, slab0 = slabCount(sim);
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 40 });
    const cash1 = sim.state.cash;
    expect(slabCount(sim)).toBeGreaterThan(slab0);
    expect(sim.undo().ok).toBe(true);
    expect(sim.state.cash).toBe(cash0);
    expect(slabCount(sim)).toBe(slab0);
    expect(sim.redo().ok).toBe(true);
    expect(sim.state.cash).toBe(cash1);
  });

  it('undoing an upper room takes back only its own floor, never the floor under it', () => {
    const sim = newSim();
    lobby(sim);
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 40 });
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 2, x: 40 });
    const cashBefore = sim.state.cash;
    expect(sim.undo().ok).toBe(true);
    expect(sim.state.cash).toBeGreaterThan(cashBefore);
    expect(sim.state.slab[2 + 6]!.slice(40, 46).every((v) => v === 0)).toBe(true);
    expect(sim.state.slab[1 + 6]!.slice(40, 46).every((v) => v === 1)).toBe(true);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('undo entries survive save and load', () => {
    const sim = newSim();
    lobby(sim);
    const cash0 = sim.state.cash, shape0 = lobbyShape(sim);
    must(sim, { type: 'placeShaft', kind: 'lift_local', x: 54, bottom: 0, top: 6, cars: 2 });
    run(sim, 200);
    const again = loadSim(sim.serialize());
    expect(again.undo().ok).toBe(true);
    expect(again.state.cash).toBe(cash0);
    expect(lobbyShape(again)).toBe(shape0);
    expect(checkInvariants(again)).toEqual([]);
  });

  it('people standing on floor an undo takes back step off it onto the nearest floor', () => {
    const sim = newSim();
    lobby(sim);
    must(sim, { type: 'cheat', cheat: 'money', amount: 500_000 });
    must(sim, { type: 'placeShaft', kind: 'lift_local', x: 54, bottom: 0, top: 3, cars: 1 });
    for (const x of [30, 36, 42]) must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x });
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    run(sim, 300);
    // undo whatever is on top; with people about, invariants must still hold afterwards
    let n = 0;
    while (sim.undo().ok && n < 10) { run(sim, 5); n++; expect(checkInvariants(sim)).toEqual([]); }
  });
});
