// The Stackwell room roster (DESIGN.md §3). Single source of truth for UI tooltips too.
import type { BuildableId, CommissionId, RoomDef, RoomKind, ShaftKind } from './types';

const room = (d: Omit<RoomDef, 'lift' | 'minFloor' | 'wants' | 'hotel' | 'rentable' | 'commercial' | 'noise' | 'upkeep' | 'price' | 'capacity'> &
  Partial<RoomDef>): RoomDef => ({
  minFloor: null, wants: [], hotel: false, rentable: false, commercial: false, noise: 0, upkeep: 0, price: 0, capacity: 0, lift: null, ...d,
});

export const ROOM_DEFS: Readonly<Record<BuildableId, RoomDef>> = {
  concourse: room({
    id: 'concourse', name: 'Concourse', w: 1, h: 1, cost: 400, charter: 1, family: 'transit', zone: 'concourse', noise: 1,
    description: 'Lobby floor, priced per tile. Street level and the sky floors 12, 24, 36 and 48. Express lifts stop only at concourses, and riders may change lifts only here.',
  }),
  stairs: room({
    id: 'stairs', name: 'Stairwell', w: 2, h: 1, cost: 1_500, charter: 1, family: 'transit', zone: 'any',
    description: 'Links this floor with the one above. Cheap, slow; people will climb at most 3 flights in a trip.',
  }),
  escalator: room({
    id: 'escalator', name: 'Escalator', w: 4, h: 1, cost: 6_000, charter: 2, family: 'transit', zone: 'any', noise: 2, upkeep: 750,
    description: 'Links this floor with the one above. Fast and roomy; people will ride up to 5 flights in a trip.',
  }),
  lift_local: room({
    id: 'lift_local', name: 'Local lift', w: 2, h: 1, cost: 30_000, charter: 1, family: 'transit', zone: 'any',
    description: 'Stops at every served floor. Spans up to 20 floors, 1–6 cars of 14 riders. Cost: 30k + 4k per floor + 12k per car.',
    lift: { perFloor: 4_000, perCar: 12_000, maxFloors: 20, minCars: 1, maxCars: 6, capacity: 14, speed: 0.5, staffOnly: false, concourseOnly: false, upkeepPerCar: 1_800 },
  }),
  lift_express: room({
    id: 'lift_express', name: 'Express lift', w: 3, h: 1, cost: 80_000, charter: 3, family: 'transit', zone: 'any',
    description: 'Fast cars of 28 riders that stop only at concourse floors. Never serves basements. 1–4 cars. Cost: 80k + 6k per floor + 25k per car.',
    lift: { perFloor: 6_000, perCar: 25_000, maxFloors: 61, minCars: 1, maxCars: 4, capacity: 28, speed: 1.4, staffOnly: false, concourseOnly: true, upkeepPerCar: 3_800 },
  }),
  lift_service: room({
    id: 'lift_service', name: 'Service lift', w: 2, h: 1, cost: 20_000, charter: 2, family: 'service', zone: 'any',
    description: 'Staff only: cleaners, porters and guards. Spans up to 30 floors, 1–4 cars. Keeps staff out of the guest lifts. Cost: 20k + 3k per floor + 10k per car.',
    lift: { perFloor: 3_000, perCar: 10_000, maxFloors: 30, minCars: 1, maxCars: 4, capacity: 10, speed: 0.45, staffOnly: true, concourseOnly: false, upkeepPerCar: 1_200 },
  }),
  office_s: room({
    id: 'office_s', name: 'Studio office', w: 6, h: 1, cost: 20_000, charter: 1, family: 'work', zone: 'above', rentable: true,
    capacity: 5, price: 6_500, noise: 1, wants: ['food', 'shortWaits'],
    description: 'Five workers, weekday commuters. Weekly rent. Workers want lunch nearby and short lift waits.',
  }),
  office_l: room({
    id: 'office_l', name: 'Open-plan office', w: 12, h: 1, cost: 45_000, charter: 2, family: 'work', zone: 'above', rentable: true,
    capacity: 12, price: 15_000, noise: 2, wants: ['food', 'parking', 'shortWaits'],
    description: 'Twelve workers. Weekly rent. Wants lunch nearby, parking and short lift waits.',
  }),
  apartment: room({
    id: 'apartment', name: 'Apartment', w: 8, h: 1, cost: 35_000, charter: 1, family: 'live', zone: 'above', rentable: true,
    capacity: 4, price: 8_000, wants: ['quiet', 'grocer', 'garden'],
    description: 'Home for 1–4 residents. Weekly rent. Wants quiet neighbours, a grocer and a garden.',
  }),
  penthouse: room({
    id: 'penthouse', name: 'Penthouse', w: 14, h: 1, cost: 150_000, charter: 4, family: 'live', zone: 'above', minFloor: 30, rentable: true,
    capacity: 4, price: 40_000, wants: ['quiet', 'garden', 'gym', 'grocer', 'shortWaits'],
    description: 'Floor 30 and up. High weekly rent, very picky: quiet, garden, gym, grocer and short waits.',
  }),
  hotel_room: room({
    id: 'hotel_room', name: 'Guest room', w: 5, h: 1, cost: 18_000, charter: 2, family: 'stay', zone: 'above', hotel: true,
    capacity: 2, price: 1_100, upkeep: 200, wants: ['food'],
    description: 'Up to two guests a night at a nightly rate. Dirty after checkout until a cleaner from a linen room reaches it.',
  }),
  hotel_suite: room({
    id: 'hotel_suite', name: 'Guest suite', w: 9, h: 1, cost: 50_000, charter: 3, family: 'stay', zone: 'above', hotel: true,
    capacity: 3, price: 3_200, upkeep: 400, wants: ['restaurant', 'parking'],
    description: 'Up to three guests a night at a premium rate. Wants a diner in the tower and parking.',
  }),
  housekeeping: room({
    id: 'housekeeping', name: 'Linen room', w: 4, h: 1, cost: 15_000, charter: 2, family: 'service', zone: 'any',
    capacity: 3, upkeep: 3_000,
    description: 'Three cleaners who make up dirty guest rooms within 6 floors.',
  }),
  cafe: room({
    id: 'cafe', name: 'Café', w: 6, h: 1, cost: 25_000, charter: 1, family: 'eat', zone: 'any', commercial: true,
    capacity: 14, price: 12, upkeep: 2_200, noise: 2,
    description: 'Daytime trade, 07:00–18:00. Income per customer; workers lunch here.',
  }),
  diner: room({
    id: 'diner', name: 'Diner', w: 10, h: 1, cost: 60_000, charter: 2, family: 'eat', zone: 'any', commercial: true,
    capacity: 28, price: 26, upkeep: 5_000, noise: 4,
    description: 'Lunch and evening trade, 11:00–23:00. Draws outside visitors.',
  }),
  shop: room({
    id: 'shop', name: 'Boutique', w: 8, h: 1, cost: 40_000, charter: 2, family: 'shop', zone: 'any', commercial: true,
    capacity: 12, price: 32, upkeep: 3_200, noise: 2,
    description: 'Shoppers 10:00–21:00. Income per customer.',
  }),
  grocer: room({
    id: 'grocer', name: 'Grocer', w: 12, h: 1, cost: 70_000, charter: 3, family: 'shop', zone: 'any', commercial: true,
    capacity: 20, price: 20, upkeep: 5_600, noise: 2,
    description: 'Residents do their shopping here, 08:00–22:00. Raises apartment appeal.',
  }),
  gym: room({
    id: 'gym', name: 'Gym', w: 12, h: 1, cost: 80_000, charter: 3, family: 'leisure', zone: 'any', commercial: true,
    capacity: 24, price: 14, upkeep: 5_000, noise: 5,
    description: 'Membership visits from residents, guests and workers, 06:00–22:00.',
  }),
  garden: room({
    id: 'garden', name: 'Sky garden', w: 10, h: 1, cost: 30_000, charter: 2, family: 'leisure', zone: 'above', upkeep: 750,
    capacity: 20,
    description: 'No income. Calms everyone on its floor and the floors next to it.',
  }),
  hall: room({
    id: 'hall', name: 'Concert hall', w: 24, h: 2, cost: 400_000, charter: 4, family: 'leisure', zone: 'any', commercial: true,
    capacity: 400, price: 45, upkeep: 22_000, noise: 9,
    description: 'Shows Wednesday to Sunday at 20:00 for up to 400. Crowds arrive over an hour and leave all at once at 22:00.',
  }),
  security: room({
    id: 'security', name: 'Security desk', w: 5, h: 1, cost: 30_000, charter: 2, family: 'service', zone: 'any',
    capacity: 2, upkeep: 3_800,
    description: 'Two guards covering 10 floors up and down. They respond to fires and lift breakdowns and shorten them.',
  }),
  clinic: room({
    id: 'clinic', name: 'Clinic', w: 8, h: 1, cost: 60_000, charter: 3, family: 'service', zone: 'any', commercial: true,
    capacity: 8, price: 60, upkeep: 6_800,
    description: 'Treats people who feel unwell. Required for the High-Rise charter.',
  }),
  plant: room({
    id: 'plant', name: 'Plant room', w: 8, h: 1, cost: 40_000, charter: 2, family: 'service', zone: 'any', upkeep: 2_500, noise: 3,
    description: 'Powers 15 floors (7 above and below). Uncovered floors risk power outages.',
  }),
  waste: room({
    id: 'waste', name: 'Recycling room', w: 8, h: 1, cost: 35_000, charter: 3, family: 'service', zone: 'basement',
    capacity: 2, upkeep: 2_500, noise: 2,
    description: 'Basement only. Handles waste for 2,000 people; two porters collect from food and shop rooms. The city covers the first 1,500.',
  }),
  ramp: room({
    id: 'ramp', name: 'Car ramp', w: 8, h: 1, cost: 50_000, charter: 2, family: 'service', zone: 'b1', noise: 2,
    description: 'Floor B1 only. Lets cars into the parking levels.',
  }),
  parking: room({
    id: 'parking', name: 'Parking bay', w: 4, h: 1, cost: 6_000, charter: 2, family: 'service', zone: 'basement', commercial: true,
    capacity: 3, price: 25,
    description: 'Three spaces. Basement, on the ramp floor or below a connected bay. Daily fee per car.',
  }),
  tram: room({
    id: 'tram', name: 'Tram stop', w: 24, h: 1, cost: 500_000, charter: 4, family: 'transit', zone: 'basement', upkeep: 15_000, noise: 4,
    description: 'Basement. Brings visitors straight in without street traffic, and more of them.',
  }),
  beacon: room({
    id: 'beacon', name: 'The Beacon', w: 20, h: 2, cost: 1_000_000, charter: 5, family: 'leisure', zone: 'above', minFloor: 50, commercial: true,
    capacity: 60, price: 20, upkeep: 10_000, noise: 3,
    description: 'Observatory crown on floor 50 or higher. Light it and host Lantern Night to earn the final charter.',
  }),
};

