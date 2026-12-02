// Save validation: every field of a save is checked for type and range, and the references
// between objects are checked, before any of it reaches the simulation. A bad save throws a
// SaveError whose message names the first bad path, e.g.
//   Save file is damaged at rooms[12].x: expected a whole number from 0 to 119, got "abc".
// Derived counters (room occupants) are repaired rather than rejected.
import { FLOOR_COUNT, LOT_W, MAX_FLOOR, MIN_FLOOR } from './constants';
import { LEDGER_CATEGORIES } from './economy';
import { ROOM_DEFS, ROOM_KINDS, SHAFT_KINDS } from './rooms';
import type { GameState } from './types';
import { SaveError } from './types';

type Check = (v: unknown, path: string) => void;

const MAX_ID = 1_000_000_000;
const MAX_TICK = 2_000_000_000;
const MAX_MONEY = 1e13;

function bad(path: string, expected: string, v: unknown): never {
  let got: string;
  if (v === undefined) got = 'nothing (missing)';
  else if (typeof v === 'string') got = JSON.stringify(v.length > 40 ? v.slice(0, 40) + '…' : v);
  else if (typeof v === 'number') got = String(v);
  else if (v === null) got = 'null';
  else if (Array.isArray(v)) got = `an array of ${v.length}`;
  else got = `a ${typeof v}`;
  throw new SaveError(`Save file is damaged at ${path}: expected ${expected}, got ${got}.`);
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const num = (min = -Infinity, max = Infinity): Check => (v, p) => {
  if (!isNum(v) || v < min || v > max) bad(p, `a number${min > -Infinity || max < Infinity ? ` from ${min} to ${max}` : ''}`, v);
};
const int = (min = -Infinity, max = Infinity): Check => (v, p) => {
  if (!isNum(v) || !Number.isInteger(v) || v < min || v > max) bad(p, `a whole number${min > -Infinity || max < Infinity ? ` from ${min} to ${max}` : ''}`, v);
};
const str = (max = 400): Check => (v, p) => {
  if (typeof v !== 'string' || v.length > max) bad(p, `text of at most ${max} characters`, v);
};
const bool: Check = (v, p) => { if (typeof v !== 'boolean') bad(p, 'true or false', v); };
const lit = (...vals: readonly (string | number)[]): Check => (v, p) => {
  if (!vals.includes(v as string | number)) bad(p, `one of ${vals.map((x) => JSON.stringify(x)).join(', ')}`, v);
};
const nullable = (c: Check): Check => (v, p) => { if (v !== null) c(v, p); };
const optional = (c: Check): Check => (v, p) => { if (v !== undefined) c(v, p); };
const arr = (item: Check, max = 1_000_000, len = -1): Check => (v, p) => {
  if (!Array.isArray(v)) bad(p, 'a list', v);
  if (len >= 0 && v.length !== len) bad(p, `a list of exactly ${len}`, v);
  if (v.length > max) bad(p, `a list of at most ${max}`, v);
  for (let i = 0; i < v.length; i++) item(v[i], `${p}[${i}]`);
};
const obj = (fields: Record<string, Check>): Check => (v, p) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) bad(p, 'an object', v);
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(fields)) fields[k]!(o[k], p ? `${p}.${k}` : k);
};
const record = (key: Check, value: Check, max = 1000): Check => (v, p) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) bad(p, 'an object', v);
  const keys = Object.keys(v as object);
  if (keys.length > max) bad(p, `at most ${max} entries`, v);
  for (const k of keys) { key(k, `${p}.${k}`); value((v as Record<string, unknown>)[k], `${p}.${k}`); }
};

// ───────────────────────────── vocabularies ─────────────────────────────

