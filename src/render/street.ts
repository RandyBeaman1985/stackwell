// The living street in front of floor 0: lamps that light at dusk, swaying trees, benches, bus stops, cars in two lanes
// (some park at the kerb, headlights at night) and a few ambient passers-by who are not sim people.
// Everything is pooled; positions come from the pure schedules in traffic.ts. It sits under the tower, so the
// building hides whatever is behind it, and furniture that would stand inside the tower's footprint is hidden.
import { Container, Sprite } from 'pixi.js';
import { LOT_W } from '../sim';
import { LOT_PX, SCENE_MARGIN_TILES, TILE_PX, hash01 } from './geom';
import type { StreetGeom } from './geom';
import { PERSON_SCALE } from './people';
import type { SceneryName } from './scenery';
import type { Textures } from './textures';
import { CAR_PERIOD, CAR_SLOTS, WALKER_SLOTS, carAt, slotEnabled, trafficDensity, walkerActivity, walkerAt } from './traffic';
import type { CarOut, WalkerOut } from './traffic';
import type { Rect } from './geom';
import type { WeatherState } from './weather';

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

interface Prop {
  spr: Sprite;
  name: SceneryName;
  x: number;
  halfW: number;
  tileA: number;
  tileB: number;
  phase: number;
  hidden: boolean;
  glow: Sprite | null;
  pool: Sprite | null;
  hash: number;
}

interface CarSlot {
  spr: Sprite;
  lane: 0 | 1;
  slot: number;
  head: Sprite;
  tail: Sprite;
  variant: number;
}

interface WalkSlot { spr: Sprite; slot: number; depth: number }

const CAR_NAMES: SceneryName[] = ['car.a', 'car.b', 'car.c', 'car.d', 'car.e', 'car.f', 'car.g', 'car.h'];
/** gentle paint variety on top of the three sprites (multiplied, so close to white) */
const CAR_TINTS = [0xffffff, 0xffffff, 0xffd8c4, 0xd4e4ff, 0xe4ffd8, 0xf2d8ff, 0xfff0b8];

export class StreetView {
  readonly layer = new Container();
  readonly lights = new Container();
  private carsFar = new Container();
  private carsNear = new Container();
  private props: Prop[] = [];
  private cars: CarSlot[] = [];
  private walkers: WalkSlot[] = [];
  private cover: Uint8Array | null = null;
  private coverVer = -1;
  private appliedVer = -2;
  private out: CarOut = { x: 0, dir: 1, y: 0, variant: 0, parked: false, braking: false, moving: true };
  private wout: WalkerOut = { x: 0, dir: 1, speed: 0, role: 0, pal: 0, fade: 1 };
  private spots: number[];
  private span: { x0: number; x1: number };
  /** props/cars/walkers drawn last frame (stats) */
  drawn = 0;
  /** headlights lit last frame (stats) */
  headlights = 0;
  /** lamps lit last frame (stats) */
  lampsLit = 0;

  constructor(private tex: Textures, private geom: StreetGeom) {
    const m = SCENE_MARGIN_TILES * TILE_PX;
    this.span = { x0: -m + 200, x1: LOT_PX + m - 200 };
    this.spots = [-9.5, -4.6, LOT_W + 4.8, LOT_W + 9.8, 17, 41, 83, 106].map((t) => t * TILE_PX);
    this.layer.addChild(this.carsFar, this.carsNear);
    this.buildCars();
    this.buildProps();
    this.buildWalkers();
  }

  private sprite(name: SceneryName, x: number, anchorY = 1): Sprite {
    const s = new Sprite(this.tex.scenery(name));
    s.anchor.set(0.5, anchorY);
    s.roundPixels = false;
    s.x = x;
    return s;
  }

