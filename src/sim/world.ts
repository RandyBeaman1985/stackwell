// Derived caches. Everything here is rebuilt from GameState (after load or on change) and is
// never serialised. Nothing here may hold information that is not a pure function of state.
import { FLOOR_COUNT, LOT_W, MIN_FLOOR, fi } from './constants';
import type { Car, GameState, Person, Room, Shaft, SimEvent } from './types';
import type { Topology } from './topology';

export interface World {
  roomById: Map<number, Room>;
  shaftById: Map<number, Shaft>;
  personById: Map<number, Person>;
  carById: Map<number, { shaft: Shaft; car: Car }>;
  /** occupancy per (floor, tile): 0 empty, >0 room id, <0 -(shaft id) */
  occ: Int32Array;
  /** lazily rebuilt transit topology */
  topo: Topology | null;
  /** route cache keyed by origin/destination, cleared with topology */
  routes: Map<string, import('./routing').Route | null>;
  /** noise level per room id (derived from layout) */
  noise: Map<number, number> | null;
  /** rooms by kind (derived, cleared with topology) */
  byKind: Map<import('./types').RoomKind, Room[]> | null;
  /** people pending removal this tick */
  removeQueue: number;
  /** bumped on every topology change; the route cache is only valid for the version it was built at */
  topoVersion: number;
  /** uncached position-based route searches spent this tick (derived, reset every tick) */
  planBudget: { tick: number; used: number; deferred: number };
}

/** Simulation context passed to every system. */
export interface Ctx {
  s: GameState;
  w: World;
  ev: SimEvent[];
}

export const occIndex = (floor: number, x: number): number => fi(floor) * LOT_W + x;

export function createWorld(s: GameState): World {
  const w: World = {
    roomById: new Map(), shaftById: new Map(), personById: new Map(), carById: new Map(),
    occ: new Int32Array(FLOOR_COUNT * LOT_W), topo: null, routes: new Map(), noise: null, byKind: null, removeQueue: 0,
    topoVersion: 0, planBudget: { tick: -1, used: 0, deferred: 0 },
  };
  for (const r of s.rooms) indexRoom(w, r);
  for (const sh of s.shafts) indexShaft(w, sh);
  for (const p of s.people) w.personById.set(p.id, p);
  return w;
}

export function indexRoom(w: World, r: Room): void {
  w.roomById.set(r.id, r);
  for (let f = r.floor; f < r.floor + r.h; f++) {
    for (let x = r.x; x < r.x + r.w; x++) w.occ[occIndex(f, x)] = r.id;
  }
}

export function unindexRoom(w: World, r: Room): void {
  w.roomById.delete(r.id);
  for (let f = r.floor; f < r.floor + r.h; f++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const i = occIndex(f, x);
      if (w.occ[i] === r.id) w.occ[i] = 0;
    }
  }
}

export function indexShaft(w: World, sh: Shaft): void {
  w.shaftById.set(sh.id, sh);
  for (let f = sh.bottom; f <= sh.top; f++) {
    for (let x = sh.x; x < sh.x + sh.w; x++) w.occ[occIndex(f, x)] = -sh.id;
  }
  for (const c of sh.cars) w.carById.set(c.id, { shaft: sh, car: c });
}

export function unindexShaft(w: World, sh: Shaft): void {
  w.shaftById.delete(sh.id);
  for (let f = MIN_FLOOR; f < MIN_FLOOR + FLOOR_COUNT; f++) {
    for (let x = sh.x; x < sh.x + sh.w; x++) {
      const i = occIndex(f, x);
      if (w.occ[i] === -sh.id) w.occ[i] = 0;
    }
  }
  for (const c of sh.cars) w.carById.delete(c.id);
}

export function reindexShaft(w: World, sh: Shaft): void {
  unindexShaft(w, sh);
  indexShaft(w, sh);
}

/** Call after anything that changes routes: builds, lift settings, outages, breakdowns, periods. */
export function invalidateTopology(w: World): void {
  w.topo = null;
  w.topoVersion++;
  w.routes.clear();
  w.noise = null;
  w.byKind = null;
}

export const doorX = (r: Room): number => r.x + r.w / 2;
export const shaftX = (sh: Shaft): number => sh.x + sh.w / 2;

export function hasSlab(s: GameState, floor: number, x: number): boolean {
  if (floor < MIN_FLOOR || floor > MIN_FLOOR + FLOOR_COUNT - 1 || x < 0 || x >= LOT_W) return false;
  return s.slab[fi(floor)]![x] === 1;
}

export function nextId(s: GameState): number {
  return s.nextId++;
}