const ROLES = ['worker', 'resident', 'guest', 'visitor', 'cleaner', 'guard', 'porter', 'inspector'] as const;
const LOCS = ['offsite', 'room', 'walk', 'idle', 'flight', 'queue', 'car'] as const;
const ACTIVITIES = [
  'none', 'arrive', 'work', 'lunch', 'home', 'errand', 'leave', 'shop', 'dine', 'cafe', 'concert', 'gym', 'garden', 'observe', 'clinic',
  'checkin', 'stay', 'checkout', 'clean', 'respond', 'patrol', 'collect', 'inspect', 'festival', 'evacuate',
] as const;
const MOOD_CAUSES = ['wait', 'crowd', 'walk', 'stairs', 'noise', 'dirt', 'incident', 'outage', 'garden', 'amenity', 'noRoute', 'full', 'trip', 'clinic', 'festival', 'waste', 'home'] as const;
const RENTS = ['budget', 'fair', 'premium', 'luxe'] as const;
const MODES = ['balanced', 'upPeak', 'downPeak', 'lunch', 'off'] as const;
const PERIODS = ['night', 'morning', 'midday', 'afternoon', 'evening'] as const;
const INCIDENTS = ['fire', 'outage', 'breakdown', 'pipe', 'inspector', 'lantern'] as const;
const SEVERITIES = ['info', 'good', 'warn', 'bad'] as const;
const MOVE_OUT = ['mood', 'noise', 'amenities', 'rent', 'service', 'cleanliness', 'unreachable', 'demolished'] as const;
const POLICIES = ['quietHours', 'staffOvertime', 'lobbyMusic'] as const;
const COMMISSION_IDS = ['lobbyMural', 'atriumFountain', 'lightSculpture', 'skyTelescope'] as const;

const floor = int(MIN_FLOOR, MAX_FLOOR);
const tile = int(0, LOT_W - 1);
const id = int(1, MAX_ID);
const refId = int(-1, MAX_ID);
const tick = int(-1, MAX_TICK);
const money = num(-MAX_MONEY, MAX_MONEY);
const unit = num(0, 100);

// ───────────────────────────── commands ─────────────────────────────

const checkCommand: Check = (v, p) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) bad(p, 'a command', v);
  const c = v as Record<string, unknown>;
  const t = c['type'];
  const at = (f: Check, k: string): void => f(c[k], `${p}.${k}`);
  switch (t) {
    case 'placeRoom': at(lit(...ROOM_KINDS), 'kind'); at(floor, 'floor'); at(tile, 'x'); at(optional(int(1, LOT_W)), 'w'); return;
    case 'placeShaft': at(lit(...SHAFT_KINDS), 'kind'); at(tile, 'x'); at(floor, 'bottom'); at(floor, 'top'); at(optional(int(1, 8)), 'cars'); return;
    case 'resizeShaft': at(id, 'shaftId'); at(floor, 'bottom'); at(floor, 'top'); return;
    case 'addCar': case 'removeCar': case 'demolishShaft': at(id, 'shaftId'); return;
    case 'demolishRoom': at(id, 'roomId'); return;
    case 'setRent': at(arr(id, 5000), 'roomIds'); at(lit(...RENTS), 'level'); return;
    case 'setLiftServed': at(id, 'shaftId'); at(floor, 'floor'); at(bool, 'served'); return;
    case 'setLiftMode': at(id, 'shaftId'); at(lit(...PERIODS), 'period'); at(lit(...MODES), 'mode'); return;
    case 'setLiftHome': at(id, 'shaftId'); at(nullable(floor), 'floor'); return;
    case 'rename': at(lit('room', 'shaft', 'tower'), 'target'); at(int(-1, MAX_ID), 'id'); at(str(40), 'name'); return;
    case 'setPolicy': at(lit(...POLICIES), 'policy'); at(bool, 'value'); return;
    case 'refitRooms': at(arr(id, 2000), 'roomIds'); return;
    case 'upgradeShaft': at(id, 'shaftId'); at(lit('drive', 'cabin'), 'part'); return;
    case 'commission': at(lit(...COMMISSION_IDS), 'project'); return;
    case 'tutorialFlag': at(str(80), 'flag'); at(bool, 'value'); return;
    case 'cheat': at(lit('money', 'charter', 'fillTenants', 'incident', 'crowd'), 'cheat'); at(optional(num(-MAX_MONEY, MAX_MONEY)), 'amount'); at(optional(lit(...INCIDENTS)), 'incident'); return;
    default: bad(`${p}.type`, 'a known command type', t);
  }
};

// ───────────────────────────── world objects ─────────────────────────────

