// Incidents: kitchen fire, power outage, lift breakdown, burst pipe, city inspector visit and
// the Lantern Night festival. All seeded, announced and inspectable.
import { INCIDENT_LOG_LIMIT, INCIDENT_MULT, LOT_W, PLANT_REACH, TICKS_PER_DAY, TICKS_PER_HOUR, fi } from './constants';
import { atHour, hourF, weekdayIndex } from './clock';
import { book, fmt } from './economy';
import { kindIndex } from './index-cache';
import { bump } from './mood';
import { notify } from './notify';
import { addPerson, evacuateCar, flushShaftQueues, retryDelay, startTrip } from './people';
import { chance, rand, randInt } from './rng';
import { ROOM_DEFS } from './rooms';
import { roomReachable, shaftUsableNow } from './topology';
import type { Incident, IncidentKind, Person, Room } from './types';
import { PlanCode } from './types';
import { spawnConcert, spawnVisitors } from './visitors';
import type { Ctx } from './world';
import { invalidateTopology } from './world';
import { floorName } from './build';
import { requirementsMetExcept } from './charters';
import { GRADE_RANK, LANTERN_THRESHOLDS, festivalFinal, gradeOf, lanternNow, lanternReport, nextLanternStart } from './lantern';

const H = TICKS_PER_HOUR;

function newIncident(ctx: Ctx, kind: IncidentKind, floor: number, dur: number, text: string): Incident {
  const s = ctx.s;
  const inc: Incident = {
    id: s.nextId++, kind, start: s.tick, end: s.tick + dur, floor, x0: 0, x1: 0, roomId: -1, shaftId: -1, carId: -1,
    floors: [], responder: -1, responded: false, score: null, samples: [], text,
  };
  s.incidents.push(inc);
  ctx.ev.push({ type: 'incidentStart', incidentId: inc.id, kind, floor, text });
  return inc;
}

// ───────────────────────────── power ─────────────────────────────

/** Per floor index: covered by a plant room. */
export function plantCoverage(ctx: Ctx): Uint8Array {
  const cov = new Uint8Array(ctx.s.slab.length);
  for (const r of kindIndex(ctx, 'plant')) {
    for (let f = r.floor - PLANT_REACH; f <= r.floor + PLANT_REACH; f++) {
      const i = fi(f);
      if (i >= 0 && i < cov.length) cov[i] = 1;
    }
  }
  return cov;
}

/** Floors with any slab (built floors). */
export function builtFloors(ctx: Ctx): number[] {
  const out: number[] = [];
  ctx.s.slab.forEach((row, i) => { if (row.includes(1)) out.push(i - 6); });
  return out;
}

export function uncoveredFloors(ctx: Ctx): number[] {
  // plant rooms unlock with charter 2: no power cuts (or warnings) before the fix can be built
  if (ROOM_DEFS.plant.charter > ctx.s.charter.level) return [];
  const cov = plantCoverage(ctx);
  // the street-level utility connection powers B1..2 for free
  return builtFloors(ctx).filter((f) => !cov[fi(f)] && (f < -1 || f > 2));
}

// ───────────────────────────── starting incidents ─────────────────────────────

function closeRoom(ctx: Ctx, r: Room, until: number, reason: string): void {
  r.closedUntil = Math.max(r.closedUntil, until);
  r.closedReason = reason;
  if (r.kind === 'stairs' || r.kind === 'escalator') invalidateTopology(ctx.w);
  // occupants (except staff) step out
  for (const p of ctx.s.people) {
    if (p.loc === 'room' && p.room === r.id && p.role !== 'guard') {
      bump(ctx, p, -8, 'incident', reason === 'fire' ? 'Evacuated from a fire' : `Had to leave: ${reason}`);
      const home = p.home >= 0 && p.home !== r.id && ctx.w.roomById.has(p.home) ? p.home : -1;
      if (!startTrip(ctx, p, home, 'evacuate')) { p.loc = 'idle'; p.room = -1; r.occupants = Math.max(0, r.occupants - 1); p.next = ctx.s.tick + retryDelay(ctx, p); }
    }
  }
}