  private buildProps(): void {
    const g = this.geom;
    const add = (name: SceneryName, tileX: number, extra = 0): void => {
      const x = tileX * TILE_PX;
      const spr = this.sprite(name, x);
      spr.y = g.propY + extra;
      this.layer.addChild(spr);
      const halfW = spr.texture.width / 2 + 10;
      const prop: Prop = {
        spr, name, x, halfW, tileA: Math.floor((x - halfW) / TILE_PX), tileB: Math.ceil((x + halfW) / TILE_PX),
        phase: hash01(Math.round(tileX * 10), 4) * 6.28, hidden: false, glow: null, pool: null, hash: hash01(Math.round(tileX * 10), 5),
      };
      if (name === 'streetlamp') {
        prop.pool = new Sprite(this.tex.fx.glow);
        prop.pool.anchor.set(0.5);
        prop.pool.blendMode = 'add';
        prop.pool.tint = 0xffd890;
        prop.pool.width = 360;
        prop.pool.height = 74;
        prop.pool.position.set(x, g.propY - 4);
        prop.glow = new Sprite(this.tex.fx.glow);
        prop.glow.anchor.set(0.5);
        prop.glow.blendMode = 'add';
        prop.glow.tint = 0xffb868;
        prop.glow.width = prop.glow.height = 120;
        prop.glow.position.set(x, g.propY - spr.texture.height * (this.tex.sceneryArt('streetlamp') ? 0.8 : 0.9));
        this.lights.addChild(prop.pool, prop.glow);
      }
      this.props.push(prop);
    };
    // layout across the whole lot and the margin each side: lamp every 11 tiles, trees between, a few benches and two stops
    const t0 = -SCENE_MARGIN_TILES + 2;
    const t1 = LOT_W + SCENE_MARGIN_TILES - 2;
    let i = 0;
    for (let t = t0; t < t1; t += 11, i++) {
      add('streetlamp', t + 3);
      const r = hash01(i, 61);
      if (r < 0.62) add(hash01(i, 62) < 0.5 ? 'tree.a' : 'tree.b', t + 8.4, 4);
      else if (r < 0.9) add('bench', t + 8, 6);
    }
    add('busstop', -11.5, 2);
    add('busstop', LOT_W + 12, 2);
    // the lamps are drawn behind the trees, but in front of the cars
    this.props.sort((a, b) => (a.name === 'streetlamp' ? 0 : 1) - (b.name === 'streetlamp' ? 0 : 1));
    for (const p of this.props) this.layer.addChild(p.spr);
  }

  private buildCars(): void {
    for (const lane of [0, 1] as const) {
      for (let slot = 0; slot < CAR_SLOTS; slot++) {
        const spr = new Sprite(this.tex.scenery('car.a'));
        spr.anchor.set(0.5, 1);
        spr.visible = false;
        (lane === 0 ? this.carsFar : this.carsNear).addChild(spr);
        const head = new Sprite(this.tex.fx.cone);
        head.anchor.set(0, 0.5);
        head.blendMode = 'add';
        head.tint = 0xfff0c0;
        head.visible = false;
        const tail = new Sprite(this.tex.fx.glow);
        tail.anchor.set(0.5);
        tail.blendMode = 'add';
        tail.tint = 0xff3a2a;
        tail.width = tail.height = 46;
        tail.visible = false;
        this.lights.addChild(head, tail);
        this.cars.push({ spr, lane, slot, head, tail, variant: -1 });
      }
    }
  }

  private buildWalkers(): void {
    for (let slot = 0; slot < WALKER_SLOTS; slot++) {
      const spr = new Sprite();
      spr.anchor.set(0.5, 1);
      spr.visible = false;
      this.layer.addChild(spr);
      this.walkers.push({ spr, slot, depth: (hash01(slot, 12) - 0.5) * 12 });
    }
  }

  /** Floor-0 occupancy by tile (1 = covered by a room/shaft/slab). Furniture standing there is hidden. */
  setCover(cover: Uint8Array, version: number): void {
    this.cover = cover;
    this.coverVer = version;
  }

  private applyCover(): void {
    const c = this.cover;
    for (const p of this.props) {
      let hidden = false;
      if (c) for (let t = Math.max(0, p.tileA); t <= Math.min(LOT_W - 1, p.tileB); t++) if (c[t]) { hidden = true; break; }
      p.hidden = hidden;
    }
    this.appliedVer = this.coverVer;
  }