const checkRoom: Check = (v, p) => {
  obj({
    id, kind: lit(...ROOM_KINDS), floor, x: tile, w: int(1, LOT_W), h: int(1, 2), name: str(80), variant: int(0, 2), rent: lit(...RENTS),
    builtTick: tick, cost: num(0, MAX_MONEY), tenant: nullable(obj({ name: str(120), since: tick, notice: bool })),
    sat: unit, satParts: obj({ mood: unit, noise: unit, amenities: unit, rent: unit, service: unit, cleanliness: unit }),
    dirty: bool, closedUntil: int(0, MAX_TICK), closedReason: str(80), occupants: int(0, 100_000), members: arr(id, 100_000),
    waitEma: num(0, 1e7), noRoute: int(0, 1e7), turnedAway: int(0, 1e7), customersToday: int(0, 1e8), customersWeek: int(0, 1e9),
    incomeToday: money, incomeDays: arr(money, 60), accrued: num(-MAX_MONEY, MAX_MONEY), claimedBy: refId, wasteDays: int(0, 1e6),
    tier: optional(int(0, 3)),
  })(v, p);
  const r = v as { kind: keyof typeof ROOM_DEFS; floor: number; x: number; w: number; h: number };
  const def = ROOM_DEFS[r.kind];
  if (r.kind !== 'concourse' && r.w !== def.w) bad(`${p}.w`, `${def.w} (the width of a ${def.name})`, r.w);
  if (r.h !== def.h) bad(`${p}.h`, `${def.h} (the height of a ${def.name})`, r.h);
  if (r.x + r.w > LOT_W) bad(`${p}.w`, `a room inside the lot (x + w at most ${LOT_W})`, r.x + r.w);
  if (r.floor + r.h - 1 > MAX_FLOOR) bad(`${p}.floor`, `a room below the top floor (${MAX_FLOOR})`, r.floor);
};

function checkCar(n: number, bottom: number, top: number): Check {
  return (v, p) => {
    obj({
      id, pos: num(bottom, top), dir: lit(-1, 0, 1), phase: lit('idle', 'moving', 'doors', 'broken'), timer: int(0, 10_000),
      riders: arr(id, 1000), calls: arr(bool, n, n), target: nullable(int(bottom, top)), trips: int(0, 1e9),
    })(v, p);
  };
}

const checkShaft: Check = (v, p) => {
  // the span first, because the per-floor arrays depend on it
  obj({ kind: lit(...SHAFT_KINDS), x: tile, w: int(1, 3), bottom: floor, top: floor })(v, p);
  const sh = v as { kind: (typeof SHAFT_KINDS)[number]; x: number; w: number; bottom: number; top: number };
  if (sh.top <= sh.bottom) bad(`${p}.top`, `a floor above bottom (${sh.bottom})`, sh.top);
  const def = ROOM_DEFS[sh.kind];
  if (sh.w !== def.w) bad(`${p}.w`, `${def.w} (the width of a ${def.name})`, sh.w);
  if (sh.x + sh.w > LOT_W) bad(`${p}.x`, `a shaft inside the lot`, sh.x);
  const n = sh.top - sh.bottom + 1;
  if (n > def.lift!.maxFloors) bad(`${p}.top`, `a span of at most ${def.lift!.maxFloors} floors`, n);
  const modes = obj(Object.fromEntries(PERIODS.map((k) => [k, lit(...MODES)])));
  obj({
    id, name: str(80), builtTick: tick, cost: num(0, MAX_MONEY), served: arr(bool, n, n), modes,
    home: nullable(int(sh.bottom, sh.top)), cars: arr(checkCar(n, sh.bottom, sh.top), 8),
    queues: arr(obj({ up: arr(id, 100_000), down: arr(id, 100_000) }), n, n),
    assignUp: arr(int(-1, 8), n, n), assignDown: arr(int(-1, 8), n, n),
    stats: obj({
      waitSum: num(0, 1e12), waitCount: int(0, 1e9), waitMax: num(0, 1e9), floorWait: arr(num(0, 1e7), n, n), hourly: arr(num(0, 1e9), 48),
      hourSum: num(0, 1e12), hourCount: int(0, 1e9), ridersToday: int(0, 1e9),
    }),
    drive: optional(int(0, 3)), cabin: optional(int(0, 3)),
  })(v, p);
  const cars = (v as { cars: unknown[] }).cars;
  if (cars.length > def.lift!.maxCars) bad(`${p}.cars`, `at most ${def.lift!.maxCars} cars`, cars);
};

const checkLeg: Check = obj({ k: lit('walk', 'stairs', 'esc', 'lift'), id: refId, from: floor, to: floor, x: num(0, LOT_W) });

