// Building rules: validation with precise reasons, placement, resize, demolish.
import {
  CONCOURSE_FLOORS, DEMOLISH_REFUND, LOT_W, MAX_FLOOR, MIN_FLOOR, SLAB_COST, fi,
} from './constants';
import { book, fmt } from './economy';
import { hash4 } from './rng';
import { ROOM_DEFS, shaftCost } from './rooms';
import { newCar, newRoom, newShaft } from './state';
import type { CarveRecord, CommandResult, ReasonCode, Room, RoomKind, Shaft, ShaftKind } from './types';
import type { Ctx } from './world';
import { indexRoom, indexShaft, invalidateTopology, occIndex, reindexShaft, unindexRoom, unindexShaft } from './world';
import { onRoomRemoved, onShaftRangeChanged, onShaftRemoved, onCarRemoved } from './people';
import { lobbyFloor } from './lifts';

export interface Pending {
  floor: number;
  x0: number;
  x1: number;
  h: number;
}

export interface Placement {
  ok: boolean;
  reason: ReasonCode | null;
  text: string;
  cost: number;
  w: number;
  h: number;
  /** slab tiles to lay: [floor, x] pairs */
  slab: number[];
  /** set by placeShaft/resizeShaft: the lobby tiles the build carved out (for undo) */
  carve?: CarveRecord | null;
}

const fail = (reason: ReasonCode, text: string, w = 0, h = 1): Placement => ({ ok: false, reason, text, cost: 0, w, h, slab: [] });

export const floorName = (f: number): string => (f < 0 ? `B${-f}` : f === 0 ? 'street level' : `floor ${f}`);

function pendingOcc(pending: readonly Pending[], f: number, x: number): boolean {
  for (const p of pending) if (f >= p.floor && f < p.floor + p.h && x >= p.x0 && x < p.x1) return true;
  return false;
}

function pendingSlab(pending: readonly Pending[], f: number, x: number): boolean {
  return pendingOcc(pending, f, x);
}

function slabAt(ctx: Ctx, f: number, x: number, extra: Set<number>, pending: readonly Pending[]): boolean {
  if (f < MIN_FLOOR || f > MAX_FLOOR) return false;
  return ctx.s.slab[fi(f)]![x] === 1 || extra.has(occIndex(f, x)) || pendingSlab(pending, f, x);
}

export function hasLobby(ctx: Ctx): boolean {
  return ctx.s.rooms.some((r) => r.kind === 'concourse' && r.floor === 0);
}

/** Check slab support for a set of new slab tiles. Returns a failure or null. */
function checkSupport(ctx: Ctx, tiles: number[], pending: readonly Pending[], w: number, h: number): Placement | null {
  const extra = new Set<number>();
  for (let i = 0; i < tiles.length; i += 2) extra.add(occIndex(tiles[i]!, tiles[i + 1]!));
  for (let i = 0; i < tiles.length; i += 2) {
    const f = tiles[i]!, x = tiles[i + 1]!;
    if (f >= 1 && !slabAt(ctx, f - 1, x, extra, pending)) {
      return fail('overhang', `Would overhang: ${floorName(f - 1)} has no floor under tile ${x}. Above ground, a floor cannot stick out past the floor below.`, w, h);
    }
    if (f <= -1 && !slabAt(ctx, f + 1, x, extra, pending)) {
      return fail('widerThanAbove', `Too wide: ${floorName(f + 1)} has no floor over tile ${x}. Below ground, a floor cannot be wider than the floor above.`, w, h);
    }
  }
  return null;
}

