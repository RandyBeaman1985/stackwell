// Global constants and tuning knobs. Numbers marked (tune) were balanced with the bots in tests/sim/bot.
import type { Difficulty, LiftMode, Period, RentLevel } from './types';

// ── time ──
export const TICK_SECONDS = 15;
export const TICKS_PER_HOUR = 240;
export const TICKS_PER_DAY = TICKS_PER_HOUR * 24; // 5760
export const TICKS_PER_WEEK = TICKS_PER_DAY * 7;
export const TICKS_PER_MINUTE = TICKS_PER_HOUR / 60; // 4
/** A new game starts Monday 06:00 of week 1. */
export const START_TICK = 6 * TICKS_PER_HOUR;

// ── space ──
export const LOT_W = 120;
export const MIN_FLOOR = -6;
export const MAX_FLOOR = 60;
export const FLOOR_COUNT = MAX_FLOOR - MIN_FLOOR + 1; // 67
export const UNITS_PER_TILE = 16;
export const UNITS_PER_FLOOR = 48;
export const CONCOURSE_FLOORS: readonly number[] = [0, 12, 24, 36, 48];
export const SLAB_COST = 120; // per new tile (tune)

export const fi = (floor: number): number => floor - MIN_FLOOR;

// ── movement (tune) ──
/** tiles per tick */
export const WALK_SPEED = 0.8;
export const STAIR_TICKS = 8;
export const ESC_TICKS = 4;
export const MAX_STAIR_FLIGHTS = 3;
export const MAX_ESC_FLIGHTS = 5;
/** concurrent users before a flight slows down */
export const STAIR_COMFORT = 8;
export const ESC_COMFORT = 16;
export const DOOR_TICKS = 2;
export const BOARD_TICKS_PER_PERSON = 0.2;
/** route-cost penalty for every lift boarding (ticks) */
export const LIFT_BOARD_PENALTY = 6;
/**
 * Where the tower has a running service lift, staff plan around the guest lifts (they would queue
 * with the crowd): route-cost penalty per guest-lift boarding, in ticks.
 */
export const STAFF_PUBLIC_LIFT_PENALTY = 20;

// ── mood (tune) ──
export const MOOD_START = 68;
export const MOOD_BASELINE = 66;
export const PATIENCE: Record<string, number> = {
  worker: 14, resident: 16, guest: 12, visitor: 18, inspector: 12, cleaner: 40, guard: 40, porter: 40,
};
export const WAIT_PENALTY_SCALE = 5;
export const WAIT_PENALTY_CAP = 28;
export const LONG_WALK_TILES = 90;
/** visitors give up on a lobby queue after this many ticks */
export const VISITOR_GIVE_UP = 60;

// ── economy (tune) ──
export const START_CASH: Record<Difficulty, number> = { relaxed: 1_200_000, standard: 800_000, tight: 700_000 };
export const RENT_MULT: Record<RentLevel, number> = { budget: 0.8, fair: 1, premium: 1.25, luxe: 1.6 };
/** satisfaction a tenant needs to stay at each rent level */
export const RENT_THRESHOLD: Record<RentLevel, number> = { budget: 36, fair: 48, premium: 58, luxe: 68 };
/** reputation lost each time a tenant moves out unhappy (or because nobody could reach them) */
export const REPUTATION_PER_MOVE_OUT = 1;
/** move-in attractiveness multiplier */
export const RENT_APPEAL: Record<RentLevel, number> = { budget: 1.35, fair: 1, premium: 0.7, luxe: 0.45 };
export const DEMOLISH_REFUND = 0.4;
/** weekly maintenance on a let rentable room, as a share of its listed rent (the tenant's service charge covers the rest) */
export const MAINTENANCE_RATE = 0.12;
/** weekly maintenance on a vacant rentable room, as a share of its listed rent: empty space costs its full running costs */
export const MAINTENANCE_VACANT_RATE = 0.55;
/** maintenance rises this share per floor above the street: tall towers cost more to run */
export const MAINTENANCE_PER_FLOOR = 1 / 12;
/** undo is allowed for builds made within this many ticks */
export const UNDO_WINDOW = TICKS_PER_DAY;
export const UNDO_LIMIT = 50;
export const BANKRUPTCY_DAYS = 7;

/** weekly upkeep and maintenance multiplier: a Tight tower runs on thinner margins, a Relaxed one on fatter */
export const UPKEEP_MULT: Record<Difficulty, number> = { relaxed: 0.75, standard: 1, tight: 1.45 };
export const INCIDENT_MULT: Record<Difficulty, number> = { relaxed: 0.5, standard: 1, tight: 1.5 };
export const MOOD_SENSITIVITY: Record<Difficulty, number> = { relaxed: 0.75, standard: 1, tight: 1.2 };
export const DEMAND_MULT: Record<Difficulty, number> = { relaxed: 1.15, standard: 1, tight: 0.9 };

export const PERIODS: readonly Period[] = ['night', 'morning', 'midday', 'afternoon', 'evening'];
export const DEFAULT_MODES: Record<Period, LiftMode> = {
  night: 'balanced', morning: 'upPeak', midday: 'balanced', afternoon: 'balanced', evening: 'downPeak',
};
export const SERVICE_DEFAULT_MODES: Record<Period, LiftMode> = {
  night: 'balanced', morning: 'balanced', midday: 'balanced', afternoon: 'balanced', evening: 'balanced',
};

/** plant room covers floors within ±7 (15 floors) */
export const PLANT_REACH = 7;
export const SECURITY_REACH = 10;
export const HOUSEKEEPING_REACH = 6;
/** population the city collects waste for before recycling rooms are needed */
export const FREE_WASTE_POP = 1500;
export const WASTE_ROOM_CAPACITY = 2000;
export const PARKING_SPACES = 3;
export const HALL_CAPACITY = 400;
/** daily outside visitors are capped near VISITOR_BASE + VISITORS_PER_OCCUPANT × (workers + residents + guests) */
export const VISITOR_BASE = 300;
export const VISITORS_PER_OCCUPANT = 2;
/** office move-in slows when workers exceed (residents + guests + BASE) × RATIO */
export const OFFICE_MARKET_BASE = 150;
export const OFFICE_MARKET_RATIO = 4;
/** office rent never softens below this share of its list price */
export const OFFICE_RENT_FLOOR = 0.6;
export const BEACON_CAPACITY = 60;

export const CHARTER_NAMES: readonly string[] = [
  '', 'Groundbreak', 'Corner Block', 'Mid-Rise', 'High-Rise', 'Landmark', 'Beacon of the City',
];

export const NOTIFICATION_LIMIT = 120;
export const TENANCY_LOG_LIMIT = 200;
export const INCIDENT_LOG_LIMIT = 60;
export const MOOD_LOG_LIMIT = 6;
