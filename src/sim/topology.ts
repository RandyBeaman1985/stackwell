// Transit topology: walkable areas per floor, transit nodes (stairs/escalator ends, lift stops)
// and edges, plus structural reachability. Derived from state; rebuilt on invalidateTopology().
import {
  CONCOURSE_FLOORS, ESC_TICKS, FLOOR_COUNT, LIFT_BOARD_PENALTY, LOT_W, MAX_ESC_FLIGHTS, MAX_STAIR_FLIGHTS,
  MIN_FLOOR, STAIR_TICKS, fi,
} from './constants';
import { periodOf } from './clock';
import { ROOM_DEFS, liftSpecOf } from './rooms';
import type { Ctx } from './world';
import { doorX, occIndex, shaftX } from './world';
import type { GameState, Room, Shaft } from './types';

export const EK_STAIRS = 0;
export const EK_ESC = 1;
export const EK_LIFT = 2;

export const EF_STAFF_ONLY = 1;
export const EF_NOW = 2;
export const EF_EVER = 4;

/** states per node: stairs flights (0..3) × escalator flights (0..5) × arrived-by-lift (0..1) */
export const S_STAIRS = MAX_STAIR_FLIGHTS + 1;
export const S_ESC = MAX_ESC_FLIGHTS + 1;
export const STATES = S_STAIRS * S_ESC * 2;

export interface Topology {
  areaOf: Int32Array;
  areaFloor: number[];
  areaX0: number[];
  areaX1: number[];
  areaNodes: number[][];
  nodeCount: number;
  nFloor: Int32Array;
  nX: Float64Array;
  nArea: Int32Array;
  eStart: Int32Array;
  eTo: Int32Array;
  eCost: Float64Array;
  eKind: Uint8Array;
  eId: Int32Array;
  eFlags: Uint8Array;
  /** per floor index: a concourse room exists on this floor */
  concourseFloor: Uint8Array;
  /** a staff-only lift is running right now (staff then avoid the guest lifts) */
  staffLifts: boolean;
  /** per area: 1 = reachable by the public, 2 = reachable by staff */
  reach: Uint8Array;
  /** per shaft id: stop mask (index floor - bottom) when usable right now, else null */
  liveStops: Map<number, Uint8Array | null>;
  // dijkstra scratch
  dist: Float64Array;
  stamp: Int32Array;
  prev: Int32Array;
  via: Int32Array;
  curStamp: number;
  heapKey: Float64Array;
  heapVal: Int32Array;
}

export function shaftStops(sh: Shaft, concourseFloor: Uint8Array): number[] {
  const def = ROOM_DEFS[sh.kind].lift!;
  const out: number[] = [];
  for (let f = sh.bottom; f <= sh.top; f++) {
    if (!sh.served[f - sh.bottom]) continue;
    if (def.concourseOnly && (!CONCOURSE_FLOORS.includes(f) || !concourseFloor[fi(f)])) continue;
    out.push(f);
  }
  return out;
}

export function shaftUsableNow(s: GameState, sh: Shaft): boolean {
  if (sh.cars.length === 0) return false;
  if (sh.modes[periodOf(s.tick)] === 'off') return false;
  return sh.cars.some((c) => c.phase !== 'broken');
}

export function shaftUsableEver(sh: Shaft): boolean {
  if (sh.cars.length === 0) return false;
  return Object.values(sh.modes).some((m) => m !== 'off');
}

/** Static estimate (ticks) for waiting at a stop of this shaft. */
export function liftWaitEstimate(sh: Shaft, stops: number): number {
  const spec = liftSpecOf(sh);
  const cars = Math.max(1, sh.cars.length);
  const round = (2 * (sh.top - sh.bottom)) / spec.speed + stops * 2;
  return 2 + round / (2 * cars);
}

export function liftRideEstimate(sh: Shaft, df: number): number {
  const spec = liftSpecOf(sh);
  const stopFactor = ROOM_DEFS[sh.kind].lift!.concourseOnly ? 0.05 : 0.35;
  return df / spec.speed + 2 + df * stopFactor * 2;
}

