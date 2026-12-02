// Rooms, bare slabs, roof caps, night glow, outage darkness and problem badges.
import { Container, Graphics, Rectangle, Sprite, Texture } from 'pixi.js';
import { TICKS_PER_DAY } from '../sim/constants';
import type { Family, Room, RoomKind, Sim } from '../sim';
import { CONCOURSE_FLOORS, LOT_W, MAX_FLOOR, MIN_FLOOR, ROOM_DEFS } from '../sim';
import type { Fx } from './fx';
import { FLOOR_PX, SLAB_PX, TILE_PX, cellBottom, cellTop, hash01 } from './geom';
import type { Rect } from './geom';
import { FAMILY_COLOR, bandPx, makeFamilyGlyphs, mixInt, planAmount, roomInUse } from './legend';
import { VARIANT_LETTERS, roomNightAmount, roomSpriteState } from './logic';
import type { SpriteState } from './logic';
import type { Textures } from './textures';

export type Problem = 'fire' | 'pipe' | 'power' | 'unreachable' | 'dirty' | 'closed' | 'noRoute';

interface RoomView {
  id: number;
  room: Room;
  box: Container;
  day: Sprite[];
  night: Sprite[];
  /** sprite state and variant the textures were picked for (STATE_CODE * 256 + variant), -1 = none yet */
  key: number;
  glow: Sprite | null;
  bloom: Sprite | null;
  badge: Sprite | null;
  badgeKind: Problem | null;
  nightJ: number;
  born: number;
  animUntil: number;
  seen: number;
  lastTex: Texture | null;
  /** sprite states the room's art has (fixed per kind) */
  states: readonly string[];
  /** day tint and night alpha last written (pixi setters are not free even when the value is unchanged) */
  tint: number;
  nAmt: number;
  nVis: boolean;
  /** in the camera's view this frame (the art itself may be hidden at plan zoom) */
  inView: boolean;
  /** far-zoom plan tile, family glyph and the mid-zoom family strip (created on first need) */
  plan: Sprite | null;
  icon: Sprite | null;
  band: Sprite | null;
  /** what the plan pieces were last laid out for: zoom, plan amount, band px, in-use */
  pZoom: number;
  pAmt: number;
  pBand: number;
  pUse: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

const CONCOURSE_SEG = 4;
const STATE_CODE: Record<SpriteState, number> = { day: 0, night: 1, vacant: 2, dirty: 3, closed: 4 };
const b2w = (a: number, b: number): number => b - a;

export class TowerView {
  readonly glowLayer = new Container();
  readonly slabLayer = new Container();
  readonly roomLayer = new Container();
  readonly darkLayer = new Container();
  /** soft additive wash over lit rooms at night, tier pips, rooftop animation */
  readonly bloomLayer = new Container();
  readonly markLayer = new Container();
  readonly badgeLayer = new Container();
  /** far-zoom plan tiles (family colour, glyph) and mid-zoom family strips: above the room art and room life */
  readonly planLayer = new Container();
  private glyphs: Record<Family, Texture> | null = null;
  /** world rects of everything built (rooms and shafts), for weather that must not fall inside the building */
  readonly interiorMask = new Graphics();
  /** dark backing under the plan tiles (the gaps between tiles read as walls, not as sky) */
  private planBack = new Graphics();
  /** far-zoom plan look of bare floor (hatched empty storey shells), drawn with the structure */
  private bareG = new Graphics();
  private slabG = new Graphics();
  private foundG = new Graphics();
  private markG = new Graphics();
  private roofDyn = new Graphics();
  private shadowSprites: Sprite[] = [];
  private shadowTex: { h: Texture; v: Texture } | null = null;
  /** floor-0 occupancy by tile, and a version that changes when it does (the street hides furniture under the tower) */
  readonly cover0 = new Uint8Array(LOT_W);
  coverVersion = 0;
  /** top roof of the whole tower: tile span, world y, and whether a crane stands on it (null when no rooms) */
  roofTop: { x0: number; x1: number; y: number; floor: number; crane: boolean } | null = null;
  /** x/y for an optional beacon on the antenna */
  private beacon: { x: number; y: number } | null = null;
  private craneHook: { x: number; y: number; len: number } | null = null;
  private darkG = new Graphics();
  private rooms = new Map<number, RoomView>();
  private crops = new Map<string, Texture>();
  private structSig = NaN;
  private structSlab = NaN;
  private structN = -1;
  private darkSig = '';
  private darkNum = NaN;
  private frameNo = 0;
  private reach = new Map<number, boolean>();
  private reachCursor = 0;
  private firstSync = true;
  /** rooms that are drawn this frame (for external lookups such as overlay/badges) */
  visibleCount = 0;
  /** floors in outage this frame */
  darkFloors = new Set<number>();
  private problemOf = new Map<number, Problem>();

  constructor(private tex: Textures, private fx: Fx) {
    this.slabLayer.addChild(this.foundG, this.slabG);
    this.darkLayer.addChild(this.darkG);
    this.markLayer.addChild(this.markG, this.roofDyn);
    this.planLayer.addChild(this.planBack, this.bareG);
    this.planBack.visible = false;
    this.bareG.visible = false;
    // the same rects as the interior mask, drawn
    this.planBack.context = this.interiorMask.context;
  }

  /** Forget everything (sim replaced): no stale references, and the next sync does not animate. */
  reset(): void {
    for (const rv of this.rooms.values()) this.destroyView(rv);
    this.rooms.clear();
    for (const t of this.crops.values()) t.destroy(false);
    this.crops.clear();
    this.reach.clear();
    this.structSig = NaN;
    this.structSlab = NaN;
    this.structN = -1;
    this.darkSig = '';
    this.darkNum = NaN;
    this.firstSync = true;
    this.problemOf.clear();
    this.cover0.fill(0);
    this.coverVersion++;
    this.roofTop = null;
  }

  private destroyView(rv: RoomView): void {
    rv.box.destroy({ children: true });
    rv.glow?.destroy();
    rv.bloom?.destroy();
    rv.badge?.destroy();
    rv.plan?.destroy();
    rv.icon?.destroy();
    rv.band?.destroy();
  }

