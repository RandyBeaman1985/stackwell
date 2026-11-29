// Headless balance bots. They play only through the public Sim API (apply/query), like a player.
//
// Competent bot layout (x tiles):
//   wing L [4,22) · centre L [22,58) · core: column A [58,60) local lifts, column B [60,62)
//   stacked stairwell (swapped for a second local lift when a zone gets busy) · centre R [62,98)
//   · express lifts [98,104) from charter 3.
// Lift zones: floors 0–11 (plus basements), then 12k..12k+11 with a sky lobby on 12, 24, 36, 48.
// Careless profile (CompetentBot.careless): same layouts, but overbuilds on one 2-car local lift up to floor 19 and
// ignores lifts, mood and services.
// Naive bot: stacks offices on one lift with one car and never adds cars or food.
import { createSim, ROOM_DEFS, TICKS_PER_DAY, TICKS_PER_HOUR } from '../../../src/sim';
import type { BuildableId, Command, Difficulty, RoomKind, SimWithEvents } from '../../../src/sim';

export const WING = [4, 22] as const;
export const CL = [22, 58] as const;
export const COL_A = 58;
export const COL_B = 60;
export const CR = [62, 98] as const;
export const EXPRESS_X = [98, 101, 104, 107, 110, 113];

export interface DaySample {
  day: number;
  label: string;
  cash: number;
  population: number;
  visitors: number;
  avgMood: number;
  reputation: number;
  charter: number;
  floors: number;
  tenants: number;
  vacant: number;
  people: number;
  waitMin: number;
  moveOuts: number;
}

export interface BotResult {
  kind: string;
  seed: number;
  difficulty: Difficulty;
  charterDays: Record<number, number>;
  samples: DaySample[];
  gameOver: string | null;
  sim: SimWithEvents;
  log: string[];
  /** money the competent bot put into refits, lift modernisation and commissions */
  spent?: { refit: number; lifts: number; commissions: number };
  /** lowest cash seen at any hour */
  minCash: number;
  /** highest cash seen at any hour */
  peakCash: number;
  /** longest run of consecutive day ends in the red */
  maxDaysInRed: number;
  /** cash on the day each charter was earned */
  cashAtCharter: Record<number, number>;
}

const slabCost = (k: RoomKind): number => 120 * ROOM_DEFS[k].w * ROOM_DEFS[k].h;
const costOf = (list: RoomKind[]): number => list.reduce((a, k) => a + ROOM_DEFS[k].cost + slabCost(k), 0);
const widthOf = (list: RoomKind[]): number => list.reduce((a, k) => a + ROOM_DEFS[k].w, 0);

/** 36-tile centre segment layouts; the first fully unlocked one is used. */
const CENTRE: Record<string, RoomKind[][]> = {
  offices: [['office_l', 'office_l', 'office_l'], ['office_s', 'office_s', 'office_s', 'office_s', 'office_s', 'office_s']],
  mixed: [['office_l', 'office_l', 'office_s', 'office_s'], ['office_s', 'office_s', 'office_s', 'office_s', 'office_s', 'office_s']],
  homes: [['apartment', 'apartment', 'apartment', 'office_l'], ['apartment', 'apartment', 'apartment', 'office_s', 'office_s']],
  hotel: [['hotel_room', 'hotel_room', 'hotel_room', 'hotel_suite', 'office_l'], ['hotel_room', 'hotel_room', 'hotel_room', 'hotel_room', 'office_s', 'office_s'], ['office_s', 'office_s', 'office_s', 'office_s', 'office_s', 'office_s']],
  luxury: [['penthouse', 'penthouse', 'apartment'], ['hotel_suite', 'hotel_suite', 'hotel_suite', 'hotel_suite']],
  service: [['plant', 'security', 'clinic', 'housekeeping', 'hotel_room', 'office_s'], ['plant', 'security', 'housekeeping', 'hotel_room', 'office_s', 'apartment'], ['office_s', 'office_s', 'office_s', 'office_s', 'office_s', 'office_s']],
  garden: [['garden', 'office_l', 'office_s', 'apartment'], ['office_s', 'office_s', 'office_s', 'office_s', 'office_s', 'office_s']],
};

