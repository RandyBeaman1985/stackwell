// Read models for the renderer and UI. Pure: nothing here mutates state.
import { CHARTER_NAMES, FLOOR_COUNT, LOT_W, MAX_FLOOR, MIN_FLOOR, TICKS_PER_MINUTE, fi } from './constants';
import { clockOf, formatTicks } from './clock';
import { charterProgress } from './charters';
import { bareAfterRemoval, bareFloorInfo, validateResize, validateRoom, validateShaft, floorName } from './build';
import type { Pending } from './build';
import { fmt, priceOf, rentOf, weeklyUpkeep } from './economy';
import { plantCoverage } from './incidents';
import { currentMode } from './lifts';
import { moodBand, moodHeat } from './mood';
import { BUILDABLE_IDS, ROOM_DEFS, isRoomKind, isShaftKind, liftSpecOf, liftUpkeepMult } from './rooms';
import { planRoute } from './routing';
import { adviceList } from './advice';
import { lanternReport } from './lantern';
import { improvements, refitInfo } from './upgrades';
import { AMENITY_LABEL, SAT_LABEL, amenityStatus, noiseMap, satWeights } from './tenancy';
import { roomReachable, shaftUsableNow } from './topology';
import type {
  BuildableInfo, CharterProgress, GhostResult, GhostSpec, HitResult, LedgerReport, OverlayCell, OverlayData, OverlayKind,
  Person, PersonReport, Room, RoomProblem, RoomReport, RoutePreview, SatParts, ShaftReport, SimQueries, Summary,
} from './types';
import type { Ctx } from './world';
import { doorX, occIndex } from './world';

const ROLE_LABEL: Record<Person['role'], string> = {
  worker: 'Office worker', resident: 'Resident', guest: 'Hotel guest', visitor: 'Visitor', cleaner: 'Cleaner',
  guard: 'Security guard', porter: 'Porter', inspector: 'City inspector',
};

const ACTIVITY_TEXT: Record<string, string> = {
  arrive: 'arriving for the day', work: 'to work', lunch: 'for lunch', home: 'home', errand: 'on an errand', leave: 'leaving the tower',
  shop: 'to shop', dine: 'for a meal', cafe: 'for a coffee', concert: 'to the concert', gym: 'to the gym', garden: 'to the sky garden',
  observe: 'to the observatory', clinic: 'to the clinic', checkin: 'to check in', stay: 'to their room', checkout: 'checking out',
  clean: 'to clean a room', respond: 'to an incident', patrol: 'on patrol', collect: 'to collect waste', inspect: 'on inspection',
  festival: 'to Lantern Night', evacuate: 'away from danger', none: '',
};

export function roomName(r: Room): string {
  return r.name || ROOM_DEFS[r.kind].name;
}