  /**
   * Plan tile, family glyph and family strip for one room. Far out (planAmount > 0) a room is a flat tile in its
   * family colour, dark and muted when vacant, with the family glyph when it is big enough on screen; at middle
   * zooms a thin strip in the family colour runs along the room's ceiling. Setters run only when an input changed.
   */
  private layoutPlan(rv: RoomView, r: Room, zoom: number, pA: number, bPx: number, inUse: boolean): void {
    const use = inUse ? 1 : 0;
    if (rv.pZoom === zoom && rv.pAmt === pA && rv.pBand === bPx && rv.pUse === use) return;
    rv.pZoom = zoom; rv.pAmt = pA; rv.pBand = bPx; rv.pUse = use;
    const fam = ROOM_DEFS[r.kind].family;
    const col = FAMILY_COLOR[fam];
    if (pA > 0.005) {
      if (!rv.plan) {
        rv.plan = new Sprite(Texture.WHITE);
        this.planLayer.addChild(rv.plan);
      }
      // a screen pixel and a half of gap all round, so neighbouring tiles of one family stay separate
      const gap = Math.min(rv.w * 0.2, 0.75 / zoom);
      rv.plan.visible = true;
      rv.plan.position.set(rv.x + gap, rv.y + gap);
      rv.plan.width = rv.w - gap * 2;
      rv.plan.height = rv.h - gap * 2;
      rv.plan.tint = inUse ? col : mixInt(col, 0x1f2430, 0.7);
      rv.plan.alpha = pA;
      const sw = rv.w * zoom;
      const sh = rv.h * zoom;
      const size = Math.min(18, sh * 0.72, sw * 0.8);
      if (size >= 7) {
        this.glyphs ??= makeFamilyGlyphs();
        if (!rv.icon) {
          rv.icon = new Sprite(this.glyphs[fam]);
          rv.icon.anchor.set(0.5);
          this.planLayer.addChild(rv.icon);
        }
        rv.icon.visible = true;
        rv.icon.position.set(rv.x + rv.w / 2, rv.y + rv.h / 2);
        rv.icon.scale.set(size / zoom / 64);
        rv.icon.tint = inUse ? 0x1b1722 : mixInt(col, 0xffffff, 0.15);
        rv.icon.alpha = pA * (inUse ? 0.85 : 0.75);
      } else if (rv.icon) rv.icon.visible = false;
    } else {
      if (rv.plan) rv.plan.visible = false;
      if (rv.icon) rv.icon.visible = false;
    }
    if (bPx > 0 && pA < 0.995) {
      if (!rv.band) {
        rv.band = new Sprite(Texture.WHITE);
        this.planLayer.addChild(rv.band);
      }
      const bh = bPx / zoom;
      rv.band.visible = true;
      rv.band.position.set(rv.x + 6, rv.y + 2);
      rv.band.width = rv.w - 12;
      rv.band.height = bh;
      rv.band.tint = col;
      rv.band.alpha = (1 - pA) * (inUse ? 0.95 : 0.4) * Math.min(1, bPx / 2);
    } else if (rv.band) rv.band.visible = false;
  }

  private hidePlan(rv: RoomView): void {
    if (rv.plan) rv.plan.visible = false;
    if (rv.icon) rv.icon.visible = false;
    if (rv.band) rv.band.visible = false;
    rv.pZoom = -1;
  }

  private crop(tex: Texture, wTiles: number): Texture {
    if (tex.width <= wTiles * TILE_PX + 0.5) return tex;
    const key = `${tex.uid}:${wTiles}`;
    let t = this.crops.get(key);
    if (!t) {
      t = new Texture({ source: tex.source, frame: new Rectangle(0, 0, wTiles * TILE_PX, tex.height) });
      this.crops.set(key, t);
    }
    return t;
  }

  private textureFor(r: Room, state: SpriteState, which: 'day' | 'night', seg = 0, segs = 1): Texture {
    const variantIdx = Math.min(r.variant, VARIANT_LETTERS.length - 1);
    let letter: string = VARIANT_LETTERS[variantIdx] ?? 'a';
    if (r.kind === 'concourse') {
      if (CONCOURSE_FLOORS.includes(r.floor) && r.floor !== 0) letter = 'sky';
      else letter = r.floor === 0 && segs >= 3 && seg === Math.floor(segs / 2) ? 'entrance' : 'a';
    }
    const st = state === 'day' ? which : state;
    return this.tex.room(r.kind, letter, st);
  }

  private makeView(r: Room, animate: boolean, now: number): RoomView {
    const w = r.w * TILE_PX;
    const h = (ROOM_DEFS[r.kind].h || r.h) * FLOOR_PX;
    const box = new Container();
    box.position.set(r.x * TILE_PX, cellBottom(r.floor));
    box.pivot.set(0, h);
    this.roomLayer.addChild(box);
    const rv: RoomView = {
      id: r.id, room: r, box, day: [], night: [], key: -1, glow: null, bloom: null, badge: null, badgeKind: null,
      nightJ: hash01(r.id, 7), born: now, animUntil: animate ? now + 520 : 0, seen: this.frameNo, lastTex: null,
      states: this.tex.hasState(r.kind), tint: -1, nAmt: -1, nVis: false,
      inView: false, plan: null, icon: null, band: null, pZoom: -1, pAmt: -1, pBand: -1, pUse: -1,
      x: r.x * TILE_PX, y: cellTop(r.floor + (ROOM_DEFS[r.kind].h || r.h) - 1), w, h,
    };
    // concourse is tiled from 4-tile pieces
    const segs = r.kind === 'concourse' ? Math.ceil(r.w / CONCOURSE_SEG) : 1;
    for (let i = 0; i < segs; i++) {
      const d = new Sprite();
      const n = new Sprite();
      d.roundPixels = true;
      n.roundPixels = true;
      d.x = n.x = i * CONCOURSE_SEG * TILE_PX;
      box.addChild(d, n);
      rv.day.push(d);
      rv.night.push(n);
    }
    if (animate) {
      this.fx.dust(rv.x, cellBottom(r.floor), w, Math.min(40, 10 + r.w * 2));
      box.alpha = 0;
    }
    return rv;
  }

