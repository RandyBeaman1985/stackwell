// Stackwell simulation types. Every type the sim exports lives here.
// GameState is plain JSON data: no Map/Set/class/undefined; absent values are null or -1.

export const SAVE_VERSION = 2;

export type Difficulty = 'relaxed' | 'standard' | 'tight';

export type RoomKind =
  | 'concourse' | 'stairs' | 'escalator'
  | 'office_s' | 'office_l' | 'apartment' | 'penthouse'
  | 'hotel_room' | 'hotel_suite' | 'housekeeping'
  | 'cafe' | 'diner' | 'shop' | 'grocer' | 'gym' | 'garden' | 'hall'
  | 'security' | 'clinic' | 'plant' | 'waste' | 'ramp' | 'parking' | 'tram' | 'beacon';

export type ShaftKind = 'lift_local' | 'lift_express' | 'lift_service';
export type BuildableId = RoomKind | ShaftKind;

/** Accent family (art direction §10). */
export type Family = 'work' | 'live' | 'stay' | 'eat' | 'shop' | 'leisure' | 'service' | 'transit';

/** Where a room may be placed. */
export type Zone = 'any' | 'above' | 'basement' | 'b1' | 'concourse';

export type RentLevel = 'budget' | 'fair' | 'premium' | 'luxe';
export type Period = 'night' | 'morning' | 'midday' | 'afternoon' | 'evening';
export type LiftMode = 'balanced' | 'upPeak' | 'downPeak' | 'lunch' | 'off';
export type Weekday = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';

/** Amenities a room can want nearby/in the tower. */
export type Amenity = 'parking' | 'grocer' | 'garden' | 'quiet' | 'food' | 'restaurant' | 'gym' | 'shortWaits';

export interface LiftSpec {
  perFloor: number;
  perCar: number;
  maxFloors: number;
  minCars: number;
  maxCars: number;
  capacity: number;
  /** floors per tick */
  speed: number;
  staffOnly: boolean;
  /** stops only at concourse floors */
  concourseOnly: boolean;
  /** weekly upkeep per car */
  upkeepPerCar: number;
}

export interface RoomDef {
  id: BuildableId;
  name: string;
  /** width in tiles (concourse: per tile, w = 1 minimum) */
  w: number;
  /** height in floors */
  h: number;
  /** construction cost (shafts: base cost) */
  cost: number;
  /** charter that unlocks it */
  charter: number;
  family: Family;
  description: string;
  zone: Zone;
  /** minimum floor (e.g. penthouse 30), or null */
  minFloor: number | null;
  /** has a tenant paying weekly rent */
  rentable: boolean;
  /** hotel: nightly guests */
  hotel: boolean;
  /** serves customers paying per visit */
  commercial: boolean;
  /** workers / residents / guests / staff / max concurrent customers */
  capacity: number;
  /** base weekly rent (rentable), nightly rate (hotel) or per-customer price (commercial), at Fair */
  price: number;
  /** weekly upkeep */
  upkeep: number;
  /** noise emitted (0..10) */
  noise: number;
  /** what this room's occupants want */
  wants: Amenity[];
  lift: LiftSpec | null;
}

// ───────────────────────────── world objects ─────────────────────────────

export interface Tenant {
  name: string;
  /** tick moved in */
  since: number;
  /** gave notice at the last weekly review */
  notice: boolean;
}

/** Satisfaction components, each 0..100. */
export interface SatParts {
  mood: number;
  noise: number;
  amenities: number;
  rent: number;
  service: number;
  cleanliness: number;
}

