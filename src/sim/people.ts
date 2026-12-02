// People: spawning/removal, trip execution (walk, flights, lift legs), arrival, re-planning,
// and the hooks that keep people valid when the building changes under them.
import {
  ESC_COMFORT, ESC_TICKS, LOT_W, fi, PARKING_SPACES, STAIR_COMFORT, STAIR_TICKS, TICKS_PER_HOUR, VISITOR_GIVE_UP, WALK_SPEED,
} from './constants';
import { earn, priceOf } from './economy';
import { dequeue, enqueue, recordWait } from './lifts';
import { applyTripEnd, applyWait, bump } from './mood';
import { hashFloat } from './rng';
import { ROOM_DEFS, capacityOf, liftSpecOf } from './rooms';
import { DEFERRED, deferDelay, routeCached, routeShared } from './routing';
import { onEnter, onTurnedAway, decide, isOpen } from './schedule';
import { newPerson } from './state';
import { roomReachable, topology } from './topology';
import type { Activity, Car, Person, Role, Room, Shaft } from './types';
import { PersonFlag } from './types';
import type { Ctx } from './world';
import { doorX, shaftX } from './world';

const STRAND_LIMIT = TICKS_PER_HOUR * 3;
let replanDepth = 0;

export function addPerson(ctx: Ctx, role: Role, home: number): Person {
  const s = ctx.s;
  const id = s.nextId++;
  const p = newPerson(id, role, home, (Math.imul(id, 2654435761) ^ s.seed) >>> 0, s.tick);
  s.people.push(p);
  ctx.w.personById.set(id, p);
  if (home >= 0) ctx.w.roomById.get(home)?.members.push(id);
  return p;
}

/** Detach a person from everything and mark for compaction. */
export function removePerson(ctx: Ctx, p: Person): void {
  if (p.flags & PersonFlag.Gone) return;
  const w = ctx.w;
  detachFromTransit(ctx, p);
  if (p.loc === 'room') {
    const r = w.roomById.get(p.room);
    if (r) r.occupants = Math.max(0, r.occupants - 1);
  }
  if (p.home >= 0) {
    const h = w.roomById.get(p.home);
    if (h) { const i = h.members.indexOf(p.id); if (i >= 0) h.members.splice(i, 1); }
  }
  releaseParking(ctx, p);
  if (p.role === 'cleaner' || p.role === 'porter') {
    for (const r of ctx.s.rooms) if (r.claimedBy === p.id) r.claimedBy = -1;
  }
  if (p.role === 'guard') {
    for (const inc of ctx.s.incidents) if (inc.responder === p.id) inc.responder = -1;
  }
  p.loc = 'offsite';
  p.room = -1;
  p.route = null;
  p.flags |= PersonFlag.Gone;
  w.personById.delete(p.id);
  w.removeQueue++;
}

function releaseParking(ctx: Ctx, p: Person): void {
  if (p.task >= 0 && (p.role === 'worker' || p.role === 'guest' || p.role === 'resident')) {
    const bay = ctx.w.roomById.get(p.task);
    if (bay && bay.kind === 'parking') bay.occupants = Math.max(0, bay.occupants - 1);
    p.task = -1;
  }
}

/** Remove the person from any queue/car/flight they are in (position is left as-is). */
function detachFromTransit(ctx: Ctx, p: Person): void {
  if (p.loc === 'queue') {
    const sh = ctx.w.shaftById.get(p.transit);
    if (sh) dequeue(sh, p);
  } else if (p.loc === 'car') {
    const c = ctx.w.carById.get(p.car);
    if (c) {
      const i = c.car.riders.indexOf(p.id);
      if (i >= 0) c.car.riders.splice(i, 1);
      p.floor = Math.round(c.car.pos);
      p.x = shaftX(c.shaft);
    }
  } else if (p.loc === 'flight') {
    const r = ctx.w.roomById.get(p.transit);
    if (r) r.occupants = Math.max(0, r.occupants - 1);
  }
  p.transit = -1;
  p.car = -1;
}

