// Room satisfaction (with breakdown), noise, amenities, tenant move-in/move-out, hotel bookings,
// and staffing of service rooms.
import {
  DEMAND_MULT, FREE_WASTE_POP, RENT_APPEAL, RENT_THRESHOLD, REPUTATION_PER_MOVE_OUT, TENANCY_LOG_LIMIT,
  WASTE_ROOM_CAPACITY,
} from './constants';
import { dayOf, hourOf } from './clock';
import { officeMarket } from './economy';
import { kindIndex } from './index-cache';
import { notify } from './notify';
import { addPerson, removePerson } from './people';
import { chance, hash4, hashFloat } from './rng';
import { ROOM_DEFS, capacityOf, satBonus } from './rooms';
import { guestPlan } from './schedule';
import { roomReachable } from './topology';
import type { Amenity, MoveOutReason, Room, RoomKind, SatParts } from './types';
import { PersonFlag } from './types';
import type { Ctx } from './world';

// ───────────────────────────── noise ─────────────────────────────

/** Noise heard in each room (0..10+), derived from layout; cached until the next build change. */
export function noiseMap(ctx: Ctx): Map<number, number> {
  if (ctx.w.noise) return ctx.w.noise;
  const byFloor = new Map<number, Room[]>();
  for (const r of ctx.s.rooms) {
    for (let f = r.floor; f < r.floor + r.h; f++) {
      let l = byFloor.get(f);
      if (!l) { l = []; byFloor.set(f, l); }
      l.push(r);
    }
  }
  const out = new Map<number, number>();
  for (const r of ctx.s.rooms) {
    let n = 0;
    for (let df = -1; df <= r.h; df++) {
      const f = r.floor + df;
      const list = byFloor.get(f);
      if (!list) continue;
      const vert = df >= 0 && df < r.h ? 1 : 0.45;
      for (const o of list) {
        if (o === r) continue;
        const e = ROOM_DEFS[o.kind].noise;
        if (!e) continue;
        const gap = Math.max(0, Math.max(o.x - (r.x + r.w), r.x - (o.x + o.w)));
        const fall = Math.max(0, 1 - gap / 10);
        n += e * fall * vert * 0.6;
      }
    }
    out.set(r.id, Math.round(n * 10) / 10);
  }
  ctx.w.noise = out;
  return out;
}

// ───────────────────────────── amenities ─────────────────────────────

export interface AmenityStatus {
  key: Amenity;
  met: boolean;
}

/** A room kind the player has unlocked: no penalty may depend on something they cannot build yet. */
export function kindUnlocked(ctx: Ctx, kind: RoomKind): boolean {
  return ROOM_DEFS[kind].charter <= ctx.s.charter.level;
}

function anyReachable(ctx: Ctx, kinds: RoomKind[], near?: Room, within = 99): boolean {
  for (const k of kinds) {
    for (const r of kindIndex(ctx, k)) {
      if (near && Math.abs(r.floor - near.floor) > within) continue;
      if (roomReachable(ctx, r)) return true;
    }
  }
  return false;
}

export function amenityStatus(ctx: Ctx, r: Room): AmenityStatus[] {
  const def = ROOM_DEFS[r.kind];
  const out: AmenityStatus[] = [];
  for (const a of def.wants) {
    // an amenity whose room is still locked is not held against the tower
    const provider: Partial<Record<Amenity, RoomKind[]>> = { parking: ['parking'], grocer: ['grocer'], garden: ['garden'], gym: ['gym'], restaurant: ['diner'], food: ['cafe', 'diner'] };
    const kinds = provider[a];
    if (kinds && !kinds.some((k) => kindUnlocked(ctx, k))) continue;
    switch (a) {
      case 'food': out.push({ key: a, met: anyReachable(ctx, ['cafe', 'diner']) }); break;
      case 'restaurant': out.push({ key: a, met: anyReachable(ctx, ['diner']) }); break;
      case 'parking': out.push({ key: a, met: anyReachable(ctx, ['parking']) }); break;
      case 'grocer': out.push({ key: a, met: anyReachable(ctx, ['grocer']) }); break;
      case 'garden': out.push({ key: a, met: anyReachable(ctx, ['garden'], r, 8) }); break;
      case 'gym': out.push({ key: a, met: anyReachable(ctx, ['gym']) }); break;
      default: break; // quiet / shortWaits are scored by the noise and service components
    }
  }
  return out;
}