export interface Room {
  id: number;
  kind: RoomKind;
  floor: number;
  /** left tile */
  x: number;
  w: number;
  h: number;
  name: string;
  variant: number;
  rent: RentLevel;
  builtTick: number;
  /** money paid to build (used for refunds) */
  cost: number;
  tenant: Tenant | null;
  /** smoothed satisfaction 0..100 */
  sat: number;
  satParts: SatParts;
  /** hotel room needs cleaning */
  dirty: boolean;
  /** out of use until this tick (fire, pipe, outage); 0 = in use */
  closedUntil: number;
  closedReason: string;
  /** people currently inside */
  occupants: number;
  /** people based here (workers, residents, guests, staff) */
  members: number[];
  /** smoothed trip wait (ticks) of members */
  waitEma: number;
  /** trips to/from here that found no route (today) */
  noRoute: number;
  /** customers turned away because full (today) */
  turnedAway: number;
  customersToday: number;
  customersWeek: number;
  incomeToday: number;
  /** income of the last 14 completed days, oldest first */
  incomeDays: number[];
  /** rent accrued since the last Monday settlement */
  accrued: number;
  /** cleaner / porter currently assigned (person id) or -1 */
  claimedBy: number;
  /** days since a porter collected waste (food & shop rooms) */
  wasteDays: number;
  /** refurbishment tier 0..3 (absent = 0): see `refitRooms` */
  tier?: number;
}

export interface Car {
  id: number;
  /** fractional floor (absolute floor number) */
  pos: number;
  dir: -1 | 0 | 1;
  phase: 'idle' | 'moving' | 'doors' | 'broken';
  /** door ticks remaining (phase 'doors') */
  timer: number;
  riders: number[];
  /** car calls, indexed by floor - shaft.bottom */
  calls: boolean[];
  /** current target floor or null */
  target: number | null;
  trips: number;
}

export interface FloorQueue {
  up: number[];
  down: number[];
}

export interface ShaftStats {
  /** waits recorded today */
  waitSum: number;
  waitCount: number;
  waitMax: number;
  /** smoothed wait per floor index */
  floorWait: number[];
  /** average wait per hour, last 24 completed hours (oldest first) */
  hourly: number[];
  hourSum: number;
  hourCount: number;
  ridersToday: number;
}

export interface Shaft {
  id: number;
  kind: ShaftKind;
  x: number;
  w: number;
  bottom: number;
  top: number;
  name: string;
  builtTick: number;
  cost: number;
  /** indexed by floor - bottom */
  served: boolean[];
  modes: Record<Period, LiftMode>;
  /** preferred idle floor override for balanced mode, or null */
  home: number | null;
  cars: Car[];
  queues: FloorQueue[];
  /** car index assigned to each hall call, -1 none */
  assignUp: number[];
  assignDown: number[];
  stats: ShaftStats;
  /** drive modernisation level 0..3 (absent = 0): faster cars, see `upgradeShaft` */
  drive?: number;
  /** cabin modernisation level 0..3 (absent = 0): roomier cars, see `upgradeShaft` */
  cabin?: number;
}

export type Role = 'worker' | 'resident' | 'guest' | 'visitor' | 'cleaner' | 'guard' | 'porter' | 'inspector';

export type PersonLoc =
  | 'offsite' // not in the tower
  | 'room'    // inside room `room`
  | 'walk'    // walking on `floor` toward route target x
  | 'idle'    // standing on a floor (stranded / waiting to retry)
  | 'flight'  // on stairs/escalator `transit`, prog 0..1 from leg.from to leg.to
  | 'queue'   // waiting at shaft `transit` on `floor`, direction `dir`
  | 'car';    // riding car `car` of shaft `transit`; position = car.pos

export type Activity =
  | 'none' | 'arrive' | 'work' | 'lunch' | 'home' | 'errand' | 'leave'
  | 'shop' | 'dine' | 'cafe' | 'concert' | 'gym' | 'garden' | 'observe' | 'clinic'
  | 'checkin' | 'stay' | 'checkout'
  | 'clean' | 'respond' | 'patrol' | 'collect' | 'inspect' | 'festival' | 'evacuate';

export type LegKind = 'walk' | 'stairs' | 'esc' | 'lift';

/** One leg of a route. After the leg the person is on floor `to` at tile x `x`. */
export interface Leg {
  k: LegKind;
  /** stairs/escalator room id or shaft id; -1 for walk */
  id: number;
  from: number;
  to: number;
  x: number;
}

export type MoodCause =
  | 'wait' | 'crowd' | 'walk' | 'stairs' | 'noise' | 'dirt' | 'incident' | 'outage'
  | 'garden' | 'amenity' | 'noRoute' | 'full' | 'trip' | 'clinic' | 'festival' | 'waste' | 'home';

export interface MoodEvent {
  tick: number;
  delta: number;
  cause: MoodCause;
  text: string;
}