/** 18-tile wing layouts. */
const WINGS: Record<string, RoomKind[][]> = {
  ground: [['shop', 'diner'], ['cafe', 'office_s', 'office_s']],
  work: [['office_l', 'office_s'], ['office_s', 'office_s', 'office_s']],
  home: [['apartment', 'garden'], ['apartment', 'office_s', 'office_s'].slice(0, 2) as RoomKind[]],
  stay: [['hotel_suite', 'hotel_suite'], ['office_s', 'office_s', 'office_s']],
  shop: [['diner', 'shop'], ['office_s', 'office_s', 'office_s']],
  lux: [['penthouse', 'office_s'].slice(0, 1) as RoomKind[], ['office_l', 'office_s']],
};

export class CompetentBot {
  sim: SimWithEvents;
  log: string[] = [];
  top = 0;
  wingTop = -1;
  zoneA = new Map<number, number>();
  zoneB = new Map<number, number>();
  express: number[] = [];
  basement = 0; // deepest basement floor dug (0 or negative)

  /** force every centre segment to one layout (single-room strategy experiments) */
  force: RoomKind[] | null = null;
  /**
   * Careless profile: the same layouts and charter box-ticking (plant, security, clinic, sky lobby), but it
   * overbuilds (a new floor whenever it can pay for one, whatever is vacant, with no cash cushion), never adds
   * lift cars or shafts, builds no café, gardens, basement shops, service lifts or recycling, and never
   * touches rents, policies or late-game improvements.
   */
  careless = false;

  constructor(sim: SimWithEvents, force: RoomKind[] | null = null) { this.sim = sim; this.force = force; }

  private get s() { return this.sim.state; }
  private level(): number { return this.sim.state.charter.level; }
  private unlocked(k: BuildableId): boolean { return ROOM_DEFS[k].charter <= this.level(); }
  note(t: string): void { this.log.push(`${this.sim.query.clock().label}: ${t}`); }
  private ok(cmd: Command): boolean { return this.sim.apply(cmd).ok; }
  private count(k: RoomKind): number { return this.s.rooms.filter((r) => r.kind === k).length; }

  start(): void {
    const a = this.sim.apply({ type: 'placeShaft', kind: 'lift_local', x: COL_A, bottom: 0, top: 1, cars: 2 });
    if (a.ok) this.zoneA.set(0, a.id);
    this.ok({ type: 'placeRoom', kind: 'stairs', floor: 0, x: COL_B });
    this.ok({ type: 'placeRoom', kind: 'concourse', floor: 0, x: CL[0], w: CL[1] - CL[0] });
    this.ok({ type: 'placeRoom', kind: 'concourse', floor: 0, x: CR[0], w: 30 });
    if (!this.careless) this.ok({ type: 'placeRoom', kind: 'cafe', floor: 0, x: CR[0] + 30 });
  }

  zoneOf(f: number): number { return f < 12 || this.careless ? 0 : Math.min(4, Math.floor(f / 12)); }

  private pick(options: RoomKind[][], width: number): RoomKind[] {
    for (const t of options) if (widthOf(t) === width && t.every((k) => this.unlocked(k))) return t;
    return [];
  }

  centreFor(f: number): RoomKind[] {
    const lvl = this.level();
    if (this.force && this.force.every((k) => this.unlocked(k)) && ![5, 18, 30, 42, 54].includes(f)) return this.force;
    let key = 'offices';
    if (lvl < 2) return this.pick(CENTRE['offices']!, 36);
    if ([5, 18, 30, 42, 54].includes(f) && lvl >= 2) key = 'service';
    else if (f >= 30 && f % 6 === 3 && lvl >= 4) key = 'luxury';
    else if (f % 6 === 4 && lvl >= 2) key = this.careless ? 'mixed' : 'garden';
    else if (f % 4 === 3 && lvl >= 2) key = 'hotel';
    else if (f % 4 === 1) key = 'homes';
    else if (f % 2 === 0) key = 'mixed';
    return this.pick(CENTRE[key]!, 36);
  }

  wingFor(f: number): RoomKind[] {
    if (this.force && f > 0 && ![5, 18, 30, 42, 54].includes(f)) {
      // single-room experiments fill wings with the same room where it fits 18 tiles
      const k = this.force[0]!;
      const n = Math.floor(18 / ROOM_DEFS[k].w);
      const run = Array<RoomKind>(n).fill(k);
      if (widthOf(run) === 18 && this.unlocked(k)) return run;
    }
    let key = 'work';
    if ([5, 18, 30, 42, 54].includes(f) && !this.sim.query.powered(f)) return ['plant', 'garden'];
    if (f === 0) key = 'ground';
    else if (f % 12 === 0) key = 'shop';
    else if (f >= 30 && f % 3 === 0 && this.level() >= 4) key = 'lux';
    else if (f % 4 === 3) key = 'stay';
    else if (f % 4 === 1) key = this.careless ? 'work' : 'home';
    return this.pick(WINGS[key]!, 18);
  }

