// Late-game spending: room refurbishment tiers, lift modernisation and civic commissions.
// Everything here is a deliberate choice with a price and a visible effect; none of it is required
// to progress, and the first tiers only unlock from charter 3 so the early economy is untouched.
import { book, fmt } from './economy';
import {
  COMMISSIONS, LIFT_CAPACITY_STEP, LIFT_SPEED_STEP, LIFT_UPGRADE_CHARTER, MAX_LIFT_LEVEL, MAX_TIER, REFIT_CHARTER,
  REFIT_PRICE_STEP, REFIT_SAT_STEP, ROOM_DEFS, capacityOf, commissionDef, isRefittable, liftSpecOf, liftUpgradeCost, refitCost, tierOf,
} from './rooms';
import { addPerson } from './people';
import { invalidateTopology } from './world';
import type {
  CommandResult, CommissionInfo, Improvements, ReasonCode, RefitInfo, Room, Shaft, ShaftUpgradeInfo,
} from './types';
import type { Ctx } from './world';

const no = (reason: ReasonCode, text: string): CommandResult => ({ ok: false, reason, text });
const yes = (cost: number, id: number, text: string): CommandResult => ({ ok: true, cost, id, text });

// ───────────────────────────── refurbishment ─────────────────────────────

/** Why the room's next tier cannot be bought, or null. */
function refitBlock(ctx: Ctx, r: Room): { reason: ReasonCode; text: string } | null {
  const def = ROOM_DEFS[r.kind];
  if (!isRefittable(r.kind)) return { reason: 'notRefittable', text: `${def.name} cannot be refitted.` };
  const t = tierOf(r);
  if (t >= MAX_TIER) return { reason: 'maxedOut', text: `${def.name} already has its finest fit-out.` };
  if (REFIT_CHARTER[t]! > ctx.s.charter.level) return { reason: 'locked', text: `Tier ${t + 1} refits unlock with charter ${REFIT_CHARTER[t]}.` };
  return null;
}

export function checkRefit(ctx: Ctx, roomIds: readonly number[]): CommandResult {
  if (!Array.isArray(roomIds) || roomIds.length === 0 || roomIds.length > 2000) return no('invalidArgs', 'Select between 1 and 2000 rooms.');
  const seen = new Set<number>();
  let cost = 0;
  for (const id of roomIds) {
    if (!Number.isInteger(id) || seen.has(id)) return no('invalidArgs', 'Room ids must be distinct whole numbers.');
    seen.add(id);
    const r = ctx.w.roomById.get(id);
    if (!r) return no('unknownTarget', 'A selected room no longer exists.');
    const block = refitBlock(ctx, r);
    if (block) return no(block.reason, block.text);
    cost += refitCost(r.kind, tierOf(r));
  }
  if (cost > ctx.s.cash) return no('cash', `Refitting costs ${fmt(cost)}; you have ${fmt(ctx.s.cash)}.`);
  return yes(cost, roomIds[0]!, `Refit ${roomIds.length} room${roomIds.length > 1 ? 's' : ''}: ${fmt(cost)}`);
}

export function applyRefit(ctx: Ctx, roomIds: readonly number[]): CommandResult {
  const res = checkRefit(ctx, roomIds);
  if (!res.ok) return res;
  for (const id of roomIds) {
    const r = ctx.w.roomById.get(id)!;
    const t = tierOf(r);
    book(ctx, -refitCost(r.kind, t), 'construction');
    r.tier = t + 1;
    topUpMembers(ctx, r);
    ctx.ev.push({ type: 'roomRefitted', roomId: r.id, tier: r.tier });
  }
  return res;
}

/** A refitted office takes on the extra desks right away. */
function topUpMembers(ctx: Ctx, r: Room): void {
  if (!r.tenant || (r.kind !== 'office_s' && r.kind !== 'office_l')) return;
  for (let n = r.members.length; n < capacityOf(r); n++) addPerson(ctx, 'worker', r.id);
}

export function refitInfo(ctx: Ctx, roomId: number): RefitInfo | null {
  const r = ctx.w.roomById.get(roomId);
  if (!r) return null;
  const t = tierOf(r);
  const block = refitBlock(ctx, r);
  const refittable = isRefittable(r.kind);
  const nextCost = refittable && t < MAX_TIER ? refitCost(r.kind, t) : null;
  const def = ROOM_DEFS[r.kind];
  const effects: string[] = [];
  if (nextCost !== null) {
    effects.push(`+${REFIT_SAT_STEP} satisfaction`, `+${Math.round(REFIT_PRICE_STEP * 100)}% ${def.rentable ? 'rent' : def.hotel ? 'nightly rate' : 'prices'}`);
    const next = capacityOf({ kind: r.kind, tier: t + 1 }) - capacityOf(r);
    if (next > 0) effects.push(def.rentable ? `+${next} ${r.kind.startsWith('office') ? 'workers' : 'residents'}` : def.hotel ? `+${next} guest capacity` : `+${next} customers at a time`);
  }
  return {
    roomId, tier: t, maxTier: MAX_TIER, nextCost, needsCharter: refittable && t < MAX_TIER ? REFIT_CHARTER[t]! : null,
    locked: block?.reason === 'locked', affordable: nextCost !== null && nextCost <= ctx.s.cash, reason: block ? block.text : '', effects,
  };
}

// ───────────────────────────── lift modernisation ─────────────────────────────