export interface Person {
  id: number;
  role: Role;
  /** base room id or -1 */
  home: number;
  loc: PersonLoc;
  floor: number;
  /** fractional tile x (centre of the person) */
  x: number;
  /** room id when loc === 'room', else -1 */
  room: number;
  /** trip destination room id, -1 = street / leaving */
  dest: number;
  activity: Activity;
  route: Leg[] | null;
  leg: number;
  /** stairs/escalator room id or shaft id while in flight/queue/car, else -1 */
  transit: number;
  /** car id while riding, else -1 */
  car: number;
  /** queue direction or facing: -1 | 1 */
  dir: number;
  /** flight progress 0..1 */
  prog: number;
  waitStart: number;
  tripStart: number;
  /** ticks spent waiting for lifts during the current trip */
  tripWait: number;
  /** tiles walked during the current trip */
  walked: number;
  /** tick of the next decision (offsite / room / idle) */
  next: number;
  mood: number;
  /** recent mood events, newest last (max 6) */
  moods: MoodEvent[];
  seed: number;
  /** today's plan as flattened [tick, target] pairs; target = room id or a PlanCode */
  plan: number[];
  /** day the plan was generated for (-1 = fixed plan, never regenerated) */
  planDay: number;
  /** PersonFlag bitfield */
  flags: number;
  /** staff task target (room id / incident id), or parked bay id for drivers; -1 none */
  task: number;
}

/** Symbolic plan targets resolved when the step is executed. */
export const PlanCode = {
  Out: -1,
  Home: -2,
  Errand: -3,
  Lunch: -4,
  Dinner: -5,
  Clinic: -6,
  Checkout: -7,
} as const;

export const PersonFlag = {
  Drives: 1,
  Unwell: 2,
  Leaving: 4,
  /** visitor counted toward daily visitors */
  Counted: 8,
  /** person came by tram */
  Tram: 16,
  /** re-plan the route before the next leg */
  Replan: 32,
  /** guest has paid for tonight */
  CheckedIn: 64,
  /** removed this tick; compacted out of state.people at the end of step() */
  Gone: 128,
  /** already picked the least busy of several parallel shafts for the current lift leg */
  ShaftChosen: 256,
} as const;

export type IncidentKind = 'fire' | 'outage' | 'breakdown' | 'pipe' | 'inspector' | 'lantern';

export interface Incident {
  id: number;
  kind: IncidentKind;
  start: number;
  /** planned end tick (may be shortened by response) */
  end: number;
  floor: number;
  /** affected x range [x0, x1) (fire spread) */
  x0: number;
  x1: number;
  roomId: number;
  shaftId: number;
  carId: number;
  /** floors affected (outage) */
  floors: number[];
  /** guard / responder person id, -1 */
  responder: number;
  responded: boolean;
  /** inspector score or festival mood average once known */
  score: number | null;
  /** hourly tower-mood samples (Lantern Night) */
  samples: number[];
  text: string;
  /** Lantern Night: tower-wide lift wait totals when it began (its wait window starts here) */
  waitSum0?: number;
  waitCount0?: number;
}

export interface IncidentRecord {
  id: number;
  kind: IncidentKind;
  start: number;
  end: number;
  floor: number;
  outcome: string;
  damage: number;
}

export type LanternGrade = 'none' | 'bronze' | 'silver' | 'gold';

export type Severity = 'info' | 'good' | 'warn' | 'bad';

export interface Notification {
  id: number;
  tick: number;
  severity: Severity;
  text: string;
  floor: number | null;
  x: number | null;
  roomId: number;
  shaftId: number;
}

export type LedgerCategory =
  | 'construction' | 'refund' | 'rent' | 'hotel' | 'sales' | 'gym' | 'tickets' | 'parking' | 'clinic'
  | 'upkeep' | 'damage' | 'cheat';

export type Money = Record<LedgerCategory, number>;

export interface LedgerPeriod {
  /** day index or week number */
  index: number;
  income: number;
  expense: number;
  net: number;
  /** cash at the end of the period */
  cash: number;
  byCategory: Money;
}

export interface Ledger {
  startCash: number;
  lifetime: Money;
  today: Money;
  week: Money;
  /** last 28 completed days, oldest first */
  days: LedgerPeriod[];
  /** last 52 completed weeks, oldest first */
  weeks: LedgerPeriod[];
}