  /**
   * Sync with sim state. `vis` is the visible world rect; `night` the global night amount.
   */
  sync(sim: Sim, now: number, vis: Rect, night: number, reduced: boolean, zoom = 0.5): void {
    this.frameNo++;
    const s = sim.state;
    const tick = s.tick;
    const hour = (tick % 5760) / 240;
    const quiet = s.policies.quietHours;
    const margin = 64;
    const pA = planAmount(zoom);
    const bPx = bandPx(zoom);
    // fully in plan view the room art is not drawn at all
    const artOn = pA < 0.995;
    this.planBack.visible = pA > 0.005;
    this.planBack.alpha = pA;
    this.planBack.tint = 0x151923;
    this.bareG.visible = pA > 0.005;
    this.bareG.alpha = pA;
    // gather incidents by room / outage floors
    this.problemOf.clear();
    this.darkFloors.clear();
    for (const inc of s.incidents) {
      if (inc.kind === 'outage') for (const f of inc.floors) this.darkFloors.add(f);
      else if (inc.kind === 'fire') {
        const h = sim.query.hit(inc.floor, Math.floor(inc.x0));
        if (h.roomId >= 0) this.problemOf.set(h.roomId, 'fire');
        else if (inc.roomId >= 0) this.problemOf.set(inc.roomId, 'fire');
      } else if (inc.kind === 'pipe' && inc.roomId >= 0) this.problemOf.set(inc.roomId, 'pipe');
    }
    // add/update views
    let visible = 0;
    const doBadges = true;
    const rooms = s.rooms;
    for (let i = 0; i < rooms.length; i++) {
      const r = rooms[i]!;
      let rv = this.rooms.get(r.id);
      if (!rv) {
        rv = this.makeView(r, !this.firstSync && !reduced, now);
        this.rooms.set(r.id, rv);
      }
      rv.room = r;
      rv.seen = this.frameNo;
      const inView = rv.x + rv.w > vis.x0 - margin && rv.x < vis.x1 + margin && rv.y + rv.h > vis.y0 - margin && rv.y < vis.y1 + margin;
      rv.inView = inView;
      rv.box.visible = inView && artOn;
      if (rv.glow) rv.glow.visible = inView && artOn && rv.glow.alpha > 0.01;
      if (rv.bloom) rv.bloom.visible = inView && artOn && rv.bloom.alpha > 0.01;
      if (!inView) { if (rv.badge) rv.badge.visible = false; if (rv.pZoom >= 0) this.hidePlan(rv); continue; }
      this.layoutPlan(rv, r, zoom, pA, bPx, roomInUse(r, tick));
      visible++;
      const states = rv.states;
      const st = roomSpriteState(r, tick, hour, states, quiet);
      const nAmt = roomNightAmount(r.id, night);
      const dark = this.darkFloors.has(r.floor);
      const key = STATE_CODE[st] * 256 + (r.variant & 255);
      if (key !== rv.key) {
        rv.key = key;
        const segs = rv.day.length;
        for (let k = 0; k < segs; k++) {
          const wTiles = Math.min(CONCOURSE_SEG, r.w - k * CONCOURSE_SEG);
          const dt = this.textureFor(r, st, 'day', k, segs);
          rv.day[k]!.texture = r.kind === 'concourse' ? this.crop(dt, wTiles) : dt;
          const nt = this.textureFor(r, st, 'night', k, segs);
          rv.night[k]!.texture = r.kind === 'concourse' ? this.crop(nt, wTiles) : nt;
          rv.lastTex = rv.day[k]!.texture;
        }
      }
      const wantNight = st === 'day' && states.includes('night');
      // rooms without night art (vacant, closed, dirty) have their lights off: dim and cool them at night, vacant
      // most, so after dark "lit" reads as "in use" at a glance
      const dim = st === 'day' ? 1 : 1 - (st === 'vacant' ? 0.46 : 0.32) * night;
      const tint = dim >= 1 ? 0xffffff : (Math.round(255 * dim) << 16) | (Math.round(255 * dim * 1.01) << 8) | Math.round(255 * Math.min(1, dim + 0.09 * night));
      const nVis = wantNight && nAmt > 0.01;
      if (tint !== rv.tint || nAmt !== rv.nAmt || nVis !== rv.nVis) {
        rv.tint = tint; rv.nAmt = nAmt; rv.nVis = nVis;
        for (let k = 0; k < rv.day.length; k++) {
          rv.day[k]!.tint = tint;
          const nspr = rv.night[k]!;
          nspr.visible = nVis;
          nspr.alpha = nAmt;
        }
      }
      // construction pop-in
      if (rv.animUntil > now) {
        const t = Math.min(1, (now - rv.born) / 520);
        const e = 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);
        rv.box.scale.set(1, Math.max(0.05, 0.25 + 0.75 * e));
        rv.box.alpha = Math.min(1, t * 2.2);
      } else if (rv.animUntil) {
        rv.animUntil = 0;
        rv.box.scale.set(1, 1);
        rv.box.alpha = 1;
      } else rv.box.alpha = 1;
      // window glow: a wide soft halo behind the room (light spilling out of the windows past the facade) and a faint
      // bloom wash over the room itself, both warmer toward the middle of the night
      const wantGlow = wantNight && nAmt > 0.05 && (r.occupants > 0 || r.tenant !== null || !ROOM_DEFS[r.kind].rentable);
      if (wantGlow) {
        if (!rv.glow) {
          rv.glow = new Sprite(this.tex.fx.glow);
          rv.glow.anchor.set(0.5);
          rv.glow.blendMode = 'add';
          rv.glow.tint = 0xffb866;
          this.glowLayer.addChild(rv.glow);
        }
        if (!rv.bloom) {
          rv.bloom = new Sprite(this.tex.fx.glow);
          rv.bloom.anchor.set(0.5);
          rv.bloom.blendMode = 'add';
          rv.bloom.tint = 0xffd49a;
          this.bloomLayer.addChild(rv.bloom);
        }
        const lit = nAmt * (dark ? 0 : 1);
        rv.glow.visible = artOn;
        rv.glow.position.set(rv.x + rv.w / 2, rv.y + rv.h / 2);
        rv.glow.width = rv.w + 200;
        rv.glow.height = rv.h + 170;
        rv.glow.alpha = 0.3 * lit;
        rv.bloom.visible = artOn && lit > 0.02;
        rv.bloom.position.set(rv.x + rv.w / 2, rv.y + rv.h * 0.46);
        rv.bloom.width = rv.w * 1.02;
        rv.bloom.height = rv.h * 0.9;
        rv.bloom.alpha = 0.16 * lit;
      } else {
        if (rv.glow) rv.glow.visible = false;
        if (rv.bloom) rv.bloom.visible = false;
      }
      void doBadges;
    }
    this.visibleCount = visible;
    // removed rooms (walked only when some view was not seen: a Map entry walk allocates per entry)
    if (this.rooms.size !== rooms.length) for (const [id, rv] of this.rooms) {
      if (rv.seen !== this.frameNo) {
        if (!this.firstSync && rv.lastTex && !reduced) {
          this.fx.crumble(rv.day[0]!.texture, rv.x, cellBottom(rv.room.floor), rv.w, rv.h);
        }
        this.destroyView(rv);
        this.rooms.delete(id);
        this.reach.delete(id);
      }
    }
    this.firstSync = false;
    this.updateStructure(sim);
    this.updateDark(sim);
    this.updateBadges(sim, vis, tick);
  }

  // ───────── bare slab and roofs ─────────

  /**
   * Has anything the static structure drawing depends on changed? A cheap numeric checksum (no strings or
   * iterators: it runs every frame) of counts, positions, tiers, lift upgrades and the slab, so replacing a room
   * with another of equal count still redraws.
   */
  private structureChanged(s: Sim['state'], topFloor: number, crane: boolean): boolean {
    const rooms = s.rooms;
    const shafts = s.shafts;
    let acc = (rooms.length * 7919 + shafts.length * 104729 + topFloor) | 0;
    for (let i = 0; i < rooms.length; i++) { const r = rooms[i]!; acc = (acc * 31 + r.id * 7 + r.x + r.floor * 131 + r.w + (r.tier ?? 0) * 977) | 0; }
    for (let i = 0; i < shafts.length; i++) { const sh = shafts[i]!; acc = (acc * 31 + sh.id * 13 + sh.bottom * 5 + sh.top * 3 + sh.x + (sh.drive ?? 0) * 211 + (sh.cabin ?? 0) * 419) | 0; }
    let slabSum = 0;
    for (let f = 0; f < s.slab.length; f++) { const row = s.slab[f]!; for (let x = 0; x < row.length; x += 7) slabSum = (slabSum + (row[x] ?? 0) * (x + f)) | 0; }
    const counts = (rooms.length * 4096 + shafts.length) * 2 + (crane ? 1 : 0);
    if (acc === this.structSig && slabSum === this.structSlab && counts === this.structN) return false;
    this.structSig = acc;
    this.structSlab = slabSum;
    this.structN = counts;
    return true;
  }

