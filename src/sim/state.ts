// Initial state construction and small constructors for world objects.
import {
  DEFAULT_MODES, FLOOR_COUNT, LOT_W, MOOD_START, SERVICE_DEFAULT_MODES, START_CASH, START_TICK,
} from './constants';
import { emptyMoney } from './economy';
import { seedRng } from './rng';
import { ROOM_DEFS } from './rooms';
import type { Car, Difficulty, GameState, Person, Role, Room, RoomKind, Shaft, ShaftKind } from './types';
import { SAVE_VERSION } from './types';

export interface CreateOptions {
  seed: number;
  difficulty: Difficulty;
  name: string;
  /** enables cheat commands */
  debug?: boolean;
}

export function createState(opts: CreateOptions): GameState {
  const cash = START_CASH[opts.difficulty];
  return {
    version: SAVE_VERSION,
    name: opts.name,
    seed: opts.seed >>> 0,
    difficulty: opts.difficulty,
    tick: START_TICK,
    rng: seedRng(opts.seed),
    nextId: 1,
    cash,
    slab: Array.from({ length: FLOOR_COUNT }, () => new Array<number>(LOT_W).fill(0)),
    rooms: [],
    shafts: [],
    people: [],
    incidents: [],
    incidentLog: [],
    notifications: [],
    tenancyLog: [],
    ledger: { startCash: cash, lifetime: emptyMoney(), today: emptyMoney(), week: emptyMoney(), days: [], weeks: [] },
    charter: {
      level: 1, earned: [{ level: 1, tick: START_TICK }], inspectionPassed: false, inspectionScore: null, inspectionAt: -1, inspectionCooldown: 0,
      festivalPassed: false, festivalScore: null, festivalAt: -1, festivalGrade: 'none', festivalTries: 0,
    },
    stats: {
      population: 0, workers: 0, residents: 0, guests: 0, avgVisitors: 0, visitorsToday: 0, visitorDays: [],
      avgMood: MOOD_START, reputation: 55, daysInRed: 0, waitSum: 0, waitCount: 0, waitEma: 0, tripsToday: 0, noRouteToday: 0,
    },
    policies: { quietHours: false, staffOvertime: false, lobbyMusic: false },
    tutorial: {},
    undo: [],
    redo: [],
    gameOver: null,
    nextIncidentRoll: START_TICK + 240 * 30,
    debug: opts.debug === true,
    commissions: [],
  };
}

export function newRoom(id: number, kind: RoomKind, floor: number, x: number, w: number, tick: number, cost: number, variant: number): Room {
  const def = ROOM_DEFS[kind];
  return {
    id, kind, floor, x, w, h: def.h, name: '', variant, rent: 'fair', builtTick: tick, cost,
    tenant: null, sat: 60, satParts: { mood: 60, noise: 80, amenities: 60, rent: 60, service: 70, cleanliness: 90 },
    dirty: false, closedUntil: 0, closedReason: '', occupants: 0, members: [], waitEma: 0, noRoute: 0, turnedAway: 0,
    customersToday: 0, customersWeek: 0, incomeToday: 0, incomeDays: [], accrued: 0, claimedBy: -1, wasteDays: 0,
  };
}

export function newCar(id: number, pos: number, floors: number): Car {
  return { id, pos, dir: 0, phase: 'idle', timer: 0, riders: [], calls: new Array<boolean>(floors).fill(false), target: null, trips: 0 };
}

export function newShaft(id: number, kind: ShaftKind, x: number, bottom: number, top: number, tick: number, cost: number): Shaft {
  const n = top - bottom + 1;
  const def = ROOM_DEFS[kind];
  return {
    id, kind, x, w: def.w, bottom, top, name: '', builtTick: tick, cost,
    served: new Array<boolean>(n).fill(true),
    modes: { ...(kind === 'lift_service' ? SERVICE_DEFAULT_MODES : DEFAULT_MODES) },
    home: null,
    cars: [],
    queues: Array.from({ length: n }, () => ({ up: [], down: [] })),
    assignUp: new Array<number>(n).fill(-1),
    assignDown: new Array<number>(n).fill(-1),
    stats: { waitSum: 0, waitCount: 0, waitMax: 0, floorWait: new Array<number>(n).fill(0), hourly: [], hourSum: 0, hourCount: 0, ridersToday: 0 },
  };
}

export function newPerson(id: number, role: Role, home: number, seed: number, tick: number): Person {
  return {
    id, role, home, loc: 'offsite', floor: 0, x: 0, room: -1, dest: -1, activity: 'none', route: null, leg: 0,
    transit: -1, car: -1, dir: 1, prog: 0, waitStart: 0, tripStart: 0, tripWait: 0, walked: 0, next: tick,
    mood: MOOD_START, moods: [], seed, plan: [], planDay: -2, flags: 0, task: -1,
  };
}
