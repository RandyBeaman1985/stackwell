// QA-03 and the bare-floor rule: taking something away never leaves anything floating. A demolished room's floor
// stays as bare floor (an empty storey shell) wherever it still holds something up, and goes with it everywhere else;
// bare floor clears itself the moment nothing rests on it. Covers rooms, the lobby, shafts, shrinks, undo, redo, saves.
import { describe, expect, it } from 'vitest';
import { LOT_W, MAX_FLOOR, MIN_FLOOR, ROOM_DEFS, loadSim } from '../../src/sim';
import type { GameState, SimWithEvents } from '../../src/sim';
import { must, newSim, run, smallTower } from './helpers';
import { checkInvariants } from './invariants';

const SLAB_COST = 120;
const roomAt = (sim: SimWithEvents, kind: string, floor: number, x: number): number => {
  const r = sim.state.rooms.find((q) => q.kind === kind && q.floor === floor && q.x <= x && q.x + q.w > x);
  if (!r) throw new Error(`no ${kind} at ${floor}/${x}`);
  return r.id;
};
const slab = (sim: SimWithEvents, f: number, x0: number, x1 = x0 + 1): number[] => sim.state.slab[f + 6]!.slice(x0, x1);
const all = (v: number[], want: number): boolean => v.every((b) => b === want);
const slabJson = (sim: SimWithEvents): string => JSON.stringify(sim.state.slab);

/** Nothing floats: above ground every tile of every room or shaft has floor under it, below ground floor over it. */
function floating(sim: SimWithEvents): string[] {
  const s = sim.state as GameState;
  const has = (f: number, x: number): boolean => f >= MIN_FLOOR && f <= MAX_FLOOR && s.slab[f + 6]![x] === 1;
  const out: string[] = [];
  const check = (what: string, lo: number, hi: number, x0: number, w: number): void => {
    for (let f = lo; f <= hi; f++) for (let x = x0; x < x0 + w; x++) {
      if (!has(f, x)) out.push(`${what} has no slab at ${f}/${x}`);
      if (f >= 1 && !has(f - 1, x)) out.push(`${what} stands on air at ${f}/${x}`);
      if (f <= -1 && !has(f + 1, x)) out.push(`${what} hangs from air at ${f}/${x}`);
    }
  };
  for (const r of s.rooms) check(`${r.kind} ${r.id}`, r.floor, r.floor + r.h - 1, r.x, r.w);
  for (const sh of s.shafts) check(`${sh.kind} ${sh.id}`, sh.bottom, sh.top, sh.x, sh.w);
  // and bare floor itself is held up the same way
  for (let f = MIN_FLOOR; f <= MAX_FLOOR; f++) for (let x = 0; x < LOT_W; x++) {
    if (!has(f, x)) continue;
    if (f >= 1 && !has(f - 1, x)) out.push(`slab floats at ${f}/${x}`);
    if (f <= -1 && !has(f + 1, x)) out.push(`slab hangs from air at ${f}/${x}`);
  }
  return out;
}

/** The QA tower: lobby split by a local lift, offices on floors 1 and 2 left of the lift, a café right of it. */
function qaTower(sim: SimWithEvents): { lift: number } {
  must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 40 });
  const lift = must(sim, { type: 'placeShaft', kind: 'lift_local', x: 58, bottom: 0, top: 4, cars: 1 }).id;
  must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 46 });
  must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 52 });
  must(sim, { type: 'placeRoom', kind: 'office_s', floor: 2, x: 46 });
  must(sim, { type: 'placeRoom', kind: 'cafe', floor: 1, x: 60 });
  return { lift };
}

