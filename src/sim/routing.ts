// Route planning: constrained Dijkstra over transit nodes. Costs are static estimates so that
// cached routes are a pure function of topology (determinism across save/load).
import { LOT_W, STAFF_PUBLIC_LIFT_PENALTY, WALK_SPEED, fi } from './constants';
import {
  EF_NOW, EF_STAFF_ONLY, EK_ESC, EK_LIFT, EK_STAIRS, S_ESC, S_STAIRS, STATES, areaAt, topology,
} from './topology';
import type { Topology } from './topology';
import type { Leg, LegKind } from './types';
import type { Ctx } from './world';

export interface Route {
  legs: Leg[];
  cost: number;
  stairs: number;
  esc: number;
  lifts: number;
}

const KIND_OF: LegKind[] = ['stairs', 'esc', 'lift'];

function heapPush(t: Topology, size: number, key: number, val: number): number {
  if (size >= t.heapKey.length) {
    const nk = new Float64Array(t.heapKey.length * 2); nk.set(t.heapKey); t.heapKey = nk;
    const nv = new Int32Array(t.heapVal.length * 2); nv.set(t.heapVal); t.heapVal = nv;
  }
  const hk = t.heapKey, hv = t.heapVal;
  let i = size;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (hk[p]! < key || (hk[p] === key && hv[p]! <= val)) break;
    hk[i] = hk[p]!; hv[i] = hv[p]!; i = p;
  }
  hk[i] = key; hv[i] = val;
  return size + 1;
}

function heapPop(t: Topology, size: number): number {
  const hk = t.heapKey, hv = t.heapVal;
  const n = size - 1;
  const key = hk[n]!, val = hv[n]!;
  let i = 0;
  for (;;) {
    let c = 2 * i + 1;
    if (c >= n) break;
    if (c + 1 < n && (hk[c + 1]! < hk[c]! || (hk[c + 1] === hk[c] && hv[c + 1]! < hv[c]!))) c++;
    if (hk[c]! > key || (hk[c] === key && hv[c]! >= val)) break;
    hk[i] = hk[c]!; hv[i] = hv[c]!; i = c;
  }
  hk[i] = key; hv[i] = val;
  return n;
}

const walkCost = (dx: number): number => Math.abs(dx) / WALK_SPEED;

/**
 * Plan a route from (f0,x0) to (f1,x1). Returns null when no route exists.
 * `staff` may use service lifts and change lifts anywhere.
 */
export function planRoute(ctx: Ctx, f0: number, x0: number, f1: number, x1: number, staff: boolean): Route | null {
  const t = topology(ctx);
  const a0 = areaAt(t, f0, x0);
  const a1 = areaAt(t, f1, x1);
  if (a0 < 0 || a1 < 0) return null;
  const staffPenalty = staff && t.staffLifts;
  let best = Infinity;
  let bestState = -1;
  if (a0 === a1) { best = walkCost(x1 - x0); bestState = -2; }
  if (t.nodeCount > 0 && t.areaNodes[a0]!.length > 0) {
    const stamp = ++t.curStamp;
    const { dist, prev, via } = t;
    let hs = 0;
    const relax = (st: number, d: number, from: number, edge: number): void => {
      if (t.stamp[st] === stamp && dist[st]! <= d) return;
      t.stamp[st] = stamp; dist[st] = d; prev[st] = from; via[st] = edge;
      hs = heapPush(t, hs, d, st);
    };
    for (const n of t.areaNodes[a0]!) relax(n * STATES, walkCost(t.nX[n]! - x0), -1, -1);
    while (hs > 0) {
      const d = t.heapKey[0]!, st = t.heapVal[0]!;
      hs = heapPop(t, hs);
      if (d >= best) break;
      if (dist[st]! < d) continue;
      const n = (st / STATES) | 0;
      let rem = st - n * STATES;
      const sf = (rem / (S_ESC * 2)) | 0; rem -= sf * S_ESC * 2;
      const ef = rem >> 1;
      const l = rem & 1;
      const area = t.nArea[n]!;
      if (area === a1) {
        const c = d + walkCost(x1 - t.nX[n]!);
        if (c < best) { best = c; bestState = st; }
      }
      const nx = t.nX[n]!;
      for (const m of t.areaNodes[area]!) {
        if (m === n) continue;
        relax(m * STATES + sf * S_ESC * 2 + ef * 2 + l, d + walkCost(t.nX[m]! - nx), st, -1);
      }
      for (let e = t.eStart[n]!; e < t.eStart[n + 1]!; e++) {
        const fl = t.eFlags[e]!;
        if (!(fl & EF_NOW)) continue;
        if (!staff && fl & EF_STAFF_ONLY) continue;
        const to = t.eTo[e]!;
        const k = t.eKind[e]!;
        const nd = d + t.eCost[e]! + (staffPenalty && k === EK_LIFT && !(fl & EF_STAFF_ONLY) ? STAFF_PUBLIC_LIFT_PENALTY : 0);
        if (k === EK_STAIRS) { if (sf + 1 < S_STAIRS) relax(to * STATES + (sf + 1) * S_ESC * 2 + ef * 2, nd, st, e); }
        else if (k === EK_ESC) { if (ef + 1 < S_ESC) relax(to * STATES + sf * S_ESC * 2 + (ef + 1) * 2, nd, st, e); }
        else {
          if (l === 1 && !staff && !t.concourseFloor[fi(t.nFloor[n]!)]) continue;
          relax(to * STATES + sf * S_ESC * 2 + ef * 2 + 1, nd, st, e);
        }
      }
    }
  }
  if (bestState === -1) return null;
  const legs: Leg[] = [];
  let stairs = 0, esc = 0, lifts = 0;
  if (bestState >= 0) {
    // collect transit edges backwards
    const chain: number[] = [];
    let st = bestState;
    while (st >= 0) {
      const e = t.via[st]!;
      if (e >= 0) chain.push(e);
      st = t.prev[st]!;
    }
    chain.reverse();
    for (const e of chain) {
      // find the edge's source node: the node owning edge e
      const src = edgeSource(t, e);
      const sf = t.nFloor[src]!;
      const sx = t.nX[src]!;
      legs.push({ k: 'walk', id: -1, from: sf, to: sf, x: sx });
      const to = t.eTo[e]!;
      const kind = KIND_OF[t.eKind[e]!]!;
      if (kind === 'stairs') stairs += Math.abs(t.nFloor[to]! - sf);
      else if (kind === 'esc') esc += Math.abs(t.nFloor[to]! - sf);
      else lifts++;
      legs.push({ k: kind, id: t.eId[e]!, from: sf, to: t.nFloor[to]!, x: t.nX[to]! });
    }
  }
  legs.push({ k: 'walk', id: -1, from: f1, to: f1, x: Math.min(LOT_W - 0.01, Math.max(0, x1)) });
  return { legs: compact(legs), cost: best, stairs, esc, lifts };
}