/** `forShaft`: concourse tiles count as free (a new shaft carves its doorway out of the lobby). */
function checkOccupied(ctx: Ctx, floor: number, h: number, x: number, w: number, pending: readonly Pending[], ignoreShaft = 0, forShaft = false): Placement | null {
  for (let f = floor; f < floor + h; f++) {
    for (let t = x; t < x + w; t++) {
      const o = ctx.w.occ[occIndex(f, t)]!;
      if (o !== 0 && ignoreShaft > 0 && o === -ignoreShaft) continue;
      if (o > 0 && forShaft && ctx.w.roomById.get(o)!.kind === 'concourse') continue;
      if (o !== 0 || pendingOcc(pending, f, t)) {
        let what = 'something';
        if (o > 0) what = `the ${ROOM_DEFS[ctx.w.roomById.get(o)!.kind].name.toLowerCase()}`;
        else if (o < 0) what = `the ${ROOM_DEFS[ctx.w.shaftById.get(-o)!.kind].name.toLowerCase()} shaft`;
        else what = 'another room in this run';
        return fail('occupied', `Space taken by ${what} on ${floorName(f)}.`, w, h);
      }
    }
  }
  return null;
}

function newSlabTiles(ctx: Ctx, floor: number, h: number, x: number, w: number, pending: readonly Pending[]): number[] {
  const out: number[] = [];
  for (let f = floor; f < floor + h; f++) {
    for (let t = x; t < x + w; t++) {
      if (ctx.s.slab[fi(f)]![t] !== 1 && !pendingSlab(pending, f, t)) out.push(f, t);
    }
  }
  return out;
}

/** Parking bays: B1 bays must share a slab run with a ramp; deeper bays must sit under a connected bay. */
export function parkingConnected(ctx: Ctx, floor: number, x: number, w: number, pending: readonly Pending[] = []): boolean {
  if (floor >= 0) return false;
  const s = ctx.s;
  const ramps = s.rooms.filter((r) => r.kind === 'ramp');
  if (ramps.length === 0) return false;
  const runOf = (f: number, t: number, extraX0: number, extraX1: number): [number, number] => {
    const row = s.slab[fi(f)]!;
    const solid = (i: number): boolean => row[i] === 1 || (f === floor && i >= extraX0 && i < extraX1) || pendingSlab(pending, f, i);
    let a = t, b = t;
    while (a > 0 && solid(a - 1)) a--;
    while (b < LOT_W - 1 && solid(b + 1)) b++;
    return [a, b + 1];
  };
  const [a, b] = runOf(floor, x, x, x + w);
  if (floor === -1) return ramps.some((r) => r.floor === -1 && r.x < b && r.x + r.w > a);
  // deeper: need a connected bay (or ramp) on the floor above overlapping this run
  const above = s.rooms.filter((r) => (r.kind === 'parking' || r.kind === 'ramp') && r.floor === floor + 1 && r.x < b && r.x + r.w > a);
  return above.some((r) => r.kind === 'ramp' || parkingConnected(ctx, r.floor, r.x, r.w));
}