describe('demolish leaves bare floor where it holds something up', () => {
  it('the lobby under occupied floors comes down and its floor stays under the offices (QA-03)', () => {
    const sim = newSim();
    qaTower(sim);
    const lobby = roomAt(sim, 'concourse', 0, 46);
    const c = sim.check({ type: 'demolishRoom', roomId: lobby });
    expect(c.ok).toBe(true);
    expect(c.text).toMatch(/the floor stays to hold up what is above/);
    must(sim, { type: 'demolishRoom', roomId: lobby });
    expect(sim.query.room(lobby)).toBeNull();
    expect(sim.state.rooms.filter((q) => q.kind === 'office_s').length).toBe(3);
    // under the offices: bare floor; where nothing stands above (tiles 40..45): gone
    expect(all(slab(sim, 0, 46, 58), 1)).toBe(true);
    expect(all(slab(sim, 0, 40, 46), 0)).toBe(true);
    expect(floating(sim)).toEqual([]);
    expect(sim.query.bareFloor(0, 47)?.text).toMatch(/holds up the studio office on floor 1/);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('a room under a room becomes bare floor; the top one then takes both floors with it', () => {
    const sim = newSim();
    qaTower(sim);
    const lower = roomAt(sim, 'office_s', 1, 46);
    const upper = roomAt(sim, 'office_s', 2, 46);
    expect(sim.query.demolishKeeps('room', lower)).toEqual({ tiles: 6, above: true, below: false });
    expect(sim.query.demolishKeeps('room', upper).tiles).toBe(0);
    must(sim, { type: 'demolishRoom', roomId: lower });
    expect(all(slab(sim, 1, 46, 52), 1)).toBe(true);
    expect(sim.query.hit(1, 47)).toEqual({ roomId: -1, shaftId: -1 });
    expect(sim.query.bareFloor(1, 47)).toMatchObject({ holds: 'studio office', floor: 2 });
    expect(floating(sim)).toEqual([]);
    must(sim, { type: 'demolishRoom', roomId: upper });
    // nothing rests on the bare floor any more: it clears itself
    expect(all(slab(sim, 2, 46, 52), 0)).toBe(true);
    expect(all(slab(sim, 1, 46, 52), 0)).toBe(true);
    expect(sim.query.bareFloor(1, 47)).toBeNull();
    expect(floating(sim)).toEqual([]);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('a room partly under another keeps only the tiles that carry it', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 20 });
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 40 });
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 46 });
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 2, x: 43 }); // straddles both
    must(sim, { type: 'demolishRoom', roomId: roomAt(sim, 'office_s', 1, 40) });
    expect(slab(sim, 1, 40, 46)).toEqual([0, 0, 0, 1, 1, 1]);
    expect(floating(sim)).toEqual([]);
  });

  it('building into bare floor works like building on supported ground, without paying for the floor again', () => {
    const sim = newSim();
    qaTower(sim);
    must(sim, { type: 'demolishRoom', roomId: roomAt(sim, 'office_s', 1, 46) });
    const swap = sim.check({ type: 'placeRoom', kind: 'cafe', floor: 1, x: 46 });
    expect(swap.ok).toBe(true);
    expect(swap.ok && swap.cost).toBe(ROOM_DEFS.cafe.cost); // no slab to lay
    const built = must(sim, { type: 'placeRoom', kind: 'cafe', floor: 1, x: 46 });
    expect(built.cost).toBe(ROOM_DEFS.cafe.cost);
    expect(sim.query.bareFloor(1, 47)).toBeNull();
    expect(floating(sim)).toEqual([]);
  });

  it('a stair column can be swapped for a lift without touching the stairs above', () => {
    const sim = newSim();
    must(sim, { type: 'cheat', cheat: 'money', amount: 200_000 });
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 20 });
    for (let f = 0; f <= 4; f++) must(sim, { type: 'placeRoom', kind: 'stairs', floor: f, x: 60 });
    // any order: the middle flights go first here
    for (const f of [1, 0, 2]) must(sim, { type: 'demolishRoom', roomId: roomAt(sim, 'stairs', f, 60) });
    expect(all(slab(sim, 0, 60, 62).concat(slab(sim, 1, 60, 62), slab(sim, 2, 60, 62)), 1)).toBe(true);
    expect(floating(sim)).toEqual([]);
    const lift = sim.check({ type: 'placeShaft', kind: 'lift_local', x: 60, bottom: 0, top: 2, cars: 1 });
    expect(lift.ok).toBe(true);
    must(sim, { type: 'placeShaft', kind: 'lift_local', x: 60, bottom: 0, top: 2, cars: 1 });
    expect(sim.state.rooms.filter((r) => r.kind === 'stairs').map((r) => r.floor).sort()).toEqual([3, 4]);
    expect(floating(sim)).toEqual([]);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('the landing a flight arrives on stays with the flight, and goes with it', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 20 });
    must(sim, { type: 'placeRoom', kind: 'stairs', floor: 0, x: 60 });
    expect(all(slab(sim, 1, 60, 62), 1)).toBe(true);
    expect(sim.query.bareFloor(1, 60)?.text).toMatch(/stairwell below lands on it/);
    must(sim, { type: 'demolishRoom', roomId: roomAt(sim, 'stairs', 0, 60) });
    expect(all(slab(sim, 1, 60, 62), 0)).toBe(true);
    expect(all(slab(sim, 0, 60, 62), 0)).toBe(true);
  });

  it('below ground: a basement over another becomes bare floor the lower one hangs from', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 20 });
    must(sim, { type: 'placeRoom', kind: 'cafe', floor: -1, x: 44 });
    must(sim, { type: 'placeRoom', kind: 'cafe', floor: -2, x: 44 });
    const b1 = roomAt(sim, 'cafe', -1, 44);
    expect(sim.check({ type: 'demolishRoom', roomId: b1 }).text).toMatch(/the floor stays to hold up the basement below/);
    must(sim, { type: 'demolishRoom', roomId: b1 });
    expect(all(slab(sim, -1, 44, 50), 1)).toBe(true);
    expect(sim.query.bareFloor(-1, 45)?.text).toMatch(/café on B2 hangs from it/);
    must(sim, { type: 'demolishRoom', roomId: roomAt(sim, 'concourse', 0, 44) }); // the street slab still carries B1
    expect(all(slab(sim, 0, 44, 50), 1)).toBe(true);
    expect(floating(sim)).toEqual([]);
    must(sim, { type: 'demolishRoom', roomId: roomAt(sim, 'cafe', -2, 44) });
    expect(all(slab(sim, -1, 44, 50).concat(slab(sim, 0, 44, 50), slab(sim, -2, 44, 50)), 0)).toBe(true);
  });
});