export const AMENITY_LABEL: Record<Amenity, string> = {
  parking: 'parking', grocer: 'a grocer', garden: 'a sky garden nearby', quiet: 'quiet', food: 'somewhere to eat',
  restaurant: 'a diner', gym: 'a gym', shortWaits: 'short lift waits',
};

// ───────────────────────────── satisfaction ─────────────────────────────

export const SAT_LABEL: Record<keyof SatParts, string> = {
  mood: 'Occupant mood', noise: 'Noise', amenities: 'Amenities', rent: 'Rent vs quality', service: 'Lift service', cleanliness: 'Cleanliness',
};

export function satWeights(k: RoomKind): SatParts {
  const def = ROOM_DEFS[k];
  if (def.commercial) return { mood: 0.35, noise: 0, amenities: 0, rent: 0.2, service: 0.25, cleanliness: 0.2 };
  if (def.hotel) return { mood: 0.3, noise: 0.15, amenities: 0.12, rent: 0.08, service: 0.15, cleanliness: 0.2 };
  // lift service weighs heavily: tenants put up with a lot, but not with a commute that eats the morning
  if (k === 'apartment' || k === 'penthouse') return { mood: 0.23, noise: 0.18, amenities: 0.17, rent: 0.12, service: 0.25, cleanliness: 0.05 };
  return { mood: 0.23, noise: 0.1, amenities: 0.12, rent: 0.1, service: 0.4, cleanliness: 0.05 };
}

const REQUIRED_QUALITY: Record<Room['rent'], number> = { budget: 25, fair: 45, premium: 62, luxe: 75 };
const COMMERCIAL_PRICE_FEEL: Record<Room['rent'], number> = { budget: 90, fair: 75, premium: 55, luxe: 35 };

/** Waste the tower can process (population). */
export function wasteCapacity(ctx: Ctx): number {
  return FREE_WASTE_POP + kindIndex(ctx, 'waste').length * WASTE_ROOM_CAPACITY;
}

export function computeParts(ctx: Ctx, r: Room, avgMood: number): SatParts {
  const s = ctx.s;
  const def = ROOM_DEFS[r.kind];
  let moodSum = 0, moodN = 0;
  for (const id of r.members) {
    const p = ctx.w.personById.get(id);
    if (p) { moodSum += p.mood; moodN++; }
  }
  const mood = def.commercial ? avgMood : moodN ? moodSum / moodN : r.tenant || def.hotel ? 60 : 60;
  const noiseLevel = noiseMap(ctx).get(r.id) ?? 0;
  const quietWanted = def.wants.includes('quiet');
  const quietMult = s.policies.quietHours ? 0.75 : 1;
  const noise = clamp(100 - noiseLevel * quietMult * (quietWanted ? 14 : 8));
  const am = amenityStatus(ctx, r);
  const amenities = am.length ? (100 * am.filter((a) => a.met).length) / am.length : 100;
  const reachable = roomReachable(ctx, r);
  let service = reachable ? clamp(100 - Math.max(0, r.waitEma - 4) * (def.wants.includes('shortWaits') ? 3.2 : 2.4)) : 0;
  service = clamp(service - r.noRoute * 8);
  let cleanliness = 100;
  if (r.dirty) cleanliness = 30;
  if (r.closedUntil > s.tick) cleanliness = Math.min(cleanliness, 35);
  if (r.wasteDays >= 2) cleanliness -= (r.wasteDays - 1) * 18;
  const cap = wasteCapacity(ctx);
  if (kindUnlocked(ctx, 'waste') && s.stats.population > cap) cleanliness -= Math.min(40, ((s.stats.population - cap) / cap) * 100);
  cleanliness = clamp(cleanliness);
  let rent: number;
  if (def.commercial) rent = COMMERCIAL_PRICE_FEEL[r.rent];
  else {
    const view = r.kind === 'apartment' || r.kind === 'penthouse' || r.kind === 'office_l' ? Math.min(10, r.floor / 4) : Math.min(5, r.floor / 8);
    const quality = mood * 0.3 + amenities * 0.2 + service * 0.35 + noise * 0.15 + view;
    rent = clamp(70 + (quality - REQUIRED_QUALITY[r.rent]) * 1.4);
  }
  return { mood: clamp(mood), noise, amenities, rent, service, cleanliness };
}