function shaftBlock(ctx: Ctx, sh: Shaft, part: 'drive' | 'cabin'): { reason: ReasonCode; text: string } | null {
  const level = part === 'drive' ? sh.drive ?? 0 : sh.cabin ?? 0;
  if (level >= MAX_LIFT_LEVEL) return { reason: 'maxedOut', text: `This ${part} is already fully modernised.` };
  if (LIFT_UPGRADE_CHARTER[level]! > ctx.s.charter.level) return { reason: 'locked', text: `Level ${level + 1} lift upgrades unlock with charter ${LIFT_UPGRADE_CHARTER[level]}.` };
  if (sh.cars.length === 0) return { reason: 'tooFewCars', text: 'A shaft with no cars has nothing to modernise.' };
  return null;
}

export function checkUpgradeShaft(ctx: Ctx, shaftId: number, part: 'drive' | 'cabin'): CommandResult {
  const sh = ctx.w.shaftById.get(shaftId);
  if (!sh) return no('unknownTarget', 'That shaft no longer exists.');
  if (part !== 'drive' && part !== 'cabin') return no('invalidArgs', 'Upgrade the drive or the cabin.');
  const block = shaftBlock(ctx, sh, part);
  if (block) return no(block.reason, block.text);
  const cost = liftUpgradeCost(sh, part === 'drive' ? sh.drive ?? 0 : sh.cabin ?? 0);
  if (cost > ctx.s.cash) return no('cash', `The upgrade costs ${fmt(cost)}; you have ${fmt(ctx.s.cash)}.`);
  return yes(cost, sh.id, `${part === 'drive' ? 'Faster drive' : 'Roomier cabins'}: ${fmt(cost)}`);
}

export function applyUpgradeShaft(ctx: Ctx, shaftId: number, part: 'drive' | 'cabin'): CommandResult {
  const res = checkUpgradeShaft(ctx, shaftId, part);
  if (!res.ok) return res;
  const sh = ctx.w.shaftById.get(shaftId)!;
  book(ctx, -res.cost, 'construction');
  sh[part] = (sh[part] ?? 0) + 1;
  // the cost bookkeeping of the shaft (used for refunds) grows with what was spent
  sh.cost += res.cost;
  invalidateTopology(ctx.w);
  ctx.ev.push({ type: 'shaftUpgraded', shaftId: sh.id, part, level: sh[part]! });
  ctx.ev.push({ type: 'shaftChanged', shaftId: sh.id });
  return res;
}

function shaftUpgradeInfo(ctx: Ctx, sh: Shaft, part: 'drive' | 'cabin'): ShaftUpgradeInfo {
  const level = part === 'drive' ? sh.drive ?? 0 : sh.cabin ?? 0;
  const block = shaftBlock(ctx, sh, part);
  const nextCost = level < MAX_LIFT_LEVEL ? liftUpgradeCost(sh, level) : null;
  const step = part === 'drive' ? LIFT_SPEED_STEP : LIFT_CAPACITY_STEP;
  return {
    part, level, maxLevel: MAX_LIFT_LEVEL, nextCost, needsCharter: level < MAX_LIFT_LEVEL ? LIFT_UPGRADE_CHARTER[level]! : null,
    locked: block?.reason === 'locked', affordable: nextCost !== null && nextCost <= ctx.s.cash, reason: block ? block.text : '',
    effect: part === 'drive' ? `Cars ${Math.round(step * 100)}% faster (and weekly upkeep +15%)` : `Cars carry ${Math.round(step * 100)}% more riders (and weekly upkeep +15%)`,
  };
}

// ───────────────────────────── commissions ─────────────────────────────

export function checkCommission(ctx: Ctx, project: string): CommandResult {
  const def = commissionDef(project);
  if (!def) return no('invalidArgs', 'Unknown commission.');
  if (ctx.s.commissions.includes(def.id)) return no('alreadyDone', `${def.name} is already part of the tower.`);
  if (def.charter > ctx.s.charter.level) return no('locked', `${def.name} unlocks with charter ${def.charter}.`);
  if (def.cost > ctx.s.cash) return no('cash', `${def.name} costs ${fmt(def.cost)}; you have ${fmt(ctx.s.cash)}.`);
  return yes(def.cost, -1, `${def.name}: ${fmt(def.cost)}`);
}

export function applyCommission(ctx: Ctx, project: string): CommandResult {
  const res = checkCommission(ctx, project);
  if (!res.ok) return res;
  const def = commissionDef(project)!;
  book(ctx, -def.cost, 'construction');
  ctx.s.commissions.push(def.id);
  ctx.ev.push({ type: 'commissioned', project: def.id, name: def.name });
  return res;
}

// ───────────────────────────── read model ─────────────────────────────

export function improvements(ctx: Ctx): Improvements {
  const s = ctx.s;
  const commissions: CommissionInfo[] = COMMISSIONS.map((d) => ({
    id: d.id, name: d.name, description: d.description, cost: d.cost, charter: d.charter, locked: d.charter > s.charter.level,
    built: s.commissions.includes(d.id), affordable: d.cost <= s.cash, effect: d.effect,
  }));
  const shafts = s.shafts.map((sh) => {
    const spec = liftSpecOf(sh);
    return {
      shaftId: sh.id, name: sh.name || ROOM_DEFS[sh.kind].name, speed: Math.round(spec.speed * 100) / 100, capacity: spec.capacity,
      drive: shaftUpgradeInfo(ctx, sh, 'drive'), cabin: shaftUpgradeInfo(ctx, sh, 'cabin'),
    };
  });
  const byTier = new Array<number>(MAX_TIER + 1).fill(0);
  let eligible = 0, costOneTierAll = 0;
  for (const r of s.rooms) {
    if (!isRefittable(r.kind)) continue;
    eligible++;
    byTier[tierOf(r)]!++;
    if (!refitBlock(ctx, r)) costOneTierAll += refitCost(r.kind, tierOf(r));
  }
  return { commissions, shafts, refit: { eligible, byTier, costOneTierAll } };
}