export function makeQueries(getCtx: () => Ctx): SimQueries {
  const q: SimQueries = {
    clock: () => clockOf(getCtx().s.tick),

    summary(): Summary {
      const { s } = getCtx();
      let inTower = 0;
      for (const p of s.people) if (p.loc !== 'offsite') inTower++;
      return {
        name: s.name, clock: clockOf(s.tick), cash: s.cash, population: s.stats.population, avgMood: s.stats.avgMood,
        reputation: s.stats.reputation, charter: s.charter.level, charterName: CHARTER_NAMES[s.charter.level]!, peopleInTower: inTower,
        gameOver: s.gameOver,
      };
    },

    overlay(kind: OverlayKind): OverlayData {
      return overlay(getCtx(), kind);
    },

    roomReport(roomId: number): RoomReport | null {
      return roomReport(getCtx(), roomId);
    },

    personReport(personId: number): PersonReport | null {
      return personReport(getCtx(), personId);
    },

    shaftReport(shaftId: number): ShaftReport | null {
      const ctx = getCtx();
      const sh = ctx.w.shaftById.get(shaftId);
      if (!sh) return null;
      const def = ROOM_DEFS[sh.kind];
      const spec = def.lift!;
      const tick = ctx.s.tick;
      const floors = sh.queues.map((qq, i) => {
        let longest = 0;
        for (const id of [...qq.up, ...qq.down]) {
          const p = ctx.w.personById.get(id);
          if (p) longest = Math.max(longest, tick - p.waitStart);
        }
        return { floor: sh.bottom + i, served: sh.served[i]!, waitingUp: qq.up.length, waitingDown: qq.down.length, avgWait: Math.round(sh.stats.floorWait[i]! * 10) / 10, longestNow: longest };
      });
      const problems: string[] = [];
      if (sh.cars.length === 0) problems.push('No cars: this shaft is not running.');
      if (sh.cars.some((c) => c.phase === 'broken')) problems.push('A car is broken down.');
      if (currentMode(ctx.s, sh) === 'off') problems.push('Switched off for this time of day.');
      const avg = sh.stats.waitCount ? sh.stats.waitSum / sh.stats.waitCount : 0;
      if (avg > 20) problems.push(`Long waits today (avg ${formatTicks(avg)}). Add cars or another shaft.`);
      if (spec.concourseOnly && floors.filter((f) => f.served).length < 2) problems.push('Express lifts need concourses on at least two of their floors.');
      return {
        shaft: sh, def, displayName: sh.name || def.name, floors,
        cars: sh.cars.map((c) => ({ id: c.id, pos: c.pos, dir: c.dir, phase: c.phase, load: c.riders.length, capacity: liftSpecOf(sh).capacity, target: c.target })),
        avgWaitToday: Math.round(avg * 10) / 10, maxWaitToday: sh.stats.waitMax, ridersToday: sh.stats.ridersToday, hourly: sh.stats.hourly.slice(),
        currentMode: currentMode(ctx.s, sh), weeklyUpkeep: Math.round(spec.upkeepPerCar * sh.cars.length * liftUpkeepMult(sh)), usable: shaftUsableNow(ctx.s, sh), problems,
      };
    },

    ledger(): LedgerReport {
      const ctx = getCtx();
      const s = ctx.s;
      let rent = 0;
      for (const r of s.rooms) if (r.tenant && ROOM_DEFS[r.kind].rentable) rent += rentOf(ctx, r);
      return {
        cash: s.cash, today: { ...s.ledger.today }, week: { ...s.ledger.week }, lifetime: { ...s.ledger.lifetime },
        days: s.ledger.days.slice(), weeks: s.ledger.weeks.slice(), weeklyUpkeep: weeklyUpkeep(ctx), weeklyRent: Math.round(rent),
      };
    },

    charterProgress(): CharterProgress {
      return charterProgress(getCtx());
    },

    routePreview(from, to, staff = false): RoutePreview {
      const ctx = getCtx();
      const r = planRoute(ctx, from.floor, from.x, to.floor, to.x, staff);
      if (!r) return { ok: false, reason: `No route from ${floorName(from.floor)} to ${floorName(to.floor)} (stairs: max 3 flights, escalators: max 5, lift changes only at concourses).`, legs: [], estTicks: 0, flightsStairs: 0, flightsEscalator: 0, liftLegs: 0 };
      return { ok: true, reason: '', legs: r.legs.map((l) => ({ ...l })), estTicks: Math.round(r.cost), flightsStairs: r.stairs, flightsEscalator: r.esc, liftLegs: r.lifts };
    },

    buildable(): BuildableInfo[] {
      const { s } = getCtx();
      return BUILDABLE_IDS.map((id) => {
        const d = ROOM_DEFS[id];
        const cost = d.lift ? d.cost + d.lift.perFloor * 2 + d.lift.perCar : d.cost;
        return { id, name: d.name, family: d.family, cost, w: d.w, h: d.h, charter: d.charter, locked: d.charter > s.charter.level, affordable: cost <= s.cash, description: d.description };
      });
    },

    ghost(spec: GhostSpec): GhostResult[] {
      return ghost(getCtx(), spec);
    },

    hit(floor: number, x: number): HitResult {
      const ctx = getCtx();
      if (floor < MIN_FLOOR || floor > MAX_FLOOR || x < 0 || x >= LOT_W) return { roomId: -1, shaftId: -1 };
      const o = ctx.w.occ[occIndex(floor, Math.floor(x))]!;
      return { roomId: o > 0 ? o : -1, shaftId: o < 0 ? -o : -1 };
    },

    bareFloor: (floor, x) => bareFloorInfo(getCtx(), floor, x),
    demolishKeeps: (kind, id) => bareAfterRemoval(getCtx(), kind, id),

    reachable(roomId: number): boolean {
      const ctx = getCtx();
      const r = ctx.w.roomById.get(roomId);
      return r ? roomReachable(ctx, r) : false;
    },

    room: (id) => getCtx().w.roomById.get(id) ?? null,
    shaft: (id) => getCtx().w.shaftById.get(id) ?? null,
    person: (id) => getCtx().w.personById.get(id) ?? null,
    carOf(personId) {
      const ctx = getCtx();
      const p = ctx.w.personById.get(personId);
      if (!p || p.loc !== 'car') return null;
      return ctx.w.carById.get(p.car) ?? null;
    },
    powered(floor: number): boolean {
      const ctx = getCtx();
      if (floor >= -1 && floor <= 2) return true;
      return plantCoverage(ctx)[fi(floor)] === 1;
    },
    refit: (roomId) => refitInfo(getCtx(), roomId),
    improvements: () => improvements(getCtx()),
    lantern: () => lanternReport(getCtx()),
    advice: (limit) => adviceList(getCtx(), limit),
  };
  return q;
}

