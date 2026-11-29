// Daily rhythm: per-role plans (generated lazily per day from role + weekday + seeded jitter),
// destination choice, and what happens on entering a room.
import { TICKS_PER_DAY, TICKS_PER_HOUR, TICKS_PER_MINUTE } from './constants';
import { atHour, dayOf, hourF, isWeekend, weekdayIndex } from './clock';
import { earn, priceOf } from './economy';
import { bump } from './mood';
import { hashFloat } from './rng';
import { ROOM_DEFS, capacityOf, isFood } from './rooms';
import { decideStaff, onStaffEnter } from './staff';
import { roomReachable } from './topology';
import type { Activity, LedgerCategory, Person, Room, RoomKind } from './types';
import { PersonFlag, PlanCode } from './types';
import type { Ctx } from './world';
import { removePerson, retryDelay, startTrip } from './people';
import { kindIndex } from './index-cache';

const H = TICKS_PER_HOUR;

/** Opening hours [open, close) in hours per kind; null = always open. */
const HOURS: Partial<Record<RoomKind, [number, number]>> = {
  cafe: [7, 18], diner: [11, 23], shop: [10, 21], grocer: [8, 22], gym: [6, 22], garden: [6, 22],
  clinic: [8, 20], beacon: [10, 23], hall: [18, 22.5],
};

export function isOpen(ctx: Ctx, r: Room): boolean {
  const hrs = HOURS[r.kind];
  if (!hrs) return true;
  const h = hourF(ctx.s.tick);
  let close = hrs[1];
  if (ctx.s.policies.quietHours && (r.kind === 'diner' || r.kind === 'beacon') && close > 22) close = 22;
  if (r.kind === 'hall' && !showToday(ctx.s.tick)) return false;
  return h >= hrs[0] && h < close;
}

export const openHours = (k: RoomKind): [number, number] | null => HOURS[k] ?? null;

/** Concert hall shows Wednesday–Sunday. */
export const showToday = (tick: number): boolean => weekdayIndex(tick) >= 2;

const jit = (p: Person, day: number, k: number): number => hashFloat(p.seed, day, k, 0x5eed);

// ───────────────────────────── plans ─────────────────────────────

function push(plan: number[], hour: number, day: number, target: number): void {
  plan.push(day * TICKS_PER_DAY + Math.round(hour * H), target);
}

function workerPlan(p: Person, day: number): number[] {
  const plan: number[] = [];
  const wd = day % 7;
  const weekend = wd >= 5;
  if (weekend && !(wd === 5 && jit(p, day, 1) < 0.08)) return plan;
  const arrive = weekend ? 9.5 + jit(p, day, 2) * 1.5 : 7 + jit(p, day, 2) * 2.5;
  const leave = weekend ? 14 + jit(p, day, 3) * 2 : 16.5 + jit(p, day, 3) * 2.5;
  push(plan, arrive, day, PlanCode.Home);
  if (!weekend && jit(p, day, 4) < 0.8) {
    const lunch = 11.5 + jit(p, day, 5) * 1.75;
    const back = lunch + 0.5 + jit(p, day, 6) * 0.5;
    push(plan, lunch, day, PlanCode.Lunch);
    push(plan, back, day, PlanCode.Home);
  }
  if (p.flags & PersonFlag.Unwell) push(plan, leave - 1.2, day, PlanCode.Clinic), push(plan, leave - 0.2, day, PlanCode.Home);
  if (jit(p, day, 7) < 0.18) {
    push(plan, leave, day, PlanCode.Errand);
    push(plan, leave + 0.75 + jit(p, day, 8) * 0.5, day, PlanCode.Out);
  } else {
    push(plan, leave, day, PlanCode.Out);
  }
  return plan;
}

