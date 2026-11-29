// Staff behaviour: cleaners (linen rooms), guards (security desks), porters (recycling rooms),
// and the city inspector.
import { HOUSEKEEPING_REACH, SECURITY_REACH, TICKS_PER_HOUR } from './constants';
import { atHour, dayOf, hourF } from './clock';
import { hashFloat } from './rng';
import { roomReachable } from './topology';
import type { Incident, Person, Room } from './types';
import type { Ctx } from './world';
import { doorX, shaftX } from './world';
import { removePerson, retryDelay, startTrip } from './people';
import { kindIndex } from './index-cache';
import { finishInspection } from './incidents';

const H = TICKS_PER_HOUR;
const CLEAN_TICKS = 20;
const COLLECT_TICKS = 8;

function onDuty(ctx: Ctx, p: Person): boolean {
  if (p.role === 'guard') return true;
  if (ctx.s.policies.staffOvertime && p.role === 'cleaner') return true;
  const h = hourF(ctx.s.tick);
  return p.role === 'cleaner' ? h >= 7 && h < 19 : h >= 6 && h < 22;
}

function goOffDuty(ctx: Ctx, p: Person): void {
  for (const r of ctx.s.rooms) if (r.claimedBy === p.id) r.claimedBy = -1;
  p.task = -1;
  if (p.loc !== 'offsite') {
    if (!startTrip(ctx, p, -1, 'leave')) p.next = ctx.s.tick + retryDelay(ctx, p);
    return;
  }
  const start = p.role === 'cleaner' ? 7 : 6;
  const day = dayOf(ctx.s.tick);
  const today = atHour(ctx.s.tick, start);
  p.next = (ctx.s.tick < today ? today : today + 24 * H) + Math.floor(hashFloat(p.seed, day, 1, 2) * 20);
}

function goBase(ctx: Ctx, p: Person, base: Room): void {
  if (p.loc === 'room' && p.room === base.id) { p.next = ctx.s.tick + 20; return; }
  if (!startTrip(ctx, p, base.id, 'none')) p.next = ctx.s.tick + 30;
}

export function decideStaff(ctx: Ctx, p: Person): void {
  if (p.role === 'inspector') { decideInspector(ctx, p); return; }
  const s = ctx.s;
  const base = p.home >= 0 ? ctx.w.roomById.get(p.home) : undefined;
  if (!base) {
    if (p.loc === 'offsite') removePerson(ctx, p);
    else if (!startTrip(ctx, p, -1, 'leave')) p.next = s.tick + retryDelay(ctx, p);
    return;
  }
  if (!onDuty(ctx, p)) { goOffDuty(ctx, p); return; }
  switch (p.role) {
    case 'cleaner': decideCleaner(ctx, p, base); return;
    case 'porter': decidePorter(ctx, p, base); return;
    case 'guard': decideGuard(ctx, p, base); return;
    default:
  }
}

function decideCleaner(ctx: Ctx, p: Person, base: Room): void {
  const s = ctx.s;
  // finishing a room?
  if (p.loc === 'room' && p.task >= 0 && p.room === p.task) {
    const r = ctx.w.roomById.get(p.task);
    if (r) {
      r.dirty = false;
      r.claimedBy = -1;
      ctx.ev.push({ type: 'roomCleaned', roomId: r.id });
    }
    p.task = -1;
  }
  let best: Room | null = null;
  let bd = Infinity;
  for (const k of ['hotel_room', 'hotel_suite'] as const) {
    for (const r of kindIndex(ctx, k)) {
      if (!r.dirty || r.claimedBy >= 0 || r.members.length || r.closedUntil > s.tick) continue;
      if (Math.abs(r.floor - base.floor) > HOUSEKEEPING_REACH) continue;
      if (!roomReachable(ctx, r, true)) continue;
      const d = Math.abs(r.floor - p.floor) * 4 + Math.abs(doorX(r) - p.x) / 10;
      if (d < bd) { bd = d; best = r; }
    }
  }
  if (best) {
    best.claimedBy = p.id;
    p.task = best.id;
    if (!startTrip(ctx, p, best.id, 'clean')) { best.claimedBy = -1; p.task = -1; p.next = s.tick + 30; }
    return;
  }
  goBase(ctx, p, base);
}

function decidePorter(ctx: Ctx, p: Person, base: Room): void {
  const s = ctx.s;
  if (p.loc === 'room' && p.task >= 0 && p.room === p.task) {
    const r = ctx.w.roomById.get(p.task);
    if (r) { r.wasteDays = 0; r.claimedBy = -1; }
    p.task = -1;
    goBase(ctx, p, base);
    return;
  }
  if (p.loc === 'room' && p.room === base.id) {
    let best: Room | null = null;
    for (const k of ['diner', 'cafe', 'grocer', 'shop'] as const) {
      for (const r of kindIndex(ctx, k)) {
        if (r.wasteDays < 1 || r.claimedBy >= 0) continue;
        if (!best || r.wasteDays > best.wasteDays) best = r;
      }
    }
    if (best && roomReachable(ctx, best, true)) {
      best.claimedBy = p.id;
      p.task = best.id;
      if (!startTrip(ctx, p, best.id, 'collect')) { best.claimedBy = -1; p.task = -1; p.next = s.tick + 60; }
      return;
    }
    p.next = s.tick + 60;
    return;
  }
  goBase(ctx, p, base);
}

