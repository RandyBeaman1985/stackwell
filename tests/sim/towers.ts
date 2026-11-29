// Scripted tower layouts for benchmarks and scenario tests (uses debug cheats for money/charters).
import type { RoomKind, SimWithEvents } from '../../src/sim';
import { ROOM_DEFS } from '../../src/sim';
import { must } from './helpers';

const LOCAL_X = [18, 38, 80, 100];
const EXPRESS_X = [56, 59];
const FILLERS: RoomKind[] = ['office_s', 'apartment', 'hotel_room', 'garden', 'shop', 'housekeeping'];

/** Free tile runs on a floor. */
export function freeRuns(sim: SimWithEvents, floor: number, from = 0, to = 120): [number, number][] {
  const runs: [number, number][] = [];
  let x = from;
  while (x < to) {
    const h = sim.query.hit(floor, x);
    if (h.roomId >= 0 || h.shaftId >= 0) { x++; continue; }
    const a = x;
    while (x < to) { const k = sim.query.hit(floor, x); if (k.roomId >= 0 || k.shaftId >= 0) break; x++; }
    runs.push([a, x]);
  }
  return runs;
}

/** Choose kinds whose widths sum exactly to `len`, preferring `kinds` in order, then fillers. */
export function exactFill(len: number, kinds: RoomKind[]): RoomKind[] | null {
  const opts = [...kinds, ...FILLERS.filter((k) => !kinds.includes(k))];
  const go = (l: number, depth: number): RoomKind[] | null => {
    if (l === 0) return [];
    if (l < 0 || depth > 12) return null;
    const pref = kinds.length ? [kinds[depth % kinds.length]!] : [];
    for (const k of [...pref, ...opts]) {
      const rest = go(l - ROOM_DEFS[k].w, depth + 1);
      if (rest) return [k, ...rest];
    }
    return null;
  };
  return go(len, 0);
}

export function fillFloor(sim: SimWithEvents, floor: number, kinds: RoomKind[], from = 0, to = 120): number {
  let placed = 0;
  for (const [a, b] of freeRuns(sim, floor, from, to)) {
    const plan = exactFill(b - a, kinds) ?? [];
    let x = a;
    for (const k of plan) {
      const r = sim.apply({ type: 'placeRoom', kind: k, floor, x });
      if (r.ok) placed++;
      x += ROOM_DEFS[k].w;
    }
  }
  return placed;
}

/** A full 60-floor mixed-use tower with sky lobbies, express + local lifts and basements. */
export function fullTower(sim: SimWithEvents): void {
  for (let i = 0; i < 5; i++) must(sim, { type: 'cheat', cheat: 'charter' });
  must(sim, { type: 'cheat', cheat: 'money', amount: 300_000_000 });
  must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 0, w: 120 });
  for (const x of EXPRESS_X) must(sim, { type: 'placeShaft', kind: 'lift_express', x, bottom: 0, top: 48, cars: 4 });
  const zones: [number, number][] = [[-3, 11], [12, 23], [24, 35], [36, 47], [48, 60]];
  for (const [b, t] of zones) for (const x of LOCAL_X) must(sim, { type: 'placeShaft', kind: 'lift_local', x, bottom: b, top: t, cars: 6 });
  // basements
  must(sim, { type: 'placeRoom', kind: 'ramp', floor: -1, x: 0 });
  must(sim, { type: 'placeRoom', kind: 'parking', floor: -1, x: 8 });
  must(sim, { type: 'placeRoom', kind: 'parking', floor: -1, x: 12 });
  fillFloor(sim, -1, ['shop', 'cafe', 'grocer', 'waste']);
  must(sim, { type: 'placeRoom', kind: 'tram', floor: -2, x: 40 });
  fillFloor(sim, -2, ['waste', 'plant', 'gym', 'clinic', 'diner']);
  fillFloor(sim, -3, ['waste', 'shop', 'security', 'housekeeping']);
  const services: Record<number, RoomKind[]> = {
    5: ['plant', 'security', 'clinic', 'housekeeping'], 9: ['garden', 'housekeeping'], 18: ['plant', 'security', 'garden', 'housekeeping'],
    30: ['plant', 'security', 'garden', 'housekeeping'], 42: ['plant', 'security', 'garden', 'housekeeping'], 54: ['plant', 'security', 'garden', 'housekeeping'],
  };
  for (let f = 1; f <= 60; f++) {
    if ([12, 24, 36, 48].includes(f)) {
      must(sim, { type: 'placeRoom', kind: 'concourse', floor: f, x: 40, w: 16 });
      must(sim, { type: 'placeRoom', kind: 'concourse', floor: f, x: 62, w: 18 });
      fillFloor(sim, f, ['cafe', 'diner', 'shop', 'gym', 'grocer']);
      continue;
    }
    if (f === 2) sim.apply({ type: 'placeRoom', kind: 'hall', floor: 2, x: 0 });
    let kinds: RoomKind[];
    if (f >= 58) kinds = ['penthouse', 'apartment'];
    else if (f % 4 === 1) kinds = ['apartment', 'apartment', 'hotel_room'];
    else if (f % 4 === 3) kinds = ['hotel_suite', 'hotel_suite', 'hotel_room'];
    else kinds = ['office_l', 'office_s'];
    fillFloor(sim, f, [...(services[f] ?? []), ...kinds]);
  }
  must(sim, { type: 'cheat', cheat: 'fillTenants' });
}