export function startFire(ctx: Ctx, r: Room): Incident {
  const dur = Math.round(2.5 * H);
  const inc = newIncident(ctx, 'fire', r.floor, dur, `Kitchen fire in the ${ROOM_DEFS[r.kind].name.toLowerCase()} on ${floorName(r.floor)}`);
  inc.roomId = r.id;
  inc.x0 = r.x; inc.x1 = r.x + r.w;
  closeRoom(ctx, r, inc.end + H, 'fire');
  for (const p of ctx.s.people) if (p.loc === 'room' && p.floor === r.floor) bump(ctx, p, -3, 'incident', 'Smoke on the floor');
  notify(ctx, 'bad', inc.text + (hasSecurityFor(ctx, r.floor) ? '. Guards are on the way.' : '. No security desk covers this floor!'), { roomId: r.id, floor: r.floor, x: r.x });
  return inc;
}

function hasSecurityFor(ctx: Ctx, floor: number): boolean {
  return kindIndex(ctx, 'security').some((d) => Math.abs(d.floor - floor) <= 10);
}

export function startOutage(ctx: Ctx, floors: number[]): Incident | null {
  if (!floors.length) return null;
  const dur = randInt(ctx.s.rng, 2 * H, 4 * H);
  const inc = newIncident(ctx, 'outage', floors[0]!, dur, `Power cut on ${floors.length} floor${floors.length > 1 ? 's' : ''} without plant coverage`);
  inc.floors = floors.slice();
  for (const r of ctx.s.rooms) {
    if (!floors.includes(r.floor)) continue;
    if (ROOM_DEFS[r.kind].commercial || r.kind === 'escalator') closeRoom(ctx, r, inc.end, 'power cut');
  }
  notify(ctx, 'bad', `${inc.text}. Build plant rooms to cover every floor.`, { floor: floors[0]! });
  return inc;
}

export function startBreakdown(ctx: Ctx): Incident | null {
  const s = ctx.s;
  const cars: { shaftId: number; carIdx: number }[] = [];
  for (const sh of s.shafts) sh.cars.forEach((c, i) => { if (c.phase !== 'broken') cars.push({ shaftId: sh.id, carIdx: i }); });
  if (!cars.length) return null;
  const pick = cars[Math.floor(rand(s.rng) * cars.length)]!;
  const sh = ctx.w.shaftById.get(pick.shaftId)!;
  const car = sh.cars[pick.carIdx]!;
  evacuateCar(ctx, sh, car);
  car.phase = 'broken';
  car.dir = 0;
  car.target = null;
  sh.assignUp.fill(-1);
  sh.assignDown.fill(-1);
  const inc = newIncident(ctx, 'breakdown', Math.round(car.pos), 2 * H, `${ROOM_DEFS[sh.kind].name} car stuck at ${floorName(Math.round(car.pos))}`);
  inc.shaftId = sh.id; inc.carId = car.id;
  if (!shaftUsableNow(s, sh)) { flushShaftQueues(ctx, sh); invalidateTopology(ctx.w); }
  book(ctx, -2_000, 'damage');
  notify(ctx, 'warn', inc.text + '.', { shaftId: sh.id, floor: inc.floor });
  return inc;
}

export function startPipe(ctx: Ctx, r: Room): Incident {
  const dur = randInt(ctx.s.rng, 4 * H, 7 * H);
  const inc = newIncident(ctx, 'pipe', r.floor, dur, `Burst pipe in the ${ROOM_DEFS[r.kind].name.toLowerCase()} on ${floorName(r.floor)}`);
  inc.roomId = r.id;
  closeRoom(ctx, r, inc.end, 'burst pipe');
  book(ctx, -3_000, 'damage');
  notify(ctx, 'warn', inc.text + '. Out of use until repaired.', { roomId: r.id, floor: r.floor, x: r.x });
  return inc;
}