  private updateStructure(sim: Sim): void {
    const s = sim.state;
    const tick = s.tick;
    // the highest roof and whether something was built up there recently (a crane stays while it is "under construction")
    const rooms = s.rooms;
    let topFloor = -99;
    for (let i = 0; i < rooms.length; i++) { const r = rooms[i]!; const t = r.floor + (ROOM_DEFS[r.kind].h || r.h) - 1; if (t > topFloor) topFloor = t; }
    let topBuilt = -1e9;
    for (let i = 0; i < rooms.length; i++) { const r = rooms[i]!; if (r.floor + (ROOM_DEFS[r.kind].h || r.h) - 1 === topFloor && r.builtTick > topBuilt) topBuilt = r.builtTick; }
    const crane = topFloor >= 3 && tick - topBuilt >= 0 && tick - topBuilt < TICKS_PER_DAY * 1.5;
    if (!this.structureChanged(s, topFloor, crane)) return;
    const g = this.slabG;
    g.clear();
    this.bareG.clear();
    this.foundG.clear();
    this.markG.clear();
    this.beacon = null;
    this.craneHook = null;
    const nF = MAX_FLOOR - MIN_FLOOR + 1;
    const cover: Uint8Array[] = [];
    for (let i = 0; i < nF + 2; i++) cover.push(new Uint8Array(LOT_W));
    const mark = (f: number, x0: number, x1: number, h: number): void => {
      for (let k = 0; k < h; k++) {
        const row = cover[f + k - MIN_FLOOR];
        if (!row) continue;
        for (let x = Math.max(0, x0); x < Math.min(LOT_W, x1); x++) row[x] = 1;
      }
    };
    for (const r of s.rooms) mark(r.floor, r.x, r.x + r.w, ROOM_DEFS[r.kind].h || r.h);
    for (const sh of s.shafts) mark(sh.bottom, sh.x, sh.x + sh.w, sh.top - sh.bottom + 1);
    const struct = (f: number, x: number): boolean => (s.slab[f - MIN_FLOOR]?.[x] ?? 0) > 0 || (cover[f - MIN_FLOOR]?.[x] ?? 0) > 0;
    // floor-0 footprint for the street furniture
    let changed = false;
    for (let x = 0; x < LOT_W; x++) { const v = struct(0, x) ? 1 : 0; if (this.cover0[x] !== v) { this.cover0[x] = v; changed = true; } }
    if (changed) this.coverVersion++;
    let topRun: { a: number; b: number } | null = null;
    const bareRuns: number[] = [];
    for (let f = MIN_FLOOR; f <= MAX_FLOOR; f++) {
      // bare floor: slab without any room or shaft on it (street level too: a lobby taken out from under offices)
      {
        let x = 0;
        while (x < LOT_W) {
          if ((s.slab[f - MIN_FLOOR]?.[x] ?? 0) > 0 && !(cover[f - MIN_FLOOR]?.[x] ?? 0)) {
            const a = x;
            while (x < LOT_W && (s.slab[f - MIN_FLOOR]?.[x] ?? 0) > 0 && !(cover[f - MIN_FLOOR]?.[x] ?? 0)) x++;
            this.bareSlab(g, f, a, x);
            this.barePlan(this.bareG, f, a, x);
            bareRuns.push(f, a, x);
          } else x++;
        }
      }
      // roofs: structure here, none above (above ground only)
      if (f >= 0) {
        let x = 0;
        while (x < LOT_W) {
          if (struct(f, x) && !struct(f + 1, x)) {
            const a = x;
            while (x < LOT_W && struct(f, x) && !struct(f + 1, x)) x++;
            this.roofCap(g, f, a, x, f !== topFloor);
            if (f === topFloor && (!topRun || b2w(a, x) > b2w(topRun.a, topRun.b))) topRun = { a, b: x };
          } else x++;
        }
      }
    }
    this.foundation(cover, struct);
    // interior mask: one rect per run of rooms/shafts on each floor
    const im = this.interiorMask;
    im.clear();
    for (let f = MIN_FLOOR; f <= MAX_FLOOR; f++) {
      const row = cover[f - MIN_FLOOR];
      if (!row) continue;
      let x = 0;
      while (x < LOT_W) {
        if (!row[x]) { x++; continue; }
        const a = x;
        while (x < LOT_W && row[x]) x++;
        im.rect(a * TILE_PX, cellTop(f), (x - a) * TILE_PX, FLOOR_PX);
      }
    }
    // bare floor is an empty storey under a floor: inside the building too (no rain in it; dark backing at plan zoom)
    for (let i = 0; i < bareRuns.length; i += 3) im.rect(bareRuns[i + 1]! * TILE_PX, cellTop(bareRuns[i]!), (bareRuns[i + 2]! - bareRuns[i + 1]!) * TILE_PX, FLOOR_PX);
    im.fill(0xffffff);
    this.facadeShadows(struct);
    this.tierMarks(sim);
    if (topRun) this.topRoof(g, topFloor, topRun.a, topRun.b, crane);
    else this.roofTop = null;
  }

  // ───────── foundation, shadows, tier pips, top of the tower ─────────