export const ROOM_KINDS: readonly RoomKind[] = [
  'concourse', 'stairs', 'escalator', 'office_s', 'office_l', 'apartment', 'penthouse', 'hotel_room', 'hotel_suite',
  'housekeeping', 'cafe', 'diner', 'shop', 'grocer', 'gym', 'garden', 'hall', 'security', 'clinic', 'plant', 'waste',
  'ramp', 'parking', 'tram', 'beacon',
];
export const SHAFT_KINDS: readonly ShaftKind[] = ['lift_local', 'lift_express', 'lift_service'];
export const BUILDABLE_IDS: readonly BuildableId[] = [...ROOM_KINDS, ...SHAFT_KINDS];

export const isShaftKind = (id: string): id is ShaftKind => id === 'lift_local' || id === 'lift_express' || id === 'lift_service';
export const isRoomKind = (id: string): id is RoomKind => (ROOM_KINDS as readonly string[]).includes(id);

export const defOf = (id: BuildableId): RoomDef => ROOM_DEFS[id];

/** Construction cost of a shaft spanning bottom..top with `cars` cars. */
export function shaftCost(kind: ShaftKind, bottom: number, top: number, cars: number): number {
  const d = ROOM_DEFS[kind];
  const lift = d.lift!;
  return d.cost + lift.perFloor * (top - bottom + 1) + lift.perCar * cars;
}