// ───────────────────────────── overlays ─────────────────────────────

function overlay(ctx: Ctx, kind: OverlayKind): OverlayData {
  const s = ctx.s;
  const rooms: OverlayCell[] = [];
  const floorSum = new Array<number>(FLOOR_COUNT).fill(0);
  const floorN = new Array<number>(FLOOR_COUNT).fill(0);
  const cell = (r: Room, value: number, t: number, label: string): void => {
    rooms.push({ roomId: r.id, floor: r.floor, x: r.x, w: r.w, h: r.h, value, t: Math.max(0, Math.min(1, t)), label });
  };
  let unit = '';
  switch (kind) {
    case 'mood': {
      unit = 'mood';
      const sum = new Map<number, number>(), n = new Map<number, number>();
      for (const p of s.people) {
        if (p.loc === 'offsite') continue;
        floorSum[fi(p.floor)]! += p.mood; floorN[fi(p.floor)]!++;
        const rid = p.loc === 'room' ? p.room : p.home;
        if (rid < 0) continue;
        sum.set(rid, (sum.get(rid) ?? 0) + p.mood); n.set(rid, (n.get(rid) ?? 0) + 1);
      }
      for (const r of s.rooms) {
        const c = n.get(r.id);
        if (!c) continue;
        const m = sum.get(r.id)! / c;
        cell(r, Math.round(m), moodHeat(m), `${moodBand(m)} (${Math.round(m)})`);
      }
      break;
    }
    case 'wait': {
      unit = 'minutes';
      for (const r of s.rooms) {
        if (!r.members.length) continue;
        const m = r.waitEma / TICKS_PER_MINUTE;
        cell(r, Math.round(m * 10) / 10, r.waitEma / 40, `${Math.round(m)} min average wait`);
      }
      for (const sh of s.shafts) {
        sh.stats.floorWait.forEach((w, i) => { floorSum[fi(sh.bottom + i)]! += w / TICKS_PER_MINUTE; floorN[fi(sh.bottom + i)]!++; });
      }
      break;
    }
    case 'satisfaction': {
      unit = 'satisfaction';
      for (const r of s.rooms) {
        const d = ROOM_DEFS[r.kind];
        if (!d.rentable && !d.hotel && !d.commercial) continue;
        cell(r, Math.round(r.sat), 1 - r.sat / 100, `${Math.round(r.sat)}/100`);
        floorSum[fi(r.floor)]! += r.sat; floorN[fi(r.floor)]!++;
      }
      break;
    }
    case 'noise': {
      unit = 'noise';
      const nm = noiseMap(ctx);
      for (const r of s.rooms) {
        const v = nm.get(r.id) ?? 0;
        cell(r, v, v / 8, v < 2 ? 'quiet' : v < 5 ? 'some noise' : 'noisy');
        floorSum[fi(r.floor)]! += v; floorN[fi(r.floor)]!++;
      }
      break;
    }
    case 'reachability': {
      unit = 'reachable';
      for (const r of s.rooms) {
        const ok = roomReachable(ctx, r);
        cell(r, ok ? 1 : 0, ok ? 0 : 1, ok ? 'reachable' : 'unreachable from the street');
        floorSum[fi(r.floor)]! += ok ? 1 : 0; floorN[fi(r.floor)]!++;
      }
      break;
    }
    case 'income': {
      unit = 'per week';
      let max = 1;
      const vals = new Map<number, number>();
      for (const r of s.rooms) {
        const d = ROOM_DEFS[r.kind];
        if (!d.rentable && !d.hotel && !d.commercial) continue;
        const last7 = r.incomeDays.slice(-7).reduce((a, b) => a + b, 0);
        const v = d.rentable ? (r.tenant ? rentOf(ctx, r) : 0) : last7;
        vals.set(r.id, v);
        if (v > max) max = v;
      }
      for (const r of s.rooms) {
        const v = vals.get(r.id);
        if (v === undefined) continue;
        cell(r, Math.round(v), 1 - v / max, `${fmt(v)} / week`);
        floorSum[fi(r.floor)]! += v; floorN[fi(r.floor)]!++;
      }
      break;
    }
  }
  const floors = floorSum.map((v, i) => (floorN[i]! ? Math.round((v / floorN[i]!) * 10) / 10 : null));
  return { kind, unit, rooms, floors };
}

