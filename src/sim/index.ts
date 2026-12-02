// Public entry point of the Stackwell simulation.
import { pruneAllSlab } from './build';
import { apply as applyCmd, check as checkCmd, redo as redoCmd, undo as undoCmd } from './commands';
import { makeQueries } from './queries';
import { parseSave, serializeState } from './save';
import { stepTick } from './sim';
import { createState } from './state';
import type { CreateOptions } from './state';
import type { Command, CommandResult, GameState, Sim, SimEvent, SimQueries } from './types';
import type { Ctx } from './world';
import { createWorld } from './world';

export * from './types';
export { ROOM_DEFS, ROOM_KINDS, SHAFT_KINDS, BUILDABLE_IDS, shaftCost, isRoomKind, isShaftKind } from './rooms';
export {
  TICKS_PER_HOUR, TICKS_PER_DAY, TICKS_PER_WEEK, TICKS_PER_MINUTE, TICK_SECONDS, LOT_W, MIN_FLOOR, MAX_FLOOR, FLOOR_COUNT,
  UNITS_PER_TILE, UNITS_PER_FLOOR, CONCOURSE_FLOORS, START_CASH, WALK_SPEED, MAX_STAIR_FLIGHTS, MAX_ESC_FLIGHTS,
} from './constants';
export { clockOf, formatTicks, periodOf } from './clock';
export { moodBand } from './mood';
export { fmt as formatMoney } from './economy';
export { CHARTER_POP } from './charters';
export { COMMISSIONS, MAX_TIER, MAX_LIFT_LEVEL, capacityOf, liftSpecOf, tierOf } from './rooms';
export { LANTERN_THRESHOLDS, LANTERN_WEIGHTS } from './lantern';
export type { CreateOptions } from './state';

class SimImpl implements Sim {
  private ctx: Ctx;
  readonly query: SimQueries;

  constructor(state: GameState, loaded = false) {
    this.ctx = { s: state, w: createWorld(state), ev: [] };
    this.query = makeQueries(() => this.ctx);
    // saves from before bare floor cleared itself may hold bare floor that carries nothing: clear it now, as any
    // demolish would have (a no-op for saves made since)
    if (loaded) pruneAllSlab(this.ctx);
  }

  get state(): Readonly<GameState> {
    return this.ctx.s;
  }

  step(): SimEvent[] {
    return stepTick(this.ctx);
  }

  private run<T>(fn: () => T): { out: T; ev: SimEvent[] } {
    this.ctx.ev = [];
    const out = fn();
    return { out, ev: this.ctx.ev };
  }

  check(cmd: Command): CommandResult {
    return checkCmd(this.ctx, cmd);
  }

  apply(cmd: Command): CommandResult {
    const { out, ev } = this.run(() => applyCmd(this.ctx, cmd));
    this.pendingEvents.push(...ev);
    return out;
  }

  undo(): CommandResult {
    const { out, ev } = this.run(() => undoCmd(this.ctx));
    this.pendingEvents.push(...ev);
    return out;
  }

  redo(): CommandResult {
    const { out, ev } = this.run(() => redoCmd(this.ctx));
    this.pendingEvents.push(...ev);
    return out;
  }

  /** Events raised by apply/undo/redo since the last drain. */
  pendingEvents: SimEvent[] = [];

  drainEvents(): SimEvent[] {
    const e = this.pendingEvents;
    this.pendingEvents = [];
    return e;
  }

  serialize(): string {
    return serializeState(this.ctx.s);
  }
}

/** A Sim plus the command-event drain (events produced by apply/undo/redo, e.g. money, roomBuilt). */
export interface SimWithEvents extends Sim {
  drainEvents(): SimEvent[];
}

export function createSim(opts: CreateOptions): SimWithEvents {
  return new SimImpl(createState(opts));
}

/** Throws SaveError on bad or unsupported data; migrates old versions. */
export function loadSim(save: string): SimWithEvents {
  return new SimImpl(parseSave(save), true);
}