export const isTransitRoom = (k: RoomKind): boolean => k === 'stairs' || k === 'escalator';
export const isFood = (k: RoomKind): boolean => k === 'cafe' || k === 'diner';

// ───────────────────────────── late-game improvements (pure helpers) ─────────────────────────────

export const MAX_TIER = 3;
export const MAX_LIFT_LEVEL = 3;
/** share of base build cost for tier 1, 2, 3 */
export const REFIT_COST_FRAC: readonly number[] = [0.35, 0.9, 2.0];
/** charter needed for tier 1, 2, 3 */
export const REFIT_CHARTER: readonly number[] = [3, 4, 5];
/** rent / price multiplier per tier */
export const REFIT_PRICE_STEP = 0.06;
/** satisfaction bonus per tier */
export const REFIT_SAT_STEP = 4;
/** commercial/hotel capacity bonus per tier */
export const REFIT_CAPACITY_STEP = 0.12;
export const LIFT_SPEED_STEP = 0.2;
export const LIFT_CAPACITY_STEP = 0.2;
/** weekly lift upkeep rises this much per upgrade level */
export const LIFT_UPKEEP_STEP = 0.15;
/** upgrade price multiplier of (per-car price × cars) for levels 1, 2, 3 */
export const LIFT_UPGRADE_FRAC: readonly number[] = [1.5, 3.0, 5.0];
export const LIFT_UPGRADE_CHARTER: readonly number[] = [3, 4, 5];