export function validateRoom(ctx: Ctx, kind: RoomKind, floor: number, x: number, wIn: number | undefined, pending: readonly Pending[] = [], cashUsed = 0): Placement {
  const s = ctx.s;
  const def = ROOM_DEFS[kind];
  if (!def || def.lift) return fail('unknownKind', `Unknown room type “${String(kind)}”.`);
  const w = kind === 'concourse' ? Math.floor(wIn ?? 1) : def.w;
  const h = def.h;
  if (!Number.isFinite(floor) || !Number.isFinite(x) || !Number.isInteger(floor) || !Number.isInteger(x) || w < 1) {
    return fail('invalidArgs', 'Placement needs whole-number floor, tile and width.', w, h);
  }
  if (def.charter > s.charter.level) return fail('locked', `${def.name} unlocks with charter ${def.charter}.`, w, h);
  if (x < 0 || x + w > LOT_W) return fail('outOfBounds', `Outside the lot (tiles 0–${LOT_W - 1}).`, w, h);
  const topFloor = floor + h - 1 + (kind === 'stairs' || kind === 'escalator' ? 1 : 0);
  if (floor < MIN_FLOOR) return fail('floorTooLow', `The lot goes down to B${-MIN_FLOOR}.`, w, h);
  if (topFloor > MAX_FLOOR) return fail('floorTooHigh', `The city caps the tower at floor ${MAX_FLOOR}.`, w, h);
  switch (def.zone) {
    case 'concourse':
      if (!CONCOURSE_FLOORS.includes(floor)) return fail('zoneConcourseFloor', 'Concourses go on street level or the sky floors 12, 24, 36 and 48.', w, h);
      break;
    case 'above':
      if (floor < 1) return fail('zoneAboveGroundOnly', `${def.name} must be above street level.`, w, h);
      break;
    case 'basement':
      if (floor > -1) return fail('zoneBasementOnly', `${def.name} goes in a basement.`, w, h);
      break;
    case 'b1':
      if (floor !== -1) return fail('zoneB1Only', `${def.name} goes on floor B1 only.`, w, h);
      break;
    default:
  }
  if (def.minFloor !== null && floor < def.minFloor) return fail('floorTooLow', `${def.name} needs floor ${def.minFloor} or higher.`, w, h);
  if (floor !== 0 && !hasLobby(ctx) && !pending.some((p) => p.floor === 0)) {
    return fail('needsLobby', 'Build a concourse lobby on street level before going up or down.', w, h);
  }
  const occ = checkOccupied(ctx, floor, h, x, w, pending);
  if (occ) return occ;
  const tiles = newSlabTiles(ctx, floor, h, x, w, pending);
  if (kind === 'stairs' || kind === 'escalator') {
    for (let t = x; t < x + w; t++) if (s.slab[fi(floor + 1)]![t] !== 1 && !pendingSlab(pending, floor + 1, t)) tiles.push(floor + 1, t);
  }
  const sup = checkSupport(ctx, tiles, pending, w, h);
  if (sup) return sup;
  if (kind === 'parking' && !parkingConnected(ctx, floor, x, w, pending)) {
    return fail('parkingNotConnected', 'Parking needs a car ramp on B1 in the same run, or a connected bay directly above.', w, h);
  }
  const cost = def.cost * (kind === 'concourse' ? w : 1) + SLAB_COST * (tiles.length / 2);
  if (cost + cashUsed > s.cash) return { ...fail('cash', `Costs ${fmt(cost)}; you have ${fmt(s.cash - cashUsed)}.`, w, h), cost };
  return { ok: true, reason: null, text: `${def.name}: ${fmt(cost)}`, cost, w, h, slab: tiles };
}

export function validateShaft(ctx: Ctx, kind: ShaftKind, x: number, bottom: number, top: number, cars: number, pending: readonly Pending[] = [], cashUsed = 0): Placement {
  const s = ctx.s;
  const def = ROOM_DEFS[kind];
  if (!def || !def.lift) return fail('unknownKind', `Unknown shaft type “${String(kind)}”.`);
  const spec = def.lift;
  const w = def.w;
  const h = top - bottom + 1;
  if (![x, bottom, top, cars].every((v) => Number.isInteger(v))) return fail('invalidArgs', 'Shaft needs whole-number tile, floors and car count.', w, h);
  if (def.charter > s.charter.level) return fail('locked', `${def.name} unlocks with charter ${def.charter}.`, w, h);
  if (x < 0 || x + w > LOT_W) return fail('outOfBounds', `Outside the lot (tiles 0–${LOT_W - 1}).`, w, h);
  if (bottom < MIN_FLOOR) return fail('floorTooLow', `The lot goes down to B${-MIN_FLOOR}.`, w, h);
  if (top > MAX_FLOOR) return fail('floorTooHigh', `The city caps the tower at floor ${MAX_FLOOR}.`, w, h);
  if (top <= bottom) return fail('shaftTooShort', 'A shaft must span at least two floors.', w, h);
  if (h > spec.maxFloors) return fail('shaftTooTall', `${def.name} shafts span at most ${spec.maxFloors} floors.`, w, h);
  if (spec.concourseOnly && bottom < 0) return fail('expressBasement', 'Express lifts never serve basements.', w, h);
  if (cars < spec.minCars || cars > spec.maxCars) {
    return fail(cars < spec.minCars ? 'tooFewCars' : 'tooManyCars', `${def.name}: ${spec.minCars}–${spec.maxCars} cars.`, w, h);
  }
  if ((bottom !== 0 || top !== 0) && !hasLobby(ctx) && !pending.some((p) => p.floor === 0)) {
    return fail('needsLobby', 'Build a concourse lobby on street level before going up or down.', w, h);
  }
  const occ = checkOccupied(ctx, bottom, h, x, w, pending, 0, true);
  if (occ) return occ;
  const tiles = newSlabTiles(ctx, bottom, h, x, w, pending);
  const sup = checkSupport(ctx, tiles, pending, w, h);
  if (sup) return sup;
  const cost = shaftCost(kind, bottom, top, cars) + SLAB_COST * (tiles.length / 2);
  if (cost + cashUsed > s.cash) return { ...fail('cash', `Costs ${fmt(cost)}; you have ${fmt(s.cash - cashUsed)}.`, w, h), cost };
  return { ok: true, reason: null, text: `${def.name}: ${fmt(cost)}`, cost, w, h, slab: tiles };
}

