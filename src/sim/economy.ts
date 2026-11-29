// Money and ledger. All amounts are integers. Invariant: cash = startCash + Σ lifetime.
import {
  BANKRUPTCY_DAYS, MAINTENANCE_PER_FLOOR, MAINTENANCE_RATE, MAINTENANCE_VACANT_RATE, OFFICE_MARKET_BASE, OFFICE_MARKET_RATIO,
  OFFICE_RENT_FLOOR, RENT_MULT, TICKS_PER_WEEK, UPKEEP_MULT,
} from './constants';
import { ROOM_DEFS, liftUpkeepMult, priceMult } from './rooms';
import type { LedgerCategory, LedgerPeriod, Money, Room } from './types';
import { notify } from './notify';
import type { Ctx } from './world';

export const LEDGER_CATEGORIES: readonly LedgerCategory[] = [
  'construction', 'refund', 'rent', 'hotel', 'sales', 'gym', 'tickets', 'parking', 'clinic', 'upkeep', 'damage', 'cheat',
];

export function emptyMoney(): Money {
  return { construction: 0, refund: 0, rent: 0, hotel: 0, sales: 0, gym: 0, tickets: 0, parking: 0, clinic: 0, upkeep: 0, damage: 0, cheat: 0 };
}

/** Add `amount` (positive = income, negative = expense) to cash and the ledger. */
export function book(ctx: Ctx, amount: number, category: LedgerCategory, emit = true): void {
  const a = Math.round(amount);
  if (a === 0) return;
  const s = ctx.s;
  s.cash += a;
  s.ledger.lifetime[category] += a;
  s.ledger.today[category] += a;
  s.ledger.week[category] += a;
  if (emit) ctx.ev.push({ type: 'money', amount: a, cash: s.cash, category });
}

/** Per-customer / per-night income attributed to a room. */
export function earn(ctx: Ctx, room: Room, amount: number, category: LedgerCategory): void {
  const a = Math.round(amount);
  if (a <= 0) return;
  room.incomeToday += a;
  book(ctx, a, category, false);
}

export const priceOf = (room: Room): number => ROOM_DEFS[room.kind].price * RENT_MULT[room.rent] * priceMult(room);

/**
 * How well the city around the tower can absorb more desks, 0..1: 1 while workers are not much more than
 * the people who live and stay here (plus a base), falling as the tower turns into an office park.
 */
export function officeMarket(st: { workers: number; residents: number; guests: number }): number {
  return Math.min(1, ((st.residents + st.guests + OFFICE_MARKET_BASE) * OFFICE_MARKET_RATIO) / Math.max(1, st.workers));
}

/**
 * Weekly rent a let room actually pays. Office rent softens in an office park: businesses pay for a
 * lively address, and where nobody lives, shops or sleeps nearby they bargain it down.
 */
export function rentOf(ctx: Ctx, room: Room): number {
  const base = priceOf(room);
  if (room.kind !== 'office_s' && room.kind !== 'office_l') return base;
  return base * Math.max(OFFICE_RENT_FLOOR, Math.sqrt(officeMarket(ctx.s.stats)));
}

function summarize(index: number, m: Money, cash: number): LedgerPeriod {
  let income = 0, expense = 0;
  for (const c of LEDGER_CATEGORIES) {
    const v = m[c];
    if (v > 0) income += v; else expense -= v;
  }
  return { index, income, expense, net: income - expense, cash, byCategory: { ...m } };
}