export function compactPeople(ctx: Ctx): void {
  if (ctx.w.removeQueue === 0) return;
  const arr = ctx.s.people;
  let w = 0;
  for (let i = 0; i < arr.length; i++) {
    const p = arr[i]!;
    if (!(p.flags & PersonFlag.Gone)) arr[w++] = p;
  }
  arr.length = w;
  ctx.w.removeQueue = 0;
}

// ───────────────────────────── trips ─────────────────────────────

const STREET_APPROACH = 8;
const clampX = (x: number): number => Math.min(LOT_W - 0.2, Math.max(0.2, x));
const streetX = (p: Person): number => ((p.seed >>> 3) & 1 ? 0.2 : LOT_W - 0.2);
const streetKey = (p: Person): string => ((p.seed >>> 3) & 1 ? 'L' : 'R');

function findParking(ctx: Ctx): Room | null {
  for (const r of ctx.s.rooms) {
    if (r.kind === 'parking' && r.occupants < PARKING_SPACES && r.closedUntil <= ctx.s.tick && roomReachable(ctx, r)) return r;
  }
  return null;
}

function tramStop(ctx: Ctx): Room | null {
  for (const r of ctx.s.rooms) if (r.kind === 'tram' && r.closedUntil <= ctx.s.tick && roomReachable(ctx, r)) return r;
  return null;
}

const isStaff = (p: Person): boolean => p.role === 'cleaner' || p.role === 'guard' || p.role === 'porter';

/** Route-cache key of a standing position: floor and tile. Starts with 'p'. */
const posKey = (floor: number, x: number): string => `p${floor}:${Math.floor(x)}`;
/** Plans from a position are made from the tile centre so a cached route never depends on who asked first. */
const tileCentre = (x: number): number => Math.floor(x) + 0.5;
/** Cache key for a non-room destination (street side or parking/tram stop). */
const dest1Key = (p: Person, f1: number, x1: number): string => (f1 === 0 && !(p.flags & PersonFlag.Tram) && p.task < 0 ? streetKey(p) : `d${f1}:${x1}`);

/**
 * Delay before a stranded or refused person tries again. Staggered by id so a crowd dropped by one
 * building change does not retry on the same tick, and backing off the longer they stay stranded.
 */
export function retryDelay(ctx: Ctx, p: Person): number {
  const stuck = p.tripStart > 0 ? Math.max(0, ctx.s.tick - p.tripStart) : 0;
  return 20 + (p.id * 7) % 23 + Math.min(120, stuck >> 4);
}

/**
 * Start a trip to room `dest` (or -1 = leave the tower). Returns false (and applies the
 * no-route consequences) when there is no way there right now.
 */