export function validateResize(ctx: Ctx, sh: Shaft, bottom: number, top: number): Placement {
  const def = ROOM_DEFS[sh.kind];
  const spec = def.lift!;
  const h = top - bottom + 1;
  if (!Number.isInteger(bottom) || !Number.isInteger(top)) return fail('invalidArgs', 'Floors must be whole numbers.', sh.w, h);
  if (bottom < MIN_FLOOR) return fail('floorTooLow', `The lot goes down to B${-MIN_FLOOR}.`, sh.w, h);
  if (top > MAX_FLOOR) return fail('floorTooHigh', `The city caps the tower at floor ${MAX_FLOOR}.`, sh.w, h);
  if (top <= bottom) return fail('shaftTooShort', 'A shaft must span at least two floors.', sh.w, h);
  if (h > spec.maxFloors) return fail('shaftTooTall', `${def.name} shafts span at most ${spec.maxFloors} floors.`, sh.w, h);
  if (spec.concourseOnly && bottom < 0) return fail('expressBasement', 'Express lifts never serve basements.', sh.w, h);
  const occ = checkOccupied(ctx, bottom, h, sh.x, sh.w, [], sh.id, true);
  if (occ) return occ;
  const tiles = newSlabTiles(ctx, bottom, h, sh.x, sh.w, []);
  const sup = checkSupport(ctx, tiles, [], sh.w, h);
  if (sup) return sup;
  const added = Math.max(0, sh.bottom - bottom) + Math.max(0, top - sh.top);
  const removed = Math.max(0, bottom - sh.bottom) + Math.max(0, sh.top - top);
  const cost = spec.perFloor * added + SLAB_COST * (tiles.length / 2) - Math.round(spec.perFloor * removed * DEMOLISH_REFUND);
  if (cost > 0 && cost > ctx.s.cash) return { ...fail('cash', `Costs ${fmt(cost)}; you have ${fmt(ctx.s.cash)}.`, sh.w, h), cost };
  return { ok: true, reason: null, text: cost >= 0 ? `Resize: ${fmt(cost)}` : `Resize: refund ${fmt(-cost)}`, cost, w: sh.w, h, slab: tiles };
}