  update(
    now: number, vis: Rect, hour: number, night: number, wx: WeatherState, reduced: boolean, ambient: number, zoom: number,
  ): void {
    if (this.appliedVer !== this.coverVer) this.applyCover();
    this.layer.tint = ambient;
    const g = this.geom;
    const t = now / 1000;
    const wind = 1 + 2.5 * wx.storm + 1.2 * wx.rain;
    const dark = Math.max(night, Math.min(0.9, (wx.cloud * 0.5 + wx.rain * 0.5) * (1 - night) * 0.8));
    let drawn = 0;
    let lamps = 0;
    const x0 = vis.x0 - 340, x1 = vis.x1 + 340;
    // props
    for (const p of this.props) {
      const on = !p.hidden && p.x > x0 && p.x < x1;
      p.spr.visible = on;
      if (p.glow && p.pool) {
        // lamps light at dusk with a little stagger, and earlier under heavy cloud
        const lit = on ? smooth(0.2 + p.hash * 0.14, 0.34 + p.hash * 0.14, dark) : 0;
        const flick = reduced ? 1 : 0.94 + 0.06 * Math.sin(t * 9 + p.phase);
        p.glow.visible = p.pool.visible = lit > 0.01;
        p.glow.alpha = lit * 0.7 * flick;
        p.pool.alpha = lit * 0.5;
        if (lit > 0.01) lamps++;
      }
      if (!on) continue;
      drawn++;
      if (p.name.startsWith('tree')) p.spr.rotation = reduced ? 0 : Math.sin(t * 0.9 + p.phase) * 0.011 * wind + Math.sin(t * 2.3 + p.phase * 2) * 0.004 * wind;
    }
    this.lampsLit = lamps;
    // cars
    const density = trafficDensity(hour) * (1 - 0.25 * wx.rain);
    const headsOn = dark > 0.3;
    let heads = 0;
    const o = this.out;
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i]!;
      let alive = false;
      if (reduced) {
        // still life: a few parked cars at the kerb, nothing moves
        if (c.lane === 1 && c.slot < 4 && slotEnabled(c.slot, 1, 0.75)) {
          o.x = this.spots[(c.slot * 2 + 1) % this.spots.length]!;
          o.dir = c.slot % 2 ? 1 : -1;
          o.y = 2; o.variant = [0, 1, 2, 3, 5, 6, 7][c.slot % 7]!; // no parked bus o.parked = true; o.braking = false; o.moving = false;
          alive = true;
        }
      } else if (slotEnabled(c.slot, c.lane, density) && carAt(o, c.lane, c.slot, t, this.span, this.spots, 0.3)) alive = true;
      if (!alive || o.x < x0 - 200 || o.x > x1 + 200) {
        c.spr.visible = false;
        c.head.visible = false;
        c.tail.visible = false;
        continue;
      }
      if (o.variant !== c.variant) { c.variant = o.variant; c.spr.texture = this.tex.scenery(CAR_NAMES[o.variant]!); }
      c.spr.tint = o.variant > 2 ? 0xffffff : CAR_TINTS[(c.slot * 3 + c.lane + Math.floor((t + c.slot * 7) / CAR_PERIOD)) % CAR_TINTS.length]!;
      const ny = Math.min(1, o.y);
      const yBase = o.y <= 1 ? g.laneFar + (g.laneNear - g.laneFar) * o.y : g.laneNear + (g.laneKerb - g.laneNear) * (o.y - 1);
      const sc = (0.86 + 0.14 * ny) * 1.06;
      c.spr.visible = true;
      c.spr.x = o.x;
      c.spr.y = yBase;
      c.spr.scale.set(o.dir * sc, sc);
      // a car idles with a very slight bounce while driving
      if (o.moving && !reduced) c.spr.y += Math.sin(t * 14 + c.slot) * 0.5;
      drawn++;
      const w = c.spr.texture.width * sc;
      const h = c.spr.texture.height * sc;
      const show = headsOn && o.moving;
      c.head.visible = show;
      if (show) {
        heads++;
        c.head.x = o.x + o.dir * (w / 2 - 6);
        c.head.y = yBase - h * 0.34;
        c.head.scale.set(o.dir * sc * 1.1, sc);
        c.head.alpha = Math.min(1, (dark - 0.25) * 2.4) * 0.8;
      }
      const tailOn = (headsOn && o.moving) || o.braking;
      c.tail.visible = tailOn;
      if (tailOn) {
        c.tail.x = o.x - o.dir * (w / 2 - 8);
        c.tail.y = yBase - h * 0.34;
        c.tail.alpha = o.braking ? 0.95 : 0.55 * Math.min(1, dark * 2);
      }
    }
    this.headlights = heads;
    // pedestrians
    const act = reduced ? 0 : walkerActivity(hour, wx.rain);
    const frames = this.tex.people.frames;
    const walkT = Math.floor(now / 85);
    const w = this.wout;
    for (const wk of this.walkers) {
      const s = wk.spr;
      if (!(act > 0) || !walkerAt(w, wk.slot, t, this.span, act) || w.x < x0 || w.x > x1) { s.visible = false; continue; }
      const pal = frames[w.role]?.length ?? 1;
      const f = frames[w.role]?.[w.pal % pal]?.[(walkT + wk.slot * 3) & 7];
      if (!f) { s.visible = false; continue; }
      s.texture = f;
      s.visible = true;
      s.x = w.x;
      s.y = g.walkY + wk.depth;
      const sc = PERSON_SCALE * (1 + wk.depth * 0.004);
      s.scale.set(w.dir * sc, sc);
      s.alpha = w.fade;
      drawn++;
    }
    this.drawn = drawn;
    void zoom;
  }

  destroy(): void {
    this.layer.destroy({ children: true });
    this.lights.destroy({ children: true });
  }
}