export interface TenancyRecord {
  tick: number;
  roomId: number;
  kind: RoomKind;
  event: 'in' | 'out' | 'notice';
  tenant: string;
  reason: MoveOutReason | null;
  text: string;
}

export type MoveOutReason = 'mood' | 'noise' | 'amenities' | 'rent' | 'service' | 'cleanliness' | 'unreachable' | 'demolished';

export type PolicyKey = 'quietHours' | 'staffOvertime' | 'lobbyMusic';

/** A lobby (concourse) room that a shaft carved its doorway out of: the room as it was, and what changed. */
export interface CarvedRoom {
  /** the concourse room before the carve (full snapshot) */
  before: Room;
  /** tiles of it that were cut out */
  tiles: number;
  /** ids of the new right-hand remnant rooms the carve created */
  added: number[];
}

export interface CarveRecord {
  rooms: CarvedRoom[];
  /** money refunded for the carved tiles (charged back when the carve is undone) */
  refund: number;
}

/** Build-command undo entries. `slab` / `carve` record what a build changed besides the thing itself. */
export type UndoEntry =
  | { kind: 'placeRoom'; tick: number; roomId: number; cost: number; cmd: Command; slab?: number[]; /** further rooms the same build made (a lobby run over existing lobby) */ more?: number[] }
  | { kind: 'placeShaft'; tick: number; shaftId: number; cost: number; cmd: Command; slab?: number[]; carve?: CarveRecord | null }
  | { kind: 'demolishRoom'; tick: number; room: Room; refund: number; cmd: Command; /** floor slab the demolish cleared away (nothing rested on it) */ slab?: number[] }
  | { kind: 'demolishShaft'; tick: number; shaft: Shaft; refund: number; cmd: Command; slab?: number[] }
  | { kind: 'resizeShaft'; tick: number; shaftId: number; bottom: number; top: number; cost: number; cmd: Command; slab?: number[]; carve?: CarveRecord | null }
  | { kind: 'addCar'; tick: number; shaftId: number; cost: number; cmd: Command }
  | { kind: 'removeCar'; tick: number; shaftId: number; refund: number; cmd: Command };

export interface CharterState {
  level: number;
  earned: { level: number; tick: number }[];
  inspectionPassed: boolean;
  inspectionScore: number | null;
  /** tick the next inspection is scheduled for, or -1 */
  inspectionAt: number;
  /** earliest tick a failed inspection may be rescheduled */
  inspectionCooldown: number;
  /** true once Lantern Night has earned silver or gold */
  festivalPassed: boolean;
  /** final score (0..100) of the latest festival, or null */
  festivalScore: number | null;
  /** tick of the next festival: -1 not scheduled, -2 running, else its start */
  festivalAt: number;
  /** best grade earned so far */
  festivalGrade: LanternGrade;
  /** festivals held so far (passed or not) */
  festivalTries: number;
}

export interface TowerStats {
  population: number;
  workers: number;
  residents: number;
  guests: number;
  /** average daily outside visitors (last 7 days) */
  avgVisitors: number;
  visitorsToday: number;
  /** completed days' visitor counts, last 7 */
  visitorDays: number[];
  avgMood: number;
  /** tower reputation 0..100 */
  reputation: number;
  /** days in a row that ended with cash < 0 */
  daysInRed: number;
  /** lift waits today, tower wide */
  waitSum: number;
  waitCount: number;
  /** smoothed tower wait (ticks) */
  waitEma: number;
  tripsToday: number;
  noRouteToday: number;
}

export interface GameState {
  version: number;
  name: string;
  seed: number;
  difficulty: Difficulty;
  tick: number;
  /** sfc32 state */
  rng: [number, number, number, number];
  nextId: number;
  cash: number;
  /** slab tiles per floor: slab[floor + 6][x] = 1 */
  slab: number[][];
  rooms: Room[];
  shafts: Shaft[];
  people: Person[];
  incidents: Incident[];
  incidentLog: IncidentRecord[];
  notifications: Notification[];
  tenancyLog: TenancyRecord[];
  ledger: Ledger;
  charter: CharterState;
  stats: TowerStats;
  policies: Record<PolicyKey, boolean>;
  tutorial: Record<string, boolean>;
  undo: UndoEntry[];
  redo: Command[];
  gameOver: { tick: number; reason: string } | null;
  /** tick of the next scheduled incident roll per kind (seeded) */
  nextIncidentRoll: number;
  debug: boolean;
  /** civic commissions the tower has paid for (CommissionId) */
  commissions: CommissionId[];
}