/** Cut concourse tiles out from under a shaft column; refunds the carved tiles. Returns what it did, for undo. */
function carveConcourse(ctx: Ctx, bottom: number, top: number, x: number, w: number): CarveRecord | null {
  const s = ctx.s;
  const rooms: CarveRecord['rooms'] = [];
  let tiles = 0;
  for (let f = bottom; f <= top; f++) {
    for (const r of s.rooms.slice()) {
      if (r.kind !== 'concourse' || r.floor !== f || r.x >= x + w || r.x + r.w <= x) continue;
      const before = JSON.parse(JSON.stringify(r)) as Room;
      const added: number[] = [];
      const a = Math.max(r.x, x), b = Math.min(r.x + r.w, x + w);
      tiles += b - a;
      const per = r.cost / r.w;
      unindexRoom(ctx.w, r);
      const rightW = r.x + r.w - b;
      const leftW = a - r.x;
      if (rightW > 0) {
        const right = newRoom(s.nextId++, 'concourse', f, b, rightW, s.tick, Math.round(per * rightW), r.variant);
        right.name = r.name;
        s.rooms.push(right);
        indexRoom(ctx.w, right);
        added.push(right.id);
      }
      if (leftW > 0) {
        r.w = leftW;
        r.cost = Math.round(per * leftW);
        indexRoom(ctx.w, r);
      } else {
        s.rooms.splice(s.rooms.indexOf(r), 1);
        ctx.ev.push({ type: 'roomDemolished', roomId: r.id, kind: r.kind, floor: r.floor, x: r.x });
      }
      rooms.push({ before, tiles: b - a, added });
    }
  }
  if (!tiles) return null;
  const refund = tiles * ROOM_DEFS.concourse.cost;
  book(ctx, refund, 'refund');
  return { rooms, refund };
}

/**
 * Undo of a carve: put the lobby rooms back exactly as they were. Returns the money to charge back
 * (the refund of the tiles that were restored). A room is skipped if its tiles are no longer free.
 */
export function restoreCarve(ctx: Ctx, rec: CarveRecord | null | undefined): number {
  if (!rec) return 0;
  const s = ctx.s;
  let charge = 0;
  // newest carve first, so a lobby carved twice is rebuilt from its latest remnants outward
  for (let i = rec.rooms.length - 1; i >= 0; i--) {
    const c = rec.rooms[i]!;
    const gone: Room[] = [];
    for (const id of [c.before.id, ...c.added]) {
      const r = ctx.w.roomById.get(id);
      if (r && r.kind === 'concourse') gone.push(r);
    }
    const free = (): boolean => {
      for (let x = c.before.x; x < c.before.x + c.before.w; x++) {
        const o = ctx.w.occ[occIndex(c.before.floor, x)]!;
        if (o !== 0 && !gone.some((g) => g.id === o)) return false;
      }
      return true;
    };
    if (!free()) continue;
    for (const g of gone) {
      unindexRoom(ctx.w, g);
      s.rooms.splice(s.rooms.indexOf(g), 1);
      ctx.ev.push({ type: 'roomDemolished', roomId: g.id, kind: g.kind, floor: g.floor, x: g.x });
    }
    const back = JSON.parse(JSON.stringify(c.before)) as Room;
    s.rooms.push(back);
    indexRoom(ctx.w, back);
    ctx.ev.push({ type: 'roomBuilt', roomId: back.id, kind: back.kind, floor: back.floor, x: back.x });
    charge += c.tiles * ROOM_DEFS.concourse.cost;
  }
  invalidateTopology(ctx.w);
  return charge;
}

/**
 * Undo of a build: take back the floor slab it laid, wherever nothing needs it any more (no room or
 * shaft on it, nothing resting on it, nobody standing on it). Returns how many tiles had to stay.
 */