export function startTrip(ctx: Ctx, p: Person, dest: number, activity: Activity): boolean {
  const s = ctx.s;
  const w = ctx.w;
  let f0: number, x0: number, key0: string | null;
  let fromRoom: Room | null = null;
  if (p.loc === 'room') {
    fromRoom = w.roomById.get(p.room) ?? null;
    if (fromRoom) { f0 = fromRoom.floor; x0 = doorX(fromRoom); key0 = 'r' + fromRoom.id; }
    else { f0 = p.floor; x0 = p.x; key0 = posKey(f0, x0); }
  } else if (p.loc === 'offsite') {
    if (dest < 0) return true; // already out
    let entry: Room | null = null;
    if (p.flags & PersonFlag.Tram) entry = tramStop(ctx);
    if (!entry && p.flags & PersonFlag.Drives) {
      entry = findParking(ctx);
      if (entry) {
        entry.occupants++;
        p.task = entry.id;
        earn(ctx, entry, priceOf(entry), 'parking');
        entry.customersToday++;
      } else if (p.role !== 'visitor' && ROOM_DEFS.parking.charter <= s.charter.level) {
        bump(ctx, p, -2, 'amenity', 'No free parking space');
      }
    }
    if (entry) { f0 = entry.floor; x0 = doorX(entry); key0 = (entry.kind === 'tram' ? 't' : 'k') + entry.id; }
    else { f0 = 0; x0 = streetX(p); key0 = streetKey(p); }
  } else {
    f0 = p.floor; x0 = p.x; key0 = posKey(f0, x0);
  }
  let f1: number, x1: number, key1: string;
  const target = dest >= 0 ? w.roomById.get(dest) : undefined;
  if (dest >= 0) {
    if (!target) return false;
    f1 = target.floor; x1 = doorX(target); key1 = 'r' + target.id;
  } else {
    let exit: Room | null = null;
    if (p.task >= 0 && !isStaff(p)) { const bay = w.roomById.get(p.task); if (bay && bay.kind === 'parking') exit = bay; }
    if (!exit && p.flags & PersonFlag.Tram) exit = tramStop(ctx);
    if (exit) { f1 = exit.floor; x1 = doorX(exit); key1 = (exit.kind === 'tram' ? 't' : 'k') + exit.id; }
    else { f1 = 0; x1 = streetX(p); key1 = streetKey(p); }
  }
  const staff = isStaff(p);
  const fromPos = key0.charCodeAt(0) === 112;
  const route = fromPos
    ? routeShared(ctx, key0 + '>' + key1, f0, tileCentre(x0), f1, x1, staff)
    : routeCached(ctx, key0 + '>' + key1, f0, x0, f1, x1, staff);
  if (route === DEFERRED) {
    // too many people re-planning this tick: stand still a moment and try again (not a failure)
    p.loc = 'idle';
    p.dest = dest;
    p.activity = activity;
    p.next = s.tick + deferDelay(ctx);
    return true;
  }
  if (!route) {
    noRoute(ctx, p, target ?? null, fromRoom);
    return false;
  }
  // the street runs along the whole front: people step in/out a few tiles from where they need to be
  let legs = route.legs;
  if (key0 === 'L' || key0 === 'R') x0 = clampX(legs[0]!.x + (key0 === 'L' ? -STREET_APPROACH : STREET_APPROACH));
  if (key1 === 'L' || key1 === 'R') {
    const prevX = legs.length >= 2 ? legs[legs.length - 2]!.x : x0;
    legs = legs.slice();
    legs[legs.length - 1] = { ...legs[legs.length - 1]!, x: clampX(prevX + (key1 === 'L' ? -STREET_APPROACH : STREET_APPROACH)) };
  }
  if (p.loc === 'room' && fromRoom) fromRoom.occupants = Math.max(0, fromRoom.occupants - 1);
  p.room = -1;
  p.route = legs;
  p.leg = -1;
  p.dest = dest;
  p.activity = activity;
  p.tripStart = s.tick;
  p.tripWait = 0;
  p.walked = 0;
  p.floor = f0;
  p.x = x0;
  p.loc = 'walk';
  advanceLeg(ctx, p);
  return true;
}

function noRoute(ctx: Ctx, p: Person, target: Room | null, from: Room | null): void {
  ctx.s.stats.noRouteToday++;
  if (target) target.noRoute++;
  if (from && from !== target) from.noRoute++;
  const home = p.home >= 0 ? ctx.w.roomById.get(p.home) : undefined;
  if (home && home !== target && home !== from) home.noRoute++;
  const where = target ? ROOM_DEFS[target.kind].name.toLowerCase() : 'the street';
  bump(ctx, p, -6, 'noRoute', `Couldn't find a way to the ${where}`);
}