export function startInspection(ctx: Ctx): Incident {
  const s = ctx.s;
  const inc = newIncident(ctx, 'inspector', 0, 6 * H, 'The city inspector is touring the tower');
  const insp = addPerson(ctx, 'inspector', -1);
  insp.planDay = -1;
  // pick up to 6 reachable rooms spread over the tower
  const cands = s.rooms.filter((r) => r.kind !== 'stairs' && r.kind !== 'escalator' && r.kind !== 'concourse' && r.floor !== 0 && roomReachable(ctx, r));
  cands.sort((a, b) => a.floor - b.floor || a.x - b.x);
  const pickN = Math.min(6, cands.length);
  for (let i = 0; i < pickN; i++) insp.plan.push(cands[Math.floor(((i + 0.5) * cands.length) / pickN)]!.id);
  insp.next = s.tick;
  inc.responder = insp.id;
  notify(ctx, 'info', 'The city inspector has arrived. They will judge cleanliness, lift waits and mood.', { floor: 0 });
  return inc;
}

/** Called by the inspector when their tour is over. */
export function finishInspection(ctx: Ctx, insp: Person): void {
  const s = ctx.s;
  const inc = s.incidents.find((i) => i.kind === 'inspector' && i.responder === insp.id);
  if (!inc || inc.score !== null) return;
  const hotel = s.rooms.filter((r) => ROOM_DEFS[r.kind].hotel);
  const dirty = hotel.length ? hotel.filter((r) => r.dirty).length / hotel.length : 0;
  const waste = s.rooms.filter((r) => r.wasteDays >= 2).length;
  const clean = Math.max(0, 100 - dirty * 80 - waste * 6);
  const waits = Math.max(0, 100 - Math.max(0, s.stats.waitEma - 6) * 4);
  const score = Math.round(clean * 0.3 + waits * 0.25 + s.stats.avgMood * 0.25 + insp.mood * 0.2);
  inc.score = score;
  inc.end = s.tick;
}

function startFestival(ctx: Ctx): Incident {
  const s = ctx.s;
  const inc = newIncident(ctx, 'lantern', 0, Math.round(5 * H), 'Lantern Night: the city comes to see the Beacon lit');
  inc.waitSum0 = s.stats.waitSum;
  inc.waitCount0 = s.stats.waitCount;
  notify(ctx, 'good', `Lantern Night has begun! Watch the live score: silver (${LANTERN_THRESHOLDS.silver}) earns the charter, gold (${LANTERN_THRESHOLDS.gold}) earns the city's thanks.`, { floor: 0 });
  ctx.ev.push({ type: 'lantern', phase: 'started', score: lanternNow(ctx), grade: gradeOf(lanternNow(ctx)) });
  for (const p of s.people) if (p.loc !== 'offsite') bump(ctx, p, 3, 'festival', 'Lantern Night lights up the tower');
  spawnVisitors(ctx, 1);
  spawnConcert(ctx, 1.2);
  const beacon = kindIndex(ctx, 'beacon')[0];
  if (beacon && roomReachable(ctx, beacon)) {
    for (let i = 0; i < 120; i++) {
      const p = addPerson(ctx, 'visitor', -1);
      p.planDay = -1;
      const at = s.tick + Math.floor(rand(s.rng) * 3 * H);
      p.plan = [at, beacon.id, at + H, PlanCode.Out];
      p.next = at;
      p.activity = 'festival';
    }
  }
  return inc;
}

// ───────────────────────────── per tick / scheduling ─────────────────────────────