describe('shafts', () => {
  it('a lift under a room can be demolished or shrunk: what holds the room up stays as bare floor', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 40 });
    const lift = must(sim, { type: 'placeShaft', kind: 'lift_local', x: 58, bottom: 0, top: 6, cars: 1 }).id;
    must(sim, { type: 'placeRoom', kind: 'stairs', floor: 7, x: 58 }); // stands on the shaft's top
    must(sim, { type: 'resizeShaft', shaftId: lift, bottom: 0, top: 4 });
    expect(all(slab(sim, 5, 58, 60).concat(slab(sim, 6, 58, 60)), 1)).toBe(true);
    expect(floating(sim)).toEqual([]);
    expect(sim.query.demolishKeeps('shaft', lift)).toMatchObject({ tiles: 10, above: true });
    must(sim, { type: 'demolishShaft', shaftId: lift });
    expect(floating(sim)).toEqual([]);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('shrinking a lift with nothing on it gives up the cut-off floor too; undo puts it back exactly', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 40 });
    const lift = must(sim, { type: 'placeShaft', kind: 'lift_local', x: 58, bottom: 0, top: 6, cars: 1 }).id;
    const before = slabJson(sim), cash0 = sim.state.cash;
    must(sim, { type: 'resizeShaft', shaftId: lift, bottom: 0, top: 4 });
    expect(all(slab(sim, 5, 58, 60).concat(slab(sim, 6, 58, 60)), 0)).toBe(true);
    expect(sim.undo().ok).toBe(true);
    expect(slabJson(sim)).toBe(before);
    expect(sim.state.cash).toBe(cash0);
    expect(sim.query.shaft(lift)!.top).toBe(6);
  });

  it('demolishing a lift that carries nothing clears its whole column', () => {
    const sim = newSim();
    const { lift } = qaTower(sim);
    must(sim, { type: 'demolishShaft', shaftId: lift });
    for (let f = 1; f <= 4; f++) expect(all(slab(sim, f, 58, 60), 0)).toBe(true);
    expect(floating(sim)).toEqual([]);
  });
});