  reserve(): number {
    if (this.careless) return 5_000;
    return Math.max(40_000, this.sim.query.ledger().weeklyUpkeep * 1.3);
  }

  private placeRun(f: number, x0: number, kinds: RoomKind[]): number {
    let x = x0, n = 0;
    for (const k of kinds) {
      if (this.ok({ type: 'placeRoom', kind: k, floor: f, x })) n++;
      x += ROOM_DEFS[k].w;
    }
    return n;
  }

  private ensureShaft(f: number): boolean {
    const z = this.zoneOf(f);
    const id = this.zoneA.get(z);
    if (id === undefined) {
      const base = 12 * z;
      const r = this.sim.apply({ type: 'placeShaft', kind: 'lift_local', x: COL_A, bottom: base, top: Math.max(base + 1, f), cars: 2 });
      if (!r.ok) { this.note(`zone ${z} shaft failed: ${r.text}`); return false; }
      this.zoneA.set(z, r.id);
      return true;
    }
    const sh = this.sim.query.shaft(id)!;
    if (sh.top >= f) return true;
    const r = this.sim.apply({ type: 'resizeShaft', shaftId: id, bottom: sh.bottom, top: f });
    if (!r.ok) { this.note(`extend shaft failed: ${r.text}`); return false; }
    const b = this.zoneB.get(z);
    if (b !== undefined) {
      const sb = this.sim.query.shaft(b)!;
      this.removeStairsB(sb.top + 1, f);
      this.sim.apply({ type: 'resizeShaft', shaftId: b, bottom: sb.bottom, top: f });
    }
    return true;
  }

  private removeStairsB(from: number, to: number): void {
    for (let g = from; g <= to; g++) {
      const hit = this.sim.query.hit(g, COL_B);
      if (hit.roomId >= 0 && this.sim.query.room(hit.roomId)?.kind === 'stairs') this.sim.apply({ type: 'demolishRoom', roomId: hit.roomId });
    }
  }

  private ensureExpress(f: number): boolean {
    if (!this.unlocked('lift_express')) return false;
    if (this.express.length === 0) {
      const r = this.sim.apply({ type: 'placeShaft', kind: 'lift_express', x: EXPRESS_X[0]!, bottom: 0, top: f, cars: 2 });
      if (!r.ok) { this.note(`express failed: ${r.text}`); return false; }
      this.express.push(r.id);
      this.note('express lift');
      return true;
    }
    for (const id of this.express) {
      const sh = this.sim.query.shaft(id)!;
      if (sh.top < f && !this.sim.apply({ type: 'resizeShaft', shaftId: id, bottom: 0, top: f }).ok) return false;
    }
    return true;
  }

  /** floor whose right-hand centre segment is still missing, or -1 */
  halfFloor = -1;

  buildFloor(): boolean {
    const s = this.s;
    if (this.halfFloor >= 0) {
      const t = this.centreFor(this.halfFloor);
      if (s.cash < costOf(t) + this.reserve()) return false;
      this.placeRun(this.halfFloor, CR[0], t);
      this.halfFloor = -1;
      return true;
    }
    const f = this.top + 1;
    // the careless bot stretches its one local lift as far as it goes (20 floors) and never builds sky lobbies
    if (f > (this.careless ? 19 : 60)) return false;
    if (f % 12 === 0 && !this.careless) {
      if (!this.unlocked('lift_express') || s.cash < 330_000 + this.reserve()) return false;
      if (!this.ensureExpress(f)) return false;
      this.placeRun(f, CL[0], [this.unlocked('grocer') ? 'grocer' : 'office_l']);
      this.ok({ type: 'placeRoom', kind: 'concourse', floor: f, x: CL[0] + 12, w: 24 });
      this.ok({ type: 'placeRoom', kind: 'concourse', floor: f, x: CR[0], w: 22 });
      this.placeRun(f, CR[0] + 22, ['cafe', this.unlocked('shop') ? 'shop' : 'office_s']);
      this.ok({ type: 'placeRoom', kind: 'stairs', floor: f, x: COL_B });
      this.top = f;
      this.note(`sky lobby ${f}`);
      return true;
    }
    if (f > 11 && this.express.length === 0 && !this.careless) return false;
    const t = this.centreFor(f);
    const c = costOf(t) + 6_000;
    if (s.cash < c + this.reserve()) return false;
    if (!this.ensureShaft(f)) return false;
    this.placeRun(f, CL[0], t);
    // the right half follows when affordable (it needs the floor below's right half)
    if (this.sim.query.hit(f - 1, CR[0]).roomId >= 0 || f === 1) this.halfFloor = f;
    const hit = this.sim.query.hit(f, COL_B);
    if (hit.roomId < 0 && hit.shaftId < 0) this.ok({ type: 'placeRoom', kind: 'stairs', floor: f, x: COL_B });
    this.top = f;
    return true;
  }

