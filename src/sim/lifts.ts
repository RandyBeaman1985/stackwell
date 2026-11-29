// Lift dispatch and car movement.
//
// Stackwell dispatch: every hall call (floor, direction) with people waiting is assigned to the
// car with the lowest estimated time to serve it, accounting for the car's direction, committed
// stops en route and load. Assignments are re-evaluated every tick with a small hysteresis so
// cars do not flap. Cars run collective control over their own car calls + assigned hall calls,
// and park by the shaft's mode for the current day period when idle.
import { BOARD_TICKS_PER_PERSON, DOOR_TICKS, LOT_W, fi } from './constants';
import { periodOf } from './clock';
import { ROOM_DEFS, liftSpecOf } from './rooms';
import type { Car, GameState, LiftMode, Person, Shaft } from './types';
import type { Ctx } from './world';
import { dropPerson, onBoard, onAlight } from './people';
import { isFood } from './rooms';

const HYSTERESIS = 3;
const EPS = 1e-6;

export const lobbyFloor = (sh: Shaft): number => (sh.bottom <= 0 && sh.top >= 0 ? 0 : sh.bottom);

export function currentMode(s: GameState, sh: Shaft): LiftMode {
  return sh.modes[periodOf(s.tick)];
}

/** Idle parking floor for car `idx` under the current mode. */
export function carHome(s: GameState, sh: Shaft, idx: number, foodFloor: number | null = null): number {
  const n = sh.top - sh.bottom + 1;
  const cars = Math.max(1, sh.cars.length);
  const mode = currentMode(s, sh);
  const lobby = lobbyFloor(sh);
  const servedNear = (f: number): number => {
    // nearest served floor to f
    for (let d = 0; d < n; d++) {
      for (const g of [f - d, f + d]) {
        if (g >= sh.bottom && g <= sh.top && sh.served[g - sh.bottom]) return g;
      }
    }
    return f;
  };
  switch (mode) {
    case 'off':
    case 'upPeak':
      return servedNear(lobby);
    case 'downPeak':
      return servedNear(sh.top - Math.round((idx * (n - 1)) / (2 * cars)));
    case 'lunch':
      if (foodFloor !== null && idx % 2 === 0) return servedNear(foodFloor);
      return servedNear(idx === 0 ? lobby : sh.bottom + Math.round((idx * (n - 1)) / cars));
    default: {
      if (idx === 0) return servedNear(sh.home ?? lobby);
      const base = sh.home ?? lobby;
      // spread the others evenly over the shaft, skipping the base floor
      const f = sh.bottom + Math.round((idx * (n - 1)) / Math.max(1, cars - 1 + (base === sh.bottom ? 0 : 1)));
      return servedNear(f);
    }
  }
}

/** Food floor in range for lunch mode (cheap scan; only called for idle cars in lunch mode). */
function foodFloorOf(ctx: Ctx, sh: Shaft): number | null {
  let best: number | null = null;
  for (const r of ctx.s.rooms) {
    if (isFood(r.kind) && r.floor >= sh.bottom && r.floor <= sh.top && sh.served[r.floor - sh.bottom]) {
      if (best === null || Math.abs(r.floor - lobbyFloor(sh)) < Math.abs(best - lobbyFloor(sh))) best = r.floor;
    }
  }
  return best;
}

export function enqueue(s: GameState, sh: Shaft, p: Person, floor: number, dir: number): void {
  const q = sh.queues[floor - sh.bottom]!;
  const list = dir > 0 ? q.up : q.down;
  const k = list.length;
  list.push(p.id);
  p.loc = 'queue';
  p.transit = sh.id;
  p.floor = floor;
  p.dir = dir > 0 ? 1 : -1;
  // stand beside the shaft door, the line extends away from the shaft (left if there is floor there)
  const off = 0.5 + (k % 10) * 0.45;
  const row = s.slab[fi(floor)]!;
  const left = sh.x - off;
  const right = sh.x + sh.w + off;
  if (floor === 0 ? left >= 0.3 : left >= 0 && row[Math.floor(left)] === 1) p.x = left;
  else if (floor === 0 ? right < LOT_W - 0.3 : right < LOT_W && row[Math.floor(right)] === 1) p.x = right;
  else p.x = sh.x + sh.w / 2;
}

export function dequeue(sh: Shaft, p: Person): void {
  const i = p.floor - sh.bottom;
  const q = sh.queues[i];
  if (!q) return;
  for (const list of [q.up, q.down]) {
    const j = list.indexOf(p.id);
    if (j >= 0) list.splice(j, 1);
  }
}