function endIncident(ctx: Ctx, inc: Incident): void {
  const s = ctx.s;
  let outcome = 'resolved';
  let damage = 0;
  switch (inc.kind) {
    case 'fire': {
      for (const r of s.rooms) {
        if (r.floor <= inc.floor && r.floor + r.h > inc.floor && r.x < inc.x1 && r.x + r.w > inc.x0) {
          damage += Math.max(2_000, Math.round(r.cost * 0.06));
          r.closedUntil = Math.min(r.closedUntil, s.tick + H);
        }
      }
      outcome = inc.responded ? 'put out by security' : 'burned out on its own';
      if (damage) book(ctx, -damage, 'damage');
      invalidateTopology(ctx.w);
      break;
    }
    case 'breakdown': {
      const sh = ctx.w.shaftById.get(inc.shaftId);
      const car = sh?.cars.find((c) => c.id === inc.carId);
      if (car && car.phase === 'broken') { car.phase = 'idle'; car.dir = 0; }
      outcome = inc.responded ? 'repaired after a guard secured it' : 'repaired';
      invalidateTopology(ctx.w);
      break;
    }
    case 'outage':
      outcome = 'power restored';
      break;
    case 'pipe':
      outcome = 'repaired';
      break;
    case 'inspector': {
      const score = inc.score ?? 0;
      const pass = score >= 60;
      s.charter.inspectionScore = score;
      if (pass) {
        s.charter.inspectionPassed = true;
        outcome = `passed (${score}/100)`;
        notify(ctx, 'good', `The inspector passed the tower with ${score}/100.`);
      } else {
        s.charter.inspectionAt = -1;
        s.charter.inspectionCooldown = s.tick + 4 * TICKS_PER_DAY;
        outcome = `failed (${score}/100)`;
        notify(ctx, 'bad', `The inspector failed the tower with ${score}/100 (needs 60). They can be booked again in four days once every other High-Rise requirement is met.`);
      }
      // make sure the inspector leaves
      const insp = ctx.w.personById.get(inc.responder);
      if (insp && insp.loc !== 'offsite') insp.plan.length = 0;
      break;
    }
    case 'lantern': {
      inc.samples.push(lanternNow(ctx));
      // one number for the grade, the log and every message: the rounded score the player sees
      const score = Math.round(festivalFinal(inc.samples));
      const grade = gradeOf(score);
      inc.score = Math.round(score);
      const ch = s.charter;
      ch.festivalScore = Math.round(score);
      ch.festivalTries++;
      if (GRADE_RANK[grade] > GRADE_RANK[ch.festivalGrade]) ch.festivalGrade = grade;
      s.stats.reputation = Math.min(100, s.stats.reputation + (grade === 'gold' ? 8 : grade === 'silver' ? 5 : grade === 'bronze' ? 2 : 0));
      if (GRADE_RANK[grade] >= GRADE_RANK.silver) {
        ch.festivalPassed = true;
        outcome = `${grade} (score ${Math.round(score)})`;
        notify(ctx, 'good', grade === 'gold' ? `Lantern Night was golden: score ${Math.round(score)}. The city will remember it.` : `Lantern Night was a success: silver, score ${Math.round(score)}. Gold needs ${LANTERN_THRESHOLDS.gold}.`);
      } else {
        ch.festivalAt = -1;
        const tip = lanternReport(ctx).tips[0];
        outcome = grade === 'bronze' ? `bronze (score ${Math.round(score)}, silver needs ${LANTERN_THRESHOLDS.silver})` : `fell flat (score ${Math.round(score)}, silver needs ${LANTERN_THRESHOLDS.silver})`;
        notify(ctx, grade === 'bronze' ? 'warn' : 'bad',
          `Lantern Night ${grade === 'bronze' ? 'was a modest bronze' : 'fell flat'}: score ${Math.round(score)}, silver needs ${LANTERN_THRESHOLDS.silver}. Nothing is lost: the city will try again on a later Saturday, with at least three days' notice.${tip ? ` Start with this: ${tip.text}` : ''}`);
      }
      ctx.ev.push({ type: 'lantern', phase: 'ended', score: Math.round(score), grade });
      break;
    }
  }
  s.incidentLog.push({ id: inc.id, kind: inc.kind, start: inc.start, end: s.tick, floor: inc.floor, outcome, damage });
  if (s.incidentLog.length > INCIDENT_LOG_LIMIT) s.incidentLog.shift();
  ctx.ev.push({ type: 'incidentEnd', incidentId: inc.id, kind: inc.kind, floor: inc.floor, outcome });
  if (inc.kind === 'fire' || inc.kind === 'breakdown' || inc.kind === 'pipe') {
    notify(ctx, 'info', `${inc.text}: ${outcome}${damage ? `, damage ${fmt(damage)}` : ''}.`, { floor: inc.floor, roomId: inc.roomId, shaftId: inc.shaftId });
  }
}