  /** Retaining walls, footing and piles around every built basement run; cavity behind rooms. */
  private foundation(cover: Uint8Array[], struct: (f: number, x: number) => boolean): void {
    void cover;
    const g = this.foundG;
    const WALL = 20;
    for (let f = -1; f >= MIN_FLOOR; f--) {
      let x = 0;
      while (x < LOT_W) {
        if (!struct(f, x)) { x++; continue; }
        const a = x;
        while (x < LOT_W && struct(f, x)) x++;
        const b = x;
        const x0 = a * TILE_PX;
        const w = (b - a) * TILE_PX;
        const yTop = -f * FLOOR_PX - FLOOR_PX; // top edge of floor f (negative f -> positive y)
        const yBot = yTop + FLOOR_PX;
        // cavity behind the rooms
        g.rect(x0, yTop, w, FLOOR_PX).fill(0x211c25);
        for (let k = 0; k < 4; k++) g.rect(x0, yTop + 30 + k * 40, w, 2).fill({ color: 0x000000, alpha: 0.1 });
        // retaining walls where the neighbour tile column is not structure on this floor
        if (!struct(f, a - 1)) this.retaining(g, x0 - WALL, yTop, WALL, FLOOR_PX, -1, f === -1);
        if (!struct(f, b)) this.retaining(g, x0 + w, yTop, WALL, FLOOR_PX, 1, f === -1);
        // footing under the lowest row of each column span
        let k = a;
        while (k < b) {
          if (!struct(f - 1, k) || f === MIN_FLOOR) {
            const k0 = k;
            while (k < b && (!struct(f - 1, k) || f === MIN_FLOOR)) k++;
            const fx = k0 * TILE_PX - (k0 === a && !struct(f, a - 1) ? WALL + 8 : 0);
            const fw = (k - k0) * TILE_PX + (k0 === a && !struct(f, a - 1) ? WALL + 8 : 0) + (k === b && !struct(f, b) ? WALL + 8 : 0);
            // gravel bed, then the reinforced footing slab, then piles
            g.rect(fx - 6, yBot, fw + 12, 12).fill(0x56525c);
            for (let q = 0; q < fw / 14; q++) g.circle(fx + q * 14 + 5 + (q % 3) * 2, yBot + 4 + (q % 2) * 4, 2.6).fill({ color: 0x8a8791, alpha: 0.8 });
            g.rect(fx, yBot - 3, fw, 26).fill(0x6f6e76);
            g.rect(fx, yBot - 3, fw, 4).fill(0x9a99a2);
            g.rect(fx, yBot + 19, fw, 4).fill({ color: 0x1f1a22, alpha: 0.6 });
            for (let q = fx + 24; q < fx + fw - 12; q += 38) g.rect(q, yBot + 8, 18, 2).fill({ color: 0x3a3840, alpha: 0.55 });
            if (fw > 8 * TILE_PX) {
              for (let px = fx + 2 * TILE_PX; px < fx + fw - 1.5 * TILE_PX; px += 6 * TILE_PX) {
                g.rect(px - 9, yBot + 23, 18, 110).fill(0x7c7b83);
                g.rect(px - 9, yBot + 23, 5, 110).fill({ color: 0xffffff, alpha: 0.14 });
                g.rect(px - 9, yBot + 23, 18, 110).stroke({ width: 2, color: 0x2b262f, alpha: 0.6 });
              }
            }
          } else k++;
        }
      }
    }
  }

  private retaining(g: Graphics, x: number, y: number, w: number, h: number, side: -1 | 1, top: boolean): void {
    g.rect(x, y - (top ? 10 : 0), w, h + (top ? 10 : 0)).fill(0x77767e);
    // inner face shade toward the cavity, outer face highlight toward the soil
    const inner = side < 0 ? x + w - 5 : x;
    g.rect(inner, y, 5, h).fill({ color: 0x1f1a22, alpha: 0.5 });
    const outer = side < 0 ? x : x + w - 3;
    g.rect(outer, y, 3, h).fill({ color: 0xd6d4dc, alpha: 0.45 });
    // shuttering joints and tie holes
    g.rect(x, y + h - 3, w, 3).fill({ color: 0x2b262f, alpha: 0.55 });
    for (let k = 0; k < 3; k++) for (const hx of [x + w * 0.32, x + w * 0.7]) g.circle(hx, y + 30 + k * 52, 2.2).fill({ color: 0x2b262f, alpha: 0.6 });
    if (top) {
      g.rect(x - (side < 0 ? 4 : 0), y - 10, w + 4, 10).fill(0x8d8c95);
      g.rect(x - (side < 0 ? 4 : 0), y - 10, w + 4, 3).fill(0xc9c7d0);
    }
  }

  private shadowTextures(): { h: Texture; v: Texture } {
    if (this.shadowTex) return this.shadowTex;
    const mk = (horizontal: boolean): Texture => {
      const c = document.createElement('canvas');
      c.width = horizontal ? 64 : 4;
      c.height = horizontal ? 4 : 64;
      const g = c.getContext('2d')!;
      const gr = horizontal ? g.createLinearGradient(0, 0, 64, 0) : g.createLinearGradient(0, 0, 0, 64);
      for (let i = 0; i <= 8; i++) { const u = i / 8; gr.addColorStop(u, `rgba(18,12,30,${(Math.pow(1 - u, 2.2) * 0.9).toFixed(3)})`); }
      g.fillStyle = gr;
      g.fillRect(0, 0, c.width, c.height);
      const t = Texture.from(c, true);
      t.source.scaleMode = 'linear';
      return t;
    };
    this.shadowTex = { h: mk(true), v: mk(false) };
    return this.shadowTex;
  }

  private shadowSprite(i: number): Sprite {
    let s = this.shadowSprites[i];
    if (!s) {
      s = new Sprite();
      this.shadowSprites[i] = s;
      this.slabLayer.addChildAt(s, 0);
    }
    return s;
  }

  /** Soft drop shadow along the facade edges, shade under overhangs, contact shadow on the pavement at the base. */
  private facadeShadows(struct: (f: number, x: number) => boolean): void {
    const tex = this.shadowTextures();
    let n = 0;
    const place = (img: Texture, x: number, y: number, w: number, h: number, flipX: boolean, alpha: number): void => {
      const sp = this.shadowSprite(n++);
      sp.texture = img;
      sp.visible = true;
      sp.position.set(flipX ? x + w : x, y);
      sp.width = flipX ? -w : w;
      sp.height = h;
      sp.alpha = alpha;
    };
    const open = new Map<number, { f0: number; f1: number }>();
    const flush = (key: number, o: { f0: number; f1: number }): void => {
      const side = key & 1;
      const x = (key >> 1) * TILE_PX;
      const y = cellTop(o.f1);
      const h = (o.f1 - o.f0 + 1) * FLOOR_PX;
      // outward side: left edge shades toward -x, right edge toward +x
      place(tex.h, side === 0 ? x - 26 : x, y, 26, h, side === 0, 0.34);
    };
    for (let f = 0; f <= MAX_FLOOR + 1; f++) {
      const now = new Set<number>();
      if (f <= MAX_FLOOR) {
        let x = 0;
        while (x < LOT_W) {
          if (struct(f, x)) {
            const a = x;
            while (x < LOT_W && struct(f, x)) x++;
            now.add((a << 1) | 0);
            now.add((x << 1) | 1);
          } else x++;
        }
      }
      for (const [k, o] of open) if (!now.has(k)) { flush(k, o); open.delete(k); }
      for (const k of now) { const o = open.get(k); if (o) o.f1 = f; else open.set(k, { f0: f, f1: f }); }
    }
    // shade under overhangs: structure above with none below (above ground)
    for (let f = 1; f <= MAX_FLOOR; f++) {
      let x = 0;
      while (x < LOT_W) {
        if (struct(f, x) && !struct(f - 1, x)) {
          const a = x;
          while (x < LOT_W && struct(f, x) && !struct(f - 1, x)) x++;
          place(tex.v, a * TILE_PX, cellBottom(f), (x - a) * TILE_PX, 30, false, 0.4);
        } else x++;
      }
    }
    // contact shadow on the pavement either side of the ground-floor run
    let x = 0;
    while (x < LOT_W) {
      if (struct(0, x)) {
        const a = x;
        while (x < LOT_W && struct(0, x)) x++;
        place(tex.h, a * TILE_PX - 46, -42, 46, 42, true, 0.5);
        place(tex.h, x * TILE_PX, -42, 46, 42, false, 0.5);
      } else x++;
    }
    for (let i = n; i < this.shadowSprites.length; i++) this.shadowSprites[i]!.visible = false;
  }

