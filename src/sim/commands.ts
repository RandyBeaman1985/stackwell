// Command validation and application, plus undo/redo for build commands.
import { CHARTER_NAMES, CONCOURSE_FLOORS, PERIODS, SLAB_COST, UNDO_LIMIT, UNDO_WINDOW } from './constants';
import {
  addCar, bareAfterRemoval, demolishRoom, layFootprint, demolishShaft, floorName, ok, placeRoom, placeShaft, pruneSlab, relaySlab, removeCar,
  resizeShaft, unrelaySlab, validateResize, isLocked, lockedText, restoreCarve, unlaySlab, validateRoom, validateShaft,
} from './build';
import type { Placement } from './build';
import { book, fmt } from './economy';
import { forceIncident } from './incidents';
import { flushShaftQueues } from './people';
import { ROOM_DEFS, isRoomKind, isShaftKind } from './rooms';
import { moveIn, staffRoom } from './tenancy';
import { roomReachable } from './topology';
import type { Command, CommandResult, LiftMode, ReasonCode, RentLevel, Room, Shaft, UndoEntry } from './types';
import type { Ctx } from './world';
import { invalidateTopology, indexRoom } from './world';
import { currentMode } from './lifts';
import { checkCharters } from './charters';
import { spawnCrowd } from './visitors';
import { applyCommission, applyRefit, applyUpgradeShaft, checkCommission, checkRefit, checkUpgradeShaft } from './upgrades';

const RENTS: readonly RentLevel[] = ['budget', 'fair', 'premium', 'luxe'];
const MODES: readonly LiftMode[] = ['balanced', 'upPeak', 'downPeak', 'lunch', 'off'];

const no = (reason: ReasonCode, text: string): CommandResult => ({ ok: false, reason, text });
const fromPlacement = (p: Placement): CommandResult => (p.ok ? ok(p.cost, -1, p.text) : no(p.reason!, p.text));

/** What a demolish leaves behind, for the confirm text: the floor stays wherever it holds something up. */
export function keptFloorText(k: { tiles: number; above: boolean; below: boolean }): string {
  if (!k.tiles) return '';
  if (k.above && k.below) return 'the floor stays to hold up what is above and below';
  if (k.below) return 'the floor stays to hold up the basement below';
  return 'the floor stays to hold up what is above';
}

const BUILD_TYPES = new Set<Command['type']>(['placeRoom', 'placeShaft', 'resizeShaft', 'addCar', 'removeCar', 'demolishRoom', 'demolishShaft', 'refitRooms', 'upgradeShaft', 'commission']);

function shaftOf(ctx: Ctx, id: number): Shaft | null {
  return ctx.w.shaftById.get(id) ?? null;
}

