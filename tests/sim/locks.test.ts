// Charter locks: for every buildable id and every charter level below its unlock, every command path that could
// put one in the tower refuses with reason 'locked' and leaves the tower untouched. Things built while unlocked
// keep working through undo and redo, and every id builds normally once its charter is held.
import { describe, expect, it } from 'vitest';
import { BUILDABLE_IDS, COMMISSIONS, ROOM_DEFS, isShaftKind } from '../../src/sim';
import type { BuildableId, Command, SimWithEvents } from '../../src/sim';
import { LOT_W, MAX_FLOOR, MIN_FLOOR, fi } from '../../src/sim/constants';
import { must, newSim } from './helpers';

const setLevel = (sim: SimWithEvents, level: number): void => {
  (sim.state.charter as { level: number }).level = level;
};

/** Everything a build could change: if this is equal before and after, nothing was built or charged. */
const fingerprint = (sim: SimWithEvents): string => JSON.stringify({
  rooms: sim.state.rooms.map((r) => [r.id, r.kind, r.floor, r.x, r.w]),
  shafts: sim.state.shafts.map((s) => [s.id, s.kind, s.bottom, s.top, s.cars.length]),
  cash: sim.state.cash,
});

/**
 * A tower where every id has somewhere legal to go: floor everywhere (so no overhang rule bites), held up by a roof
 * row and a deepest-basement row, a lobby on street level, and a car ramp on B1 for parking. Built at charter 6, then the level is set per case.
 */
function stage(): SimWithEvents {
  const sim = newSim(3, 'relaxed');
  for (let i = 0; i < 5; i++) must(sim, { type: 'cheat', cheat: 'charter' });
  must(sim, { type: 'cheat', cheat: 'money', amount: 500_000_000 });
  for (let f = MIN_FLOOR; f <= MAX_FLOOR; f++) for (let x = 0; x < LOT_W; x++) (sim.state.slab[fi(f)] as number[])[x] = 1;
  must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 0, w: 60 });
  must(sim, { type: 'placeRoom', kind: 'ramp', floor: -1, x: 0 });
  // a row of rooms on the top floor and on the deepest basement, so all that floor really holds something up (bare
  // floor that carries nothing clears itself as soon as anything in its column is taken away)
  for (let x = 0; x + 6 <= LOT_W; x += 6) {
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: MAX_FLOOR, x });
    must(sim, { type: 'placeRoom', kind: 'cafe', floor: MIN_FLOOR, x });
  }
  return sim;
}

/** A command that builds `id` legally in a charter-6 version of this tower. */
function placement(sim: SimWithEvents, id: BuildableId): Command {
  if (isShaftKind(id)) {
    for (let x = 70; x < LOT_W; x++) {
      const cmd: Command = { type: 'placeShaft', kind: id, x, bottom: 0, top: 4, cars: 1 };
      if (sim.check(cmd).ok) return cmd;
    }
  } else {
    for (const floor of [1, 2, -1, -2, 30, 50]) {
      for (let x = 0; x + ROOM_DEFS[id].w <= LOT_W; x++) {
        const cmd: Command = id === 'concourse' ? { type: 'placeRoom', kind: id, floor: 12, x, w: 6 } : { type: 'placeRoom', kind: id, floor, x };
        if (sim.check(cmd).ok) return cmd;
      }
    }
  }
  throw new Error(`no legal spot for ${id}`);
}

const lockedIds = BUILDABLE_IDS.filter((id) => ROOM_DEFS[id].charter > 1);