describe('undo, redo and saves', () => {
  it('demolish bottom-up, undo both, redo both: same tower, same floor, same cash', () => {
    const sim = newSim();
    qaTower(sim);
    const cash0 = sim.state.cash, slab0 = slabJson(sim);
    must(sim, { type: 'demolishRoom', roomId: roomAt(sim, 'office_s', 1, 46) }); // leaves bare floor
    must(sim, { type: 'demolishRoom', roomId: roomAt(sim, 'office_s', 2, 46) }); // takes it away again
    const cash1 = sim.state.cash, slab1 = slabJson(sim);
    expect(sim.undo().ok).toBe(true);
    expect(sim.query.bareFloor(1, 47)).not.toBeNull();
    expect(sim.undo().ok).toBe(true);
    expect(sim.state.cash).toBe(cash0);
    expect(slabJson(sim)).toBe(slab0);
    expect(sim.state.rooms.filter((q) => q.kind === 'office_s').length).toBe(3);
    expect(sim.redo().ok).toBe(true);
    expect(sim.redo().ok).toBe(true);
    expect(sim.state.cash).toBe(cash1);
    expect(slabJson(sim)).toBe(slab1);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('undo of a build that something now stands on leaves its floor as bare floor (not refunded)', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 20 });
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 40 });
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 2, x: 40 });
    // the undo stack is newest-last; put the floor-1 office on top as if it were the latest build
    const u = sim.state.undo;
    [u[u.length - 1], u[u.length - 2]] = [u[u.length - 2]!, u[u.length - 1]!];
    const cash = sim.state.cash;
    const r = sim.undo();
    expect(r.ok).toBe(true);
    expect(sim.state.cash).toBe(cash + ROOM_DEFS.office_s.cost); // its six floor tiles stay
    expect(all(slab(sim, 1, 40, 46), 1)).toBe(true);
    expect(floating(sim)).toEqual([]);
  });

  it('people on floor that clears away step onto the nearest floor left', () => {
    const sim = newSim(4);
    smallTower(sim, 4, 2);
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    for (let i = 0; i < 40; i++) {
      run(sim, 37);
      const top = sim.state.rooms.filter((r) => r.floor === 4 && r.kind !== 'concourse');
      if (!top.length) break;
      must(sim, { type: 'demolishRoom', roomId: top[0]!.id });
      expect(floating(sim)).toEqual([]);
      run(sim, 1); // members who were away are compacted on the next tick
      expect(checkInvariants(sim)).toEqual([]);
    }
    run(sim, 600);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('a save round-trips unchanged; an old save with stray bare floor is cleaned up on load', () => {
    const sim = newSim();
    qaTower(sim);
    must(sim, { type: 'demolishRoom', roomId: roomAt(sim, 'office_s', 1, 46) });
    run(sim, 50);
    const again = loadSim(sim.serialize());
    expect(slabJson(again)).toBe(slabJson(sim));
    // as an older version would have left it: floor under a room that is gone, with nothing on it
    const raw = JSON.parse(sim.serialize()) as GameState;
    for (let x = 60; x < 66; x++) raw.slab[2 + 6]![x] = 1; // over the café (floor 1), nothing on it
    const old = loadSim(JSON.stringify(raw));
    expect(all(slab(old, 2, 60, 66), 0)).toBe(true);
    expect(slabJson(old)).toBe(slabJson(sim));
    expect(checkInvariants(old)).toEqual([]);
  });
});