  /** Small brass pips in the top-left corner of refitted rooms (tier 1..3), a brass trim on upgraded shafts. */
  private tierMarks(sim: Sim): void {
    const g = this.markG;
    for (const r of sim.state.rooms) {
      const tier = r.tier ?? 0;
      if (tier <= 0) continue;
      const x = r.x * TILE_PX + 20;
      const y = cellTop(r.floor + (ROOM_DEFS[r.kind].h || r.h) - 1) + 24;
      g.roundRect(x - 9, y - 9, 12 + tier * 13, 18, 9).fill({ color: 0x1b1722, alpha: 0.5 });
      for (let i = 0; i < tier; i++) {
        const px = x + i * 13;
        g.circle(px, y, 5.2).fill(0xb98a3a);
        g.circle(px, y, 5.2).stroke({ width: 1.4, color: 0x5a3f12, alpha: 0.9 });
        g.circle(px - 1.5, y - 1.6, 1.8).fill({ color: 0xfff0b8, alpha: 0.9 });
      }
    }
    for (const sh of sim.state.shafts) {
      const lv = Math.max(sh.drive ?? 0, sh.cabin ?? 0);
      if (lv <= 0) continue;
      const x = sh.x * TILE_PX;
      const w = sh.w * TILE_PX;
      const y0 = cellTop(sh.top);
      const h = (sh.top - sh.bottom + 1) * FLOOR_PX;
      // thin brass jambs up both sides, thicker with the level; collar at the top
      const jw = 2 + lv;
      g.rect(x + 3, y0, jw, h).fill({ color: 0xc9983f, alpha: 0.85 });
      g.rect(x + w - 3 - jw, y0, jw, h).fill({ color: 0xc9983f, alpha: 0.85 });
      g.rect(x + 3, y0, w - 6, 5 + lv).fill({ color: 0xc9983f, alpha: 0.95 });
      g.rect(x + 3, y0, w - 6, 2).fill({ color: 0xfff0b8, alpha: 0.7 });
      if ((sh.drive ?? 0) > 0) for (let i = 0; i < (sh.drive ?? 0); i++) g.circle(x + 14 + i * 12, y0 + 18, 4).fill(0xe8c26a).stroke({ width: 1.2, color: 0x5a3f12 });
      if ((sh.cabin ?? 0) > 0) for (let i = 0; i < (sh.cabin ?? 0); i++) g.rect(x + w - 24 - i * 11, y0 + 14, 7, 7).fill(0xe8c26a).stroke({ width: 1.2, color: 0x5a3f12 });
    }
  }

  /** Antenna mast with beacon, water tank, AC units and (while construction is fresh) a tower crane on the highest roof. */
  private topRoof(g: Graphics, floor: number, a: number, b: number, crane: boolean): void {
    const top = cellTop(floor);
    const w = b - a;
    const x0 = a * TILE_PX;
    const xw = w * TILE_PX;
    this.roofTop = { x0: a, x1: b, y: top - 14, floor, crane };
    // parapet rail along the whole roof
    g.rect(x0 - 5, top - 34, xw + 10, 3).fill(0x2f2a33);
    for (let px = x0 - 2; px <= x0 + xw; px += 26) g.rect(px, top - 34, 3, 20).fill(0x2f2a33);
    // antenna mast on the left third with a blinking beacon (animated in roofDyn)
    const mx = x0 + Math.min(xw - 50, Math.max(40, xw * 0.18));
    g.rect(mx - 2, top - 250, 4, 236).fill(0x4a4f57);
    g.rect(mx - 22, top - 190, 44, 3).fill(0x4a4f57);
    g.rect(mx - 15, top - 222, 30, 3).fill(0x4a4f57);
    g.poly([mx - 14, top - 14, mx, top - 190, mx + 14, top - 14]).stroke({ width: 2, color: 0x4a4f57, alpha: 0.8 });
    this.beacon = { x: mx, y: top - 254 };
    // water tank on a steel frame (right third) and AC units
    if (w >= 6) {
      const tx = x0 + xw * 0.72;
      g.rect(tx + 10, top - 122, 6, 108).fill(0x5d6168);
      g.rect(tx + 60, top - 122, 6, 108).fill(0x5d6168);
      g.poly([tx + 12, top - 70, tx + 62, top - 14]).stroke({ width: 3, color: 0x5d6168 });
      g.roundRect(tx, top - 190, 76, 72, 14).fill(0x9a6a3f);
      g.rect(tx, top - 168, 76, 4).fill({ color: 0x5a3a20, alpha: 0.8 });
      g.rect(tx, top - 140, 76, 4).fill({ color: 0x5a3a20, alpha: 0.8 });
      g.poly([tx - 4, top - 186, tx + 38, top - 218, tx + 80, top - 186]).fill(0x6d4a2c);
      for (let k = 0; k < Math.min(3, Math.floor(w / 5)); k++) {
        const ax = x0 + xw * 0.34 + k * 96;
        g.rect(ax, top - 60, 78, 46).fill(0x8b9199);
        g.rect(ax, top - 60, 78, 6).fill(0xaab0b8);
        g.circle(ax + 26, top - 36, 14).fill({ color: 0x3f454d, alpha: 0.7 });
        g.circle(ax + 56, top - 36, 14).fill({ color: 0x3f454d, alpha: 0.7 });
      }
    }
    if (crane) {
      const cx = x0 + xw * 0.5;
      const mastH = 360;
      g.rect(cx - 8, top - mastH, 16, mastH).fill(0xe8a33d);
      for (let k = 0; k < mastH; k += 36) {
        g.poly([cx - 8, top - k, cx + 8, top - k - 36]).stroke({ width: 2, color: 0x3d3431, alpha: 0.75 });
        g.poly([cx + 8, top - k, cx - 8, top - k - 36]).stroke({ width: 2, color: 0x3d3431, alpha: 0.75 });
      }
      g.rect(cx - 12, top - mastH - 22, 24, 26).fill(0xd2891f);
      const jib = 330;
      g.rect(cx - 90, top - mastH - 12, jib + 90, 10).fill(0xe8a33d);
      g.rect(cx - 90, top - mastH - 12, jib + 90, 3).fill(0xffd27a);
      for (let k = 0; k < jib; k += 30) g.poly([cx + k, top - mastH - 2, cx + k + 15, top - mastH - 34, cx + k + 30, top - mastH - 2]).stroke({ width: 2, color: 0x3d3431, alpha: 0.7 });
      g.rect(cx - 84, top - mastH - 10, 46, 40).fill(0x6a6f78);
      g.poly([cx, top - mastH - 22, cx - 90, top - mastH - 12]).stroke({ width: 2, color: 0x3d3431 });
      g.poly([cx, top - mastH - 22, cx + jib, top - mastH - 12]).stroke({ width: 2, color: 0x3d3431 });
      this.craneHook = { x: cx + jib * 0.72, y: top - mastH - 2, len: 190 };
    }
  }