export type CommissionId = 'lobbyMural' | 'atriumFountain' | 'lightSculpture' | 'skyTelescope';

// ───────────────────────────── commands ─────────────────────────────

export type Command =
  | { type: 'placeRoom'; kind: RoomKind; floor: number; x: number; w?: number }
  | { type: 'placeShaft'; kind: ShaftKind; x: number; bottom: number; top: number; cars?: number }
  | { type: 'resizeShaft'; shaftId: number; bottom: number; top: number }
  | { type: 'addCar'; shaftId: number }
  | { type: 'removeCar'; shaftId: number }
  | { type: 'demolishRoom'; roomId: number }
  | { type: 'demolishShaft'; shaftId: number }
  | { type: 'setRent'; roomIds: number[]; level: RentLevel }
  | { type: 'setLiftServed'; shaftId: number; floor: number; served: boolean }
  | { type: 'setLiftMode'; shaftId: number; period: Period; mode: LiftMode }
  | { type: 'setLiftHome'; shaftId: number; floor: number | null }
  | { type: 'rename'; target: 'room' | 'shaft' | 'tower'; id: number; name: string }
  | { type: 'setPolicy'; policy: PolicyKey; value: boolean }
  | { type: 'refitRooms'; roomIds: number[] }
  | { type: 'upgradeShaft'; shaftId: number; part: 'drive' | 'cabin' }
  | { type: 'commission'; project: CommissionId }
  | { type: 'tutorialFlag'; flag: string; value: boolean }
  | { type: 'cheat'; cheat: 'money' | 'charter' | 'fillTenants' | 'incident' | 'crowd'; amount?: number; incident?: IncidentKind };

export type CommandType = Command['type'];

export type ReasonCode =
  | 'invalidArgs' | 'unknownKind' | 'outOfBounds' | 'floorTooLow' | 'floorTooHigh'
  | 'zoneBasementOnly' | 'zoneB1Only' | 'zoneAboveGroundOnly' | 'zoneConcourseFloor'
  | 'occupied' | 'overhang' | 'widerThanAbove' | 'needsLobby' | 'parkingNotConnected'
  | 'locked' | 'cash' | 'unknownTarget' | 'shaftTooTall' | 'shaftTooShort' | 'expressBasement'
  | 'tooManyCars' | 'tooFewCars' | 'notServable' | 'notRentable'
  | 'nothingToUndo' | 'nothingToRedo' | 'undoExpired' | 'gameOver' | 'debugOnly' | 'notOnShaft'
  | 'notRefittable' | 'maxedOut' | 'alreadyDone';

export type CommandResult =
  | { ok: true; cost: number; id: number; text: string }
  | { ok: false; reason: ReasonCode; text: string };

// ───────────────────────────── events ─────────────────────────────

