// Outside visitors: shoppers, diners, café customers, gym day-passes, observatory guests and
// concert crowds. Demand per room is sublinear in the number of rooms of a kind, and daily
// visitors are capped near a budget set by how many people live, work and stay in the tower, so
// no single commercial room type can be spammed for population or profit.
import { DEMAND_MULT, HALL_CAPACITY, TICKS_PER_HOUR, VISITORS_PER_OCCUPANT, VISITOR_BASE } from './constants';
import { atHour, hourOf } from './clock';
import { kindIndex } from './index-cache';
import { addPerson } from './people';
import { chance, rand } from './rng';
import { commissionSum } from './rooms';
import { isOpen, showToday } from './schedule';
import { roomReachable } from './topology';
import type { RentLevel, Room, RoomKind } from './types';
import { PersonFlag, PlanCode } from './types';
import type { Ctx } from './world';

const H = TICKS_PER_HOUR;

/** Base outside visitors per hour for the first room of a kind, by hour of day. */
const RATES: Partial<Record<RoomKind, Record<number, number>>> = {
  cafe: { 7: 4, 8: 7, 9: 6, 10: 4, 11: 4, 12: 7, 13: 6, 14: 4, 15: 4, 16: 3, 17: 2 },
  diner: { 11: 2, 12: 4, 13: 3, 14: 1, 17: 2, 18: 5, 19: 7, 20: 6, 21: 3, 22: 1 },
  shop: { 10: 3, 11: 4, 12: 4, 13: 4, 14: 4, 15: 4, 16: 4, 17: 5, 18: 5, 19: 4, 20: 2 },
  grocer: { 8: 1, 9: 1.5, 10: 1.5, 11: 1.5, 12: 2, 13: 1.5, 14: 1.5, 15: 1.5, 16: 2, 17: 2.5, 18: 2.5, 19: 2, 20: 1.5, 21: 1 },
  gym: { 6: 1, 7: 1.5, 8: 1, 12: 1, 17: 1.5, 18: 2, 19: 1.5, 20: 1 },
  beacon: { 10: 12, 11: 14, 12: 15, 13: 15, 14: 15, 15: 15, 16: 17, 17: 18, 18: 20, 19: 21, 20: 21, 21: 18, 22: 12 },
  clinic: { 9: 0.4, 11: 0.4, 14: 0.4, 16: 0.4, 18: 0.3 },
};

const PRICE_PULL: Record<RentLevel, number> = { budget: 1.3, fair: 1, premium: 0.78, luxe: 0.58 };

export function cityFactor(ctx: Ctx): number {
  const s = ctx.s;
  const tram = kindIndex(ctx, 'tram').some((r) => roomReachable(ctx, r)) ? 1.35 : 1;
  // a Landmark tower is a destination in itself
  const landmark = s.charter.level >= 5 ? 1.25 : 1;
  return (0.4 + 0.6 * s.charter.level) * DEMAND_MULT[s.difficulty] * (0.4 + s.stats.reputation / 80) * tram * landmark * (1 + commissionSum(s.commissions, 'visitors'));
}

function spawnVisitor(ctx: Ctx, target: Room, at: number, tramOk: boolean, parkOk: boolean, secondStop: boolean): void {
  const p = addPerson(ctx, 'visitor', -1);
  p.planDay = -1;
  p.plan = [at, target.id];
  if (secondStop) p.plan.push(at + H, PlanCode.Errand);
  p.next = at;
  if (tramOk && chance(ctx.s.rng, 0.5)) p.flags |= PersonFlag.Tram;
  else if (parkOk && chance(ctx.s.rng, 0.25)) p.flags |= PersonFlag.Drives;
}

/** Daily totals of RATES per kind. */
const DAILY: Partial<Record<RoomKind, number>> = Object.fromEntries(
  Object.entries(RATES).map(([k, v]) => [k, Object.values(v).reduce((a, b) => a + b, 0)]),
);

/**
 * Outside demand follows how busy the tower already is: a quiet tower full of shops does not
 * draw a city's worth of shoppers. Daily visitors are capped near this budget.
 */
export function visitorBudget(ctx: Ctx): number {
  const st = ctx.s.stats;
  return VISITOR_BASE + VISITORS_PER_OCCUPANT * (st.workers + st.residents + st.guests);
}