/** Fire spreads slowly along its floor until security reaches it. */
function spreadFire(ctx: Ctx, inc: Incident): void {
  const s = ctx.s;
  if (inc.responded || (s.tick - inc.start) % 30 !== 0) return;
  const row = s.slab[fi(inc.floor)]!;
  const x0 = Math.max(0, inc.x0 - 2), x1 = Math.min(LOT_W, inc.x1 + 2);
  if (row[x0] === 1 || inc.floor === 0) inc.x0 = x0;
  if (row[x1 - 1] === 1 || inc.floor === 0) inc.x1 = x1;
  for (const r of s.rooms) {
    if (r.floor <= inc.floor && r.floor + r.h > inc.floor && r.x < inc.x1 && r.x + r.w > inc.x0 && r.closedUntil < inc.end) {
      closeRoom(ctx, r, inc.end + H, 'fire');
    }
  }
}

export function stepIncidents(ctx: Ctx): void {
  const s = ctx.s;
  if (s.incidents.length) {
    for (let i = 0; i < s.incidents.length; i++) {
      const inc = s.incidents[i]!;
      if (inc.kind === 'fire') spreadFire(ctx, inc);
      if (inc.kind === 'inspector' && inc.score === null && s.tick >= inc.end) {
        const insp = ctx.w.personById.get(inc.responder);
        if (insp) finishInspection(ctx, insp); else inc.score = 0;
      }
      if (s.tick >= inc.end && (inc.kind !== 'inspector' || inc.score !== null)) {
        s.incidents.splice(i, 1);
        i--;
        endIncident(ctx, inc);
      }
    }
  }
  if (s.tick >= s.nextIncidentRoll) {
    rollIncident(ctx);
    s.nextIncidentRoll = s.tick + randInt(s.rng, 4 * H, 9 * H);
  }
}

function rollIncident(ctx: Ctx): void {
  const s = ctx.s;
  const m = INCIDENT_MULT[s.difficulty];
  if (s.rooms.length < 6) return;
  const food = [...kindIndex(ctx, 'cafe'), ...kindIndex(ctx, 'diner')].filter((r) => r.closedUntil <= s.tick);
  if (food.length && chance(s.rng, 0.035 * Math.sqrt(food.length) * m)) {
    startFire(ctx, food[Math.floor(rand(s.rng) * food.length)]!);
    return;
  }
  const unc = uncoveredFloors(ctx);
  if (unc.length && !s.incidents.some((i) => i.kind === 'outage') && chance(s.rng, Math.min(0.5, 0.06 * unc.length) * m)) {
    startOutage(ctx, unc);
    return;
  }
  const cars = s.shafts.reduce((n, sh) => n + sh.cars.length, 0);
  if (cars && chance(s.rng, 0.03 * Math.sqrt(cars) * m)) {
    startBreakdown(ctx);
    return;
  }
  const wet = s.rooms.filter((r) => (ROOM_DEFS[r.kind].rentable || ROOM_DEFS[r.kind].hotel || ROOM_DEFS[r.kind].commercial) && r.closedUntil <= s.tick);
  if (wet.length && chance(s.rng, 0.04 * m)) startPipe(ctx, wet[Math.floor(rand(s.rng) * wet.length)]!);
}