/** Validate without mutating. */
export function check(ctx: Ctx, cmd: Command): CommandResult {
  const s = ctx.s;
  if (s.gameOver && cmd.type !== 'rename' && cmd.type !== 'tutorialFlag') return no('gameOver', 'The game is over.');
  if (BUILD_TYPES.has(cmd.type) && s.cash < 0 && cmd.type !== 'demolishRoom' && cmd.type !== 'demolishShaft' && cmd.type !== 'removeCar') {
    return no('cash', 'Cash is below zero: nothing can be built until the books recover.');
  }
  switch (cmd.type) {
    case 'placeRoom':
      if (!isRoomKind(cmd.kind)) return no('unknownKind', `Unknown room type “${String(cmd.kind)}”.`);
      return fromPlacement(validateRoom(ctx, cmd.kind, cmd.floor, cmd.x, cmd.w));
    case 'placeShaft':
      if (!isShaftKind(cmd.kind)) return no('unknownKind', `Unknown shaft type “${String(cmd.kind)}”.`);
      return fromPlacement(validateShaft(ctx, cmd.kind, cmd.x, cmd.bottom, cmd.top, cmd.cars ?? 1));
    case 'resizeShaft': {
      const sh = shaftOf(ctx, cmd.shaftId);
      if (!sh) return no('unknownTarget', 'That shaft no longer exists.');
      if (sh.bottom === cmd.bottom && sh.top === cmd.top) return no('invalidArgs', 'The shaft already spans those floors.');
      return fromPlacement(validateResize(ctx, sh, cmd.bottom, cmd.top));
    }
    case 'addCar': {
      const sh = shaftOf(ctx, cmd.shaftId);
      if (!sh) return no('unknownTarget', 'That shaft no longer exists.');
      const spec = ROOM_DEFS[sh.kind].lift!;
      if (isLocked(ctx, sh.kind)) return no('locked', lockedText(sh.kind));
      if (sh.cars.length >= spec.maxCars) return no('tooManyCars', `${ROOM_DEFS[sh.kind].name} shafts hold at most ${spec.maxCars} cars.`);
      if (spec.perCar > s.cash) return no('cash', `A car costs ${fmt(spec.perCar)}; you have ${fmt(s.cash)}.`);
      return ok(spec.perCar, sh.id, `Add a car: ${fmt(spec.perCar)}`);
    }
    case 'removeCar': {
      const sh = shaftOf(ctx, cmd.shaftId);
      if (!sh) return no('unknownTarget', 'That shaft no longer exists.');
      if (sh.cars.length === 0) return no('tooFewCars', 'This shaft has no cars.');
      const refund = Math.round(ROOM_DEFS[sh.kind].lift!.perCar * 0.4);
      return ok(-refund, sh.id, `Remove a car: refund ${fmt(refund)}${sh.cars.length === 1 ? ' (the shaft will stop running)' : ''}`);
    }
    case 'demolishRoom': {
      const r = ctx.w.roomById.get(cmd.roomId);
      if (!r) return no('unknownTarget', 'That room no longer exists.');
      const refund = Math.round(r.cost * 0.4);
      const kept = keptFloorText(bareAfterRemoval(ctx, 'room', r.id));
      return ok(-refund, r.id, `Demolish ${ROOM_DEFS[r.kind].name}: refund ${fmt(refund)}${r.tenant ? `; ${r.tenant.name} will leave` : ''}${kept ? `; ${kept}` : ''}`);
    }
    case 'demolishShaft': {
      const sh = shaftOf(ctx, cmd.shaftId);
      if (!sh) return no('unknownTarget', 'That shaft no longer exists.');
      const refund = Math.round(sh.cost * 0.4);
      const kept = keptFloorText(bareAfterRemoval(ctx, 'shaft', sh.id));
      return ok(-refund, sh.id, `Demolish ${ROOM_DEFS[sh.kind].name}: refund ${fmt(refund)}${kept ? `; ${kept}` : ''}`);
    }
    case 'setRent': {
      if (!RENTS.includes(cmd.level)) return no('invalidArgs', 'Unknown rent level.');
      if (!Array.isArray(cmd.roomIds) || cmd.roomIds.length === 0) return no('invalidArgs', 'No rooms selected.');
      for (const id of cmd.roomIds) {
        const r = ctx.w.roomById.get(id);
        if (!r) return no('unknownTarget', 'A selected room no longer exists.');
        const d = ROOM_DEFS[r.kind];
        if (!d.rentable && !d.hotel && !d.commercial) return no('notRentable', `${d.name} has no rent or price.`);
      }
      return ok(0, -1, `Set ${cmd.roomIds.length} room${cmd.roomIds.length > 1 ? 's' : ''} to ${cmd.level}`);
    }
    case 'setLiftServed': {
      const sh = shaftOf(ctx, cmd.shaftId);
      if (!sh) return no('unknownTarget', 'That shaft no longer exists.');
      if (cmd.floor < sh.bottom || cmd.floor > sh.top) return no('notOnShaft', `This shaft does not reach ${floorName(cmd.floor)}.`);
      if (cmd.served && ROOM_DEFS[sh.kind].lift!.concourseOnly && !CONCOURSE_FLOORS.includes(cmd.floor)) {
        return no('notServable', 'Express lifts stop only at concourse floors (street, 12, 24, 36, 48).');
      }
      return ok(0, sh.id, cmd.served ? `Serve ${floorName(cmd.floor)}` : `Skip ${floorName(cmd.floor)}`);
    }
    case 'setLiftMode': {
      const sh = shaftOf(ctx, cmd.shaftId);
      if (!sh) return no('unknownTarget', 'That shaft no longer exists.');
      if (!PERIODS.includes(cmd.period) || !MODES.includes(cmd.mode)) return no('invalidArgs', 'Unknown period or mode.');
      return ok(0, sh.id, `${cmd.period}: ${cmd.mode}`);
    }
    case 'setLiftHome': {
      const sh = shaftOf(ctx, cmd.shaftId);
      if (!sh) return no('unknownTarget', 'That shaft no longer exists.');
      if (cmd.floor !== null && (cmd.floor < sh.bottom || cmd.floor > sh.top)) return no('notOnShaft', `This shaft does not reach ${floorName(cmd.floor)}.`);
      return ok(0, sh.id, cmd.floor === null ? 'Home floor: automatic' : `Home floor: ${floorName(cmd.floor)}`);
    }
    case 'rename': {
      if (typeof cmd.name !== 'string' || cmd.name.length > 40) return no('invalidArgs', 'Names are up to 40 characters.');
      if (cmd.target === 'room' && !ctx.w.roomById.has(cmd.id)) return no('unknownTarget', 'That room no longer exists.');
      if (cmd.target === 'shaft' && !ctx.w.shaftById.has(cmd.id)) return no('unknownTarget', 'That shaft no longer exists.');
      return ok(0, cmd.id, 'Renamed');
    }
    case 'setPolicy':
      if (!(cmd.policy in s.policies)) return no('invalidArgs', 'Unknown policy.');
      return ok(0, -1, `${cmd.policy}: ${cmd.value ? 'on' : 'off'}`);
    case 'refitRooms':
      return checkRefit(ctx, cmd.roomIds);
    case 'upgradeShaft':
      return checkUpgradeShaft(ctx, cmd.shaftId, cmd.part);
    case 'commission':
      return checkCommission(ctx, cmd.project);
    case 'tutorialFlag':
      return ok(0, -1, '');
    case 'cheat':
      if (!s.debug) return no('debugOnly', 'Cheats are only available in debug games.');
      return ok(0, -1, `Cheat: ${cmd.cheat}`);
    default:
      return no('invalidArgs', 'Unknown command.');
  }
}