/** Re-plan from the current position to p.dest. */
function replan(ctx: Ctx, p: Person): boolean {
  const w = ctx.w;
  if (p.dest >= 0 && !w.roomById.has(p.dest)) p.dest = p.home >= 0 && w.roomById.has(p.home) && p.home !== p.dest ? p.home : -1;
  let f1: number, x1: number;
  const target = p.dest >= 0 ? w.roomById.get(p.dest)! : null;
  if (target) { f1 = target.floor; x1 = doorX(target); }
  else {
    const bay = p.task >= 0 && !isStaff(p) ? w.roomById.get(p.task) : undefined;
    const tram = p.flags & PersonFlag.Tram ? tramStop(ctx) : null;
    const exit = bay && bay.kind === 'parking' ? bay : tram;
    if (exit) { f1 = exit.floor; x1 = doorX(exit); } else { f1 = 0; x1 = streetX(p); }
  }
  if (replanDepth > 2) { strand(ctx, p); return false; }
  const staff = isStaff(p);
  const key1 = target ? 'r' + target.id : dest1Key(p, f1, x1);
  // shared cache: everyone re-planning from the same tile to the same place pays for one search
  const route = routeShared(ctx, posKey(p.floor, p.x) + '>' + key1, p.floor, tileCentre(p.x), f1, x1, staff);
  if (route === DEFERRED) {
    detachFromTransit(ctx, p);
    p.loc = 'idle';
    p.route = null;
    p.next = ctx.s.tick + deferDelay(ctx);
    return false;
  }
  if (!route) {
    noRoute(ctx, p, target, null);
    strand(ctx, p);
    return false;
  }
  p.route = route.legs;
  p.leg = -1;
  p.loc = 'walk';
  replanDepth++;
  try { advanceLeg(ctx, p); } finally { replanDepth--; }
  return true;
}

/** Stand still on the current floor and retry later. */
function strand(ctx: Ctx, p: Person): void {
  detachFromTransit(ctx, p);
  p.loc = 'idle';
  p.route = null;
  p.next = ctx.s.tick + retryDelay(ctx, p);
}

export function advanceLeg(ctx: Ctx, p: Person): void {
  if (p.flags & PersonFlag.Replan) {
    p.flags &= ~PersonFlag.Replan;
    replan(ctx, p);
    return;
  }
  const legs = p.route;
  if (!legs) { strand(ctx, p); return; }
  p.leg++;
  if (p.leg >= legs.length) { arrive(ctx, p); return; }
  const leg = legs[p.leg]!;
  const w = ctx.w;
  switch (leg.k) {
    case 'walk':
      p.loc = 'walk';
      if (Math.abs(leg.x - p.x) < 1e-6) { advanceLeg(ctx, p); return; }
      p.dir = leg.x > p.x ? 1 : -1;
      return;
    case 'stairs':
    case 'esc': {
      const r = w.roomById.get(leg.id);
      if (!r || r.closedUntil > ctx.s.tick) { replan(ctx, p); return; }
      p.loc = 'flight';
      p.transit = r.id;
      p.prog = 0;
      p.dir = leg.to > leg.from ? 1 : -1;
      r.occupants++;
      return;
    }
    case 'lift': {
      const sh = w.shaftById.get(leg.id);
      if (!sh || !liftLegValid(ctx, sh, leg.from, leg.to)) { replan(ctx, p); return; }
      if (p.flags & PersonFlag.ShaftChosen) p.flags &= ~PersonFlag.ShaftChosen;
      else {
        // spread load over parallel shafts serving the same trip
        const alt = parallelShaft(ctx, p, sh, leg.from, leg.to);
        if (alt) {
          const ax = shaftX(alt);
          const rest = legs.slice(p.leg + 1);
          p.route = [...legs.slice(0, p.leg), { k: 'walk', id: -1, from: leg.from, to: leg.from, x: ax }, { ...leg, id: alt.id, x: ax }, ...rest];
          p.flags |= PersonFlag.ShaftChosen;
          p.loc = 'walk';
          p.dir = ax > p.x ? 1 : -1;
          return;
        }
      }
      enqueue(ctx.s, sh, p, leg.from, leg.to > leg.from ? 1 : -1);
      p.waitStart = ctx.s.tick;
      return;
    }
  }
}