const checkPerson: Check = obj({
  id, role: lit(...ROLES), home: refId, loc: lit(...LOCS), floor, x: num(0, LOT_W), room: refId, dest: refId, activity: lit(...ACTIVITIES),
  route: nullable(arr(checkLeg, 200)), leg: int(-1, 1000), transit: refId, car: refId, dir: lit(-1, 0, 1), prog: num(0, 4),
  waitStart: tick, tripStart: tick, tripWait: num(0, 1e9), walked: num(0, 1e9), next: tick, mood: unit,
  moods: arr(obj({ tick, delta: num(-1000, 1000), cause: lit(...MOOD_CAUSES), text: str(200) }), 20), seed: int(0, 4_294_967_295),
  plan: arr(num(-1e9, MAX_TICK), 400), planDay: int(-2, 1e7), flags: int(0, 4095), task: refId,
});

const checkIncident: Check = obj({
  id, kind: lit(...INCIDENTS), start: tick, end: tick, floor, x0: int(0, LOT_W), x1: int(0, LOT_W), roomId: refId, shaftId: refId, carId: refId,
  floors: arr(floor, FLOOR_COUNT), responder: refId, responded: bool, score: nullable(num(-1000, 1000)), samples: arr(num(-1000, 1000), 100), text: str(300),
  waitSum0: optional(num(0, 1e12)), waitCount0: optional(num(0, 1e9)),
});

const money12 = obj(Object.fromEntries(LEDGER_CATEGORIES.map((k) => [k, money])));
const checkPeriod: Check = obj({ index: int(-1, 1e7), income: money, expense: money, net: money, cash: money, byCategory: money12 });

const checkUndo: Check = (v, p) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) bad(p, 'an undo entry', v);
  const kind = (v as { kind?: unknown }).kind;
  const common = { tick, cmd: checkCommand };
  const carve = optional(nullable(obj({
    refund: money,
    rooms: arr(obj({ before: checkRoom, tiles: int(0, LOT_W), added: arr(id, 10) }), 600),
  })));
  // [floor, x] pairs
  const slab = optional(arr(int(MIN_FLOOR, LOT_W - 1), 40_000));
  switch (kind) {
    case 'placeRoom': obj({ ...common, roomId: id, cost: money, slab, more: optional(arr(id, LOT_W)) })(v, p); return;
    case 'placeShaft': obj({ ...common, shaftId: id, cost: money, slab, carve })(v, p); return;
    case 'demolishRoom': obj({ ...common, room: checkRoom, refund: money, slab })(v, p); return;
    case 'demolishShaft': obj({ ...common, shaft: checkShaft, refund: money, slab })(v, p); return;
    case 'resizeShaft': obj({ ...common, shaftId: id, bottom: floor, top: floor, cost: money, slab, carve })(v, p); return;
    case 'addCar': obj({ ...common, shaftId: id, cost: money })(v, p); return;
    case 'removeCar': obj({ ...common, shaftId: id, refund: money })(v, p); return;
    default: bad(`${p}.kind`, 'a known undo entry kind', kind);
  }
};