const clamp = (v: number): number => (v < 0 ? 0 : v > 100 ? 100 : Math.round(v * 10) / 10);

export function scoreOf(k: RoomKind, parts: SatParts): number {
  const w = satWeights(k);
  return parts.mood * w.mood + parts.noise * w.noise + parts.amenities * w.amenities + parts.rent * w.rent + parts.service * w.service + parts.cleanliness * w.cleanliness;
}

/** Hourly: recompute satisfaction parts and smooth the score. */
export function updateSatisfaction(ctx: Ctx): void {
  const avg = ctx.s.stats.avgMood;
  for (const r of ctx.s.rooms) {
    const def = ROOM_DEFS[r.kind];
    if (!def.rentable && !def.hotel && !def.commercial) continue;
    r.satParts = computeParts(ctx, r, avg);
    const target = Math.min(100, scoreOf(r.kind, r.satParts) + satBonus(r));
    r.sat = Math.round((r.sat * 0.8 + target * 0.2) * 10) / 10;
  }
}

/** Lowest weighted component, as a move-out reason. */
export function worstPart(r: Room): { reason: MoveOutReason; text: string } {
  const w = satWeights(r.kind);
  let worst: keyof SatParts = 'mood';
  let worstLoss = -1;
  for (const k of Object.keys(w) as (keyof SatParts)[]) {
    const loss = (100 - r.satParts[k]) * w[k];
    if (loss > worstLoss) { worstLoss = loss; worst = k; }
  }
  const TEXT: Record<keyof SatParts, string> = {
    mood: 'people here were unhappy', noise: 'it was too noisy', amenities: 'amenities they wanted were missing',
    rent: 'the rent was too high for what they got', service: 'lift waits were too long', cleanliness: 'the place was not kept clean',
  };
  return { reason: worst, text: TEXT[worst] };
}

// ───────────────────────────── names ─────────────────────────────

const OFFICE_A = ['Lumen', 'Harrow', 'Quill', 'Brightwater', 'Cobalt', 'Fennick', 'Orrin', 'Saltmarsh', 'Tessel', 'Vantage', 'Wrenfield', 'Kestrel', 'Marlow', 'Pellucid', 'Ashgrove', 'Northlight'];
const OFFICE_B = ['Works', 'Partners', '& Co', 'Studio', 'Labs', 'Analytics', 'Design', 'Legal', 'Holdings', 'Collective', 'Atelier', 'Systems'];
const FAMILY = ['Okafor', 'Lindqvist', 'Moreau', 'Haddad', 'Nakamura', 'Ferreira', 'Kowalski', 'Adeyemi', 'Brennan', 'Castillo', 'Duarte', 'Eriksen', 'Ibarra', 'Jansen', 'Mbeki', 'Novak', 'Petrov', 'Quinlan', 'Rahman', 'Sato'];

export function tenantName(ctx: Ctx, r: Room): string {
  const h = hash4(ctx.s.seed, r.id, ctx.s.tick, 31);
  if (r.kind === 'office_s' || r.kind === 'office_l') return `${OFFICE_A[h % OFFICE_A.length]} ${OFFICE_B[(h >>> 8) % OFFICE_B.length]}`;
  return `The ${FAMILY[h % FAMILY.length]} household`;
}

// ───────────────────────────── move in / out ─────────────────────────────

function log(ctx: Ctx, r: Room, event: 'in' | 'out' | 'notice', tenant: string, reason: MoveOutReason | null, text: string): void {
  const s = ctx.s;
  s.tenancyLog.push({ tick: s.tick, roomId: r.id, kind: r.kind, event, tenant, reason, text });
  if (s.tenancyLog.length > TENANCY_LOG_LIMIT) s.tenancyLog.splice(0, s.tenancyLog.length - TENANCY_LOG_LIMIT);
}