export const tierOf = (r: { tier?: number }): number => r.tier ?? 0;

/** Rooms with a rent, nightly rate or sales price can be refitted (parking bays cannot). */
export function isRefittable(kind: RoomKind): boolean {
  const d = ROOM_DEFS[kind];
  return kind !== 'parking' && (d.rentable || d.hotel || d.commercial);
}

export const priceMult = (r: { tier?: number }): number => 1 + REFIT_PRICE_STEP * tierOf(r);
export const satBonus = (r: { tier?: number }): number => REFIT_SAT_STEP * tierOf(r);

/** People a room holds: refitted rentable rooms hold more, refitted venues and hotel rooms seat more. */
export function capacityOf(r: { kind: RoomKind; tier?: number }): number {
  const d = ROOM_DEFS[r.kind];
  const t = tierOf(r);
  if (!t) return d.capacity;
  if (d.rentable) return d.capacity + Math.round(d.capacity * 0.12 * Math.max(0, t - 1));
  if (d.hotel || d.commercial) return Math.round(d.capacity * (1 + REFIT_CAPACITY_STEP * t));
  return d.capacity;
}

export const refitCost = (kind: RoomKind, tier: number): number => Math.round(ROOM_DEFS[kind].cost * REFIT_COST_FRAC[tier]!);

/** Speed and rider capacity of a shaft after its modernisation levels. */
export function liftSpecOf(sh: { kind: ShaftKind; drive?: number; cabin?: number }): { speed: number; capacity: number } {
  const base = ROOM_DEFS[sh.kind].lift!;
  return {
    speed: base.speed * (1 + LIFT_SPEED_STEP * (sh.drive ?? 0)),
    capacity: Math.round(base.capacity * (1 + LIFT_CAPACITY_STEP * (sh.cabin ?? 0))),
  };
}

export const liftUpkeepMult = (sh: { drive?: number; cabin?: number }): number => 1 + LIFT_UPKEEP_STEP * ((sh.drive ?? 0) + (sh.cabin ?? 0));

export function liftUpgradeCost(sh: { kind: ShaftKind; cars: unknown[] }, level: number): number {
  return Math.round(ROOM_DEFS[sh.kind].lift!.perCar * Math.max(1, sh.cars.length) * LIFT_UPGRADE_FRAC[level]!);
}

export interface CommissionDef {
  id: CommissionId;
  name: string;
  description: string;
  cost: number;
  charter: number;
  /** added to the reputation target */
  reputation: number;
  /** hourly mood lift for everyone in the tower */
  mood: number;
  /** extra share of outside visitors */
  visitors: number;
  effect: string;
}

export const COMMISSIONS: readonly CommissionDef[] = [
  { id: 'lobbyMural', name: 'Lobby mural', charter: 3, cost: 800_000, reputation: 2, mood: 0, visitors: 0,
    description: 'A local artist paints the street-level lobby. People remember the address.', effect: 'Reputation +2' },
  { id: 'atriumFountain', name: 'Atrium fountain', charter: 4, cost: 3_500_000, reputation: 3, mood: 0.35, visitors: 0,
    description: 'A fountain and planting in the main atrium. A calmer, better-reviewed tower.', effect: 'Reputation +3, everyone in the tower feels a little better each hour' },
  { id: 'lightSculpture', name: 'Light sculpture', charter: 5, cost: 10_000_000, reputation: 4, mood: 0, visitors: 0.08,
    description: 'A commissioned light piece that shows in the city skyline and draws sightseers.', effect: 'Reputation +4, 8% more outside visitors' },
  { id: 'skyTelescope', name: 'Sky telescope', charter: 5, cost: 25_000_000, reputation: 5, mood: 0.2, visitors: 0.1,
    description: 'A public telescope under the crown of the tower. The city brings its children.', effect: 'Reputation +5, 10% more visitors, a little extra calm' },
];

export const commissionDef = (id: string): CommissionDef | undefined => COMMISSIONS.find((c) => c.id === id);

/** Sum of an effect over built commissions. */
export function commissionSum(built: readonly string[], key: 'reputation' | 'mood' | 'visitors'): number {
  let n = 0;
  for (const id of built) n += commissionDef(id)?.[key] ?? 0;
  return n;
}