export type SimEvent =
  | { type: 'money'; amount: number; cash: number; category: LedgerCategory }
  | { type: 'roomBuilt'; roomId: number; kind: RoomKind; floor: number; x: number }
  | { type: 'roomDemolished'; roomId: number; kind: RoomKind; floor: number; x: number }
  | { type: 'shaftBuilt'; shaftId: number; kind: ShaftKind }
  | { type: 'shaftChanged'; shaftId: number }
  | { type: 'shaftDemolished'; shaftId: number; kind: ShaftKind }
  | { type: 'tenantIn'; roomId: number; tenant: string }
  | { type: 'tenantNotice'; roomId: number; tenant: string; reason: MoveOutReason; text: string }
  | { type: 'tenantOut'; roomId: number; tenant: string; reason: MoveOutReason; text: string }
  | { type: 'guestCheckIn'; roomId: number }
  | { type: 'guestCheckOut'; roomId: number }
  | { type: 'roomCleaned'; roomId: number }
  | { type: 'personArrived'; personId: number; roomId: number }
  | { type: 'liftArrived'; shaftId: number; carId: number; floor: number }
  | { type: 'liftDoors'; shaftId: number; carId: number; floor: number; open: boolean }
  | { type: 'charter'; level: number; name: string }
  | { type: 'incidentStart'; incidentId: number; kind: IncidentKind; floor: number; text: string }
  | { type: 'incidentEnd'; incidentId: number; kind: IncidentKind; floor: number; outcome: string }
  | { type: 'period'; period: Period }
  | { type: 'hour'; hour: number }
  | { type: 'day'; day: number; weekday: Weekday }
  | { type: 'week'; week: number }
  | { type: 'notification'; note: Notification }
  | { type: 'roomRefitted'; roomId: number; tier: number }
  | { type: 'shaftUpgraded'; shaftId: number; part: 'drive' | 'cabin'; level: number }
  | { type: 'commissioned'; project: CommissionId; name: string }
  | { type: 'lantern'; phase: 'scheduled' | 'started' | 'sample' | 'ended'; score: number; grade: LanternGrade }
  | { type: 'gameOver'; reason: string };

// ───────────────────────────── query results ─────────────────────────────

export interface Clock {
  tick: number;
  day: number;
  week: number;
  weekday: Weekday;
  weekend: boolean;
  hour: number;
  minute: number;
  period: Period;
  /** "Week 3 · Tue 08:15" */
  label: string;
}

export type OverlayKind = 'mood' | 'wait' | 'satisfaction' | 'noise' | 'reachability' | 'income';

export interface OverlayCell {
  roomId: number;
  floor: number;
  x: number;
  w: number;
  h: number;
  /** raw value in the overlay's unit */
  value: number;
  /** 0 = good … 1 = bad, for colouring */
  t: number;
  label: string;
}

export interface OverlayData {
  kind: OverlayKind;
  unit: string;
  rooms: OverlayCell[];
  /** per-floor aggregate, index = floor + 6; NaN-free (null when no data) */
  floors: (number | null)[];
}

export interface RoomProblem {
  code: 'unreachable' | 'noRoute' | 'dirty' | 'closed' | 'noise' | 'missingAmenity' | 'longWaits' | 'full' | 'notice' | 'vacant' | 'dark';
  text: string;
}

export interface RoomReport {
  room: Room;
  def: RoomDef;
  displayName: string;
  reachable: boolean;
  tenant: Tenant | null;
  satisfaction: number;
  breakdown: { key: keyof SatParts; label: string; value: number; weight: number }[];
  /** income of the last 14 days + today */
  incomeHistory: number[];
  weeklyIncomeEstimate: number;
  occupants: number;
  members: number;
  problems: RoomProblem[];
  lastMoveOut: TenancyRecord | null;
}

export interface PersonReport {
  person: Person;
  roleLabel: string;
  homeName: string;
  /** "Heading to Café (floor 3) for lunch" */
  doing: string;
  destination: { roomId: number; floor: number; x: number; name: string } | null;
  moodBand: 'calm' | 'uneasy' | 'fuming';
  /** newest first */
  recent: MoodEvent[];
  /** remaining legs of the current trip */
  legs: Leg[];
}

export interface ShaftFloorReport {
  floor: number;
  served: boolean;
  waitingUp: number;
  waitingDown: number;
  /** smoothed wait in ticks */
  avgWait: number;
  /** wait of the longest-waiting person right now (ticks) */
  longestNow: number;
}

export interface ShaftReport {
  shaft: Shaft;
  def: RoomDef;
  displayName: string;
  floors: ShaftFloorReport[];
  cars: { id: number; pos: number; dir: number; phase: Car['phase']; load: number; capacity: number; target: number | null }[];
  avgWaitToday: number;
  maxWaitToday: number;
  ridersToday: number;
  hourly: number[];
  currentMode: LiftMode;
  weeklyUpkeep: number;
  usable: boolean;
  problems: string[];
}

export interface LedgerReport {
  cash: number;
  today: Money;
  week: Money;
  lifetime: Money;
  days: LedgerPeriod[];
  weeks: LedgerPeriod[];
  /** estimated weekly upkeep at current build */
  weeklyUpkeep: number;
  /** estimated weekly rent at current occupancy */
  weeklyRent: number;
}