function residentPlan(p: Person, day: number): number[] {
  const plan: number[] = [];
  const weekend = day % 7 >= 5;
  if (p.flags & PersonFlag.Unwell) {
    push(plan, 9 + jit(p, day, 20) * 2, day, PlanCode.Clinic);
    push(plan, 12, day, PlanCode.Home);
  }
  if (!weekend) {
    if (jit(p, day, 1) < 0.72) {
      const out = 7 + jit(p, day, 2) * 3;
      const back = 17 + jit(p, day, 3) * 4;
      if (!(p.flags & PersonFlag.Unwell)) push(plan, out, day, PlanCode.Out);
      else push(plan, 13, day, PlanCode.Out);
      push(plan, back, day, PlanCode.Home);
      if (jit(p, day, 4) < 0.45 && back < 20.5) {
        const e = back + 0.4 + jit(p, day, 5) * 0.6;
        push(plan, e, day, PlanCode.Errand);
        push(plan, e + 0.6 + jit(p, day, 6) * 0.6, day, PlanCode.Home);
      }
    } else {
      const e = 10 + jit(p, day, 7) * 5;
      push(plan, e, day, PlanCode.Errand);
      push(plan, e + 0.7 + jit(p, day, 8) * 0.8, day, PlanCode.Home);
      if (jit(p, day, 9) < 0.4) {
        push(plan, 18 + jit(p, day, 10) * 1.5, day, PlanCode.Dinner);
        push(plan, 20.5 + jit(p, day, 11), day, PlanCode.Home);
      }
    }
  } else {
    const n = 1 + Math.floor(jit(p, day, 12) * 3);
    let t = 9.5 + jit(p, day, 13) * 2;
    for (let i = 0; i < n && t < 20; i++) {
      const evening = t >= 17.5;
      push(plan, t, day, evening ? PlanCode.Dinner : jit(p, day, 14 + i) < 0.2 ? PlanCode.Out : PlanCode.Errand);
      const dur = 0.75 + jit(p, day, 20 + i) * 1.5;
      push(plan, t + dur, day, PlanCode.Home);
      t += dur + 1 + jit(p, day, 30 + i) * 2.5;
    }
  }
  sortPlan(plan);
  return plan;
}

function sortPlan(plan: number[]): void {
  const pairs: [number, number][] = [];
  for (let i = 0; i < plan.length; i += 2) pairs.push([plan[i]!, plan[i + 1]!]);
  pairs.sort((a, b) => a[0] - b[0]);
  plan.length = 0;
  for (const [t, c] of pairs) plan.push(t, c);
}

/** Guests get a fixed two-day plan at booking time. */
export function guestPlan(p: Person, day: number, room: number, suite: boolean): number[] {
  const plan: number[] = [];
  const ci = 15 + jit(p, day, 1) * 6.5;
  push(plan, ci, day, room);
  if (jit(p, day, 2) < (suite ? 0.8 : 0.6) && ci < 20.5) {
    const d = Math.max(ci + 0.6, 18 + jit(p, day, 3) * 2);
    push(plan, d, day, PlanCode.Dinner);
    push(plan, d + 1 + jit(p, day, 4) * 0.8, day, room);
  }
  const co = 7 + jit(p, day, 5) * 4;
  push(plan, co, day + 1, PlanCode.Checkout);
  return plan;
}

function planFor(p: Person, day: number): number[] {
  switch (p.role) {
    case 'worker': return workerPlan(p, day);
    case 'resident': return residentPlan(p, day);
    default: return [];
  }
}

// ───────────────────────────── destination choice ─────────────────────────────

type Weights = [RoomKind, number][];

const ERRAND_DAY: Weights = [['grocer', 3], ['cafe', 2], ['shop', 2], ['gym', 2], ['garden', 1.2], ['diner', 0.6]];
const ERRAND_EVENING: Weights = [['grocer', 2.5], ['gym', 2], ['diner', 2], ['shop', 1.5], ['garden', 0.8]];
const WORKER_ERRAND: Weights = [['gym', 3], ['shop', 2], ['grocer', 1.5], ['diner', 1], ['cafe', 1]];

/** Pick a room of the given kinds: reachable, open, not full, nearby, with seeded variety. */
export function pickRoom(ctx: Ctx, p: Person, kinds: Weights, salt: number): Room | null {
  const s = ctx.s;
  let total = 0;
  for (const [k, wgt] of kinds) if (kindIndex(ctx, k).length) total += wgt;
  if (total <= 0) return null;
  let roll = hashFloat(p.seed, s.tick, salt, 11) * total;
  let chosen: RoomKind | null = null;
  for (const [k, wgt] of kinds) {
    if (!kindIndex(ctx, k).length) continue;
    roll -= wgt;
    if (roll <= 0) { chosen = k; break; }
  }
  const order: RoomKind[] = chosen ? [chosen, ...kinds.map((k) => k[0]).filter((k) => k !== chosen)] : kinds.map((k) => k[0]);
  for (const k of order) {
    const r = nearestOf(ctx, p, k, salt);
    if (r) return r;
  }
  return null;
}