  /** Per-frame: antenna beacon pulse and swinging crane hook (a handful of primitives, only when the roof is on screen). */
  updateRoof(now: number, vis: Rect, reduced: boolean): void {
    const g = this.roofDyn;
    g.clear();
    const bc = this.beacon;
    if (bc && bc.x > vis.x0 - 200 && bc.x < vis.x1 + 200 && bc.y > vis.y0 - 300 && bc.y < vis.y1 + 300) {
      const on = reduced ? 1 : (Math.sin(now / 520) > 0.1 ? 1 : 0.18);
      g.circle(bc.x, bc.y, 20).fill({ color: 0xff3a3a, alpha: 0.18 * on });
      g.circle(bc.x, bc.y, 8).fill({ color: 0xff4a4a, alpha: 0.9 * on });
      g.circle(bc.x, bc.y, 3.4).fill({ color: 0xffd0c0, alpha: on });
    }
    const ch = this.craneHook;
    if (ch && ch.x > vis.x0 - 300 && ch.x < vis.x1 + 300 && ch.y > vis.y0 - 500 && ch.y < vis.y1 + 500) {
      const sway = reduced ? 0 : Math.sin(now / 900) * 14;
      const len = ch.len + (reduced ? 0 : Math.sin(now / 2300) * 22);
      g.moveTo(ch.x, ch.y).lineTo(ch.x + sway, ch.y + len).stroke({ width: 2.4, color: 0x2f2a33 });
      g.rect(ch.x + sway - 7, ch.y + len, 14, 12).fill(0xd2891f);
      g.poly([ch.x + sway - 9, ch.y + len + 12, ch.x + sway + 9, ch.y + len + 12, ch.x + sway, ch.y + len + 26]).fill(0x4a4f57);
    }
  }

  /**
   * Bare floor up close: an empty storey shell. A bare concrete back wall (so it never reads as sky), structural
   * columns every four tiles with scaffold bracing between them, the ceiling beam and a slab with a hazard-striped edge.
   * Nothing in it is lit or furnished, so it never reads as a vacant room either.
   */
  private bareSlab(g: Graphics, f: number, a: number, b: number): void {
    const x0 = a * TILE_PX;
    const w = (b - a) * TILE_PX;
    const bottom = cellBottom(f);
    const top = cellTop(f);
    const wallTop = top + 12;
    const wallBot = bottom - SLAB_PX;
    // bare concrete back wall (opaque: the city behind must not show through, or the storey reads as sky), with
    // formwork seams, tie holes and a shadow along the floor
    g.rect(x0, top, w, wallBot - top).fill(0x5e6570);
    for (let k = 1; k < 3; k++) g.rect(x0, wallTop + ((wallBot - wallTop) * k) / 3, w, 2).fill({ color: 0x454b55, alpha: 0.8 });
    for (let t = a; t < b; t++) {
      for (let k = 0; k < 3; k++) g.circle(t * TILE_PX + 32, wallTop + ((wallBot - wallTop) * (k + 0.5)) / 3, 2.2).fill({ color: 0x3a3f47, alpha: 0.8 });
    }
    g.rect(x0, wallBot - 26, w, 26).fill({ color: 0x3a3f47, alpha: 0.35 });
    // scaffold: cross bracing between the columns
    const cols: number[] = [];
    for (let t = a; t < b; t += 4) cols.push(t * TILE_PX);
    cols.push(x0 + w);
    for (let i = 0; i + 1 < cols.length; i++) {
      const l = cols[i]! + 6, r = cols[i + 1]! - 6;
      if (r - l < 20) continue;
      g.moveTo(l, wallTop + 8).lineTo(r, wallBot - 6).moveTo(l, wallBot - 6).lineTo(r, wallTop + 8)
        .stroke({ width: 3, color: 0xc7a46a, alpha: 0.55 });
      g.rect(l, (wallTop + wallBot) / 2 - 2, r - l, 4).fill({ color: 0xc7a46a, alpha: 0.45 });
    }
    // columns
    for (const c of cols) {
      const px = Math.min(Math.max(c, x0 + 3), x0 + w - 3);
      g.rect(px - 4, top + 8, 8, FLOOR_PX - 8 - SLAB_PX).fill({ color: 0x8b8178, alpha: 0.9 });
    }
    // hazard stripes on the slab edge
    g.rect(x0, bottom - SLAB_PX, w, SLAB_PX).fill(0x3d3431);
    for (let px = x0; px < x0 + w; px += 40) g.rect(px, bottom - SLAB_PX + 2, 20, 4).fill({ color: 0xe8a33d, alpha: 0.85 });
    g.rect(x0, bottom - SLAB_PX, w, 2).fill(0x57493f);
    // ceiling beam
    g.rect(x0, top + 6, w, 6).fill({ color: 0x57493f, alpha: 0.9 });
  }

  /**
   * Bare floor at far zoom (plan view): a dark storey with light diagonal hatching and an outline, unlike a room tile
   * (solid family colour, muted when vacant, with a glyph) and unlike open sky (nothing).
   */
  private barePlan(g: Graphics, f: number, a: number, b: number): void {
    const x0 = a * TILE_PX;
    const w = (b - a) * TILE_PX;
    const top = cellTop(f);
    const bottom = cellBottom(f);
    const inset = 10;
    g.rect(x0 + inset, top + inset, w - inset * 2, FLOOR_PX - inset * 2).fill(0x1c212c);
    for (let t = a; t < b; t++) {
      const px = t * TILE_PX;
      g.poly([px + 2, bottom - inset, px + 24, bottom - inset, px + TILE_PX - 2, top + inset, px + TILE_PX - 24, top + inset]).fill({ color: 0x98a2b3, alpha: 0.75 });
    }
    g.rect(x0 + inset, top + inset, w - inset * 2, FLOOR_PX - inset * 2).stroke({ width: 12, color: 0xaab3c2, alpha: 0.9 });
  }

