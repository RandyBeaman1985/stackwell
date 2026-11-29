// Save validation: corrupt random fields of a valid save. Loading must either succeed with a state
// that then runs without crashing, or throw SaveError naming the damage. Never a crash later.
import { describe, expect, it } from 'vitest';
import { loadSim, SaveError } from '../../src/sim';
import type { SimWithEvents } from '../../src/sim';
import { must, newSim, run } from './helpers';
import { checkInvariants } from './invariants';
import { smallTower } from './helpers';

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A mid-game save with people in every state, lifts with queues, undo/redo history and an incident. */
function richSave(seed: number): string {
  const sim: SimWithEvents = newSim(seed);
  must(sim, { type: 'cheat', cheat: 'charter' });
  must(sim, { type: 'cheat', cheat: 'charter' });
  smallTower(sim, 5, 2);
  must(sim, { type: 'placeRoom', kind: 'hotel_room', floor: 1, x: 70 });
  must(sim, { type: 'placeRoom', kind: 'housekeeping', floor: 1, x: 80 });
  must(sim, { type: 'cheat', cheat: 'fillTenants' });
  run(sim, 5760 + 1500); // past 07:00 on day two: queues and cars are busy
  sim.apply({ type: 'cheat', cheat: 'incident', incident: 'breakdown' });
  sim.apply({ type: 'cheat', cheat: 'incident', incident: 'pipe' });
  if (seed === 8) sim.apply({ type: 'cheat', cheat: 'incident', incident: 'lantern' });
  must(sim, { type: 'placeRoom', kind: 'cafe', floor: 0, x: 100 });
  const sh = must(sim, { type: 'placeShaft', kind: 'lift_local', x: 20, bottom: 0, top: 3, cars: 1 });
  sim.undo();
  sim.apply({ type: 'placeRoom', kind: 'office_s', floor: 1, x: 90 });
  void sh;
  run(sim, 40);
  return sim.serialize();
}

type Path = (string | number)[];

function collect(node: unknown, path: Path, out: Path[], r: () => number, depth = 0): void {
  out.push(path);
  if (depth > 12) return;
  if (Array.isArray(node)) {
    // sample large arrays so the fuzz is not dominated by the 8,000-tile slab
    const n = node.length;
    const take = n > 40 ? 12 : n;
    for (let k = 0; k < take; k++) {
      const i = n > 40 ? Math.floor(r() * n) : k;
      collect(node[i], [...path, i], out, r, depth + 1);
    }
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) collect(v, [...path, k], out, r, depth + 1);
  }
}

function get(root: unknown, path: Path): unknown {
  let cur = root as Record<string | number, unknown>;
  for (const k of path) cur = cur[k] as Record<string | number, unknown>;
  return cur;
}

function corrupt(root: Record<string, unknown>, path: Path, r: () => number, donor: unknown): string {
  const parent = get(root, path.slice(0, -1)) as Record<string | number, unknown>;
  const key = path[path.length - 1]!;
  const cur = parent[key];
  const kinds = ['null', 'string', 'plus', 'minus', 'big', 'half', 'negative', 'zero', 'array', 'object', 'bool', 'delete', 'donor'];
  const kind = kinds[Math.floor(r() * kinds.length)]!;
  switch (kind) {
    case 'null': parent[key] = null; break;
    case 'string': parent[key] = 'x'; break;
    case 'plus': parent[key] = typeof cur === 'number' ? cur + 1 : 1; break;
    case 'minus': parent[key] = typeof cur === 'number' ? cur - 1 : -1; break;
    case 'big': parent[key] = 1e15; break;
    case 'half': parent[key] = typeof cur === 'number' ? cur + 0.5 : 0.5; break;
    case 'negative': parent[key] = -7; break;
    case 'zero': parent[key] = 0; break;
    case 'array': parent[key] = []; break;
    case 'object': parent[key] = {}; break;
    case 'bool': parent[key] = !cur; break;
    case 'delete': if (Array.isArray(parent)) parent.splice(key as number, 1); else delete parent[key]; break;
    case 'donor': parent[key] = donor; break;
  }
  return kind;
}

describe('save validation fuzz', () => {
  for (const seed of [3, 8]) {
    it(`corrupting random fields loads a state that runs, or throws SaveError (seed ${seed})`, () => {
      const save = richSave(seed);
      const base = JSON.parse(save) as Record<string, unknown>;
      expect(() => loadSim(save)).not.toThrow();
      const r = lcg(seed * 7919);
      const paths: Path[] = [];
      collect(base, [], paths, r);
      const leaves = paths.filter((p) => p.length > 0);
      let loaded = 0, rejected = 0;
      const messages = new Set<string>();
      for (let i = 0; i < Number(process.env["FUZZ_N"] ?? 260); i++) {
        const root = JSON.parse(save) as Record<string, unknown>;
        const path = leaves[Math.floor(r() * leaves.length)]!;
        let target = path;
        try { get(root, target); } catch { continue; }
        const donor = get(base, leaves[Math.floor(r() * leaves.length)]!);
        const kind = corrupt(root, target, r, JSON.parse(JSON.stringify(donor ?? null)));
        const label = `${target.join('.')} <- ${kind}`;
        let sim: SimWithEvents;
        try {
          sim = loadSim(JSON.stringify(root));
        } catch (e) {
          expect(e, `${label}: threw something other than SaveError: ${String(e)}`).toBeInstanceOf(SaveError);
          expect((e as Error).message.length).toBeGreaterThan(10);
          messages.add((e as Error).message.replace(/\d+/g, 'N'));
          rejected++;
          continue;
        }
        loaded++;
        try {
          run(sim, 480);
        } catch (e) {
          throw new Error(`${label}: loaded but step() crashed: ${String(e)}`);
        }
        expect(checkInvariants(sim), label).toEqual([]);
      }
      console.log(`save fuzz seed ${seed}: ${loaded} loaded and ran, ${rejected} rejected; sample: ${[...messages].slice(0, 3).join(' | ')}`);
      expect(rejected).toBeGreaterThan(40);
    });
  }

  it('the error message names the bad path', () => {
    const base = JSON.parse(richSave(3)) as { rooms: { x: unknown }[]; people: { mood: unknown }[] };
    base.rooms[2]!.x = 'abc';
    expect(() => loadSim(JSON.stringify(base))).toThrow(/rooms\[2\]\.x: expected a whole number from 0 to 119, got "abc"/);
    const b2 = JSON.parse(richSave(3)) as { people: { mood: unknown }[] };
    b2.people[4]!.mood = 140;
    expect(() => loadSim(JSON.stringify(b2))).toThrow(/people\[4\]\.mood/);
  });
});