/** Waiting load at a stop: people queued per working car. */
function stopLoad(sh: Shaft, floor: number, dir: number): number {
  const q = sh.queues[floor - sh.bottom];
  if (!q) return Infinity;
  let cars = 0;
  for (const c of sh.cars) if (c.phase !== 'broken') cars++;
  if (!cars) return Infinity;
  const spec = liftSpecOf(sh);
  return ((dir > 0 ? q.up.length : q.down.length) + 1) / (cars * spec.capacity) * (12 + (sh.top - sh.bottom) / spec.speed);
}

/** A nearby shaft serving the same leg with clearly shorter expected wait, or null. */
function parallelShaft(ctx: Ctx, p: Person, sh: Shaft, from: number, to: number): Shaft | null {
  const s = ctx.s;
  const dir = to > from ? 1 : -1;
  const staff = isStaff(p);
  const x0 = shaftX(sh);
  let best: Shaft | null = null;
  let bestScore = stopLoad(sh, from, dir);
  if (bestScore < 2) return null;
  for (const o of s.shafts) {
    if (o === sh) continue;
    const ox = shaftX(o);
    if (Math.abs(ox - x0) > 10) continue;
    if (!staff && ROOM_DEFS[o.kind].lift!.staffOnly) continue;
    if (!liftLegValid(ctx, o, from, to)) continue;
    const score = stopLoad(o, from, dir) + Math.abs(ox - x0) / WALK_SPEED;
    if (score + 2 < bestScore) { bestScore = score; best = o; }
  }
  return best;
}

function liftLegValid(ctx: Ctx, sh: Shaft, from: number, to: number): boolean {
  if (from < sh.bottom || from > sh.top || to < sh.bottom || to > sh.top) return false;
  const mask = topology(ctx).liveStops.get(sh.id);
  return !!mask && mask[from - sh.bottom] === 1 && mask[to - sh.bottom] === 1;
}

function arrive(ctx: Ctx, p: Person): void {
  const s = ctx.s;
  const w = ctx.w;
  let flights = 0;
  if (p.route) for (const l of p.route) if (l.k === 'stairs') flights += Math.abs(l.to - l.from);
  applyTripEnd(ctx, p, flights);
  s.stats.tripsToday++;
  s.stats.waitEma = s.stats.waitEma * 0.995 + p.tripWait * 0.005;
  if (p.home >= 0) {
    const h = w.roomById.get(p.home);
    if (h) h.waitEma = h.waitEma * 0.85 + p.tripWait * 0.15;
  }
  p.route = null;
  p.leg = 0;
  p.transit = -1;
  if (p.dest >= 0) {
    const r = w.roomById.get(p.dest);
    if (!r) { p.loc = 'idle'; p.next = s.tick; return; }
    p.floor = r.floor;
    p.x = doorX(r);
    const why = refuseEntry(ctx, p, r);
    if (why) {
      p.loc = 'idle';
      p.next = s.tick;
      onTurnedAway(ctx, p, r, why);
      return;
    }
    p.loc = 'room';
    p.room = r.id;
    r.occupants++;
    p.x = r.x + 0.5 + hashFloat(p.seed, r.id, 3, 0) * Math.max(0, r.w - 1);
    ctx.ev.push({ type: 'personArrived', personId: p.id, roomId: r.id });
    onEnter(ctx, p, r);
    return;
  }
  // left the tower
  if (p.task >= 0 && !isStaff(p)) {
    const bay = w.roomById.get(p.task);
    if (bay && bay.kind === 'parking') { bay.occupants = Math.max(0, bay.occupants - 1); }
    p.task = -1;
  }
  p.loc = 'offsite';
  p.room = -1;
  if (p.role === 'visitor' || p.role === 'inspector' || (p.flags & PersonFlag.Leaving) || p.activity === 'checkout' || p.home < 0) {
    removePerson(ctx, p);
    return;
  }
  if (p.next < s.tick) p.next = s.tick;
}