export function moveIn(ctx: Ctx, r: Room): void {
  const s = ctx.s;
  const def = ROOM_DEFS[r.kind];
  const name = tenantName(ctx, r);
  r.tenant = { name, since: s.tick, notice: false };
  r.sat = Math.max(r.sat, 62);
  r.waitEma = 0;
  r.accrued = 0;
  const count = r.kind === 'apartment' || r.kind === 'penthouse' ? 1 + (hash4(s.seed, r.id, s.tick, 5) % capacityOf(r)) : capacityOf(r);
  const role = r.kind === 'office_s' || r.kind === 'office_l' ? 'worker' : 'resident';
  for (let i = 0; i < count; i++) {
    const p = addPerson(ctx, role, r.id);
    const drive = role === 'worker' ? (r.kind === 'office_l' ? 0.45 : 0.2) : r.kind === 'penthouse' ? 0.7 : 0.15;
    if (hashFloat(p.seed, 1, 2, 3) < drive) p.flags |= PersonFlag.Drives;
    if (role === 'resident') {
      // residents arrive with the moving van
      p.next = s.tick + 1 + i * 2;
    }
  }
  log(ctx, r, 'in', name, null, `${name} moved into the ${def.name.toLowerCase()}`);
  ctx.ev.push({ type: 'tenantIn', roomId: r.id, tenant: name });
  notify(ctx, 'good', `${name} moved into ${article(def.name)} ${def.name.toLowerCase()} on floor ${r.floor}.`, { roomId: r.id, floor: r.floor, x: r.x });
}

export function moveOut(ctx: Ctx, r: Room, reason: MoveOutReason, text: string): void {
  const t = r.tenant;
  if (!t) return;
  const def = ROOM_DEFS[r.kind];
  for (const id of r.members.slice()) {
    const p = ctx.w.personById.get(id);
    if (!p) continue;
    p.home = -1;
    p.flags |= PersonFlag.Leaving;
    p.plan.length = 0;
    p.planDay = -1;
    if (p.loc === 'offsite') removePerson(ctx, p);
    else { p.dest = -1; p.activity = 'leave'; if (p.loc === 'room' || p.loc === 'idle') p.next = ctx.s.tick; else p.flags |= PersonFlag.Replan; }
  }
  r.members.length = 0;
  r.tenant = null;
  r.accrued = Math.round(r.accrued); // final partial rent is still paid on Monday
  // a tenant who leaves unhappy tells the city: the next ones are harder to find
  if (reason !== 'demolished') ctx.s.stats.reputation = Math.max(0, Math.round((ctx.s.stats.reputation - REPUTATION_PER_MOVE_OUT) * 10) / 10);
  const full = `${t.name} moved out: ${text}.`;
  log(ctx, r, 'out', t.name, reason, full);
  ctx.ev.push({ type: 'tenantOut', roomId: r.id, tenant: t.name, reason, text: full });
  notify(ctx, 'bad', `${full} (${def.name}, floor ${r.floor})`, { roomId: r.id, floor: r.floor, x: r.x });
}

/** Monday review after rent: unhappy tenants give notice, those already on notice leave. */
export function weeklyReview(ctx: Ctx): void {
  for (const r of ctx.s.rooms.slice()) {
    if (!r.tenant || !ROOM_DEFS[r.kind].rentable) continue;
    if (!roomReachable(ctx, r)) {
      moveOut(ctx, r, 'unreachable', 'nobody could reach the room');
      continue;
    }
    const th = RENT_THRESHOLD[r.rent];
    if (r.sat < th) {
      const why = worstPart(r);
      if (r.tenant.notice || r.sat < th - 20) moveOut(ctx, r, why.reason, why.text);
      else {
        r.tenant.notice = true;
        const text = `${r.tenant.name} gave notice: ${why.text}.`;
        log(ctx, r, 'notice', r.tenant.name, why.reason, text);
        ctx.ev.push({ type: 'tenantNotice', roomId: r.id, tenant: r.tenant.name, reason: why.reason, text });
        notify(ctx, 'warn', `${text} Fix it before next Monday.`, { roomId: r.id, floor: r.floor, x: r.x });
      }
    } else if (r.sat >= th + 4) {
      r.tenant.notice = false;
    }
  }
}

