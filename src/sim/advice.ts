// The advisor read model: the few most costly problems right now, each with a stable code, a
// sentence the player can read, and a target the UI can jump to. Pure: nothing here mutates state.
import { HOUSEKEEPING_REACH, RENT_THRESHOLD, TICKS_PER_DAY, TICKS_PER_HOUR, TICKS_PER_MINUTE } from './constants';
import { dayOf, formatTicks, weekdayIndex } from './clock';
import { floorName } from './build';
import { rentOf, weeklyUpkeep } from './economy';
import { uncoveredFloors } from './incidents';
import { kindIndex } from './index-cache';
import { ROOM_DEFS } from './rooms';
import { wasteCapacity, worstPart } from './tenancy';
import { roomReachable } from './topology';
import type { Advice, AdviceCode, AdviceTarget, Room, Severity } from './types';
import type { Ctx } from './world';
import { doorX, shaftX } from './world';

const clamp = (v: number, lo = 0, hi = 100): number => (v < lo ? lo : v > hi ? hi : v);
const roomLabel = (r: Room): string => r.name || ROOM_DEFS[r.kind].name;
const minutes = (ticks: number): number => Math.round((ticks / TICKS_PER_MINUTE) * 10) / 10;
const noTarget: AdviceTarget = { roomId: -1, shaftId: -1, floor: null, x: null };

function item(code: AdviceCode, key: string, severity: Severity, impact: number, text: string, target: Partial<AdviceTarget>): Advice {
  return { code, key: `${code}:${key}`, severity, impact: Math.round(clamp(impact) * 10) / 10, text, target: { ...noTarget, ...target } };
}

const sevOf = (impact: number): Severity => (impact >= 60 ? 'bad' : impact >= 30 ? 'warn' : 'info');