const checkState: Check = obj({
  version: int(1, 1000), name: str(200), seed: int(0, 4_294_967_295), difficulty: lit('relaxed', 'standard', 'tight'), tick: int(0, MAX_TICK),
  rng: arr(int(0, 4_294_967_295), 4, 4), nextId: int(1, MAX_ID * 2), cash: num(-MAX_MONEY, MAX_MONEY),
  slab: arr(arr(lit(0, 1), LOT_W, LOT_W), FLOOR_COUNT, FLOOR_COUNT),
  rooms: arr(checkRoom, 20_000), shafts: arr(checkShaft, 500), people: arr(checkPerson, 400_000),
  incidents: arr(checkIncident, 200), incidentLog: arr(obj({ id, kind: lit(...INCIDENTS), start: tick, end: tick, floor, outcome: str(200), damage: money }), 500),
  notifications: arr(obj({
    id, tick, severity: lit(...SEVERITIES), text: str(1500), floor: nullable(floor), x: nullable(num(0, LOT_W)), roomId: refId, shaftId: refId,
  }), 500),
  tenancyLog: arr(obj({ tick, roomId: refId, kind: lit(...ROOM_KINDS), event: lit('in', 'out', 'notice'), tenant: str(200), reason: nullable(lit(...MOVE_OUT)), text: str(500) }), 1000),
  ledger: obj({ startCash: money, lifetime: money12, today: money12, week: money12, days: arr(checkPeriod, 60), weeks: arr(checkPeriod, 120) }),
  charter: obj({
    level: int(1, 6), earned: arr(obj({ level: int(1, 6), tick }), 6), inspectionPassed: bool, inspectionScore: nullable(num(0, 100)),
    inspectionAt: int(-2, MAX_TICK), inspectionCooldown: int(0, MAX_TICK), festivalPassed: bool, festivalScore: nullable(num(0, 100)),
    festivalAt: int(-2, MAX_TICK), festivalGrade: lit('none', 'bronze', 'silver', 'gold'), festivalTries: int(0, 10_000),
  }),
  stats: obj({
    population: int(0, 1e7), workers: int(0, 1e7), residents: int(0, 1e7), guests: int(0, 1e7), avgVisitors: int(0, 1e7), visitorsToday: int(0, 1e7),
    visitorDays: arr(int(0, 1e7), 7), avgMood: unit, reputation: unit, daysInRed: int(0, 1e6), waitSum: num(0, 1e12), waitCount: int(0, 1e9),
    waitEma: num(0, 1e7), tripsToday: int(0, 1e9), noRouteToday: int(0, 1e9),
  }),
  policies: obj(Object.fromEntries(POLICIES.map((k) => [k, bool]))), tutorial: record(str(80), bool),
  undo: arr(checkUndo, 200), redo: arr(checkCommand, 200),
  gameOver: nullable(obj({ tick, reason: str(300) })), nextIncidentRoll: int(0, MAX_TICK), debug: bool,
  commissions: arr(lit(...COMMISSION_IDS), 8),
});

// ───────────────────────────── references ─────────────────────────────