export function closeDay(ctx: Ctx, day: number): void {
  const s = ctx.s;
  s.ledger.days.push(summarize(day, s.ledger.today, s.cash));
  if (s.ledger.days.length > 28) s.ledger.days.shift();
  s.ledger.today = emptyMoney();
  for (const r of s.rooms) {
    r.incomeDays.push(r.incomeToday);
    if (r.incomeDays.length > 14) r.incomeDays.shift();
    r.incomeToday = 0;
    r.customersToday = 0;
    r.noRoute = 0;
    r.turnedAway = 0;
  }
  // bankruptcy
  if (s.cash < 0) {
    s.stats.daysInRed++;
    if (s.difficulty !== 'relaxed') {
      const left = BANKRUPTCY_DAYS - s.stats.daysInRed;
      if (left <= 0 && !s.gameOver) {
        s.gameOver = { tick: s.tick, reason: `Cash stayed below zero for ${BANKRUPTCY_DAYS} days. The city has taken over the tower.` };
        ctx.ev.push({ type: 'gameOver', reason: s.gameOver.reason });
        notify(ctx, 'bad', s.gameOver.reason);
      } else if (left > 0) {
        notify(ctx, 'bad', `Cash is below zero. ${left} day${left === 1 ? '' : 's'} until bankruptcy.`);
      }
    } else if (s.stats.daysInRed === 1) {
      notify(ctx, 'warn', 'Cash is below zero. On Relaxed the bank is patient, but nothing can be built.');
    }
  } else {
    s.stats.daysInRed = 0;
  }
}

export function closeWeek(ctx: Ctx, week: number): void {
  const s = ctx.s;
  s.ledger.weeks.push(summarize(week, s.ledger.week, s.cash));
  if (s.ledger.weeks.length > 52) s.ledger.weeks.shift();
  s.ledger.week = emptyMoney();
  for (const r of s.rooms) r.customersWeek = 0;
}

/**
 * Weekly building maintenance on a rentable room, before the difficulty multiplier: a share of the rent it is
 * listed at (its rent level and refit tier set the standard of service), larger while it stands vacant, and
 * rising with height.
 */
export function maintenanceOf(r: Room, tick: number): number {
  const rate = r.tenant ? MAINTENANCE_RATE : MAINTENANCE_VACANT_RATE;
  // a room built during the week pays only for the days it has stood
  const age = Math.min(1, Math.max(0, tick - r.builtTick) / TICKS_PER_WEEK);
  return Math.round(priceOf(r) * rate * age * (1 + Math.max(0, r.floor) * MAINTENANCE_PER_FLOOR));
}

/** Weekly upkeep for the current build. */
export function weeklyUpkeep(ctx: Ctx): number {
  const s = ctx.s;
  let total = 0;
  for (const r of s.rooms) {
    const d = ROOM_DEFS[r.kind];
    total += d.upkeep;
    // building maintenance on rentable space, let or not
    if (d.rentable) total += maintenanceOf(r, s.tick);
  }
  for (const sh of s.shafts) total += Math.round(ROOM_DEFS[sh.kind].lift!.upkeepPerCar * sh.cars.length * liftUpkeepMult(sh));
  if (s.policies.staffOvertime) {
    for (const r of s.rooms) if (r.kind === 'housekeeping' || r.kind === 'security') total += 1_000;
  }
  if (s.policies.lobbyMusic) total += 1_500;
  return Math.round(total * UPKEEP_MULT[s.difficulty]);
}

/** Monday 06:00: settle rent accrued over the week and pay upkeep. */
export function settleWeek(ctx: Ctx): void {
  const s = ctx.s;
  let rent = 0;
  for (const r of s.rooms) {
    if (r.accrued > 0) {
      const a = Math.round(r.accrued);
      r.incomeToday += a;
      rent += a;
      r.accrued = 0;
    }
  }
  if (rent > 0) book(ctx, rent, 'rent');
  const up = weeklyUpkeep(ctx);
  if (up > 0) book(ctx, -up, 'upkeep');
  if (rent > 0 || up > 0) notify(ctx, rent >= up ? 'good' : 'info', `Rent day: +${fmt(rent)} rent, −${fmt(up)} upkeep.`);
}

/** Daily rent accrual for occupied rentable rooms (1/7 of weekly rent per day). */
export function accrueRent(ctx: Ctx): void {
  for (const r of ctx.s.rooms) {
    if (r.tenant && ROOM_DEFS[r.kind].rentable) r.accrued += rentOf(ctx, r) / 7;
  }
}

export function fmt(n: number): string {
  const a = Math.abs(Math.round(n));
  const sign = n < 0 ? '−' : '';
  if (a >= 1_000_000) return `${sign}$${(a / 1_000_000).toFixed(a % 1_000_000 === 0 ? 0 : 2)}M`;
  if (a >= 10_000) return `${sign}$${Math.round(a / 1000)}k`;
  return `${sign}$${String(a).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}