function stopFlag(sh: Shaft, ci: number, car: Car, i: number, dir: number): boolean {
  if (car.calls[i]) return true;
  if (dir >= 0 && sh.assignUp[i] === ci) return true;
  if (dir <= 0 && sh.assignDown[i] === ci) return true;
  return false;
}

/** Estimated ticks for car `ci` to serve hall call (i, d). */
function eta(sh: Shaft, ci: number, car: Car, i: number, d: number, speed: number, cap: number): number {
  if (car.phase === 'broken') return Infinity;
  const load = car.riders.length;
  if (load >= cap) return Infinity; // a full car cannot answer a hall call
  const p = car.pos - sh.bottom;
  const n = sh.queues.length;
  let penalty = (load / cap) * 6;
  if (car.phase === 'doors') penalty += car.timer;
  const dwell = DOOR_TICKS + 1;
  let dist = 0, stops = 0;
  if (car.dir === 0) {
    dist = Math.abs(p - i);
  } else if (car.dir > 0) {
    if (d > 0 && i >= p - EPS) {
      dist = i - p;
      for (let k = Math.ceil(p - EPS); k < i; k++) if (stopFlag(sh, ci, car, k, 0)) stops++;
    } else {
      let far = p;
      for (let k = n - 1; k > p; k--) if (car.calls[k] || sh.assignUp[k] === ci || sh.assignDown[k] === ci) { far = k; break; }
      dist = far - p + Math.abs(far - i);
      for (let k = Math.ceil(p - EPS); k < n; k++) if (stopFlag(sh, ci, car, k, 0)) stops++;
    }
  } else {
    if (d < 0 && i <= p + EPS) {
      dist = p - i;
      for (let k = Math.floor(p + EPS); k > i; k--) if (stopFlag(sh, ci, car, k, 0)) stops++;
    } else {
      let far = p;
      for (let k = 0; k < p; k++) if (car.calls[k] || sh.assignUp[k] === ci || sh.assignDown[k] === ci) { far = k; break; }
      dist = p - far + Math.abs(i - far);
      for (let k = Math.floor(p + EPS); k >= 0; k--) if (stopFlag(sh, ci, car, k, 0)) stops++;
    }
  }
  return dist / speed + stops * dwell + penalty;
}

function dispatch(sh: Shaft, speed: number, cap: number, off: boolean): void {
  const n = sh.queues.length;
  for (let i = 0; i < n; i++) {
    const q = sh.queues[i]!;
    for (let pass = 0; pass < 2; pass++) {
      const up = pass === 0;
      const list = up ? q.up : q.down;
      const assign = up ? sh.assignUp : sh.assignDown;
      if (list.length === 0 || off) { assign[i] = -1; continue; }
      const cur = assign[i]!;
      let best = -1;
      let bestEta = Infinity;
      if (cur >= 0 && cur < sh.cars.length) {
        const c = sh.cars[cur]!;
        const e = eta(sh, cur, c, i, up ? 1 : -1, speed, cap);
        if (e < Infinity) { best = cur; bestEta = e - HYSTERESIS; }
      }
      for (let ci = 0; ci < sh.cars.length; ci++) {
        if (ci === cur) continue;
        const e = eta(sh, ci, sh.cars[ci]!, i, up ? 1 : -1, speed, cap);
        if (e < bestEta) { bestEta = e; best = ci; }
      }
      assign[i] = best;
    }
  }
}

function anyAhead(sh: Shaft, ci: number, car: Car, i: number, dir: number): boolean {
  const n = sh.queues.length;
  if (dir > 0) { for (let k = i + 1; k < n; k++) if (car.calls[k] || sh.assignUp[k] === ci || sh.assignDown[k] === ci) return true; }
  else if (dir < 0) { for (let k = i - 1; k >= 0; k--) if (car.calls[k] || sh.assignUp[k] === ci || sh.assignDown[k] === ci) return true; }
  return false;
}