export function buildTopology(ctx: Ctx): Topology {
  const { s } = ctx;
  const N = FLOOR_COUNT * LOT_W;
  const areaOf = new Int32Array(N).fill(-1);
  const areaFloor: number[] = [], areaX0: number[] = [], areaX1: number[] = [];
  for (let f = MIN_FLOOR; f < MIN_FLOOR + FLOOR_COUNT; f++) {
    const row = s.slab[fi(f)]!;
    let x = 0;
    while (x < LOT_W) {
      const walk = f === 0 || row[x] === 1;
      if (!walk) { x++; continue; }
      const x0 = x;
      while (x < LOT_W && (f === 0 || row[x] === 1)) x++;
      const id = areaFloor.length;
      areaFloor.push(f); areaX0.push(x0); areaX1.push(x);
      for (let i = x0; i < x; i++) areaOf[occIndex(f, i)] = id;
    }
  }
  const areaCount = areaFloor.length;
  const concourseFloor = new Uint8Array(FLOOR_COUNT);
  for (const r of s.rooms) if (r.kind === 'concourse') concourseFloor[fi(r.floor)] = 1;

  // nodes & edges (collected then packed)
  const nFloor: number[] = [], nX: number[] = [], nArea: number[] = [];
  type E = { from: number; to: number; cost: number; kind: number; id: number; flags: number };
  const edges: E[] = [];
  const addNode = (floor: number, x: number): number => {
    const tile = Math.min(LOT_W - 1, Math.max(0, Math.floor(x)));
    const a = areaOf[occIndex(floor, tile)]!;
    if (a < 0) return -1;
    nFloor.push(floor); nX.push(x); nArea.push(a);
    return nFloor.length - 1;
  };
  const tick = s.tick;
  for (const r of s.rooms) {
    if (r.kind !== 'stairs' && r.kind !== 'escalator') continue;
    const cx = doorX(r);
    const a = addNode(r.floor, cx);
    const b = addNode(r.floor + 1, cx);
    if (a < 0 || b < 0) continue;
    const kind = r.kind === 'stairs' ? EK_STAIRS : EK_ESC;
    const cost = r.kind === 'stairs' ? STAIR_TICKS : ESC_TICKS;
    const now = r.closedUntil > tick ? 0 : EF_NOW;
    edges.push({ from: a, to: b, cost, kind, id: r.id, flags: now | EF_EVER });
    edges.push({ from: b, to: a, cost: cost * 0.8, kind, id: r.id, flags: now | EF_EVER });
  }
  const liveStops = new Map<number, Uint8Array | null>();
  let staffLifts = false;
  for (const sh of s.shafts) {
    const stops = shaftStops(sh, concourseFloor);
    if (stops.length >= 2 && shaftUsableNow(s, sh)) {
      const mask = new Uint8Array(sh.top - sh.bottom + 1);
      for (const f of stops) mask[f - sh.bottom] = 1;
      liveStops.set(sh.id, mask);
    } else liveStops.set(sh.id, null);
    if (stops.length < 2) continue;
    const spec = ROOM_DEFS[sh.kind].lift!;
    const flags = (spec.staffOnly ? EF_STAFF_ONLY : 0) | (shaftUsableNow(s, sh) ? EF_NOW : 0) | (shaftUsableEver(sh) ? EF_EVER : 0);
    if (!(flags & EF_EVER)) continue;
    if (spec.staffOnly && flags & EF_NOW) staffLifts = true;
    const cx = shaftX(sh);
    const ids = stops.map((f) => addNode(f, cx));
    const wait = liftWaitEstimate(sh, stops.length);
    for (let i = 0; i < ids.length; i++) {
      for (let j = 0; j < ids.length; j++) {
        if (i === j || ids[i]! < 0 || ids[j]! < 0) continue;
        const df = Math.abs(stops[i]! - stops[j]!);
        edges.push({ from: ids[i]!, to: ids[j]!, cost: wait + liftRideEstimate(sh, df) + LIFT_BOARD_PENALTY, kind: EK_LIFT, id: sh.id, flags });
      }
    }
  }
  const nodeCount = nFloor.length;
  edges.sort((p, q) => p.from - q.from || p.to - q.to || p.id - q.id);
  const eStart = new Int32Array(nodeCount + 1);
  for (const e of edges) eStart[e.from + 1]!++;
  for (let i = 0; i < nodeCount; i++) eStart[i + 1]! += eStart[i]!;
  const E = edges.length;
  const eTo = new Int32Array(E), eCost = new Float64Array(E), eKind = new Uint8Array(E), eId = new Int32Array(E), eFlags = new Uint8Array(E);
  edges.forEach((e, i) => { eTo[i] = e.to; eCost[i] = e.cost; eKind[i] = e.kind; eId[i] = e.id; eFlags[i] = e.flags; });
  const areaNodes: number[][] = Array.from({ length: areaCount }, () => []);
  for (let n = 0; n < nodeCount; n++) areaNodes[nArea[n]!]!.push(n);

  const S = Math.max(1, nodeCount * STATES);
  const topo: Topology = {
    areaOf, areaFloor, areaX0, areaX1, areaNodes, nodeCount,
    nFloor: Int32Array.from(nFloor), nX: Float64Array.from(nX), nArea: Int32Array.from(nArea),
    eStart, eTo, eCost, eKind, eId, eFlags, concourseFloor, staffLifts,
    reach: new Uint8Array(areaCount), liveStops,
    dist: new Float64Array(S), stamp: new Int32Array(S), prev: new Int32Array(S), via: new Int32Array(S), curStamp: 0,
    heapKey: new Float64Array(S * 2 + 16), heapVal: new Int32Array(S * 2 + 16),
  };
  computeReach(topo, false);
  computeReach(topo, true);
  return topo;
}