/** Why `p` cannot enter `r` right now, or '' if they can. */
function refuseEntry(ctx: Ctx, p: Person, r: Room): string {
  const s = ctx.s;
  if (r.closedUntil > s.tick && p.role !== 'guard') return r.closedReason || 'closed';
  const def = ROOM_DEFS[r.kind];
  if (r.id === p.home) return '';
  // staff and the inspector use the service door: no opening hours, no queue for a full venue
  if (p.role === 'cleaner' || p.role === 'porter' || p.role === 'guard' || p.role === 'inspector') return '';
  if (def.commercial || r.kind === 'garden') {
    if (!isOpen(ctx, r)) return 'closed';
    if (r.occupants >= capacityOf(r)) return 'full';
  }
  return '';
}

// ───────────────────────────── per-tick movement ─────────────────────────────

export function stepPeople(ctx: Ctx): void {
  const s = ctx.s;
  const people = s.people;
  const tick = s.tick;
  for (let i = 0; i < people.length; i++) {
    const p = people[i]!;
    if (p.flags & PersonFlag.Gone) continue;
    switch (p.loc) {
      case 'walk': {
        const leg = p.route ? p.route[p.leg] : undefined;
        if (!leg) { strand(ctx, p); break; }
        const dx = leg.x - p.x;
        if (dx <= WALK_SPEED && dx >= -WALK_SPEED) {
          p.walked += dx < 0 ? -dx : dx;
          p.x = leg.x;
          advanceLeg(ctx, p);
        } else {
          p.x += dx > 0 ? WALK_SPEED : -WALK_SPEED;
          p.walked += WALK_SPEED;
        }
        break;
      }
      case 'flight': {
        const r = ctx.w.roomById.get(p.transit);
        const leg = p.route ? p.route[p.leg] : undefined;
        if (!r || !leg) { finishFlight(ctx, p, r, leg?.to ?? p.floor, leg?.x ?? p.x); break; }
        const stairs = r.kind === 'stairs';
        const comfort = stairs ? STAIR_COMFORT : ESC_COMFORT;
        const base = stairs ? STAIR_TICKS : ESC_TICKS;
        const crowd = r.occupants > comfort ? (r.occupants - comfort) / comfort : 0;
        p.prog += 1 / (base * (1 + crowd));
        if (p.prog >= 1) {
          if (crowd > 0.5) bump(ctx, p, -1.5, 'crowd', stairs ? 'Crowded stairwell' : 'Crowded escalator');
          finishFlight(ctx, p, r, leg.to, leg.x);
        }
        break;
      }
      case 'queue':
        if (p.role === 'visitor' && p.floor === 0 && tick - p.waitStart > VISITOR_GIVE_UP && ((tick + p.id) & 7) === 0) {
          const sh = ctx.w.shaftById.get(p.transit);
          if (sh) dequeue(sh, p);
          p.transit = -1;
          bump(ctx, p, -10, 'wait', 'Gave up waiting for the lift');
          p.flags |= PersonFlag.Leaving;
          p.loc = 'idle';
          p.plan.length = 0;
          if (!startTrip(ctx, p, -1, 'leave')) removePerson(ctx, p);
        }
        break;
      case 'car':
        break;
      default:
        if (tick >= p.next) {
          if (p.loc === 'idle' && tick - p.tripStart > STRAND_LIMIT && p.tripStart > 0) {
            // staff escort stranded people out after a few hours
            bump(ctx, p, -10, 'noRoute', 'Stranded for hours and had to be escorted out');
            p.tripStart = 0;
            if (p.role === 'visitor' || p.role === 'guest' || p.role === 'inspector' || p.home < 0) { removePerson(ctx, p); break; }
            p.loc = 'offsite';
            p.next = tick + TICKS_PER_HOUR;
            break;
          }
          decide(ctx, p);
        }
    }
  }
}

function finishFlight(ctx: Ctx, p: Person, r: Room | undefined, to: number, x: number): void {
  if (r) r.occupants = Math.max(0, r.occupants - 1);
  p.floor = to;
  p.x = x;
  p.prog = 0;
  p.transit = -1;
  p.loc = 'walk';
  advanceLeg(ctx, p);
}