  buildWing(): boolean {
    const f = this.wingTop + 1;
    if (f > this.top || this.level() < 2) return false;
    const t = this.wingFor(f);
    if (!t.length) return false;
    if (this.s.cash < costOf(t) + this.reserve() * 1.5) return false;
    const n = this.placeRun(f, WING[0], t);
    if (n < t.length) { this.note(`wing ${f}: placed ${n}/${t.length}`); }
    this.wingTop = f;
    return true;
  }

  manageLifts(): boolean {
    const s = this.s;
    for (const sh of s.shafts) {
      const rep = this.sim.query.shaftReport(sh.id)!;
      const spec = ROOM_DEFS[sh.kind].lift!;
      const busiest = Math.max(...rep.floors.map((f) => f.avgWait));
      const hot = rep.avgWaitToday > 8 || busiest > 14;
      if (!hot) continue;
      if (sh.cars.length < spec.maxCars) {
        if (s.cash > spec.perCar + this.reserve()) { this.sim.apply({ type: 'addCar', shaftId: sh.id }); return true; }
        continue;
      }
      if (sh.kind === 'lift_local') {
        const z = [...this.zoneA.entries()].find(([, id]) => id === sh.id)?.[0];
        if (z === undefined || this.zoneB.has(z)) continue;
        const c = 30_000 + 4_000 * (sh.top - sh.bottom + 1) + 24_000;
        if (s.cash < c + this.reserve()) continue;
        this.removeStairsB(sh.bottom, sh.top);
        const r = this.sim.apply({ type: 'placeShaft', kind: 'lift_local', x: COL_B, bottom: sh.bottom, top: sh.top, cars: 2 });
        if (r.ok) { this.zoneB.set(z, r.id); this.note(`second local lift, zone ${z}`); }
        else {
          this.note(`second shaft failed: ${r.text}`);
          for (let g = sh.bottom; g <= sh.top; g++) this.ok({ type: 'placeRoom', kind: 'stairs', floor: g, x: COL_B });
        }
        return true;
      }
      if (sh.kind === 'lift_express' && this.express.length < EXPRESS_X.length && s.cash > 300_000 + this.reserve()) {
        if (this.express.some((id) => this.sim.query.shaft(id)!.cars.length < 4)) continue;
        const r = this.sim.apply({ type: 'placeShaft', kind: 'lift_express', x: EXPRESS_X[this.express.length]!, bottom: 0, top: sh.top, cars: 2 });
        if (r.ok) { this.express.push(r.id); this.note(`express lift #${this.express.length}`); }
        else this.note(`express #${this.express.length + 1} failed: ${r.text}`);
        return true;
      }
    }
    return false;
  }

  /** Basement programme, dug in order; each step: [floor, minimum charter, minimum cash, rooms by x]. */
  private digSteps: { floor: number; lvl: number; cash: number; runs: [number, RoomKind[]][]; note: string; when?: () => boolean }[] = [
    { floor: -1, lvl: 2, cash: 150_000, note: 'B1 parking', runs: [[CL[0], ['ramp', 'parking', 'parking', 'parking', 'parking', 'parking', 'parking', 'parking']], [CR[0], ['shop', 'housekeeping', 'shop', 'cafe', 'housekeeping', 'shop']]] },
    { floor: -2, lvl: 3, cash: 200_000, note: 'B2 services', runs: [[CL[0], ['waste', 'clinic', 'plant', 'gym']], [CR[0], ['shop', 'shop', 'grocer', 'shop']]] },
    { floor: -3, lvl: 3, cash: 250_000, note: 'B3 food court', runs: [[CL[0], ['shop', 'cafe', 'diner', 'gym']]], when: () => this.top >= 24 },
    { floor: -3, lvl: 4, cash: 650_000, note: 'tram stop', runs: [[CR[0], ['tram', 'grocer']]] },
    { floor: -4, lvl: 4, cash: 100_000, note: 'B4 gym', runs: [[CL[0] + 24, ['gym']]] },
    { floor: -5, lvl: 4, cash: 550_000, note: 'concert hall', runs: [[CL[0], ['hall', 'gym']]] },
    { floor: -4, lvl: 4, cash: 300_000, note: 'B4 shops', runs: [[CR[0], ['shop', 'cafe', 'diner', 'grocer']]] },
    { floor: -5, lvl: 4, cash: 300_000, note: 'B5 shops', runs: [[CR[0], ['shop', 'shop', 'diner', 'cafe', 'cafe']]] },
    { floor: -6, lvl: 4, cash: 400_000, note: 'B6 market', runs: [[CL[0], ['shop', 'cafe', 'diner', 'gym']], [CR[0], ['shop', 'shop', 'grocer', 'shop']]] },
  ];
  private digIndex = 0;