/** BFS over (node, flights, arrived-by-lift) states from the street, using structural edges. */
function computeReach(t: Topology, staff: boolean): void {
  const bit = staff ? 2 : 1;
  const street = streetArea(t);
  if (street < 0) return;
  t.reach[street]! |= bit;
  if (t.nodeCount === 0) return;
  const seen = new Uint8Array(t.nodeCount * STATES);
  const stack: number[] = [];
  const push = (st: number): void => { if (!seen[st]) { seen[st] = 1; stack.push(st); } };
  for (const n of t.areaNodes[street]!) push(n * STATES);
  while (stack.length) {
    const st = stack.pop()!;
    const n = Math.floor(st / STATES);
    let rem = st - n * STATES;
    const sf = Math.floor(rem / (S_ESC * 2)); rem -= sf * S_ESC * 2;
    const ef = Math.floor(rem / 2);
    const l = rem - ef * 2;
    t.reach[t.nArea[n]!]! |= bit;
    for (const m of t.areaNodes[t.nArea[n]!]!) if (m !== n) push(m * STATES + sf * S_ESC * 2 + ef * 2 + l);
    for (let e = t.eStart[n]!; e < t.eStart[n + 1]!; e++) {
      const fl = t.eFlags[e]!;
      if (!(fl & EF_EVER)) continue;
      if (!staff && fl & EF_STAFF_ONLY) continue;
      const to = t.eTo[e]!;
      const k = t.eKind[e]!;
      if (k === EK_STAIRS) { if (sf + 1 < S_STAIRS) push(to * STATES + (sf + 1) * S_ESC * 2 + ef * 2); }
      else if (k === EK_ESC) { if (ef + 1 < S_ESC) push(to * STATES + sf * S_ESC * 2 + (ef + 1) * 2); }
      else {
        if (l === 1 && !staff && !t.concourseFloor[fi(t.nFloor[n]!)]) continue;
        push(to * STATES + sf * S_ESC * 2 + ef * 2 + 1);
      }
    }
  }
}

export function streetArea(t: Topology): number {
  return t.areaOf[occIndex(0, 0)]!;
}

export function topology(ctx: Ctx): Topology {
  if (!ctx.w.topo) ctx.w.topo = buildTopology(ctx);
  return ctx.w.topo;
}

export function areaAt(t: Topology, floor: number, x: number): number {
  if (floor < MIN_FLOOR || floor >= MIN_FLOOR + FLOOR_COUNT) return -1;
  const tile = Math.min(LOT_W - 1, Math.max(0, Math.floor(x)));
  return t.areaOf[occIndex(floor, tile)]!;
}

export function roomReachable(ctx: Ctx, r: Room, staff = false): boolean {
  const t = topology(ctx);
  const a = areaAt(t, r.floor, doorX(r));
  if (a < 0) return false;
  return (t.reach[a]! & (staff ? 2 : 1)) !== 0;
}