/** Commands are stored in state, so strip undefined fields. */
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function pushUndo(ctx: Ctx, e: UndoEntry, fromRedo: boolean): void {
  const s = ctx.s;
  e.cmd = plain(e.cmd);
  s.undo.push(e);
  if (s.undo.length > UNDO_LIMIT) s.undo.shift();
  if (!fromRedo) s.redo.length = 0;
}

/** Validate and apply. */
export function apply(ctx: Ctx, cmd: Command, fromRedo = false): CommandResult {
  const res = check(ctx, cmd);
  if (!res.ok) return res;
  const s = ctx.s;
  switch (cmd.type) {
    case 'placeRoom': {
      const p = validateRoom(ctx, cmd.kind, cmd.floor, cmd.x, cmd.w);
      const room = placeRoom(ctx, cmd.kind, cmd.floor, cmd.x, p);
      const more = (p.placed ?? [room.id]).filter((id) => id !== room.id);
      for (const id of [room.id, ...more]) staffRoom(ctx, ctx.w.roomById.get(id)!);
      pushUndo(ctx, { kind: 'placeRoom', tick: s.tick, roomId: room.id, cost: p.cost, cmd, slab: p.slab, ...(more.length ? { more } : {}) }, fromRedo);
      return ok(p.cost, room.id, `Built ${ROOM_DEFS[cmd.kind].name} for ${fmt(p.cost)}`);
    }
    case 'placeShaft': {
      const cars = cmd.cars ?? 1;
      const p = validateShaft(ctx, cmd.kind, cmd.x, cmd.bottom, cmd.top, cars);
      const sh = placeShaft(ctx, cmd.kind, cmd.x, cmd.bottom, cmd.top, cars, p);
      pushUndo(ctx, { kind: 'placeShaft', tick: s.tick, shaftId: sh.id, cost: p.cost, cmd, slab: p.slab, carve: p.carve ?? null }, fromRedo);
      return ok(p.cost, sh.id, `Built ${ROOM_DEFS[cmd.kind].name} for ${fmt(p.cost)}`);
    }
    case 'resizeShaft': {
      const sh = shaftOf(ctx, cmd.shaftId)!;
      const p = validateResize(ctx, sh, cmd.bottom, cmd.top);
      const before = { bottom: sh.bottom, top: sh.top };
      resizeShaft(ctx, sh, cmd.bottom, cmd.top, p);
      // a cut-off part that holds nothing up goes with its floor; the rest stays as bare floor
      if (cmd.bottom > before.bottom || cmd.top < before.top) pruneSlab(ctx, sh.x, sh.x + sh.w);
      pushUndo(ctx, { kind: 'resizeShaft', tick: s.tick, shaftId: sh.id, bottom: before.bottom, top: before.top, cost: p.cost, cmd, slab: p.slab, carve: p.carve ?? null }, fromRedo);
      return ok(p.cost, sh.id, p.text);
    }
    case 'addCar': {
      const sh = shaftOf(ctx, cmd.shaftId)!;
      const cost = addCar(ctx, sh, true);
      pushUndo(ctx, { kind: 'addCar', tick: s.tick, shaftId: sh.id, cost, cmd }, fromRedo);
      return ok(cost, sh.id, `Added a car for ${fmt(cost)}`);
    }
    case 'removeCar': {
      const sh = shaftOf(ctx, cmd.shaftId)!;
      const refund = removeCar(ctx, sh, 0.4);
      pushUndo(ctx, { kind: 'removeCar', tick: s.tick, shaftId: sh.id, refund, cmd }, fromRedo);
      return ok(-refund, sh.id, `Removed a car, refund ${fmt(refund)}`);
    }
    case 'demolishRoom': {
      const r = ctx.w.roomById.get(cmd.roomId)!;
      const snapshot: Room = JSON.parse(JSON.stringify(r)) as Room;
      if (r.tenant) {
        const name = r.tenant.name;
        s.tenancyLog.push({ tick: s.tick, roomId: r.id, kind: r.kind, event: 'out', tenant: name, reason: 'demolished', text: `${name} left: the room was demolished.` });
        ctx.ev.push({ type: 'tenantOut', roomId: r.id, tenant: name, reason: 'demolished', text: `${name} left: the room was demolished.` });
      }
      const refund = demolishRoom(ctx, r);
      // its floor stays as bare floor wherever it holds something up; the rest goes with it
      const slab = pruneSlab(ctx, r.x, r.x + r.w);
      pushUndo(ctx, { kind: 'demolishRoom', tick: s.tick, room: snapshot, refund, cmd, ...(slab.length ? { slab } : {}) }, fromRedo);
      return ok(-refund, r.id, `Demolished, refund ${fmt(refund)}`);
    }
    case 'demolishShaft': {
      const sh = shaftOf(ctx, cmd.shaftId)!;
      const snapshot: Shaft = JSON.parse(JSON.stringify(sh)) as Shaft;
      const refund = demolishShaft(ctx, sh);
      const slab = pruneSlab(ctx, sh.x, sh.x + sh.w);
      pushUndo(ctx, { kind: 'demolishShaft', tick: s.tick, shaft: snapshot, refund, cmd, ...(slab.length ? { slab } : {}) }, fromRedo);
      return ok(-refund, sh.id, `Demolished, refund ${fmt(refund)}`);
    }
    case 'refitRooms':
      return applyRefit(ctx, cmd.roomIds);
    case 'upgradeShaft':
      return applyUpgradeShaft(ctx, cmd.shaftId, cmd.part);
    case 'commission':
      return applyCommission(ctx, cmd.project);
    case 'setRent':
      for (const id of cmd.roomIds) ctx.w.roomById.get(id)!.rent = cmd.level;
      return res;
    case 'setLiftServed': {
      const sh = shaftOf(ctx, cmd.shaftId)!;
      sh.served[cmd.floor - sh.bottom] = cmd.served;
      if (!cmd.served) flushShaftQueues(ctx, sh, cmd.floor - sh.bottom);
      invalidateTopology(ctx.w);
      ctx.ev.push({ type: 'shaftChanged', shaftId: sh.id });
      return res;
    }
    case 'setLiftMode': {
      const sh = shaftOf(ctx, cmd.shaftId)!;
      sh.modes[cmd.period] = cmd.mode;
      if (currentMode(s, sh) === 'off') flushShaftQueues(ctx, sh);
      invalidateTopology(ctx.w);
      ctx.ev.push({ type: 'shaftChanged', shaftId: sh.id });
      return res;
    }
    case 'setLiftHome': {
      const sh = shaftOf(ctx, cmd.shaftId)!;
      sh.home = cmd.floor;
      ctx.ev.push({ type: 'shaftChanged', shaftId: sh.id });
      return res;
    }
    case 'rename':
      if (cmd.target === 'tower') s.name = cmd.name;
      else if (cmd.target === 'room') ctx.w.roomById.get(cmd.id)!.name = cmd.name;
      else ctx.w.shaftById.get(cmd.id)!.name = cmd.name;
      return res;
    case 'setPolicy':
      s.policies[cmd.policy] = cmd.value;
      return res;
    case 'tutorialFlag':
      s.tutorial[cmd.flag] = cmd.value;
      return res;
    case 'cheat':
      switch (cmd.cheat) {
        case 'money': book(ctx, Math.round(cmd.amount ?? 1_000_000), 'cheat'); break;
        case 'charter':
          if (s.charter.level < 6) {
            s.charter.level++;
            s.charter.earned.push({ level: s.charter.level, tick: s.tick });
            ctx.ev.push({ type: 'charter', level: s.charter.level, name: CHARTER_NAMES[s.charter.level]! });
          }
          break;
        case 'fillTenants':
          for (const r of s.rooms) if (ROOM_DEFS[r.kind].rentable && !r.tenant && roomReachable(ctx, r)) moveIn(ctx, r);
          break;
        case 'incident':
          if (!forceIncident(ctx, cmd.incident ?? 'fire')) return no('invalidArgs', 'Could not start that incident here.');
          break;
        case 'crowd':
          spawnCrowd(ctx, Math.max(0, Math.min(20_000, Math.round(cmd.amount ?? 500))));
          break;
      }
      checkCharters(ctx);
      return res;
  }
  return res;
}