  private dig(): void {
    const step = this.digSteps[this.digIndex];
    if (!step || this.level() < step.lvl || this.s.cash < step.cash + this.reserve()) return;
    if (step.when && !step.when()) return;
    if (this.wingTop < 0) return;
    const a = this.zoneA.get(0)!;
    const sh = this.sim.query.shaft(a)!;
    if (sh.bottom > step.floor && !this.sim.apply({ type: 'resizeShaft', shaftId: a, bottom: step.floor, top: sh.top }).ok) return;
    const b = this.zoneB.get(0);
    if (b !== undefined) {
      const sb = this.sim.query.shaft(b)!;
      if (sb.bottom > step.floor) this.sim.apply({ type: 'resizeShaft', shaftId: b, bottom: step.floor, top: sb.top });
    } else {
      for (let g = step.floor; g < 0; g++) {
        const h = this.sim.query.hit(g, COL_B);
        if (h.roomId < 0 && h.shaftId < 0) this.ok({ type: 'placeRoom', kind: 'stairs', floor: g, x: COL_B });
      }
    }
    let placed = 0, wanted = 0;
    for (const [x, kinds] of step.runs) { const k2 = kinds.filter((k) => this.unlocked(k)); wanted += k2.length; placed += this.placeRun(step.floor, x, k2); }
    this.basement = Math.min(this.basement, step.floor);
    this.note(`${step.note}${placed < wanted ? ` (${placed}/${wanted} placed)` : ''}`);
    this.digIndex++;
  }

  manageServices(): void {
    const s = this.s;
    const lvl = this.level();
    const res = this.reserve();
    this.dig();
    // comfort policies once the tower can afford them
    if (lvl >= 4 && !s.policies.lobbyMusic) this.sim.apply({ type: 'setPolicy', policy: 'lobbyMusic', value: true });
    if (lvl >= 4 && !s.policies.quietHours) this.sim.apply({ type: 'setPolicy', policy: 'quietHours', value: true });
    if (lvl >= 5 && this.count('beacon') === 0 && this.top >= 52 && this.top <= 58 && s.cash > 1_100_000 + res) {
      const f = this.top + 1;
      if (this.ensureShaft(f + 1) && this.ok({ type: 'placeRoom', kind: 'beacon', floor: f, x: CL[0] })) {
        for (const g of [f, f + 1]) {
          this.placeRun(g, CL[0] + 20, ['apartment', 'apartment']);
          this.placeRun(g, CR[0], this.pick(CENTRE['luxury']!, 36));
          if (this.sim.query.hit(g, COL_B).roomId < 0 && this.sim.query.hit(g, COL_B).shaftId < 0) this.ok({ type: 'placeRoom', kind: 'stairs', floor: g, x: COL_B });
        }
        this.top = f + 1;
        this.note('THE BEACON');
      }
    }
    // more recycling when the tower outgrows the city's collection, or porters fall behind (piled-up shops)
    const piled = s.rooms.filter((r) => r.wasteDays >= 2).length;
    if (lvl >= 3 && (s.stats.population > 1300 + 2000 * this.count('waste') || (piled >= 4 && this.count('waste') < 10)) && s.cash > 60_000 + res) {
      // a recycling room must touch the connected part of its basement floor, or its porters cannot reach the shops
      const connected = (f: number, x: number): boolean => {
        for (const tx of [x - 1, x + ROOM_DEFS.waste.w]) {
          const h = this.sim.query.hit(f, tx);
          if (h.roomId >= 0 && this.sim.query.reachable(h.roomId)) return true;
          if (h.shaftId >= 0) return true;
        }
        return false;
      };
      // west of the basement rooms (under the left wing, which has no basement programme), working outward
      outer: for (const f of [-1, -2, -3, -4, -5, -6]) {
        for (let x = CL[0] - ROOM_DEFS.waste.w; x >= WING[0]; x--) {
          if (!connected(f, x) || !this.sim.check({ type: 'placeRoom', kind: 'waste', floor: f, x }).ok) continue;
          if (this.ok({ type: 'placeRoom', kind: 'waste', floor: f, x })) { this.note('more recycling'); break outer; }
        }
      }
    }
  }