// ───────────────────────────── lift callbacks ─────────────────────────────

export function onBoard(ctx: Ctx, p: Person, sh: Shaft, car: Car, i: number): void {
  const s = ctx.s;
  const wait = s.tick - p.waitStart;
  p.tripWait += wait;
  recordWait(sh, i + sh.bottom, wait);
  s.stats.waitSum += wait;
  s.stats.waitCount++;
  applyWait(ctx, p, wait, s.policies.lobbyMusic && p.floor === 0);
  const cap = liftSpecOf(sh).capacity;
  if (car.riders.length > cap * 0.85 && cap >= 10) bump(ctx, p, -1.5, 'crowd', 'Packed lift car');
  p.loc = 'car';
  p.car = car.id;
  p.transit = sh.id;
  p.x = shaftX(sh);
}

export function onAlight(ctx: Ctx, p: Person, sh: Shaft, _car: Car, floor: number): void {
  p.loc = 'walk';
  p.car = -1;
  p.transit = -1;
  p.floor = floor;
  p.x = shaftX(sh);
  advanceLeg(ctx, p);
}

// ───────────────────────────── building-change hooks ─────────────────────────────

export function dropPerson(ctx: Ctx, p: Person, floor: number, x: number): void {
  dropAt(ctx, p, floor, x);
}

function dropAt(ctx: Ctx, p: Person, floor: number, x: number): void {
  p.loc = 'idle';
  p.floor = floor;
  p.x = Math.min(LOT_W - 0.2, Math.max(0.2, x));
  p.transit = -1;
  p.car = -1;
  p.route = null;
  p.next = ctx.s.tick;
  if (p.tripStart <= 0) p.tripStart = ctx.s.tick;
}

export function onRoomRemoved(ctx: Ctx, room: Room): void {
  const s = ctx.s;
  for (const p of s.people) {
    if (p.flags & PersonFlag.Gone) continue;
    if (p.loc === 'room' && p.room === room.id) {
      dropAt(ctx, p, room.floor, doorX(room));
    } else if (p.loc === 'flight' && p.transit === room.id) {
      const leg = p.route ? p.route[p.leg] : undefined;
      p.prog = 0;
      dropAt(ctx, p, leg ? leg.to : p.floor, leg ? leg.x : p.x);
    } else if ((p.loc === 'walk' || p.loc === 'queue' || p.loc === 'car') && p.route) {
      if (p.dest === room.id || p.route.some((l, i) => i > p.leg && l.id === room.id && (l.k === 'stairs' || l.k === 'esc'))) {
        p.flags |= PersonFlag.Replan;
        if (p.loc === 'walk') { p.loc = 'idle'; p.route = null; p.next = s.tick; }
      }
    }
    if (p.task === room.id) {
      if (p.role === 'worker' || p.role === 'guest' || p.role === 'resident') p.task = -1; // parked car bay gone
    }
    if (p.dest === room.id && p.loc === 'idle') p.dest = -1;
  }
  // members leave the tower
  for (const id of room.members.slice()) {
    const p = ctx.w.personById.get(id);
    if (!p) continue;
    p.home = -1;
    p.flags |= PersonFlag.Leaving;
    p.plan.length = 0;
    p.planDay = -1;
    if (p.loc === 'offsite') removePerson(ctx, p);
    else { p.dest = -1; p.activity = 'leave'; if (p.loc === 'idle') p.next = s.tick; else p.flags |= PersonFlag.Replan; }
  }
  room.members.length = 0;
  room.occupants = 0;
  for (const inc of s.incidents) if (inc.roomId === room.id) inc.roomId = -1;
}

/**
 * Floor slab went away (bare floor that held nothing up any more): anyone standing on a removed tile steps to the
 * nearest floor left on that storey (or, if the storey is gone, down to the street), and anyone walking on an affected
 * storey re-plans, since the floor may now be split.
 */