function roomPull(r: Room): number {
  return PRICE_PULL[r.rent] * (0.45 + r.sat / 100);
}

/** Uncapped expected outside visitors per day at current layout. */
export function dailyDemand(ctx: Ctx): number {
  const city = cityFactor(ctx);
  let total = 0;
  for (const kind of Object.keys(RATES) as RoomKind[]) {
    const rooms = kindIndex(ctx, kind);
    if (!rooms.length) continue;
    const share = Math.pow(rooms.length, -0.45);
    for (const r of rooms) total += DAILY[kind]! * city * share * roomPull(r);
  }
  return total;
}

/** Hourly: schedule visitor arrivals for the coming hour. */
export function spawnVisitors(ctx: Ctx, festival = 1): void {
  const s = ctx.s;
  const h = hourOf(s.tick);
  const demand = dailyDemand(ctx);
  const cap = demand > 0 ? Math.min(1, visitorBudget(ctx) / demand) : 1;
  const city = cityFactor(ctx) * festival * cap;
  const tramOk = kindIndex(ctx, 'tram').some((r) => roomReachable(ctx, r));
  const parkOk = kindIndex(ctx, 'parking').length > 0;
  for (const kind of Object.keys(RATES) as RoomKind[]) {
    const rate = RATES[kind]![h];
    if (!rate) continue;
    const rooms = kindIndex(ctx, kind);
    if (!rooms.length) continue;
    const share = Math.pow(rooms.length, -0.45);
    for (const r of rooms) {
      if (r.closedUntil > s.tick || !roomReachable(ctx, r)) continue;
      const expected = rate * city * share * roomPull(r);
      let n = Math.floor(expected);
      if (rand(s.rng) < expected - n) n++;
      for (let i = 0; i < n; i++) {
        const at = s.tick + Math.floor(rand(s.rng) * H);
        spawnVisitor(ctx, r, at, tramOk, parkOk, kind !== 'clinic' && chance(s.rng, 0.22));
      }
    }
  }
}

/** 18:00 on show days: the concert crowd. */
export function spawnConcert(ctx: Ctx, festival = 1): void {
  const s = ctx.s;
  if (!showToday(s.tick) && festival === 1) return;
  const tramOk = kindIndex(ctx, 'tram').some((r) => roomReachable(ctx, r));
  const parkOk = kindIndex(ctx, 'parking').length > 0;
  for (const hall of kindIndex(ctx, 'hall')) {
    if (hall.closedUntil > s.tick || !roomReachable(ctx, hall)) continue;
    const demand = Math.min(1, (0.3 + s.stats.reputation / 160 + (hall.sat - 50) / 200) * cityFactor(ctx) / 2.5 * festival);
    const n = Math.round(HALL_CAPACITY * Math.max(0.15, demand));
    const end = atHour(s.tick, 22);
    for (let i = 0; i < n; i++) {
      const at = atHour(s.tick, 18.5) + Math.floor(rand(s.rng) * H * 1.4);
      const p = addPerson(ctx, 'visitor', -1);
      p.planDay = -1;
      p.plan = [at, hall.id, end + Math.floor(rand(s.rng) * 6), PlanCode.Out];
      p.next = at;
      if (tramOk && chance(s.rng, 0.5)) p.flags |= PersonFlag.Tram;
      else if (parkOk && chance(s.rng, 0.3)) p.flags |= PersonFlag.Drives;
    }
  }
}

/** Debug: `n` visitors spread over reachable commercial rooms during the next two hours. */
export function spawnCrowd(ctx: Ctx, n: number): void {
  const s = ctx.s;
  const targets = s.rooms.filter((r) => (r.kind === 'cafe' || r.kind === 'diner' || r.kind === 'shop' || r.kind === 'grocer' || r.kind === 'gym' || r.kind === 'garden' || r.kind === 'beacon') && roomReachable(ctx, r));
  if (!targets.length) return;
  for (let i = 0; i < n; i++) {
    const t = targets[Math.floor(rand(s.rng) * targets.length)]!;
    spawnVisitor(ctx, t, s.tick + Math.floor(rand(s.rng) * 2 * H), false, false, chance(s.rng, 0.5));
  }
}

export { isOpen };
