// Extending a lobby by dragging over it: a concourse run skips tiles that are already concourse and builds
// (and charges for) only the new stretches. Undo and redo stay exact.
import { describe, expect, it } from 'vitest';
import { ROOM_DEFS } from '../../src/sim';
import { SLAB_COST } from '../../src/sim/constants';
import type { SimWithEvents } from '../../src/sim';
import { must, newSim } from './helpers';
import { checkInvariants } from './invariants';

const lobbies = (sim: SimWithEvents): number[][] =>
  sim.state.rooms.filter((r) => r.kind === 'concourse' && r.floor === 0).map((r) => [r.x, r.w]).sort((a, b) => a[0]! - b[0]!);
const ledgerSum = (sim: SimWithEvents): number => Object.values(sim.state.ledger.lifetime).reduce((a, b) => a + b, 0);

describe('lobby runs over existing lobby', () => {
  it('dragging out from the lobby extends it and charges only the new tiles', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 10 });
    const cash0 = sim.state.cash;
    const g = sim.query.ghost({ kind: 'concourse', floor: 0, xs: [40], w: 16 });
    expect(g[0]!.ok).toBe(true);
    expect(g[0]!.text).toMatch(/6 new tiles/);
    const r = must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 16 });
    const cost = ROOM_DEFS.concourse.cost * 6 + SLAB_COST * 6;
    expect(r.cost).toBe(cost);
    expect(sim.state.cash).toBe(cash0 - cost);
    expect(lobbies(sim)).toEqual([[40, 10], [50, 6]]);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('a run across the whole lobby builds both sides; undo removes both, redo puts both back', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 10 });
    const cash0 = sim.state.cash, before = JSON.stringify(lobbies(sim));
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 34, w: 22 });
    expect(lobbies(sim)).toEqual([[34, 6], [40, 10], [50, 6]]);
    const cash1 = sim.state.cash;
    expect(cash0 - cash1).toBe((ROOM_DEFS.concourse.cost + SLAB_COST) * 12);
    // the two stretches carry their own share of the cost (so a later demolish refunds the right amount)
    const costs = sim.state.rooms.filter((r) => r.kind === 'concourse' && r.x !== 40).map((r) => r.cost);
    expect(costs.reduce((a, b) => a + b, 0)).toBe(cash0 - cash1);
    expect(sim.undo().ok).toBe(true);
    expect(JSON.stringify(lobbies(sim))).toBe(before);
    expect(sim.state.cash).toBe(cash0);
    expect(sim.redo().ok).toBe(true);
    expect(lobbies(sim)).toEqual([[34, 6], [40, 10], [50, 6]]);
    expect(sim.state.cash).toBe(cash1);
    expect(ledgerSum(sim) + sim.state.ledger.startCash).toBe(sim.state.cash);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('a run entirely over lobby, or over another room, is refused with the reason', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 10 });
    const all = sim.check({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 42, w: 5 });
    expect(all.ok).toBe(false);
    expect(all.ok ? '' : all.text).toMatch(/lobby already/);
    must(sim, { type: 'placeRoom', kind: 'cafe', floor: 0, x: 50 });
    const over = sim.check({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 45, w: 20 });
    expect(over.ok ? '' : over.reason).toBe('occupied');
  });

  it('a lobby split by a lift: a run over both halves and the shaft is still refused at the shaft', () => {
    const sim = newSim();
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 20 });
    must(sim, { type: 'placeShaft', kind: 'lift_local', x: 48, bottom: 0, top: 3, cars: 1 });
    const r = sim.check({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 36, w: 30 });
    expect(r.ok ? '' : r.reason).toBe('occupied');
  });

  it('sky lobbies extend the same way', () => {
    const sim = newSim();
    must(sim, { type: 'cheat', cheat: 'money', amount: 5_000_000 });
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 20 });
    for (let f = 1; f <= 12; f++) must(sim, { type: 'placeRoom', kind: 'stairs', floor: f - 1, x: 60 });
    for (let f = 1; f <= 11; f++) must(sim, { type: 'placeRoom', kind: 'office_s', floor: f, x: 54 });
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 12, x: 56, w: 4 });
    const r = must(sim, { type: 'placeRoom', kind: 'concourse', floor: 12, x: 54, w: 6 });
    expect(r.cost).toBe((ROOM_DEFS.concourse.cost + SLAB_COST) * 2); // two new tiles, with the floor under them
  });
});