export function onSlabRemoved(ctx: Ctx, tiles: readonly number[]): void {
  const s = ctx.s;
  const floors = new Set<number>();
  for (let i = 0; i < tiles.length; i += 2) floors.add(tiles[i]!);
  for (const p of s.people) {
    if (p.flags & PersonFlag.Gone) continue;
    if ((p.loc !== 'walk' && p.loc !== 'idle' && p.loc !== 'queue') || p.floor === 0 || !floors.has(p.floor)) continue;
    const row = s.slab[fi(p.floor)]!;
    const t = Math.min(LOT_W - 1, Math.max(0, Math.floor(p.x)));
    if (row[t] === 1) {
      if (p.loc === 'walk') { p.loc = 'idle'; p.route = null; p.next = s.tick; }
      continue;
    }
    detachFromTransit(ctx, p);
    let u = -1;
    for (let d = 1; d < LOT_W && u < 0; d++) {
      if (t - d >= 0 && row[t - d] === 1) u = t - d;
      else if (t + d < LOT_W && row[t + d] === 1) u = t + d;
    }
    if (u >= 0) dropAt(ctx, p, p.floor, u + 0.5);
    else dropAt(ctx, p, 0, p.x);
  }
}

function dropRiders(ctx: Ctx, sh: Shaft, car: Car, filter: (p: Person) => boolean): void {
  const floor = Math.round(car.pos);
  const keep: number[] = [];
  for (const id of car.riders) {
    const p = ctx.w.personById.get(id);
    if (!p) continue;
    if (!filter(p)) { keep.push(id); continue; }
    dropAt(ctx, p, floor, shaftX(sh));
    p.flags &= ~PersonFlag.Replan;
    p.next = ctx.s.tick;
  }
  car.riders = keep;
}

function dropQueue(ctx: Ctx, sh: Shaft, i: number): void {
  const q = sh.queues[i];
  if (!q) return;
  for (const list of [q.up, q.down]) {
    for (const id of list) {
      const p = ctx.w.personById.get(id);
      if (p) dropAt(ctx, p, sh.bottom + i, p.x);
    }
    list.length = 0;
  }
}

export function onShaftRemoved(ctx: Ctx, sh: Shaft): void {
  for (let i = 0; i < sh.queues.length; i++) dropQueue(ctx, sh, i);
  for (const c of sh.cars) dropRiders(ctx, sh, c, () => true);
}

export function onShaftRangeChanged(ctx: Ctx, sh: Shaft, bottom: number, top: number): void {
  for (let i = 0; i < sh.queues.length; i++) {
    const f = sh.bottom + i;
    if (f < bottom || f > top) dropQueue(ctx, sh, i);
  }
  for (const c of sh.cars) {
    const outside = c.pos < bottom || c.pos > top;
    dropRiders(ctx, sh, c, (p) => {
      const leg = p.route ? p.route[p.leg] : undefined;
      return outside || !leg || leg.to < bottom || leg.to > top;
    });
  }
}

export function onCarRemoved(ctx: Ctx, sh: Shaft, car: Car): void {
  dropRiders(ctx, sh, car, () => true);
  if (sh.cars.length <= 1) {
    // last car: nobody can be served any more
    for (let i = 0; i < sh.queues.length; i++) dropQueue(ctx, sh, i);
  }
}

/** Everyone waiting at this shaft re-plans (mode turned off, floor unserved, all cars broken). */
export function flushShaftQueues(ctx: Ctx, sh: Shaft, onlyIndex = -1): void {
  for (let i = 0; i < sh.queues.length; i++) if (onlyIndex < 0 || i === onlyIndex) dropQueue(ctx, sh, i);
}

export function evacuateCar(ctx: Ctx, sh: Shaft, car: Car): void {
  car.pos = Math.round(car.pos);
  dropRiders(ctx, sh, car, () => true);
}

export { isStaff };