function edgeSource(t: Topology, e: number): number {
  // binary search eStart
  let lo = 0, hi = t.nodeCount - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (t.eStart[mid]! <= e) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** drop zero-length walks and merge consecutive walks */
function compact(legs: Leg[]): Leg[] {
  const out: Leg[] = [];
  for (const l of legs) {
    const last = out[out.length - 1];
    if (l.k === 'walk' && last && last.k === 'walk') { out[out.length - 1] = l; continue; }
    out.push(l);
  }
  return out;
}

/** Cached route lookup keyed by a caller-provided key (e.g. room ids). */
export function routeCached(ctx: Ctx, key: string, f0: number, x0: number, f1: number, x1: number, staff: boolean): Route | null {
  const k = staff ? 's' + key : key;
  const hit = ctx.w.routes.get(k);
  if (hit !== undefined) return hit;
  const r = planRoute(ctx, f0, x0, f1, x1, staff);
  if (ctx.w.routes.size > 60000) ctx.w.routes.clear();
  ctx.w.routes.set(k, r);
  return r;
}

/** Uncached searches allowed per tick for people re-planning from where they stand (see routeShared). */
export const PLAN_BUDGET = 10;
export const DEFERRED = Symbol('deferred');

/**
 * Like routeCached, for people planning from an arbitrary standing position (dropped by a demolished
 * lift, stranded, turned away). Cache hits are free; only misses count against PLAN_BUDGET per tick, and
 * anyone over budget gets DEFERRED so a mass re-plan after a building change is spread over a few
 * ticks instead of landing in one step. Which person is deferred is a function of state order only.
 */
export function routeShared(ctx: Ctx, key: string, f0: number, x0: number, f1: number, x1: number, staff: boolean): Route | null | typeof DEFERRED {
  const k = staff ? 's' + key : key;
  const hit = ctx.w.routes.get(k);
  if (hit !== undefined) return hit;
  const b = ctx.w.planBudget;
  if (b.tick !== ctx.s.tick) { b.tick = ctx.s.tick; b.used = 0; b.deferred = 0; }
  if (b.used >= PLAN_BUDGET) { b.deferred++; return DEFERRED; }
  b.used++;
  return routeCached(ctx, key, f0, x0, f1, x1, staff);
}

/** Ticks a deferred person waits: the queue of deferred people drains PLAN_BUDGET searches per tick. */
export function deferDelay(ctx: Ctx): number {
  return 1 + Math.floor(ctx.w.planBudget.deferred / PLAN_BUDGET);
}

export const legKindOf = (k: number): LegKind => KIND_OF[k] ?? 'walk';
export { EK_LIFT, EK_ESC, EK_STAIRS };