/** Hourly: outage effects, inspector and festival scheduling. */
export function hourlyIncidents(ctx: Ctx): void {
  const s = ctx.s;
  for (const inc of s.incidents) {
    if (inc.kind !== 'outage') continue;
    for (const p of s.people) if (p.loc === 'room' && inc.floors.includes(p.floor)) bump(ctx, p, p.role === 'guest' ? -4 : -2, 'outage', 'Sitting in a power cut');
  }
  const ch = s.charter;
  // inspector for charter 4
  if (ch.level === 3 && !ch.inspectionPassed && !s.incidents.some((i) => i.kind === 'inspector')) {
    if (ch.inspectionAt < 0 && s.tick >= ch.inspectionCooldown && requirementsMetExcept(ctx, 4, 'inspection')) {
      // next weekday at 10:00
      let t = atHour(s.tick, 10);
      if (t <= s.tick) t += TICKS_PER_DAY;
      while (weekdayIndex(t) >= 5) t += TICKS_PER_DAY;
      ch.inspectionAt = t;
      notify(ctx, 'info', 'The city has scheduled an inspection for the High-Rise charter. Keep rooms clean and lifts quick.');
    }
    if (ch.inspectionAt >= 0 && s.tick >= ch.inspectionAt) {
      ch.inspectionAt = -1;
      startInspection(ctx);
    }
  }
  // Lantern Night for charter 6
  if (ch.level === 5 && !ch.festivalPassed && !s.incidents.some((i) => i.kind === 'lantern')) {
    if (ch.festivalAt < 0 && requirementsMetExcept(ctx, 6, 'festival')) {
      // the next Saturday 18:00 that leaves at least three days to prepare
      const t = nextLanternStart(s.tick);
      ch.festivalAt = t;
      notify(ctx, 'info', `Lantern Night is set for Saturday 18:00 of week ${Math.floor(t / (7 * TICKS_PER_DAY)) + 1}. Prepare: silver (score ${LANTERN_THRESHOLDS.silver}) earns the charter. The live score is on the charter panel.`, { floor: 0 });
      ctx.ev.push({ type: 'lantern', phase: 'scheduled', score: lanternNow(ctx), grade: gradeOf(lanternNow(ctx)) });
    }
    if (ch.festivalAt >= 0 && s.tick >= ch.festivalAt) {
      ch.festivalAt = -2; // running
      startFestival(ctx);
    }
  }
  // festival keeps drawing crowds while it runs; the city scores the tower every hour
  const fest = s.incidents.find((i) => i.kind === 'lantern');
  if (fest) {
    if (s.tick > fest.start && s.tick < fest.end) {
      const now = lanternNow(ctx);
      fest.samples.push(now);
      ctx.ev.push({ type: 'lantern', phase: 'sample', score: festivalFinal(fest.samples), grade: gradeOf(festivalFinal(fest.samples)) });
    }
    if (hourF(s.tick) < 22) spawnVisitors(ctx, 0.6);
  }
}


/** Mean mood of everyone in the tower right now. */
export function towerMood(ctx: Ctx): number {
  let sum = 0, n = 0;
  for (const p of ctx.s.people) if (p.loc !== 'offsite' && p.role !== 'inspector') { sum += p.mood; n++; }
  return n ? Math.round((sum / n) * 10) / 10 : ctx.s.stats.avgMood;
}

/** Debug/cheat: start an incident of a kind now. */
export function forceIncident(ctx: Ctx, kind: IncidentKind): boolean {
  const s = ctx.s;
  switch (kind) {
    case 'fire': {
      const r = s.rooms.find((x) => ROOM_DEFS[x.kind].commercial || ROOM_DEFS[x.kind].rentable);
      if (!r) return false;
      startFire(ctx, r);
      return true;
    }
    case 'outage': return startOutage(ctx, uncoveredFloors(ctx).length ? uncoveredFloors(ctx) : builtFloors(ctx).filter((f) => f > 0).slice(0, 3)) !== null;
    case 'breakdown': return startBreakdown(ctx) !== null;
    case 'pipe': {
      const r = s.rooms.find((x) => ROOM_DEFS[x.kind].rentable || ROOM_DEFS[x.kind].commercial);
      if (!r) return false;
      startPipe(ctx, r);
      return true;
    }
    case 'inspector': startInspection(ctx); return true;
    case 'lantern': startFestival(ctx); return true;
  }
}