function nearestOf(ctx: Ctx, p: Person, kind: RoomKind, salt: number): Room | null {
  const list = kindIndex(ctx, kind);
  if (!list.length) return null;
  const s = ctx.s;
  let best: Room | null = null;
  let bestScore = Infinity;
  for (const r of list) {
    const cap = capacityOf(r);
    if (r.closedUntil > s.tick || !isOpen(ctx, r)) continue;
    if (cap > 0 && r.occupants >= cap) continue;
    if (!roomReachable(ctx, r)) continue;
    const score = Math.abs(r.floor - p.floor) * 3 + Math.abs(r.x + r.w / 2 - p.x) / 12 + (cap ? (r.occupants / cap) * 6 : 0)
      + hashFloat(p.seed, r.id, salt, s.tick >> 8) * 6 + (100 - r.sat) / 25;
    if (score < bestScore) { bestScore = score; best = r; }
  }
  return best;
}

function resolve(ctx: Ctx, p: Person, code: number): { dest: number; activity: Activity } | null {
  const w = ctx.w;
  if (code >= 0) return w.roomById.has(code) ? { dest: code, activity: p.role === 'guest' ? 'stay' : 'home' } : null;
  switch (code) {
    case PlanCode.Out: return { dest: -1, activity: 'leave' };
    case PlanCode.Checkout: return { dest: -1, activity: 'checkout' };
    case PlanCode.Home: {
      if (p.home >= 0 && w.roomById.has(p.home)) return { dest: p.home, activity: p.role === 'worker' ? 'work' : 'home' };
      return { dest: -1, activity: 'leave' };
    }
    case PlanCode.Lunch: {
      const r = pickRoom(ctx, p, [['cafe', 3], ['diner', 2]], 3);
      if (r) return { dest: r.id, activity: 'lunch' };
      const hadFood = kindIndex(ctx, 'cafe').length + kindIndex(ctx, 'diner').length > 0;
      bump(ctx, p, -1.5, 'amenity', hadFood ? 'Lunch spots were full or closed' : 'No lunch spot in the tower');
      return null; // skip lunch, stay put
    }
    case PlanCode.Dinner: {
      const r = pickRoom(ctx, p, [['diner', 3], ['cafe', 1]], 5);
      if (r) return { dest: r.id, activity: 'dine' };
      return { dest: -1, activity: 'dine' };
    }
    case PlanCode.Errand: {
      const evening = hourF(ctx.s.tick) >= 17;
      const r = pickRoom(ctx, p, p.role === 'worker' ? WORKER_ERRAND : evening ? ERRAND_EVENING : ERRAND_DAY, 7);
      if (r) return { dest: r.id, activity: activityFor(r.kind) };
      return p.role === 'worker' ? { dest: -1, activity: 'leave' } : null;
    }
    case PlanCode.Clinic: {
      const r = pickRoom(ctx, p, [['clinic', 1]], 9);
      if (r) return { dest: r.id, activity: 'clinic' };
      if (p.flags & PersonFlag.Unwell) {
        p.flags &= ~PersonFlag.Unwell;
        if (ROOM_DEFS.clinic.charter <= ctx.s.charter.level) bump(ctx, p, -6, 'clinic', 'Felt unwell and had to cross town to a clinic');
      }
      return null;
    }
    default: return null;
  }
}

export function activityFor(k: RoomKind): Activity {
  switch (k) {
    case 'cafe': return 'cafe';
    case 'diner': return 'dine';
    case 'shop': case 'grocer': return 'shop';
    case 'gym': return 'gym';
    case 'garden': return 'garden';
    case 'hall': return 'concert';
    case 'beacon': return 'observe';
    case 'clinic': return 'clinic';
    default: return 'errand';
  }
}

// ───────────────────────────── decisions ─────────────────────────────