  manageRent(): void {
    for (const r of this.s.rooms) {
      if (!ROOM_DEFS[r.kind].rentable) continue;
      if (r.tenant && r.sat > 78 && r.rent === 'fair') this.sim.apply({ type: 'setRent', roomIds: [r.id], level: 'premium' });
      else if (r.tenant && r.sat > 88 && r.rent === 'premium') this.sim.apply({ type: 'setRent', roomIds: [r.id], level: 'luxe' });
      else if (r.rent === 'luxe' && (r.sat < 74 || r.tenant?.notice || !r.tenant)) this.sim.apply({ type: 'setRent', roomIds: [r.id], level: 'premium' });
      else if (r.rent === 'premium' && (r.sat < 60 || r.tenant?.notice || !r.tenant)) this.sim.apply({ type: 'setRent', roomIds: [r.id], level: 'fair' });
    }
  }

  /** service lifts built so far: ids by span */
  service: number[] = [];
  /** switch off to compare a tower without service lifts */
  useServiceLifts = true;
  /** switch off to compare a tower that never spends on refits, lift upgrades or commissions */
  useImprovements = true;
  spent = { refit: 0, lifts: 0, commissions: 0 };

  /**
   * One service lift per 12-floor zone, in the column next to the left wing (x 2..3), built where a
   * linen room, security desk or recycling room works inside that zone. Cleaners (who work within 6
   * floors of their linen room) and guards stop queueing with the crowd, and get their own 2 cars.
   */
  manageServiceLifts(): void {
    if (!this.useServiceLifts || this.level() < 2) return;
    const s = this.s;
    for (let z = 0; z * 12 <= 60; z++) {
      const bottom = 12 * z, top = Math.min(12 * z + 11, 60, this.wingTop);
      if (top - bottom < 4) return;
      const id = this.service[z];
      if (id === undefined) {
        const staffHere = s.rooms.some((r) => (r.kind === 'housekeeping' || r.kind === 'security') && r.floor >= bottom && r.floor <= top);
        if (!staffHere) continue;
        const cost = 20_000 + 3_000 * (top - bottom + 1) + 20_000 + 120 * 2 * (top - bottom + 1);
        if (s.cash < cost + this.reserve() * 1.5) return;
        const r = this.sim.apply({ type: 'placeShaft', kind: 'lift_service', x: 2, bottom, top, cars: 2 });
        if (r.ok) { this.service[z] = r.id; this.note(`service lift zone ${z} (floors ${bottom}..${top})`); }
        return;
      }
      const sh = this.sim.query.shaft(id);
      if (sh && sh.top < top && s.cash > 40_000 + this.reserve()) { this.sim.apply({ type: 'resizeShaft', shaftId: id, bottom: sh.bottom, top }); return; }
    }
  }

  /**
   * Late-game money: once cash is far above what building needs, buy civic commissions, lift
   * modernisation and room refits (cheapest tier first), keeping a healthy cash cushion.
   */
  manageImprovements(): void {
    if (!this.useImprovements || this.level() < 3) return;
    const s = this.s;
    const cushion = 1_500_000 + this.reserve();
    const imp = this.sim.query.improvements();
    for (const c of imp.commissions) {
      if (c.built || c.locked || s.cash < c.cost * 1.5 + cushion) continue;
      if (this.sim.apply({ type: 'commission', project: c.id }).ok) { this.spent.commissions += c.cost; this.note(`commissioned ${c.name}`); }
    }
    for (const row of imp.shafts) {
      for (const part of [row.drive, row.cabin]) {
        if (part.nextCost === null || part.locked || s.cash < part.nextCost * 2 + cushion) continue;
        if (this.sim.apply({ type: 'upgradeShaft', shaftId: row.shaftId, part: part.part }).ok) this.spent.lifts += part.nextCost;
      }
    }
    // refits: lowest tier first, cheapest first; spend at most a quarter of the excess per visit
    let budget = (s.cash - cushion) * 0.25;
    if (budget < 20_000) return;
    const picks: { id: number; tier: number; cost: number }[] = [];
    for (const r of s.rooms) {
      if (r.kind === 'concourse') continue;
      const info = this.sim.query.refit(r.id);
      if (!info || info.nextCost === null || info.locked) continue;
      picks.push({ id: r.id, tier: info.tier, cost: info.nextCost });
    }
    picks.sort((a, b) => a.tier - b.tier || a.cost - b.cost || a.id - b.id);
    const ids: number[] = [];
    for (const p of picks) {
      if (p.cost > budget || ids.length >= 60) break;
      ids.push(p.id); budget -= p.cost;
    }
    if (ids.length) {
      const res = this.sim.apply({ type: 'refitRooms', roomIds: ids });
      if (res.ok) this.spent.refit += res.cost;
    }
  }