  private roofCap(g: Graphics, f: number, a: number, b: number, props = true): void {
    const x0 = a * TILE_PX;
    const w = (b - a) * TILE_PX;
    const top = cellTop(f);
    g.rect(x0 - 5, top - 12, w + 10, 12).fill(0x4a3f3a);
    g.rect(x0 - 5, top - 14, w + 10, 4).fill(0x74655a);
    g.rect(x0 - 5, top - 2, w + 10, 2).fill({ color: 0x1d1715, alpha: 0.55 });
    // rooftop props, deterministic from position
    let tx = a;
    while (props && tx < b - 1) {
      const r = hash01(tx, f, 17);
      const px = tx * TILE_PX;
      if (r < 0.14 && b - tx >= 3) {
        g.rect(px + 12, top - 62, 70, 48).fill(0x8b9199); // AC box
        g.rect(px + 12, top - 62, 70, 6).fill(0xaab0b8);
        for (let k = 0; k < 4; k++) g.rect(px + 20 + k * 16, top - 52, 8, 30).fill({ color: 0x5b626a, alpha: 0.8 });
        tx += 3;
      } else if (r < 0.2 && b - tx >= 3) {
        g.rect(px + 18, top - 98, 8, 86).fill(0x5d6168);
        g.rect(px + 58, top - 98, 8, 86).fill(0x5d6168);
        g.roundRect(px + 6, top - 150, 72, 60, 14).fill(0x9a6a3f);
        g.rect(px + 6, top - 128, 72, 4).fill({ color: 0x5a3a20, alpha: 0.8 });
        g.poly([px + 2, top - 148, px + 42, top - 176, px + 82, top - 148]).fill(0x6d4a2c);
        tx += 3;
      } else if (r < 0.26) {
        g.rect(px + 30, top - 120, 4, 108).fill(0x4a4f57);
        g.rect(px + 18, top - 100, 28, 3).fill(0x4a4f57);
        g.circle(px + 32, top - 122, 5).fill(0xd9366f);
        tx += 1;
      } else tx += 1;
    }
  }

  // ───────── outage darkness ─────────

  private updateDark(sim: Sim): void {
    const s = sim.state;
    // cheap numeric signature first: the sorted string below is built only when something changed
    let fs = this.darkFloors.size * 7;
    for (const f of this.darkFloors) fs = (fs * 31 + f + 17) | 0;
    const num = (fs * 131 + s.rooms.length * 7919 + s.shafts.length) | 0;
    if (num === this.darkNum) return;
    this.darkNum = num;
    const floors = [...this.darkFloors].sort((a, b) => a - b);
    const sig = floors.join(',') + `|${s.rooms.length}|${s.shafts.length}`;
    if (sig === this.darkSig) return;
    this.darkSig = sig;
    const g = this.darkG;
    g.clear();
    if (!floors.length) return;
    for (const r of s.rooms) {
      if (!this.darkFloors.has(r.floor)) continue;
      g.rect(r.x * TILE_PX, cellTop(r.floor + (ROOM_DEFS[r.kind].h || r.h) - 1), r.w * TILE_PX, (ROOM_DEFS[r.kind].h || r.h) * FLOOR_PX).fill({ color: 0x050816, alpha: 0.6 });
    }
    for (const sh of s.shafts) for (let f = sh.bottom; f <= sh.top; f++) {
      if (this.darkFloors.has(f)) g.rect(sh.x * TILE_PX, cellTop(f), sh.w * TILE_PX, FLOOR_PX).fill({ color: 0x050816, alpha: 0.5 });
    }
  }

  // ───────── badges ─────────

  private problemFor(sim: Sim, r: Room, tick: number, zoomOk: boolean): Problem | null {
    const inc = this.problemOf.get(r.id);
    if (inc) return inc;
    if (this.darkFloors.has(r.floor)) return 'power';
    if (r.closedUntil > tick) return 'closed';
    if (r.dirty) return 'dirty';
    if (zoomOk) {
      const reach = this.reach.get(r.id);
      if (reach === false) return 'unreachable';
    }
    if (r.noRoute > 2 && ROOM_DEFS[r.kind].rentable) return 'noRoute';
    return null;
  }

  private updateBadges(sim: Sim, vis: Rect, tick: number): void {
    const zoomOk = vis.x1 - vis.x0 < 220 * TILE_PX;
    // refresh a slice of reachability each frame for rooms in view (cheap round-robin)
    if (zoomOk) {
      const arr = sim.state.rooms;
      let budget = 24;
      let n = arr.length;
      while (budget > 0 && n-- > 0) {
        this.reachCursor = (this.reachCursor + 1) % Math.max(1, arr.length);
        const r = arr[this.reachCursor];
        if (!r) break;
        const rv = this.rooms.get(r.id);
        if (!rv || !rv.inView) continue;
        const def = ROOM_DEFS[r.kind];
        if (r.kind === 'concourse' || !(def.rentable || def.commercial || def.hotel || def.capacity > 0)) { this.reach.set(r.id, true); continue; }
        this.reach.set(r.id, sim.query.reachable(r.id));
        budget--;
      }
    }
    const zoomWorld = Math.max(1, (vis.x1 - vis.x0) / 1600); // world px per screen px (approx for 1600 wide)
    const size = Math.min(150, Math.max(44, 24 * zoomWorld));
    for (const rv of this.rooms.values()) {
      if (!rv.inView) { if (rv.badge) rv.badge.visible = false; continue; }
      const p = this.problemFor(sim, rv.room, tick, zoomOk);
      if (!p || (p === 'noRoute' && size > 100)) { if (rv.badge) rv.badge.visible = false; continue; }
      if (!rv.badge) {
        rv.badge = new Sprite(this.tex.fx.badge[p]);
        rv.badge.anchor.set(0.5);
        this.badgeLayer.addChild(rv.badge);
      }
      if (rv.badgeKind !== p) { rv.badge.texture = this.tex.fx.badge[p]; rv.badgeKind = p; }
      rv.badge.visible = true;
      rv.badge.width = rv.badge.height = size;
      rv.badge.position.set(rv.x + size * 0.8, rv.y + size * 0.85);
    }
  }

  /** The problem currently shown on a room, for the UI/tests. */
  problem(roomId: number): Problem | null {
    return this.rooms.get(roomId)?.badgeKind && this.rooms.get(roomId)!.badge?.visible ? this.rooms.get(roomId)!.badgeKind : null;
  }

  /** Texture currently shown on a room (tests, ghost reuse). */
  roomTexture(kind: RoomKind, variant: number, state: SpriteState = 'day'): Texture {
    return this.tex.room(kind, VARIANT_LETTERS[Math.min(variant, 3)] ?? 'a', state);
  }

  get roomCount(): number { return this.rooms.size; }

  destroy(): void {
    this.reset();
    for (const c of [this.glowLayer, this.slabLayer, this.roomLayer, this.darkLayer, this.bloomLayer, this.markLayer, this.badgeLayer, this.planLayer]) c.destroy({ children: true });
    this.interiorMask.destroy();
    if (this.glyphs) for (const t of Object.values(this.glyphs)) t.destroy(true);
    this.glyphs = null;
    this.shadowTex?.h.destroy(true);
    this.shadowTex?.v.destroy(true);
  }
}