/** Hourly 08–20: vacant reachable rentable rooms attract tenants. */
export function attractTenants(ctx: Ctx): void {
  const s = ctx.s;
  const h = hourOf(s.tick);
  if (h < 8 || h > 20) return;
  const rep = Math.pow(Math.max(5, s.stats.reputation) / 60, 1.5);
  // businesses want a lively mixed-use address: office demand thins out when the tower is all desks
  const st = s.stats;
  const market = officeMarket(st);
  const heard = Math.min(65, st.avgMood + 5);
  for (const r of s.rooms) {
    const def = ROOM_DEFS[r.kind];
    if (!def.rentable || r.tenant || r.closedUntil > s.tick) continue;
    if (!roomReachable(ctx, r)) continue;
    let base = r.kind === 'penthouse' ? 0.02 : r.kind === 'apartment' ? 0.045 : 0.06;
    if (r.kind === 'office_s' || r.kind === 'office_l') base *= Math.pow(market, 4);
    const parts = computeParts(ctx, r, s.stats.avgMood);
    // prospective tenants hear how people feel about the building, and judge the room against the rent asked:
    // a room they would soon give notice in barely draws anyone
    const predicted = scoreOf(r.kind, { ...parts, mood: heard }) + satBonus(r);
    const fit = Math.max(0.03, Math.min(1.4, (predicted - RENT_THRESHOLD[r.rent] + 6) / 30));
    const p = base * rep * RENT_APPEAL[r.rent] * fit * DEMAND_MULT[s.difficulty];
    if (chance(s.rng, p)) { r.satParts = parts; moveIn(ctx, r); }
  }
}

/** Daily 13:00: book tonight's hotel guests. */
export function bookHotel(ctx: Ctx): void {
  const s = ctx.s;
  const day = dayOf(s.tick);
  const rep = Math.max(0.2, s.stats.reputation / 60);
  const weekend = day % 7 >= 4 ? 1.15 : 1;
  for (const r of s.rooms) {
    const def = ROOM_DEFS[r.kind];
    if (!def.hotel || r.members.length || r.dirty || r.closedUntil > s.tick) continue;
    if (!roomReachable(ctx, r)) continue;
    const fit = Math.max(0.2, Math.min(1.3, (r.sat - 20) / 45));
    const p = Math.min(0.97, 0.7 * rep * RENT_APPEAL[r.rent] * fit * weekend * DEMAND_MULT[s.difficulty]);
    if (!chance(s.rng, p)) continue;
    const suite = r.kind === 'hotel_suite';
    const guests = 1 + (hash4(s.seed, r.id, day, 9) % capacityOf(r));
    const lead = addPerson(ctx, 'guest', r.id);
    lead.plan = guestPlan(lead, day, r.id, suite);
    lead.planDay = -1;
    lead.next = lead.plan[0]!;
    if (hashFloat(lead.seed, 4, 4, 4) < (suite ? 0.6 : 0.2)) lead.flags |= PersonFlag.Drives;
    for (let g = 1; g < guests; g++) {
      const p = addPerson(ctx, 'guest', r.id);
      p.plan = lead.plan.slice();
      p.planDay = -1;
      p.plan[0] = p.plan[0]! + 2;
      p.next = p.plan[0]!;
    }
  }
}

/** Service rooms get their staff when built. */
export function staffRoom(ctx: Ctx, r: Room): void {
  const role = r.kind === 'housekeeping' ? 'cleaner' : r.kind === 'security' ? 'guard' : r.kind === 'waste' ? 'porter' : null;
  if (!role) return;
  const n = ROOM_DEFS[r.kind].capacity;
  for (let i = 0; i < n; i++) {
    const p = addPerson(ctx, role, r.id);
    p.next = ctx.s.tick + 2 + i * 3;
  }
}

/** Daily waste: food & shop rooms with customers accumulate waste unless the city collects it. */
export function dailyWaste(ctx: Ctx): void {
  const s = ctx.s;
  const cityCollects = !kindUnlocked(ctx, 'waste') || (s.stats.population <= FREE_WASTE_POP && kindIndex(ctx, 'waste').length === 0);
  for (const r of s.rooms) {
    if (r.kind !== 'cafe' && r.kind !== 'diner' && r.kind !== 'shop' && r.kind !== 'grocer') continue;
    if (cityCollects) { r.wasteDays = 0; continue; }
    const last = r.incomeDays[r.incomeDays.length - 1] ?? 0;
    if (last > 0 || r.customersToday > 0) r.wasteDays++;
  }
}

const article = (n: string): string => (/^[aeiou]/i.test(n) ? 'an' : 'a');