  think(): void {
    const s = this.s;
    if (s.gameOver) return;
    if (this.careless) {
      // overbuild: another floor (or wing) whenever there is cash for it, vacancies or not
      if (!this.buildFloor()) this.buildWing();
      return;
    }
    if (this.manageLifts()) return;
    this.manageServices();
    this.manageServiceLifts();
    if (s.tick % TICKS_PER_DAY < TICKS_PER_HOUR) this.manageImprovements();
    const rentable = s.rooms.filter((r) => ROOM_DEFS[r.kind].rentable || ROOM_DEFS[r.kind].hotel);
    const vacant = rentable.filter((r) => !r.tenant && !ROOM_DEFS[r.kind].hotel).length;
    // early on, sink the starting money into rooms; later, build when the last floor has filled
    if (vacant <= Math.max(4, rentable.length * (this.level() < 2 ? 0.5 : 0.12))) {
      if (!this.buildFloor()) this.buildWing();
    } else {
      this.buildWing();
    }
    if (s.tick % TICKS_PER_DAY < TICKS_PER_HOUR) this.manageRent();
  }
}

/** Builds badly: one lift with one car, offices only, no food, never adds cars. */
export class NaiveBot {
  sim: SimWithEvents;
  top = 0;
  shaft = -1;
  log: string[] = [];
  fixLifts = false;
  /** the naive bot builds another floor whenever it holds at least this much cash */
  reserve: number;
  constructor(sim: SimWithEvents, reserve = 130_000) { this.sim = sim; this.reserve = reserve; }
  start(): void {
    this.sim.apply({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 40 });
    const r = this.sim.apply({ type: 'placeShaft', kind: 'lift_local', x: 58, bottom: 0, top: 1, cars: 1 });
    if (r.ok) this.shaft = r.id;
  }
  think(): void {
    const s = this.sim.state;
    if (s.gameOver) return;
    if (this.fixLifts) {
      const sh = this.sim.query.shaft(this.shaft);
      if (sh && sh.cars.length < 6 && s.cash > 15_000) this.sim.apply({ type: 'addCar', shaftId: this.shaft });
      if (!s.rooms.some((r) => r.kind === 'cafe') && s.cash > 30_000) this.sim.apply({ type: 'placeRoom', kind: 'cafe', floor: 0, x: 80 });
      return;
    }
    const f = this.top + 1;
    if (f > 15 || s.cash < this.reserve) return;
    this.sim.apply({ type: 'resizeShaft', shaftId: this.shaft, bottom: 0, top: f });
    for (const x of [40, 46, 52, 60, 66, 72]) this.sim.apply({ type: 'placeRoom', kind: 'office_s', floor: f, x });
    this.top = f;
  }
}

export function sample(sim: SimWithEvents, moveOuts: number, floors: number): DaySample {
  const s = sim.state;
  const rentable = s.rooms.filter((r) => ROOM_DEFS[r.kind].rentable);
  return {
    day: Math.floor(s.tick / TICKS_PER_DAY), label: sim.query.clock().label, cash: s.cash, population: s.stats.population, visitors: s.stats.avgVisitors,
    avgMood: Math.round(s.stats.avgMood), reputation: Math.round(s.stats.reputation), charter: s.charter.level, floors,
    tenants: rentable.filter((r) => r.tenant).length, vacant: rentable.filter((r) => !r.tenant).length, people: s.people.length,
    waitMin: Math.round((s.stats.waitEma / 4) * 10) / 10, moveOuts,
  };
}

const dayNo = (tick: number): number => Math.round(((tick - 6 * TICKS_PER_HOUR) / TICKS_PER_DAY) * 10) / 10;