/** Undo the last build command (within the undo window). */
export function undo(ctx: Ctx): CommandResult {
  const s = ctx.s;
  if (s.gameOver) return no('gameOver', 'The game is over.');
  // drop expired entries
  while (s.undo.length && s.tick - s.undo[0]!.tick > UNDO_WINDOW) s.undo.shift();
  const e = s.undo[s.undo.length - 1];
  if (!e) return no('nothingToUndo', 'Nothing to undo.');
  let res: CommandResult;
  switch (e.kind) {
    case 'placeRoom': {
      const r = ctx.w.roomById.get(e.roomId);
      if (!r) { s.undo.pop(); return no('undoExpired', 'That room is already gone.'); }
      // a lobby run over existing lobby built several stretches: they all go together
      const rooms = [r, ...(e.more ?? []).map((id) => ctx.w.roomById.get(id)).filter((q): q is Room => !!q)];
      for (const q of rooms) demolishRoom(ctx, q, 0);
      // the floor laid for it goes too, except where something rests on it (that stays as bare floor, not refunded)
      let x0 = r.x, x1 = r.x + r.w;
      for (const q of rooms) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x + q.w); }
      const refund = e.cost - unlaySlab(ctx, e.slab, x0, x1) * SLAB_COST;
      book(ctx, refund, 'refund');
      res = ok(-refund, r.id, `Undid ${ROOM_DEFS[r.kind].name}, refunded ${fmt(refund)}`);
      break;
    }
    case 'placeShaft': {
      const sh = shaftOf(ctx, e.shaftId);
      if (!sh) { s.undo.pop(); return no('undoExpired', 'That shaft is already gone.'); }
      demolishShaft(ctx, sh, 0);
      // the lobby tiles the shaft carved out come back exactly as they were (before any floor is taken away)
      const back = restoreCarve(ctx, e.carve);
      const refund = sh.cost - unlaySlab(ctx, e.slab, sh.x, sh.x + sh.w) * SLAB_COST;
      book(ctx, refund, 'refund');
      if (back) book(ctx, -back, 'refund');
      res = ok(-(refund - back), sh.id, `Undid ${ROOM_DEFS[sh.kind].name}, refunded ${fmt(refund - back)}`);
      break;
    }
    case 'demolishRoom': {
      const snap = e.room;
      // the floor the demolish cleared away comes back first, so the room stands exactly where it stood
      const laid = relaySlab(ctx, e.slab);
      const p = validateRoom(ctx, snap.kind, snap.floor, snap.x, snap.w, [], 0);
      // a restore is a build: it obeys the charter like any other (cash is charged below at the refund price)
      if (!p.ok && p.reason !== 'cash') { unrelaySlab(ctx, laid); return no(p.reason!, `Cannot restore: ${p.text}`); }
      if (e.refund > s.cash) { unrelaySlab(ctx, laid); return no('cash', `Restoring costs ${fmt(e.refund)}; you have ${fmt(s.cash)}.`); }
      const room: Room = JSON.parse(JSON.stringify(snap)) as Room;
      room.tenant = null; room.members = []; room.occupants = 0; room.claimedBy = -1; room.accrued = 0;
      layFootprint(ctx, room);
      s.rooms.push(room);
      indexRoom(ctx.w, room);
      book(ctx, -e.refund, 'construction');
      invalidateTopology(ctx.w);
      staffRoom(ctx, room);
      ctx.ev.push({ type: 'roomBuilt', roomId: room.id, kind: room.kind, floor: room.floor, x: room.x });
      res = ok(e.refund, room.id, `Restored ${ROOM_DEFS[room.kind].name} for ${fmt(e.refund)}`);
      break;
    }
    case 'demolishShaft': {
      const snap = e.shaft;
      const laid = relaySlab(ctx, e.slab);
      const p = validateShaft(ctx, snap.kind, snap.x, snap.bottom, snap.top, Math.max(1, snap.cars.length), [], 0);
      if (!p.ok && p.reason !== 'cash' && p.reason !== 'tooFewCars') { unrelaySlab(ctx, laid); return no(p.reason!, `Cannot restore: ${p.text}`); }
      if (e.refund > s.cash) { unrelaySlab(ctx, laid); return no('cash', `Restoring costs ${fmt(e.refund)}; you have ${fmt(s.cash)}.`); }
      const sh: Shaft = JSON.parse(JSON.stringify(snap)) as Shaft;
      for (const q of sh.queues) { q.up = []; q.down = []; }
      sh.assignUp.fill(-1); sh.assignDown.fill(-1);
      for (const c of sh.cars) { c.riders = []; c.calls.fill(false); c.phase = 'idle'; c.dir = 0; c.target = null; c.pos = Math.round(c.pos); }
      placeShaft(ctx, sh.kind, sh.x, sh.bottom, sh.top, sh.cars.length, { ...p, cost: 0 }, sh);
      book(ctx, -e.refund, 'construction');
      res = ok(e.refund, sh.id, `Restored ${ROOM_DEFS[sh.kind].name} for ${fmt(e.refund)}`);
      break;
    }
    case 'resizeShaft': {
      const sh = shaftOf(ctx, e.shaftId);
      if (!sh) { s.undo.pop(); return no('undoExpired', 'That shaft is already gone.'); }
      const p = validateResize(ctx, sh, e.bottom, e.top);
      if (!p.ok && p.reason !== 'cash') return no(p.reason!, `Cannot undo: ${p.text}`);
      if (e.cost < 0 && -e.cost > s.cash) return no('cash', 'Not enough cash to undo.');
      resizeShaft(ctx, sh, e.bottom, e.top, { ...p, cost: -e.cost });
      let back = 0;
      if (e.cost > 0) {
        // undoing an extension: put the lobby tiles it carved back, then take back the floor it laid
        back = restoreCarve(ctx, e.carve);
        if (back) book(ctx, -back, 'refund');
        const kept = unlaySlab(ctx, e.slab, sh.x, sh.x + sh.w);
        if (kept) book(ctx, -kept * SLAB_COST, 'refund');
        res = ok(-(e.cost - kept * SLAB_COST - back), sh.id, 'Undid shaft resize');
      } else {
        res = ok(-e.cost, sh.id, 'Undid shaft resize');
      }
      break;
    }
    case 'addCar': {
      const sh = shaftOf(ctx, e.shaftId);
      if (!sh || sh.cars.length === 0) { s.undo.pop(); return no('undoExpired', 'That car is already gone.'); }
      removeCar(ctx, sh, 0);
      book(ctx, e.cost, 'refund');
      res = ok(-e.cost, sh.id, `Removed the car, refunded ${fmt(e.cost)}`);
      break;
    }
    case 'removeCar': {
      const sh = shaftOf(ctx, e.shaftId);
      if (!sh) { s.undo.pop(); return no('undoExpired', 'That shaft is already gone.'); }
      if (isLocked(ctx, sh.kind)) return no('locked', `Cannot put the car back: ${lockedText(sh.kind)}`);
      if (sh.cars.length >= ROOM_DEFS[sh.kind].lift!.maxCars) return no('tooManyCars', 'The shaft is full of cars.');
      if (e.refund > s.cash) return no('cash', 'Not enough cash to undo.');
      addCar(ctx, sh, false);
      sh.cost += ROOM_DEFS[sh.kind].lift!.perCar;
      book(ctx, -e.refund, 'construction');
      res = ok(e.refund, sh.id, 'Put the car back');
      break;
    }
  }
  s.undo.pop();
  s.redo.push(e.cmd);
  return res;
}

export function redo(ctx: Ctx): CommandResult {
  const s = ctx.s;
  const cmd = s.redo[s.redo.length - 1];
  if (!cmd) return no('nothingToRedo', 'Nothing to redo.');
  const res = apply(ctx, cmd, true);
  if (res.ok) s.redo.pop();
  return res;
}