export function unlaySlab(ctx: Ctx, tiles: readonly number[] | undefined): number {
  if (!tiles || tiles.length === 0) return 0;
  const s = ctx.s;
  const standing = new Set<number>();
  for (const p of s.people) {
    if (p.loc === 'room' || p.loc === 'offsite' || p.loc === 'flight' || p.loc === 'car') continue;
    standing.add(occIndex(p.floor, Math.min(LOT_W - 1, Math.max(0, Math.floor(p.x)))));
  }
  const slabAtF = (f: number, x: number): boolean => f >= MIN_FLOOR && f <= MAX_FLOOR && s.slab[fi(f)]![x] === 1;
  let left: number[] = tiles.slice();
  let changed = true;
  let removed = false;
  while (changed && left.length) {
    changed = false;
    const keep: number[] = [];
    for (let i = 0; i < left.length; i += 2) {
      const f = left[i]!, x = left[i + 1]!;
      const free = ctx.w.occ[occIndex(f, x)] === 0 && !standing.has(occIndex(f, x))
        && !(f >= 0 && slabAtF(f + 1, x)) && !(f <= 0 && slabAtF(f - 1, x));
      if (free && s.slab[fi(f)]![x] === 1) { s.slab[fi(f)]![x] = 0; changed = true; removed = true; } else keep.push(f, x);
    }
    left = keep;
  }
  if (removed) {
    invalidateTopology(ctx.w);
    // the floor may now be split: anyone walking on an affected floor stops and re-plans
    const floors = new Set<number>();
    for (let i = 0; i < tiles.length; i += 2) floors.add(tiles[i]!);
    for (const p of s.people) {
      if (p.loc === 'walk' && floors.has(p.floor)) { p.loc = 'idle'; p.route = null; p.next = s.tick; }
    }
  }
  return left.length / 2;
}

function laySlab(ctx: Ctx, tiles: number[]): void {
  for (let i = 0; i < tiles.length; i += 2) ctx.s.slab[fi(tiles[i]!)]![tiles[i + 1]!] = 1;
}

export function placeRoom(ctx: Ctx, kind: RoomKind, floor: number, x: number, p: Placement, existing: Room | null = null): Room {
  const s = ctx.s;
  laySlab(ctx, p.slab);
  const id = existing ? existing.id : s.nextId++;
  const room = existing ?? newRoom(id, kind, floor, x, p.w, s.tick, p.cost, hash4(s.seed, id, 7, 0) % 3);
  if (existing) { existing.cost = p.cost; }
  s.rooms.push(room);
  indexRoom(ctx.w, room);
  if (p.cost) book(ctx, -p.cost, 'construction');
  invalidateTopology(ctx.w);
  ctx.ev.push({ type: 'roomBuilt', roomId: room.id, kind, floor, x });
  return room;
}

export function placeShaft(ctx: Ctx, kind: ShaftKind, x: number, bottom: number, top: number, cars: number, p: Placement, existing: Shaft | null = null): Shaft {
  const s = ctx.s;
  laySlab(ctx, p.slab);
  p.carve = carveConcourse(ctx, bottom, top, x, ROOM_DEFS[kind].w);
  let sh: Shaft;
  if (existing) {
    sh = existing;
  } else {
    sh = newShaft(s.nextId++, kind, x, bottom, top, s.tick, p.cost);
    for (let i = 0; i < cars; i++) {
      const c = newCar(s.nextId++, bottom, top - bottom + 1);
      sh.cars.push(c);
    }
    for (const c of sh.cars) c.pos = lobbyFloor(sh);
  }
  s.shafts.push(sh);
  indexShaft(ctx.w, sh);
  if (p.cost) book(ctx, -p.cost, 'construction');
  invalidateTopology(ctx.w);
  ctx.ev.push({ type: 'shaftBuilt', shaftId: sh.id, kind });
  return sh;
}

export function demolishRoom(ctx: Ctx, room: Room, refundRate = DEMOLISH_REFUND): number {
  const s = ctx.s;
  onRoomRemoved(ctx, room);
  const i = s.rooms.indexOf(room);
  if (i >= 0) s.rooms.splice(i, 1);
  unindexRoom(ctx.w, room);
  const refund = Math.round(room.cost * refundRate);
  if (refund) book(ctx, refund, 'refund');
  invalidateTopology(ctx.w);
  ctx.ev.push({ type: 'roomDemolished', roomId: room.id, kind: room.kind, floor: room.floor, x: room.x });
  return refund;
}

export function demolishShaft(ctx: Ctx, sh: Shaft, refundRate = DEMOLISH_REFUND): number {
  const s = ctx.s;
  onShaftRemoved(ctx, sh);
  const i = s.shafts.indexOf(sh);
  if (i >= 0) s.shafts.splice(i, 1);
  unindexShaft(ctx.w, sh);
  const refund = Math.round(sh.cost * refundRate);
  if (refund) book(ctx, refund, 'refund');
  invalidateTopology(ctx.w);
  ctx.ev.push({ type: 'shaftDemolished', shaftId: sh.id, kind: sh.kind });
  return refund;
}