// ───────────────────────────── reports ─────────────────────────────

function roomReport(ctx: Ctx, roomId: number): RoomReport | null {
  const s = ctx.s;
  const r = ctx.w.roomById.get(roomId);
  if (!r) return null;
  const def = ROOM_DEFS[r.kind];
  const reachable = roomReachable(ctx, r);
  const w = satWeights(r.kind);
  const breakdown = (Object.keys(SAT_LABEL) as (keyof SatParts)[])
    .filter((k) => w[k] > 0)
    .map((k) => ({ key: k, label: SAT_LABEL[k], value: Math.round(r.satParts[k]), weight: w[k] }));
  const problems: RoomProblem[] = [];
  if (!reachable) problems.push({ code: 'unreachable', text: 'No route from the street: connect it with stairs, escalators or a lift.' });
  if (r.noRoute) problems.push({ code: 'noRoute', text: `${r.noRoute} trip${r.noRoute > 1 ? 's' : ''} today found no route here.` });
  if (r.dirty) problems.push({ code: 'dirty', text: 'Needs cleaning: build a linen room within 6 floors.' });
  if (r.closedUntil > s.tick) problems.push({ code: r.closedReason === 'power cut' ? 'dark' : 'closed', text: `Out of use: ${r.closedReason || 'closed'} (${formatTicks(r.closedUntil - s.tick)} left).` });
  const noise = noiseMap(ctx).get(r.id) ?? 0;
  if ((def.rentable || def.hotel) && noise >= 4) problems.push({ code: 'noise', text: `Noisy neighbours (noise ${noise}).` });
  for (const a of amenityStatus(ctx, r)) if (!a.met) problems.push({ code: 'missingAmenity', text: `Wants ${AMENITY_LABEL[a.key]}.` });
  if (r.waitEma > 16 && r.members.length) problems.push({ code: 'longWaits', text: `Occupants wait about ${Math.round(r.waitEma / TICKS_PER_MINUTE)} min for lifts.` });
  if (r.turnedAway) problems.push({ code: 'full', text: `${r.turnedAway} customer${r.turnedAway > 1 ? 's' : ''} turned away today.` });
  if (r.tenant?.notice) problems.push({ code: 'notice', text: `${r.tenant.name} has given notice and will leave next Monday unless things improve.` });
  if (def.rentable && !r.tenant) problems.push({ code: 'vacant', text: reachable ? 'Vacant: waiting for a tenant.' : 'Vacant: no tenant will move into an unreachable room.' });
  let lastMoveOut = null;
  for (let i = s.tenancyLog.length - 1; i >= 0; i--) { const e = s.tenancyLog[i]!; if (e.roomId === r.id && e.event === 'out') { lastMoveOut = e; break; } }
  const weekly = def.rentable ? (r.tenant ? rentOf(ctx, r) : 0) : r.incomeDays.slice(-7).reduce((a, b) => a + b, 0);
  return {
    room: r, def, displayName: roomName(r), reachable, tenant: r.tenant, satisfaction: Math.round(r.sat), breakdown,
    incomeHistory: [...r.incomeDays, r.incomeToday], weeklyIncomeEstimate: Math.round(weekly), occupants: r.occupants,
    members: r.members.length, problems, lastMoveOut,
  };
}