export interface BotOptions {
  /** build service lifts (default true) */
  service?: boolean;
  /** spend on refits, lift upgrades and commissions (default true) */
  improvements?: boolean;
  /** called after every tick (for instrumentation) */
  onTick?: (sim: SimWithEvents) => void;
  /** play the careless profile (see CompetentBot.careless) */
  careless?: boolean;
}

/** Hourly money watch shared by the runners. */
class Watch {
  minCash = Infinity;
  peakCash = -Infinity;
  maxDaysInRed = 0;
  cashAtCharter: Record<number, number> = {};
  hour(sim: SimWithEvents): void {
    const s = sim.state;
    if (s.cash < this.minCash) this.minCash = s.cash;
    if (s.cash > this.peakCash) this.peakCash = s.cash;
    if (s.stats.daysInRed > this.maxDaysInRed) this.maxDaysInRed = s.stats.daysInRed;
  }
}

export function runCompetent(seed: number, difficulty: Difficulty, days: number, stopAtCharter = 7, force: RoomKind[] | null = null, opts: BotOptions = {}): BotResult {
  const sim = createSim({ seed, difficulty, name: opts.careless ? 'Careless' : 'Competent' });
  const bot = new CompetentBot(sim, force);
  bot.careless = opts.careless ?? false;
  bot.useServiceLifts = opts.service ?? true;
  bot.useImprovements = opts.improvements ?? true;
  bot.start();
  const charterDays: Record<number, number> = { 1: 0 };
  const samples: DaySample[] = [];
  const watch = new Watch();
  let moveOuts = 0;
  for (let t = 0; t < days * TICKS_PER_DAY; t++) {
    for (const e of sim.step()) {
      if (e.type === 'charter') { charterDays[e.level] = dayNo(sim.state.tick); watch.cashAtCharter[e.level] = sim.state.cash; bot.note(`CHARTER ${e.level} ${e.name}`); }
      if (e.type === 'tenantOut') moveOuts++;
      if (e.type === 'incidentEnd' && (e.kind === 'inspector' || e.kind === 'lantern')) bot.note(`${e.kind}: ${e.outcome}`);
    }
    if (sim.state.tick % TICKS_PER_HOUR === 0) { bot.think(); watch.hour(sim); }
    if (opts.onTick) opts.onTick(sim);
    if (sim.state.tick % TICKS_PER_DAY === 6 * TICKS_PER_HOUR) samples.push(sample(sim, moveOuts, bot.top));
    if (sim.state.gameOver || sim.state.charter.level >= stopAtCharter) break;
  }
  return {
    kind: bot.careless ? 'careless' : 'competent', seed, difficulty, charterDays, samples, gameOver: sim.state.gameOver?.reason ?? null, sim, log: bot.log, spent: bot.spent,
    minCash: watch.minCash, peakCash: watch.peakCash, maxDaysInRed: watch.maxDaysInRed, cashAtCharter: watch.cashAtCharter,
  };
}

export function runNaive(seed: number, difficulty: Difficulty, days: number, fixAfterDay = -1, reserve = 130_000): BotResult {
  const sim = createSim({ seed, difficulty, name: 'Naive' });
  const bot = new NaiveBot(sim, reserve);
  bot.start();
  const charterDays: Record<number, number> = { 1: 0 };
  const samples: DaySample[] = [];
  const watch = new Watch();
  let moveOuts = 0;
  for (let t = 0; t < days * TICKS_PER_DAY; t++) {
    for (const e of sim.step()) {
      if (e.type === 'charter') { charterDays[e.level] = dayNo(sim.state.tick); watch.cashAtCharter[e.level] = sim.state.cash; }
      if (e.type === 'tenantOut') moveOuts++;
    }
    if (fixAfterDay >= 0 && t === fixAfterDay * TICKS_PER_DAY) { bot.fixLifts = true; bot.log.push(`day ${fixAfterDay}: player fixes the lifts`); }
    if (sim.state.tick % TICKS_PER_HOUR === 0) { bot.think(); watch.hour(sim); }
    if (sim.state.tick % TICKS_PER_DAY === 6 * TICKS_PER_HOUR) samples.push(sample(sim, moveOuts, bot.top));
    if (sim.state.gameOver) break;
  }
  return {
    kind: 'naive', seed, difficulty, charterDays, samples, gameOver: sim.state.gameOver?.reason ?? null, sim, log: bot.log,
    minCash: watch.minCash, peakCash: watch.peakCash, maxDaysInRed: watch.maxDaysInRed, cashAtCharter: watch.cashAtCharter,
  };
}