export interface CharterRequirement {
  key: string;
  label: string;
  current: number;
  target: number;
  met: boolean;
}

export interface CharterProgress {
  level: number;
  name: string;
  next: { level: number; name: string; requirements: CharterRequirement[]; unlocks: BuildableId[] } | null;
  all: { level: number; name: string; earnedTick: number | null }[];
}

export interface RoutePreview {
  ok: boolean;
  reason: string;
  legs: Leg[];
  /** estimated ticks */
  estTicks: number;
  flightsStairs: number;
  flightsEscalator: number;
  liftLegs: number;
}

export interface BuildableInfo {
  id: BuildableId;
  name: string;
  family: Family;
  cost: number;
  w: number;
  h: number;
  charter: number;
  locked: boolean;
  affordable: boolean;
  description: string;
}

export interface GhostSpec {
  kind: BuildableId;
  floor: number;
  /** left tiles of each room in a drag run; concourse: one placement with w */
  xs: number[];
  w?: number;
  /** shafts */
  bottom?: number;
  top?: number;
}

export interface GhostResult {
  x: number;
  floor: number;
  w: number;
  h: number;
  ok: boolean;
  reason: ReasonCode | null;
  text: string;
  cost: number;
  /** running total cost of the run up to and including this placement */
  runningCost: number;
}

export interface HitResult {
  roomId: number;
  shaftId: number;
}

export interface BareFloorInfo {
  /** what rests on (or hangs from, or lands on) this bare floor, lower case; null when nothing does */
  holds: string | null;
  /** the floor of that thing */
  floor: number;
  text: string;
}

export interface Summary {
  name: string;
  clock: Clock;
  cash: number;
  population: number;
  avgMood: number;
  reputation: number;
  charter: number;
  charterName: string;
  peopleInTower: number;
  gameOver: GameState['gameOver'];
}

// ───────────────────────────── late-game spending read models ─────────────────────────────

/** What the next refurbishment tier of a room would cost and give. */
export interface RefitInfo {
  roomId: number;
  /** current tier 0..maxTier */
  tier: number;
  maxTier: number;
  /** price of the next tier, or null at the top / not refittable */
  nextCost: number | null;
  /** charter the next tier needs, or null */
  needsCharter: number | null;
  /** true when the charter requirement is not met yet */
  locked: boolean;
  affordable: boolean;
  /** why the next tier cannot be bought right now ('' when it can) */
  reason: string;
  /** what the next tier gives, as short phrases ("+4 satisfaction", "+6% income") */
  effects: string[];
}

export interface ShaftUpgradeInfo {
  part: 'drive' | 'cabin';
  level: number;
  maxLevel: number;
  nextCost: number | null;
  needsCharter: number | null;
  locked: boolean;
  affordable: boolean;
  reason: string;
  /** "Cars 20% faster" */
  effect: string;
}

export interface CommissionInfo {
  id: CommissionId;
  name: string;
  description: string;
  cost: number;
  charter: number;
  locked: boolean;
  built: boolean;
  affordable: boolean;
  /** short phrase of what it does */
  effect: string;
}

export interface Improvements {
  commissions: CommissionInfo[];
  shafts: { shaftId: number; name: string; speed: number; capacity: number; drive: ShaftUpgradeInfo; cabin: ShaftUpgradeInfo }[];
  refit: {
    /** rooms that can be refitted */
    eligible: number;
    /** how many eligible rooms are at each tier (index = tier) */
    byTier: number[];
    /** cost of taking every eligible room that is allowed one tier up right now */
    costOneTierAll: number;
  };
}

// ───────────────────────────── Lantern Night ─────────────────────────────

export interface LanternComponent {
  key: 'mood' | 'waits' | 'upkeep' | 'calm';
  label: string;
  /** 0..100 */
  value: number;
  /** share of the score, sums to 1 */
  weight: number;
  /** "Tower mood 72", "Lift waits 3.4 min" */
  detail: string;
}