/** Room a guard should head to for an incident, or null. */
export function incidentTarget(ctx: Ctx, inc: Incident): Room | null {
  if (inc.kind === 'fire' || inc.kind === 'pipe') return inc.roomId >= 0 ? ctx.w.roomById.get(inc.roomId) ?? null : null;
  if (inc.kind === 'breakdown') {
    const sh = ctx.w.shaftById.get(inc.shaftId);
    if (!sh) return null;
    let best: Room | null = null, bd = Infinity;
    for (const r of ctx.s.rooms) {
      if (r.floor !== inc.floor) continue;
      const d = Math.abs(doorX(r) - shaftX(sh));
      if (d < bd) { bd = d; best = r; }
    }
    return best;
  }
  return null;
}

function decideGuard(ctx: Ctx, p: Person, base: Room): void {
  const s = ctx.s;
  // currently responding?
  if (p.task >= 0) {
    const inc = s.incidents.find((i) => i.id === p.task);
    if (!inc) { p.task = -1; }
    else {
      const target = incidentTarget(ctx, inc);
      if (target && !(p.loc === 'room' && p.room === target.id)) {
        if (!startTrip(ctx, p, target.id, 'respond')) { inc.responder = -1; p.task = -1; p.next = s.tick + 30; }
        return;
      }
      p.next = Math.max(s.tick + 10, Math.min(inc.end, s.tick + 60));
      return;
    }
  }
  // any incident nearby without a responder?
  for (const inc of s.incidents) {
    if (inc.responder >= 0 || inc.responded) continue;
    if (inc.kind !== 'fire' && inc.kind !== 'breakdown' && inc.kind !== 'pipe') continue;
    if (Math.abs(inc.floor - base.floor) > SECURITY_REACH) continue;
    const target = incidentTarget(ctx, inc);
    if (!target || !roomReachable(ctx, target, true)) continue;
    inc.responder = p.id;
    p.task = inc.id;
    if (!startTrip(ctx, p, target.id, 'respond')) { inc.responder = -1; p.task = -1; p.next = s.tick + 30; }
    return;
  }
  if (p.loc === 'room' && p.room === base.id) {
    // occasional patrol
    if (hashFloat(p.seed, s.tick, 5, 5) < 0.35) {
      const cands = s.rooms.filter((r) => Math.abs(r.floor - base.floor) <= SECURITY_REACH && r.id !== base.id && r.kind !== 'stairs' && r.kind !== 'escalator');
      if (cands.length) {
        const r = cands[Math.floor(hashFloat(p.seed, s.tick, 6, 6) * cands.length)]!;
        if (roomReachable(ctx, r, true) && startTrip(ctx, p, r.id, 'patrol')) return;
      }
    }
    p.next = s.tick + Math.round(H * (1 + hashFloat(p.seed, s.tick, 7, 7)));
    return;
  }
  goBase(ctx, p, base);
}

export function onStaffEnter(ctx: Ctx, p: Person, r: Room): void {
  const s = ctx.s;
  switch (p.role) {
    case 'cleaner':
      p.next = r.id === p.task ? s.tick + CLEAN_TICKS : s.tick + 1;
      return;
    case 'porter':
      p.next = r.id === p.task ? s.tick + COLLECT_TICKS : s.tick + 1;
      return;
    case 'guard': {
      if (p.task >= 0) {
        const inc = s.incidents.find((i) => i.id === p.task);
        if (inc && !inc.responded) {
          inc.responded = true;
          // response shortens the incident
          const left = inc.end - s.tick;
          inc.end = s.tick + Math.max(10, Math.round(left * (inc.kind === 'fire' ? 0.3 : 0.4)));
        }
        p.next = inc ? Math.max(s.tick + 5, inc.end) : s.tick + 1;
        return;
      }
      p.next = r.id === p.home ? s.tick + 1 : s.tick + 12;
      return;
    }
    case 'inspector':
      p.next = s.tick + 16;
      return;
    default:
      p.next = s.tick + 1;
  }
}

function decideInspector(ctx: Ctx, p: Person): void {
  while (p.plan.length) {
    const id = p.plan.shift()!;
    const r = ctx.w.roomById.get(id);
    if (!r) continue;
    if (p.loc === 'room' && p.room === id) continue;
    if (startTrip(ctx, p, id, 'inspect')) return;
  }
  // done: grade and leave
  finishInspection(ctx, p);
  if (p.loc === 'offsite') { removePerson(ctx, p); return; }
  if (!startTrip(ctx, p, -1, 'leave')) removePerson(ctx, p);
}