/** Next floor index to stop at, or -1. */
function nextStop(sh: Shaft, ci: number, car: Car): number {
  const n = sh.queues.length;
  const p = car.pos - sh.bottom;
  const dir = car.dir;
  if (dir > 0) {
    for (let k = Math.ceil(p - EPS); k < n; k++) {
      if (k <= p - EPS) continue;
      if (car.calls[k] || sh.assignUp[k] === ci) return k;
    }
    for (let k = n - 1; k > p + EPS; k--) if (sh.assignDown[k] === ci) return k;
    return -1;
  }
  if (dir < 0) {
    for (let k = Math.floor(p + EPS); k >= 0; k--) {
      if (k >= p + EPS) continue;
      if (car.calls[k] || sh.assignDown[k] === ci) return k;
    }
    for (let k = 0; k < p - EPS; k++) if (sh.assignUp[k] === ci) return k;
    return -1;
  }
  // idle: nearest of anything
  let best = -1, bd = Infinity;
  for (let k = 0; k < n; k++) {
    if (car.calls[k] || sh.assignUp[k] === ci || sh.assignDown[k] === ci) {
      const d = Math.abs(k - p);
      if (d < bd) { bd = d; best = k; }
    }
  }
  return best;
}

export function stepLifts(ctx: Ctx): void {
  const s = ctx.s;
  for (const sh of s.shafts) {
    if (sh.cars.length === 0) continue;
    const spec = liftSpecOf(sh);
    const off = currentMode(s, sh) === 'off';
    dispatch(sh, spec.speed, spec.capacity, off);
    for (let ci = 0; ci < sh.cars.length; ci++) stepCar(ctx, sh, ci, sh.cars[ci]!, spec.speed, spec.capacity, off);
  }
}

function stepCar(ctx: Ctx, sh: Shaft, ci: number, car: Car, speed: number, cap: number, off: boolean): void {
  if (car.phase === 'broken') return;
  if (car.phase === 'doors') {
    car.timer -= 1;
    if (car.timer > 0) return;
    car.phase = 'idle';
    ctx.ev.push({ type: 'liftDoors', shaftId: sh.id, carId: car.id, floor: Math.round(car.pos), open: false });
  }
  if (car.phase === 'idle') {
    const i = Math.round(car.pos) - sh.bottom;
    // anything to do right here? A full car cannot take on more people, and a car committed to
    // going one way only answers a hall call for the other way once nothing is left ahead.
    const room = car.riders.length < cap && !off;
    const q = sh.queues[i]!;
    const upHere = room && sh.assignUp[i] === ci && q.up.length > 0 && (car.dir >= 0 || !anyAhead(sh, ci, car, i, -1));
    const downHere = room && sh.assignDown[i] === ci && q.down.length > 0 && (car.dir <= 0 || !anyAhead(sh, ci, car, i, 1));
    if (car.calls[i] || upHere || downHere) {
      serveStop(ctx, sh, ci, car, i, cap, off);
      return;
    }
    let k = nextStop(sh, ci, car);
    if (k < 0 && car.dir !== 0) { car.dir = 0; k = nextStop(sh, ci, car); }
    if (k < 0) {
      // park
      const food = currentMode(ctx.s, sh) === 'lunch' ? foodFloorOf(ctx, sh) : null;
      const home = carHome(ctx.s, sh, ci, food);
      if (Math.abs(car.pos - home) < EPS) { car.dir = 0; car.target = null; return; }
      car.target = home;
      car.dir = home > car.pos ? 1 : -1;
      car.phase = 'moving';
    } else {
      car.target = k + sh.bottom;
      if (Math.abs(k - (car.pos - sh.bottom)) < EPS) { serveStop(ctx, sh, ci, car, k, cap, off); return; }
      car.dir = k + sh.bottom > car.pos ? 1 : -1;
      car.phase = 'moving';
    }
  }
  if (car.phase === 'moving') {
    // re-pick the nearest stop ahead (calls may have been assigned en route)
    const k = nextStop(sh, ci, car);
    let target: number;
    let isStop = false;
    if (k >= 0 && (car.dir > 0 ? k + sh.bottom >= car.pos : k + sh.bottom <= car.pos)) { target = k + sh.bottom; isStop = true; }
    else if (car.target !== null && (car.dir > 0 ? car.target >= car.pos : car.target <= car.pos)) target = car.target;
    else target = car.dir > 0 ? Math.ceil(car.pos - EPS) : Math.floor(car.pos + EPS);
    // parking target superseded by a real stop
    const next = car.pos + car.dir * speed;
    const reached = car.dir > 0 ? next >= target - EPS : next <= target + EPS;
    if (!reached) { car.pos = next; return; }
    car.pos = target;
    car.target = null;
    const i = target - sh.bottom;
    ctx.ev.push({ type: 'liftArrived', shaftId: sh.id, carId: car.id, floor: target });
    if (isStop || car.calls[i] || car.riders.length) serveStop(ctx, sh, ci, car, i, cap, off);
    else { car.phase = 'idle'; car.dir = 0; }
  }
}