function personReport(ctx: Ctx, id: number): PersonReport | null {
  const s = ctx.s;
  const p = ctx.w.personById.get(id);
  if (!p) return null;
  const home = p.home >= 0 ? ctx.w.roomById.get(p.home) : undefined;
  const dest = p.dest >= 0 ? ctx.w.roomById.get(p.dest) : undefined;
  let doing: string;
  const act = ACTIVITY_TEXT[p.activity] ?? '';
  switch (p.loc) {
    case 'offsite': doing = 'Away from the tower'; break;
    case 'room': {
      const r = ctx.w.roomById.get(p.room);
      doing = r ? (r.id === p.home ? (p.role === 'worker' ? `Working at ${roomName(r)}` : `At home in the ${roomName(r).toLowerCase()}`) : `In the ${roomName(r).toLowerCase()} on ${floorName(r.floor)}`) : 'Inside';
      break;
    }
    case 'queue': doing = `Waiting ${formatTicks(s.tick - p.waitStart)} for a lift on ${floorName(p.floor)}${dest ? `, heading to the ${roomName(dest).toLowerCase()}` : ''}`; break;
    case 'car': doing = `Riding a lift${dest ? ` to the ${roomName(dest).toLowerCase()} on ${floorName(dest.floor)}` : ''}`; break;
    case 'idle': doing = `Stuck on ${floorName(p.floor)}: looking for a way ${dest ? `to the ${roomName(dest).toLowerCase()}` : 'out'}`; break;
    default: doing = dest ? `Heading to the ${roomName(dest).toLowerCase()} on ${floorName(dest.floor)} ${act}`.trim() : `Heading out ${act}`.trim();
  }
  return {
    person: p, roleLabel: ROLE_LABEL[p.role], homeName: home ? `${roomName(home)} (${floorName(home.floor)})` : '', doing,
    destination: dest ? { roomId: dest.id, floor: dest.floor, x: doorX(dest), name: roomName(dest) } : null,
    moodBand: moodBand(p.mood), recent: p.moods.slice().reverse(), legs: p.route ? p.route.slice(Math.max(0, p.leg)).map((l) => ({ ...l })) : [],
  };
}

// ───────────────────────────── ghost ─────────────────────────────

function ghost(ctx: Ctx, spec: GhostSpec): GhostResult[] {
  const out: GhostResult[] = [];
  const pending: Pending[] = [];
  let running = 0;
  if (isShaftKind(spec.kind)) {
    const bottom = spec.bottom ?? spec.floor;
    const top = spec.top ?? spec.floor + 1;
    for (const x of spec.xs) {
      const p = validateShaft(ctx, spec.kind, x, bottom, top, 1, pending, running);
      if (p.ok) { running += p.cost; pending.push({ floor: bottom, x0: x, x1: x + p.w, h: top - bottom + 1 }); }
      out.push({ x, floor: bottom, w: p.w, h: p.h, ok: p.ok, reason: p.reason, text: p.text, cost: p.cost, runningCost: running });
    }
    return out;
  }
  if (!isRoomKind(spec.kind)) return spec.xs.map((x) => ({ x, floor: spec.floor, w: 1, h: 1, ok: false, reason: 'unknownKind', text: 'Unknown room type.', cost: 0, runningCost: 0 }));
  for (const x of spec.xs) {
    const p = validateRoom(ctx, spec.kind, spec.floor, x, spec.w, pending, running);
    if (p.ok) { running += p.cost; pending.push({ floor: spec.floor, x0: x, x1: x + p.w, h: p.h }); }
    out.push({ x, floor: spec.floor, w: p.w, h: p.h, ok: p.ok, reason: p.reason, text: p.text, cost: p.cost, runningCost: running });
  }
  return out;
}

export { validateResize };