/** Change a shaft's range; per-floor arrays are re-based, riders/queues outside are re-homed. */
export function resizeShaft(ctx: Ctx, sh: Shaft, bottom: number, top: number, p: Placement): void {
  laySlab(ctx, p.slab);
  p.carve = carveConcourse(ctx, bottom, top, sh.x, sh.w);
  const oldBottom = sh.bottom;
  const n = top - bottom + 1;
  const remap = <T>(arr: T[], fill: () => T): T[] => {
    const out: T[] = [];
    for (let f = bottom; f <= top; f++) {
      const oi = f - oldBottom;
      out.push(oi >= 0 && oi < arr.length ? arr[oi]! : fill());
    }
    return out;
  };
  onShaftRangeChanged(ctx, sh, bottom, top);
  sh.served = remap(sh.served, () => true);
  sh.queues = remap(sh.queues, () => ({ up: [], down: [] }));
  sh.assignUp = new Array<number>(n).fill(-1);
  sh.assignDown = new Array<number>(n).fill(-1);
  sh.stats.floorWait = remap(sh.stats.floorWait, () => 0);
  for (const c of sh.cars) {
    c.calls = remap(c.calls, () => false);
    c.pos = Math.min(top, Math.max(bottom, c.pos));
    c.target = null;
    if (c.phase === 'moving') c.phase = 'idle';
  }
  sh.bottom = bottom;
  sh.top = top;
  if (sh.home !== null && (sh.home < bottom || sh.home > top)) sh.home = null;
  sh.cost += p.cost;
  reindexShaft(ctx.w, sh);
  if (p.cost > 0) book(ctx, -p.cost, 'construction');
  else if (p.cost < 0) book(ctx, -p.cost, 'refund');
  invalidateTopology(ctx.w);
  ctx.ev.push({ type: 'shaftChanged', shaftId: sh.id });
}

export function addCar(ctx: Ctx, sh: Shaft, charge: boolean): number {
  const spec = ROOM_DEFS[sh.kind].lift!;
  const c = newCar(ctx.s.nextId++, sh.bottom, sh.top - sh.bottom + 1);
  sh.cars.push(c);
  c.pos = lobbyFloor(sh);
  ctx.w.carById.set(c.id, { shaft: sh, car: c });
  if (charge) { book(ctx, -spec.perCar, 'construction'); sh.cost += spec.perCar; }
  invalidateTopology(ctx.w);
  ctx.ev.push({ type: 'shaftChanged', shaftId: sh.id });
  return charge ? spec.perCar : 0;
}

/** Removes the car with the fewest riders (latest on ties). Returns the refund. */
export function removeCar(ctx: Ctx, sh: Shaft, refundRate: number): number {
  const spec = ROOM_DEFS[sh.kind].lift!;
  let idx = sh.cars.length - 1;
  for (let i = sh.cars.length - 1; i >= 0; i--) if (sh.cars[i]!.riders.length < sh.cars[idx]!.riders.length) idx = i;
  const car = sh.cars[idx]!;
  onCarRemoved(ctx, sh, car);
  sh.cars.splice(idx, 1);
  ctx.w.carById.delete(car.id);
  // assignments referred to indices: clear them
  sh.assignUp.fill(-1);
  sh.assignDown.fill(-1);
  const refund = Math.round(spec.perCar * refundRate);
  sh.cost = Math.max(0, sh.cost - spec.perCar);
  if (refund) book(ctx, refund, 'refund');
  invalidateTopology(ctx.w);
  ctx.ev.push({ type: 'shaftChanged', shaftId: sh.id });
  return refund;
}

export const ok = (cost: number, id: number, text: string): CommandResult => ({ ok: true, cost, id, text });