/** Called when tick >= p.next for people who are offsite, in a room, or idle. */
export function decide(ctx: Ctx, p: Person): void {
  const s = ctx.s;
  if (p.role === 'cleaner' || p.role === 'guard' || p.role === 'porter' || p.role === 'inspector') {
    decideStaff(ctx, p);
    return;
  }
  // idle mid-trip (dropped by a building change or turned away): resume
  if (p.loc === 'idle') {
    const resumeDest = p.dest >= 0 && ctx.w.roomById.has(p.dest) ? p.dest : -1;
    const leaving = p.flags & PersonFlag.Leaving || p.activity === 'leave' || p.activity === 'checkout' || resumeDest >= 0;
    if (leaving || p.plan.length === 0) {
      if (!startTrip(ctx, p, resumeDest, p.activity)) p.next = s.tick + retryDelay(ctx, p);
      return;
    }
  }
  if ((p.flags & PersonFlag.Leaving) && p.loc !== 'offsite') {
    if (!startTrip(ctx, p, -1, 'leave')) p.next = s.tick + retryDelay(ctx, p);
    return;
  }
  const day = dayOf(s.tick);
  if (p.planDay >= 0 && p.planDay !== day && (p.loc === 'offsite' || p.loc === 'room')) {
    p.plan = planFor(p, day);
    p.planDay = day;
  } else if (p.planDay === -2) {
    p.plan = planFor(p, day);
    p.planDay = day;
  }
  // execute every overdue step; only the latest overdue one actually moves the person
  while (p.plan.length >= 2 && p.plan[0]! <= s.tick) {
    const code = p.plan[1]!;
    p.plan.splice(0, 2);
    // skip stale steps if a later one is also due
    if (p.plan.length >= 2 && p.plan[0]! <= s.tick && code !== PlanCode.Checkout) continue;
    const step = resolve(ctx, p, code);
    if (!step) continue;
    if (step.dest >= 0 && p.loc === 'room' && p.room === step.dest) continue;
    if (step.dest < 0 && p.loc === 'offsite') {
      if (step.activity === 'checkout') { checkout(ctx, p); removePerson(ctx, p); return; }
      continue;
    }
    if (step.activity === 'checkout') checkout(ctx, p);
    if (!startTrip(ctx, p, step.dest, step.activity)) {
      if (step.activity === 'checkout' || p.role === 'visitor') { removePerson(ctx, p); return; }
      if (p.loc === 'idle') { p.next = s.tick + retryDelay(ctx, p); return; }
      continue;
    }
    break;
  }
  if (p.loc === 'offsite' || p.loc === 'room') {
    if (p.plan.length >= 2) p.next = Math.max(s.tick + 1, p.plan[0]!);
    else if (p.role === 'visitor' || p.role === 'guest') {
      if (p.loc === 'room' && p.role === 'visitor') { p.plan.push(s.tick + 1, PlanCode.Out); p.next = s.tick + 1; }
      else if (p.loc === 'offsite') removePerson(ctx, p);
      else p.next = s.tick + H;
    } else p.next = (day + 1) * TICKS_PER_DAY + Math.round(5.5 * H) + Math.floor(jit(p, day, 99) * H);
  } else if (p.loc === 'idle' && p.next <= s.tick) {
    p.next = s.tick + retryDelay(ctx, p);
  }
}

function checkout(ctx: Ctx, p: Person): void {
  const room = ctx.w.roomById.get(p.home);
  if (room) {
    const i = room.members.indexOf(p.id);
    if (i >= 0) room.members.splice(i, 1);
    if (room.members.length === 0) {
      room.dirty = true;
      ctx.ev.push({ type: 'guestCheckOut', roomId: room.id });
    }
  }
  p.home = -1;
  p.flags |= PersonFlag.Leaving;
}

const STAY: Partial<Record<RoomKind, [number, number]>> = {
  cafe: [20, 40], diner: [45, 80], shop: [20, 50], grocer: [15, 30], gym: [45, 75], garden: [25, 45],
  clinic: [60, 110], beacon: [35, 70], parking: [1, 2],
};

function categoryOf(k: RoomKind): LedgerCategory {
  switch (k) {
    case 'gym': return 'gym';
    case 'hall': case 'beacon': return 'tickets';
    case 'clinic': return 'clinic';
    case 'parking': return 'parking';
    default: return 'sales';
  }
}

