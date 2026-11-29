// The tick loop and periodic jobs.
import { TICKS_PER_HOUR } from './constants';
import { dayOf, hourOf, periodOfHour, weekdayIndex, weekOf, WEEKDAYS } from './clock';
import { accrueRent, closeDay, closeWeek, settleWeek } from './economy';
import { checkCharters } from './charters';
import { hourlyIncidents, stepIncidents } from './incidents';
import { kindIndex } from './index-cache';
import { currentMode, rollLiftDay, rollLiftHour, stepLifts } from './lifts';
import { bump, drift } from './mood';
import { commissionSum } from './rooms';
import { compactPeople, flushShaftQueues, stepPeople } from './people';
import { rollUnwell } from './schedule';
import { attractTenants, bookHotel, dailyWaste, noiseMap, updateSatisfaction, weeklyReview } from './tenancy';
import type { SimEvent } from './types';
import { spawnConcert, spawnVisitors } from './visitors';
import type { Ctx } from './world';
import { invalidateTopology } from './world';

export function stepTick(ctx: Ctx): SimEvent[] {
  const s = ctx.s;
  ctx.ev = [];
  if (s.gameOver) return ctx.ev;
  s.tick++;
  if (s.tick % TICKS_PER_HOUR === 0) hourly(ctx);
  stepIncidents(ctx);
  stepPeople(ctx);
  stepLifts(ctx);
  compactPeople(ctx);
  return ctx.ev;
}

function hourly(ctx: Ctx): void {
  const s = ctx.s;
  const h = hourOf(s.tick);
  ctx.ev.push({ type: 'hour', hour: h });
  if (h === 0) daily(ctx);
  if (h === 6 || h === 10 || h === 14 || h === 18 || h === 22) {
    ctx.ev.push({ type: 'period', period: periodOfHour(h) });
    invalidateTopology(ctx.w);
    for (const sh of s.shafts) if (currentMode(s, sh) === 'off') flushShaftQueues(ctx, sh);
  }
  if (h === 6 && weekdayIndex(s.tick) === 0) {
    settleWeek(ctx);
    weeklyReview(ctx);
  }
  rollLiftHour(ctx);
  ambientMood(ctx);
  updateStats(ctx);
  updateSatisfaction(ctx);
  attractTenants(ctx);
  if (h === 13) bookHotel(ctx);
  spawnVisitors(ctx);
  if (h === 18) spawnConcert(ctx);
  hourlyIncidents(ctx);
  checkCharters(ctx);
}

function daily(ctx: Ctx): void {
  const s = ctx.s;
  const day = dayOf(s.tick);
  dailyWaste(ctx);
  accrueRent(ctx);
  closeDay(ctx, day - 1);
  s.stats.visitorDays.push(s.stats.visitorsToday);
  if (s.stats.visitorDays.length > 7) s.stats.visitorDays.shift();
  s.stats.visitorsToday = 0;
  s.stats.tripsToday = 0;
  s.stats.noRouteToday = 0;
  s.stats.waitSum = 0;
  s.stats.waitCount = 0;
  rollLiftDay(ctx);
  rollUnwell(ctx);
  ctx.ev.push({ type: 'day', day, weekday: WEEKDAYS[day % 7]! });
  if (day % 7 === 0) {
    closeWeek(ctx, weekOf(s.tick) - 1);
    ctx.ev.push({ type: 'week', week: weekOf(s.tick) });
  }
}

/** Hourly mood drift plus gardens and home noise. */
function ambientMood(ctx: Ctx): void {
  const s = ctx.s;
  const gardenFloors = new Set<number>();
  for (const g of kindIndex(ctx, 'garden')) if (g.closedUntil <= s.tick) for (let d = -1; d <= 1; d++) gardenFloors.add(g.floor + d);
  const noise = noiseMap(ctx);
  const night = hourOf(s.tick) >= 22 || hourOf(s.tick) < 6;
  const calm = commissionSum(s.commissions, 'mood');
  for (const p of s.people) {
    if (p.loc === 'offsite') { drift(p, 62); continue; }
    if (p.loc !== 'room') continue;
    drift(p);
    if (calm > 0) p.mood = Math.min(100, p.mood + calm);
    if (gardenFloors.has(p.floor) && (p.role === 'resident' || p.role === 'worker' || p.role === 'guest')) p.mood = Math.min(100, p.mood + 0.8);
    if (p.room === p.home && (p.role === 'resident' || p.role === 'guest') && night) {
      const n = noise.get(p.room) ?? 0;
      const q = s.policies.quietHours ? 0.6 : 1;
      if (n * q > 3) bump(ctx, p, -(n * q - 3) * 0.6, 'noise', 'Noisy neighbours at night');
    }
  }
}

function updateStats(ctx: Ctx): void {
  const s = ctx.s;
  let workers = 0, residents = 0, guests = 0, moodSum = 0, moodN = 0;
  for (const p of s.people) {
    if (p.role === 'worker') workers++;
    else if (p.role === 'resident') residents++;
    else if (p.role === 'guest') guests++;
    if (p.loc !== 'offsite' && p.role !== 'inspector') { moodSum += p.mood; moodN++; }
  }
  const vd = s.stats.visitorDays;
  const avgVisitors = vd.length ? Math.round(vd.reduce((a, b) => a + b, 0) / vd.length) : 0;
  s.stats.workers = workers;
  s.stats.residents = residents;
  s.stats.guests = guests;
  s.stats.avgVisitors = avgVisitors;
  s.stats.population = workers + residents + guests + avgVisitors;
  if (moodN) s.stats.avgMood = Math.round((s.stats.avgMood * 0.5 + (moodSum / moodN) * 0.5) * 10) / 10;
  // reputation follows satisfaction of occupied rooms and mood
  let satSum = 0, satN = 0;
  for (const r of s.rooms) if (r.tenant || r.members.length || r.customersWeek) { satSum += r.sat; satN++; }
  const target = Math.min(100, (satN ? satSum / satN * 0.6 + s.stats.avgMood * 0.4 : 50) + commissionSum(s.commissions, 'reputation'));
  s.stats.reputation = Math.round((s.stats.reputation * 0.97 + target * 0.03) * 10) / 10;
}