function checkReferences(s: GameState): void {
  const rooms = new Map<number, GameState['rooms'][number]>();
  const shafts = new Map<number, GameState['shafts'][number]>();
  const ids = new Set<number>();
  const claim = (n: number, path: string): void => {
    if (ids.has(n)) bad(`${path}.id`, 'an id used only once', n);
    ids.add(n);
    if (n >= s.nextId) bad(`${path}.id`, `an id below nextId (${s.nextId})`, n);
  };
  s.rooms.forEach((r, i) => { claim(r.id, `rooms[${i}]`); rooms.set(r.id, r); });
  s.shafts.forEach((sh, i) => { claim(sh.id, `shafts[${i}]`); shafts.set(sh.id, sh); });
  const people = new Map<number, GameState['people'][number]>();
  s.people.forEach((p, i) => { claim(p.id, `people[${i}]`); people.set(p.id, p); });

  // nothing overlaps: rooms and shafts occupy distinct tiles
  const taken = new Uint8Array(FLOOR_COUNT * LOT_W);
  const take = (f: number, x0: number, w: number, h: number, path: string): void => {
    for (let ff = f; ff < f + h; ff++) {
      for (let x = x0; x < x0 + w; x++) {
        const i = (ff - MIN_FLOOR) * LOT_W + x;
        if (taken[i]) bad(path, 'a spot that no other room or shaft occupies', `${f}:${x}`);
        taken[i] = 1;
        if (s.slab[ff - MIN_FLOOR]![x] !== 1) bad(path, 'a spot with floor slab under it', `${ff}:${x}`);
      }
    }
  };
  s.rooms.forEach((r, i) => take(r.floor, r.x, r.w, r.h, `rooms[${i}]`));
  s.shafts.forEach((sh, i) => take(sh.bottom, sh.x, sh.w, sh.top - sh.bottom + 1, `shafts[${i}]`));

  s.rooms.forEach((r, i) => {
    r.members.forEach((m, j) => {
      const p = people.get(m);
      if (!p || p.home !== r.id) bad(`rooms[${i}].members[${j}]`, 'a person who lives here', m);
    });
    if (r.claimedBy >= 0 && !people.has(r.claimedBy)) r.claimedBy = -1;
  });
  const occ = new Map<number, number>();
  s.people.forEach((p, i) => {
    const path = `people[${i}]`;
    if (p.home >= 0) {
      const h = rooms.get(p.home);
      if (!h) bad(`${path}.home`, 'an existing room (or -1)', p.home);
      if (!h.members.includes(p.id)) bad(`${path}.home`, 'a room that lists this person as a member', p.home);
    }
    if (p.plan.length % 2 !== 0) bad(`${path}.plan`, 'a list of (time, target) pairs', p.plan);
    const legOk = p.route !== null && p.leg >= 0 && p.leg < p.route.length;
    switch (p.loc) {
      case 'room': {
        if (!rooms.has(p.room)) bad(`${path}.room`, 'an existing room', p.room);
        occ.set(p.room, (occ.get(p.room) ?? 0) + 1);
        break;
      }
      case 'walk':
        if (!legOk) bad(`${path}.route`, 'a route with the current leg in range', p.route === null ? null : p.leg);
        break;
      case 'flight': {
        const r = rooms.get(p.transit);
        if (!r || (r.kind !== 'stairs' && r.kind !== 'escalator')) bad(`${path}.transit`, 'an existing stairwell or escalator', p.transit);
        if (!legOk) bad(`${path}.route`, 'a route with the current leg in range', p.route === null ? null : p.leg);
        occ.set(p.transit, (occ.get(p.transit) ?? 0) + 1);
        break;
      }
      case 'queue': {
        const sh = shafts.get(p.transit);
        if (!sh) bad(`${path}.transit`, 'an existing shaft', p.transit);
        if (p.floor < sh.bottom || p.floor > sh.top) bad(`${path}.floor`, 'a floor the shaft reaches', p.floor);
        const q = sh.queues[p.floor - sh.bottom]!;
        if (!q.up.includes(p.id) && !q.down.includes(p.id)) bad(`${path}.loc`, 'a person who is in the shaft queue', p.loc);
        if (!legOk) bad(`${path}.route`, 'a route with the current leg in range', p.route === null ? null : p.leg);
        break;
      }
      case 'car': {
        const sh = shafts.get(p.transit);
        if (!sh) bad(`${path}.transit`, 'an existing shaft', p.transit);
        const c = sh.cars.find((x) => x.id === p.car);
        if (!c || !c.riders.includes(p.id)) bad(`${path}.car`, 'a car that carries this person', p.car);
        if (!legOk) bad(`${path}.route`, 'a route with the current leg in range', p.route === null ? null : p.leg);
        break;
      }
      default:
    }
  });
  // queues and cars hold exactly the people who say they are in them
  s.shafts.forEach((sh, i) => {
    sh.queues.forEach((q, f) => {
      for (const [name, list] of [['up', q.up], ['down', q.down]] as const) {
        list.forEach((pid, j) => {
          const p = people.get(pid);
          if (!p || p.loc !== 'queue' || p.transit !== sh.id || p.floor !== sh.bottom + f) bad(`shafts[${i}].queues[${f}].${name}[${j}]`, 'a person waiting here', pid);
        });
      }
    });
    sh.cars.forEach((c, k) => {
      c.riders.forEach((pid, j) => {
        const p = people.get(pid);
        if (!p || p.loc !== 'car' || p.car !== c.id) bad(`shafts[${i}].cars[${k}].riders[${j}]`, 'a person riding this car', pid);
      });
      sh.assignUp.forEach((a, f) => { if (a >= sh.cars.length) bad(`shafts[${i}].assignUp[${f}]`, 'a car number that exists', a); });
      sh.assignDown.forEach((a, f) => { if (a >= sh.cars.length) bad(`shafts[${i}].assignDown[${f}]`, 'a car number that exists', a); });
    });
  });
  // derived: room occupant counts (parking bays count parked cars and are left alone)
  for (const r of s.rooms) if (r.kind !== 'parking') r.occupants = occ.get(r.id) ?? 0;
  // the books balance
  const sum = Object.values(s.ledger.lifetime).reduce((a, b) => a + b, 0);
  if (s.ledger.startCash + sum !== s.cash) bad('cash', `the starting cash plus everything in the ledger (${s.ledger.startCash + sum})`, s.cash);
  // incidents point at things that exist
  s.incidents.forEach((inc, i) => {
    if (inc.roomId >= 0 && !rooms.has(inc.roomId)) inc.roomId = -1;
    if (inc.shaftId >= 0 && !shafts.has(inc.shaftId)) bad(`incidents[${i}].shaftId`, 'an existing shaft (or -1)', inc.shaftId);
    if (inc.responder >= 0 && !people.has(inc.responder)) inc.responder = -1;
  });
}

/** Validate every field of a parsed save (after migration). Throws SaveError naming the first bad path. */
export function validateSave(raw: Record<string, unknown>): GameState {
  checkState(raw, '');
  const s = raw as unknown as GameState;
  checkReferences(s);
  return s;
}