export function onEnter(ctx: Ctx, p: Person, r: Room): void {
  const s = ctx.s;
  const def = ROOM_DEFS[r.kind];
  if (p.role === 'cleaner' || p.role === 'guard' || p.role === 'porter' || p.role === 'inspector') {
    onStaffEnter(ctx, p, r);
    return;
  }
  if (r.id === p.home) {
    if (def.hotel && !(p.flags & PersonFlag.CheckedIn)) {
      p.flags |= PersonFlag.CheckedIn;
      earn(ctx, r, priceOf(r) / Math.max(1, def.capacity), 'hotel');
      if (r.dirty) bump(ctx, p, -15, 'dirt', 'Checked into an uncleaned room');
      else bump(ctx, p, 2, 'home', 'Fresh, clean room');
      ctx.ev.push({ type: 'guestCheckIn', roomId: r.id });
    }
    p.next = p.plan.length >= 2 ? p.plan[0]! : s.tick;
    return;
  }
  if (def.commercial && r.kind !== 'parking') {
    earn(ctx, r, priceOf(r), categoryOf(r.kind));
    r.customersToday++;
    r.customersWeek++;
    if (p.role === 'visitor' && !(p.flags & PersonFlag.Counted)) {
      p.flags |= PersonFlag.Counted;
      s.stats.visitorsToday++;
    }
    const sat = r.sat;
    bump(ctx, p, sat >= 60 ? 3 : sat >= 40 ? 1 : -2, 'amenity', `${sat >= 40 ? 'Enjoyed' : 'Disappointed by'} the ${def.name.toLowerCase()}`);
  }
  if (r.kind === 'clinic' && p.flags & PersonFlag.Unwell) {
    p.flags &= ~PersonFlag.Unwell;
    bump(ctx, p, 6, 'clinic', 'Treated at the clinic');
  }
  if (r.kind === 'garden') bump(ctx, p, 4, 'garden', 'A quiet moment in the sky garden');
  if (p.role === 'visitor' && s.incidents.length && s.incidents.some((i) => i.kind === 'lantern')) bump(ctx, p, 4, 'festival', 'Made it to Lantern Night');
  if (p.role === 'visitor') {
    // visitors stay a while then follow their plan (next stop or leave)
    const st = STAY[r.kind];
    const stay = r.kind === 'hall' ? 0 : st ? (st[0] + jit(p, r.id, 41) * (st[1] - st[0])) * TICKS_PER_MINUTE : 30 * TICKS_PER_MINUTE;
    if (p.plan.length < 2 || p.plan[0]! < s.tick + stay) {
      if (p.plan.length >= 2 && p.plan[0]! < s.tick + stay) { p.plan[0] = s.tick + Math.round(stay); }
      else if (p.plan.length < 2) p.plan.push(s.tick + Math.round(stay), PlanCode.Out);
    }
  }
  p.next = p.plan.length >= 2 ? Math.max(s.tick + 1, p.plan[0]!) : s.tick + 30 * TICKS_PER_MINUTE;
}

export function onTurnedAway(ctx: Ctx, p: Person, r: Room, why: string): void {
  const def = ROOM_DEFS[r.kind];
  r.turnedAway++;
  if (p.role === 'cleaner' || p.role === 'guard' || p.role === 'porter' || p.role === 'inspector') {
    p.next = ctx.s.tick + 10;
    p.dest = -1;
    return;
  }
  bump(ctx, p, why === 'full' ? -4 : -3, why === 'full' ? 'full' : 'amenity', `The ${def.name.toLowerCase()} was ${why}`);
  if (p.role === 'visitor') {
    p.flags |= PersonFlag.Leaving;
    p.plan.length = 0;
    p.dest = -1;
    p.activity = 'leave';
    if (!startTrip(ctx, p, -1, 'leave')) removePerson(ctx, p);
    return;
  }
  // go back home if there is one, else leave
  const home = p.home >= 0 && p.home !== r.id && ctx.w.roomById.has(p.home) ? p.home : -1;
  p.dest = home;
  p.activity = home >= 0 ? 'home' : 'leave';
  if (!startTrip(ctx, p, home, p.activity)) p.next = ctx.s.tick + retryDelay(ctx, p);
}

/** Daily: a few people feel unwell (more when unhappy). */
export function rollUnwell(ctx: Ctx): void {
  const s = ctx.s;
  const day = dayOf(s.tick);
  for (const p of s.people) {
    if (p.role !== 'worker' && p.role !== 'resident') continue;
    const pr = 0.004 + (p.mood < 30 ? 0.01 : 0);
    if (hashFloat(p.seed, day, 77, 1) < pr) p.flags |= PersonFlag.Unwell;
  }
}

export const isWeekendNow = (ctx: Ctx): boolean => isWeekend(ctx.s.tick);
export const hourStart = (ctx: Ctx, h: number): number => atHour(ctx.s.tick, h);
export { isFood };