function serveStop(ctx: Ctx, sh: Shaft, ci: number, car: Car, i: number, cap: number, off: boolean): void {
  const floor = i + sh.bottom;
  car.pos = floor;
  let moved = 0;
  // unload
  if (car.riders.length) {
    let w = 0;
    for (let r = 0; r < car.riders.length; r++) {
      const pid = car.riders[r]!;
      const p = ctx.w.personById.get(pid);
      if (!p) continue;
      const leg = p.route ? p.route[p.leg] : undefined;
      if (!leg || leg.to === floor) { onAlight(ctx, p, sh, car, floor); moved++; }
      else car.riders[w++] = pid;
    }
    car.riders.length = w;
  }
  car.calls[i] = false;
  // choose service direction
  const q = sh.queues[i]!;
  let dir: number = car.dir;
  if (dir !== 0 && !anyAhead(sh, ci, car, i, dir) && (dir > 0 ? q.up.length === 0 : q.down.length === 0)) dir = 0;
  if (dir === 0) {
    if (anyAhead(sh, ci, car, i, 1) || (sh.assignUp[i] === ci && q.up.length)) dir = 1;
    else if (anyAhead(sh, ci, car, i, -1) || (sh.assignDown[i] === ci && q.down.length)) dir = -1;
    else if (q.up.length && q.up.length >= q.down.length) dir = 1;
    else if (q.down.length) dir = -1;
  }
  // load
  if (!off && dir !== 0) {
    const list = dir > 0 ? q.up : q.down;
    let taken = 0;
    while (taken < list.length && car.riders.length < cap) {
      const pid = list[taken]!;
      taken++;
      const p = ctx.w.personById.get(pid);
      if (!p) continue;
      const leg = p.route ? p.route[p.leg] : undefined;
      if (!leg || leg.to < sh.bottom || leg.to > sh.top || leg.to === floor) { dropPerson(ctx, p, floor, p.x); continue; }
      car.riders.push(pid);
      car.calls[leg.to - sh.bottom] = true;
      onBoard(ctx, p, sh, car, i);
      moved++;
    }
    // remove boarded (and invalid) people from the queue; anyone left stays (car full)
    if (taken > 0) {
      const rest: number[] = [];
      for (let k = taken; k < list.length; k++) rest.push(list[k]!);
      // people skipped as invalid were dropped; keep the rest
      list.length = 0;
      for (const id of rest) list.push(id);
    }
    // served or full: either way this car is done with the call (dispatch reassigns leftovers)
    if (dir > 0) sh.assignUp[i] = -1; else sh.assignDown[i] = -1;
  }
  car.dir = dir as -1 | 0 | 1;
  if (car.riders.length === 0 && !anyAhead(sh, ci, car, i, dir)) car.dir = 0;
  car.trips++;
  if (moved > 0) {
    car.phase = 'doors';
    car.timer = DOOR_TICKS + Math.ceil(moved * BOARD_TICKS_PER_PERSON);
    ctx.ev.push({ type: 'liftDoors', shaftId: sh.id, carId: car.id, floor, open: true });
  } else {
    car.phase = 'idle';
  }
}

/** Hourly roll of shaft wait statistics. */
export function rollLiftHour(ctx: Ctx): void {
  for (const sh of ctx.s.shafts) {
    const st = sh.stats;
    st.hourly.push(st.hourCount ? st.hourSum / st.hourCount : 0);
    if (st.hourly.length > 24) st.hourly.shift();
    st.hourSum = 0; st.hourCount = 0;
  }
}

export function rollLiftDay(ctx: Ctx): void {
  for (const sh of ctx.s.shafts) {
    sh.stats.waitSum = 0; sh.stats.waitCount = 0; sh.stats.waitMax = 0; sh.stats.ridersToday = 0;
  }
}

export function recordWait(sh: Shaft, floor: number, wait: number): void {
  const st = sh.stats;
  st.waitSum += wait; st.waitCount++; st.hourSum += wait; st.hourCount++; st.ridersToday++;
  if (wait > st.waitMax) st.waitMax = wait;
  const i = floor - sh.bottom;
  st.floorWait[i] = st.floorWait[i]! * 0.9 + wait * 0.1;
}