export interface LanternReport {
  /**
   * locked: charter 6 requirements other than the festival are not met yet.
   * preparing: scheduled; `startsAt` is in the future.
   * live: running now.
   * done: a festival has been held (see `lastGrade`); `retryAt` says when the next is booked, if any.
   */
  phase: 'locked' | 'ready' | 'preparing' | 'live' | 'done';
  /** tick the festival starts (or started), or null */
  startsAt: number | null;
  /** tick it ends, or null */
  endsAt: number | null;
  /** ticks until it starts (0 when live) */
  startsIn: number;
  /** the score the tower would get if the festival ended right now, 0..100 */
  score: number;
  grade: LanternGrade;
  thresholds: { bronze: number; silver: number; gold: number };
  components: LanternComponent[];
  /** composite score sampled each hour of the festival so far */
  samples: number[];
  /** best grade earned in any festival so far */
  bestGrade: LanternGrade;
  /** grade of the most recent festival ('none' before the first) */
  lastGrade: LanternGrade;
  lastScore: number | null;
  tries: number;
  /** a silver or gold has been earned: the charter requirement is met */
  passed: boolean;
  /** the most costly shortfalls first, as text, with a place to look */
  tips: { text: string; floor: number | null; shaftId: number; roomId: number }[];
}

// ───────────────────────────── advisor ─────────────────────────────

export type AdviceCode =
  | 'longWaits' | 'brokenLift' | 'deadShaft' | 'unreachable' | 'dirtyNoLinen' | 'dirtyRooms' | 'unpowered'
  | 'wasteOverflow' | 'lowCash' | 'noticeGiven' | 'tenantAtRisk' | 'noFood' | 'closedRooms' | 'fullVenue';

export interface AdviceTarget {
  /** -1 when not about a particular room */
  roomId: number;
  /** -1 when not about a particular shaft */
  shaftId: number;
  floor: number | null;
  x: number | null;
}

export interface Advice {
  /** stable identifier of the kind of problem, e.g. 'longWaits' */
  code: AdviceCode;
  /** stable key of this instance, e.g. 'longWaits:shaft:12:floor:5' (safe to use for dismissals) */
  key: string;
  severity: Severity;
  /** ranking value, higher = costs more; comparable between codes */
  impact: number;
  text: string;
  target: AdviceTarget;
}

export interface SimQueries {
  clock(): Clock;
  summary(): Summary;
  overlay(kind: OverlayKind): OverlayData;
  roomReport(roomId: number): RoomReport | null;
  personReport(personId: number): PersonReport | null;
  shaftReport(shaftId: number): ShaftReport | null;
  ledger(): LedgerReport;
  charterProgress(): CharterProgress;
  routePreview(from: { floor: number; x: number }, to: { floor: number; x: number }, staff?: boolean): RoutePreview;
  buildable(): BuildableInfo[];
  ghost(spec: GhostSpec): GhostResult[];
  hit(floor: number, x: number): HitResult;
  /** a tile of bare floor (slab with no room or shaft on it): what it holds up and a sentence saying so; null otherwise */
  bareFloor(floor: number, x: number): BareFloorInfo | null;
  /** how much of a room's or shaft's floor would stay as bare floor if it were demolished (it holds something up) */
  demolishKeeps(kind: 'room' | 'shaft', id: number): { tiles: number; above: boolean; below: boolean };
  reachable(roomId: number): boolean;
  room(roomId: number): Room | null;
  shaft(shaftId: number): Shaft | null;
  person(personId: number): Person | null;
  /** car + shaft for a person riding a lift */
  carOf(personId: number): { shaft: Shaft; car: Car } | null;
  /** plant coverage per floor index (floor + 6) */
  powered(floor: number): boolean;
  /** next refurbishment tier of a room: cost, requirements, effects */
  refit(roomId: number): RefitInfo | null;
  /** everything the player can spend late-game money on */
  improvements(): Improvements;
  /** Lantern Night: phase, live score, components, grade thresholds, tips */
  lantern(): LanternReport;
  /** the most costly current problems, worst first, each pointing at something */
  advice(limit?: number): Advice[];
}

export interface Sim {
  readonly state: Readonly<GameState>;
  step(): SimEvent[];
  check(cmd: Command): CommandResult;
  apply(cmd: Command): CommandResult;
  undo(): CommandResult;
  redo(): CommandResult;
  serialize(): string;
  query: SimQueries;
}

export class SaveError extends Error {
  override name = 'SaveError';
}