describe('charter locks hold on every build route', () => {
  it('the roster matches the design: charter 1 is the starter kit, everything else unlocks later', () => {
    expect(BUILDABLE_IDS.filter((id) => ROOM_DEFS[id].charter === 1).sort()).toEqual(['apartment', 'cafe', 'concourse', 'lift_local', 'office_s', 'stairs']);
    for (const id of BUILDABLE_IDS) expect(ROOM_DEFS[id].charter, id).toBeGreaterThanOrEqual(1);
  });

  for (const id of lockedIds) {
    it(`${id} (charter ${ROOM_DEFS[id].charter}) is refused below its charter by place, ghost, redo and restore`, () => {
      const def = ROOM_DEFS[id];
      const sim = stage();
      const cmd = placement(sim, id);
      for (let level = 1; level < def.charter; level++) {
        setLevel(sim, level);
        const before = fingerprint(sim);
        // the palette and the ghost both say locked
        expect(sim.query.buildable().find((b) => b.id === id)!.locked).toBe(true);
        const g = cmd.type === 'placeShaft'
          ? sim.query.ghost({ kind: id, floor: cmd.bottom, xs: [cmd.x], bottom: cmd.bottom, top: cmd.top })
          : sim.query.ghost({ kind: id, floor: (cmd as { floor: number }).floor, xs: [(cmd as { x: number }).x], w: (cmd as { w?: number }).w });
        expect(g[0]).toMatchObject({ ok: false, reason: 'locked' });
        // check and apply
        expect(sim.check(cmd)).toMatchObject({ ok: false, reason: 'locked' });
        expect(sim.apply(cmd)).toMatchObject({ ok: false, reason: 'locked' });
        // a stretched concourse run or a different width changes nothing
        if (cmd.type === 'placeRoom') expect(sim.apply({ ...cmd, w: 1 })).toMatchObject({ ok: false, reason: 'locked' });
        expect(fingerprint(sim)).toBe(before);
      }

      // redo: built while unlocked, undone, then the level drops below it: redo refuses; back at the charter it works
      setLevel(sim, 6);
      const built = must(sim, cmd);
      expect(sim.undo().ok).toBe(true);
      for (let level = 1; level < def.charter; level++) {
        setLevel(sim, level);
        const before = fingerprint(sim);
        expect(sim.redo()).toMatchObject({ ok: false, reason: 'locked' });
        expect(fingerprint(sim)).toBe(before);
      }
      setLevel(sim, def.charter);
      expect(sim.redo().ok).toBe(true);

      // restore (undo of a demolish) is a build too
      const isShaft = cmd.type === 'placeShaft';
      const target = isShaft ? sim.state.shafts.find((s) => s.kind === id)! : sim.state.rooms.find((r) => r.kind === id && r.id !== built.id) ?? sim.state.rooms.find((r) => r.kind === id)!;
      must(sim, isShaft ? { type: 'demolishShaft', shaftId: target.id } : { type: 'demolishRoom', roomId: target.id });
      for (let level = 1; level < def.charter; level++) {
        setLevel(sim, level);
        const before = fingerprint(sim);
        expect(sim.undo()).toMatchObject({ ok: false, reason: 'locked' });
        expect(fingerprint(sim)).toBe(before);
      }
      setLevel(sim, def.charter);
      expect(sim.undo().ok).toBe(true);

      if (isShaft) {
        // a locked kind of shaft that is already standing (an old save) cannot grow or gain cars, but can shrink and lose them
        const sh = sim.state.shafts.find((s) => s.kind === id)!;
        must(sim, { type: 'addCar', shaftId: sh.id });
        for (let level = 1; level < def.charter; level++) {
          setLevel(sim, level);
          const before = fingerprint(sim);
          expect(sim.apply({ type: 'addCar', shaftId: sh.id })).toMatchObject({ ok: false, reason: 'locked' });
          expect(sim.apply({ type: 'resizeShaft', shaftId: sh.id, bottom: sh.bottom, top: sh.top + 1 })).toMatchObject({ ok: false, reason: 'locked' });
          expect(fingerprint(sim)).toBe(before);
        }
        setLevel(sim, 1);
        expect(sim.apply({ type: 'resizeShaft', shaftId: sh.id, bottom: sh.bottom, top: sh.top - 1 }).ok).toBe(true);
        expect(sim.apply({ type: 'removeCar', shaftId: sh.id }).ok).toBe(true);
        // putting the car back (undo of removeCar) is refused while locked
        expect(sim.undo()).toMatchObject({ ok: false, reason: 'locked' });
      }
    });
  }

  it('every id builds once its charter is held, and undo/redo of it still works', () => {
    for (const id of BUILDABLE_IDS) {
      const sim = stage();
      const cmd = placement(sim, id);
      setLevel(sim, ROOM_DEFS[id].charter);
      const before = fingerprint(sim);
      expect(sim.apply(cmd).ok, id).toBe(true);
      const after = fingerprint(sim);
      expect(sim.undo().ok, id).toBe(true);
      expect(fingerprint(sim), id).toBe(before);
      expect(sim.redo().ok, id).toBe(true);
      // redo builds it again under a new id
      const shape = (f: string): string => f.replace(/"cash":[-\d.e]+/, '').replace(/\[\d+,"/g, '["');
      expect(shape(fingerprint(sim)), id).toBe(shape(after));
    }
  });

  it('a fresh game at charter 1 refuses every locked id at every spot the ghost scan tries', () => {
    const sim = newSim(9, 'standard', false);
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 30, w: 60 });
    const before = fingerprint(sim);
    for (const id of lockedIds) {
      for (const floor of [-1, 0, 1]) {
        for (let x = 0; x < LOT_W; x += 7) {
          const cmd: Command = isShaftKind(id) ? { type: 'placeShaft', kind: id, x, bottom: floor, top: floor + 2 } : { type: 'placeRoom', kind: id, floor, x };
          expect(sim.apply(cmd)).toMatchObject({ ok: false, reason: 'locked' });
        }
      }
    }
    expect(fingerprint(sim)).toBe(before);
  });

  it('refits, lift modernisation and civic projects refuse below their charters', () => {
    const sim = stage();
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 70 });
    const room = sim.state.rooms.find((r) => r.kind === 'office_s')!;
    const lift = must(sim, { type: 'placeShaft', kind: 'lift_local', x: 90, bottom: 0, top: 4, cars: 2 });
    for (let level = 1; level < 3; level++) {
      setLevel(sim, level);
      const before = fingerprint(sim);
      expect(sim.apply({ type: 'refitRooms', roomIds: [room.id] })).toMatchObject({ ok: false, reason: 'locked' });
      expect(sim.query.refit(room.id)!.locked).toBe(true);
      expect(sim.apply({ type: 'upgradeShaft', shaftId: lift.id, part: 'drive' })).toMatchObject({ ok: false, reason: 'locked' });
      expect(sim.apply({ type: 'upgradeShaft', shaftId: lift.id, part: 'cabin' })).toMatchObject({ ok: false, reason: 'locked' });
      expect(fingerprint(sim)).toBe(before);
    }
    for (const c of COMMISSIONS) {
      for (let level = 1; level < c.charter; level++) {
        setLevel(sim, level);
        expect(sim.query.improvements().commissions.find((x) => x.id === c.id)!.locked).toBe(true);
        expect(sim.apply({ type: 'commission', project: c.id })).toMatchObject({ ok: false, reason: 'locked' });
        expect(sim.state.commissions).not.toContain(c.id);
      }
    }
  });
});