/** All current problems, worst first. `limit` defaults to 5. */
export function adviceList(ctx: Ctx, limit = 5): Advice[] {
  const out: Advice[] = [];
  lifts(ctx, out);
  access(ctx, out);
  cleaning(ctx, out);
  power(ctx, out);
  waste(ctx, out);
  money(ctx, out);
  tenants(ctx, out);
  venues(ctx, out);
  out.sort((a, b) => b.impact - a.impact || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return out.slice(0, Math.max(0, limit));
}

// ── lifts ──

function lifts(ctx: Ctx, out: Advice[]): void {
  const s = ctx.s;
  for (const sh of s.shafts) {
    const name = sh.name || ROOM_DEFS[sh.kind].name;
    const tgt = { shaftId: sh.id, x: shaftX(sh) };
    if (sh.cars.length === 0) {
      out.push(item('deadShaft', `shaft:${sh.id}`, 'warn', 34, `${name} has no cars, so it is not running. Add a car or demolish it.`, { ...tgt, floor: sh.bottom }));
      continue;
    }
    const broken = sh.cars.filter((c) => c.phase === 'broken');
    if (broken.length) {
      const c = broken[0]!;
      const f = Math.round(c.pos);
      const imp = 30 + 12 * broken.length / sh.cars.length * 3 + Math.min(20, sh.queues.reduce((n, q) => n + q.up.length + q.down.length, 0) * 0.3);
      out.push(item('brokenLift', `shaft:${sh.id}`, sevOf(imp), imp, `A car of ${name} is stuck at ${floorName(f)}. A security desk within 10 floors gets it moving sooner.`, { ...tgt, floor: f }));
    }
    // worst floor by smoothed wait, weighted by who is waiting there now
    let worst = -1, worstScore = 0;
    for (let i = 0; i < sh.queues.length; i++) {
      if (!sh.served[i]) continue;
      const q = sh.queues[i]!;
      const waiting = q.up.length + q.down.length;
      const w = sh.stats.floorWait[i]!;
      if (w < 12 && !(waiting >= 8)) continue;
      const score = w + waiting * 2;
      if (score > worstScore) { worstScore = score; worst = i; }
    }
    if (worst >= 0) {
      const f = sh.bottom + worst;
      const q = sh.queues[worst]!;
      const waiting = q.up.length + q.down.length;
      const w = sh.stats.floorWait[worst]!;
      let longest = 0;
      for (const id of [...q.up, ...q.down]) { const p = ctx.w.personById.get(id); if (p) longest = Math.max(longest, s.tick - p.waitStart); }
      const eff = Math.max(w, longest * 0.7);
      const imp = (eff / TICKS_PER_MINUTE - 2) * 9 + waiting * 0.6 + Math.min(15, sh.stats.ridersToday / 80);
      if (imp >= 8) {
        const fix = sh.cars.length < ROOM_DEFS[sh.kind].lift!.maxCars ? 'Add a car' : 'Add a second shaft or stairs nearby';
        out.push(item('longWaits', `shaft:${sh.id}:floor:${f}`, sevOf(imp), imp,
          `Long lift waits at ${floorName(f)} (${name}): about ${minutes(eff)} min${waiting ? `, ${waiting} waiting now` : ''}. ${fix}.`, { ...tgt, floor: f }));
      }
    }
  }
}

// ── reachability ──

function access(ctx: Ctx, out: Advice[]): void {
  const byFloor = new Map<number, Room[]>();
  for (const r of ctx.s.rooms) {
    if (r.kind === 'concourse') continue;
    if (roomReachable(ctx, r)) continue;
    let l = byFloor.get(r.floor);
    if (!l) { l = []; byFloor.set(r.floor, l); }
    l.push(r);
  }
  for (const [f, list] of byFloor) {
    const let_ = list.filter((r) => r.tenant).length;
    const first = list[0]!;
    const imp = 42 + list.length * 5 + let_ * 6;
    out.push(item('unreachable', `floor:${f}`, 'bad', imp,
      `${list.length === 1 ? `The ${roomLabel(first).toLowerCase()}` : `${list.length} rooms`} on ${floorName(f)} cannot be reached from the street${let_ ? `; tenants will move out` : ''}. Connect ${list.length === 1 ? 'it' : 'them'} with stairs, an escalator or a lift.`,
      { roomId: first.id, floor: f, x: doorX(first) }));
  }
}

// ── cleaning ──

function cleaning(ctx: Ctx, out: Advice[]): void {
  const s = ctx.s;
  const linen = kindIndex(ctx, 'housekeeping').filter((r) => r.closedUntil <= s.tick);
  const dirtyByFloor = new Map<number, Room[]>();
  for (const k of ['hotel_room', 'hotel_suite'] as const) {
    for (const r of kindIndex(ctx, k)) {
      if (!r.dirty) continue;
      let l = dirtyByFloor.get(r.floor);
      if (!l) { l = []; dirtyByFloor.set(r.floor, l); }
      l.push(r);
    }
  }
  for (const [f, list] of dirtyByFloor) {
    const first = list[0]!;
    const covered = linen.some((l) => Math.abs(l.floor - f) <= HOUSEKEEPING_REACH && roomReachable(ctx, l, true));
    if (!covered) {
      const imp = 28 + list.length * 7;
      out.push(item('dirtyNoLinen', `floor:${f}`, sevOf(imp), imp,
        `${list.length === 1 ? 'A guest room' : `${list.length} guest rooms`} on ${floorName(f)} ${list.length === 1 ? 'is' : 'are'} dirty and no linen room is within ${HOUSEKEEPING_REACH} floors. Build one nearby.`,
        { roomId: first.id, floor: f, x: doorX(first) }));
    }
  }
  // covered but piling up: cleaners cannot keep up
  const all: Room[] = [];
  for (const l of dirtyByFloor.values()) all.push(...l);
  const covered = all.filter((r) => linen.some((l) => Math.abs(l.floor - r.floor) <= HOUSEKEEPING_REACH));
  const hotelCount = kindIndex(ctx, 'hotel_room').length + kindIndex(ctx, 'hotel_suite').length;
  if (covered.length >= 4 && covered.length > hotelCount * 0.25) {
    const first = covered[0]!;
    const imp = 20 + covered.length * 2;
    out.push(item('dirtyRooms', 'tower', sevOf(imp), imp, `${covered.length} guest rooms are waiting to be cleaned. Another linen room (3 more cleaners) would clear the backlog.`, { roomId: first.id, floor: first.floor, x: doorX(first) }));
  }
}

// ── power ──

function power(ctx: Ctx, out: Advice[]): void {
  const unc = uncoveredFloors(ctx).filter((f) => ctx.s.rooms.some((r) => r.floor === f && r.kind !== 'concourse'));
  if (!unc.length) return;
  // contiguous runs
  unc.sort((a, b) => a - b);
  let a = unc[0]!, b = a;
  const flush = (): void => {
    const n = b - a + 1;
    const imp = 28 + n * 4;
    out.push(item('unpowered', `floors:${a}-${b}`, sevOf(imp), imp,
      `${n === 1 ? floorName(a) : `${floorName(a)} to ${floorName(b)}`} ${n === 1 ? 'has' : 'have'} no plant room within 7 floors: power cuts will close shops and escalators there. Build a plant room.`, { floor: a }));
  };
  for (let i = 1; i < unc.length; i++) {
    if (unc[i] === b + 1) b = unc[i]!;
    else { flush(); a = b = unc[i]!; }
  }
  flush();
}

// ── waste ──

function waste(ctx: Ctx, out: Advice[]): void {
  const s = ctx.s;
  const cap = wasteCapacity(ctx);
  if (s.stats.population > cap) {
    const over = (s.stats.population - cap) / cap;
    const imp = 35 + over * 100;
    const wr = kindIndex(ctx, 'waste')[0];
    out.push(item('wasteOverflow', 'tower', sevOf(imp), imp,
      `Waste is overflowing: population ${s.stats.population} against recycling for ${cap}. Build another recycling room in a basement.`,
      wr ? { roomId: wr.id, floor: wr.floor, x: doorX(wr) } : { floor: -1 }));
  } else {
    const piled = s.rooms.filter((r) => r.wasteDays >= 3);
    if (piled.length >= 2) {
      const first = piled[0]!;
      const imp = 18 + piled.length * 3;
      out.push(item('wasteOverflow', 'piles', sevOf(imp), imp, `Waste is piling up behind ${piled.length} shops and cafés. Porters are behind: a second recycling room helps.`, { roomId: first.id, floor: first.floor, x: doorX(first) }));
    }
  }
}

// ── money ──

function money(ctx: Ctx, out: Advice[]): void {
  const s = ctx.s;
  const upkeep = weeklyUpkeep(ctx);
  let accrued = 0, weeklyRent = 0;
  for (const r of s.rooms) { accrued += r.accrued; if (r.tenant && ROOM_DEFS[r.kind].rentable) weeklyRent += rentOf(ctx, r); }
  const toMonday = (7 - weekdayIndex(s.tick)) % 7 * TICKS_PER_DAY + 6 * TICKS_PER_HOUR - (s.tick - dayOf(s.tick) * TICKS_PER_DAY);
  const untilRent = toMonday <= 0 ? toMonday + 7 * TICKS_PER_DAY : toMonday;
  const daysLeft = dayOf(s.tick + untilRent) - dayOf(s.tick);
  // customer income per day over the last week, until rent day
  const recent = s.ledger.days.slice(-7);
  const perDay = recent.length ? recent.reduce((n, d) => n + d.byCategory.hotel + d.byCategory.sales + d.byCategory.gym + d.byCategory.tickets + d.byCategory.parking + d.byCategory.clinic, 0) / recent.length : 0;
  const projected = s.cash + accrued + (weeklyRent / 7) * daysLeft + perDay * (untilRent / TICKS_PER_DAY) - upkeep;
  if (s.cash < 0) {
    const left = Math.max(0, 7 - s.stats.daysInRed);
    out.push(item('lowCash', 'red', 'bad', 95, s.difficulty === 'relaxed'
      ? 'Cash is below zero: nothing can be built until the books recover.'
      : `Cash is below zero: ${left} day${left === 1 ? '' : 's'} until bankruptcy. Stop building and wait for rent day.`, {}));
  } else if (projected < 0) {
    out.push(item('lowCash', 'rent', 'warn', 55, `Rent day is in ${formatTicks(untilRent)}: upkeep of about $${Math.round(upkeep).toLocaleString('en-US')} is more than your cash plus rent due. Hold off building.`, {}));
  } else if (projected < upkeep * 0.25 && s.rooms.length > 3) {
    out.push(item('lowCash', 'thin', 'info', 22, `Cash is thin ahead of rent day (${formatTicks(untilRent)}). A surprise repair could push you under.`, {}));
  }
}

// ── tenants ──

function tenants(ctx: Ctx, out: Advice[]): void {
  const s = ctx.s;
  const notice: Advice[] = [];
  const risk: Advice[] = [];
  for (const r of s.rooms) {
    const def = ROOM_DEFS[r.kind];
    if (!r.tenant || !def.rentable) continue;
    const th = RENT_THRESHOLD[r.rent];
    const rentK = rentOf(ctx, r) / 1000;
    const why = worstPart(r);
    const where = `${roomLabel(r)} on ${floorName(r.floor)}`;
    if (r.tenant.notice) {
      const imp = 30 + Math.min(40, rentK * 1.5);
      notice.push(item('noticeGiven', `room:${r.id}`, sevOf(imp), imp, `${r.tenant.name} (${where}) has given notice because ${why.text}. They leave next Monday unless this is fixed.`, { roomId: r.id, floor: r.floor, x: doorX(r) }));
    } else if (r.sat < th + 4) {
      const imp = 14 + Math.min(30, rentK * 1.2) + (th + 4 - r.sat) * 0.8;
      risk.push(item('tenantAtRisk', `room:${r.id}`, 'info', imp, `${r.tenant.name} (${where}) is close to giving notice: ${why.text}.`, { roomId: r.id, floor: r.floor, x: doorX(r) }));
    }
  }
  const top = (l: Advice[]): Advice[] => l.sort((a, b) => b.impact - a.impact).slice(0, 4);
  out.push(...top(notice), ...top(risk));
}

// ── venues ──

function venues(ctx: Ctx, out: Advice[]): void {
  const s = ctx.s;
  if (s.stats.workers >= 20 && !kindIndex(ctx, 'cafe').some((r) => roomReachable(ctx, r)) && !kindIndex(ctx, 'diner').some((r) => roomReachable(ctx, r))) {
    out.push(item('noFood', 'tower', 'warn', 32, `${s.stats.workers} office workers have nowhere to eat in the tower. A café keeps them happy at lunch.`, {}));
  }
  const closed = s.rooms.filter((r) => r.closedUntil > s.tick);
  if (closed.length >= 3) {
    const first = closed[0]!;
    out.push(item('closedRooms', 'tower', 'info', 12 + closed.length * 2, `${closed.length} rooms are out of use (${first.closedReason || 'closed'}). They reopen on their own.`, { roomId: first.id, floor: first.floor, x: doorX(first) }));
  }
  for (const r of s.rooms) {
    if (!ROOM_DEFS[r.kind].commercial || r.turnedAway < 8 || r.kind === 'parking') continue;
    const imp = 10 + r.turnedAway * 0.6;
    out.push(item('fullVenue', `room:${r.id}`, 'info', imp, `The ${roomLabel(r).toLowerCase()} on ${floorName(r.floor)} turned away ${r.turnedAway} customers today. Build another or refit it for more seats.`, { roomId: r.id, floor: r.floor, x: doorX(r) }));
  }
}

