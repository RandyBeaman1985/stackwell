// People: snapshot per tick into typed arrays, interpolate each frame, cull to the viewport, draw from one
// atlas through a ParticleContainer (full sprites, sprites + mood marker, or mood-coloured dots by zoom level).
import { Particle, ParticleContainer } from 'pixi.js';
import type { Car, Person, Room, Shaft, Sim } from '../sim';
import { moodBand } from '../sim';
import { MOOD_COLORS } from '../app/contract';
import { FLOOR_PX, LOT_PX, TILE_PX, feetY } from './geom';
import { moodDot } from './effects';
import { lerpU } from './interp';
import type { MoodDot } from './effects';
import type { Rect } from './geom';
import type { PersonLod, Placed } from './logic';
import { clothesIndex, placePerson } from './logic';
import type { Textures } from './textures';

export const PERSON_SCALE = 1.4;
const FADE_MS = 380;
const MAX_FADES = 400;

interface Snap {
  n: number;
  ids: Int32Array;
  x: Float32Array;
  y: Float32Array;
  vis: Uint8Array;
  dir: Int8Array;
  moving: Uint8Array;
  inCar: Uint8Array;
  look: Uint16Array; // roleIdx << 8 | palette
  band: Uint8Array; // 0 calm 1 uneasy 2 fuming
  born: Float64Array;
  prevIdx: Int32Array;
  /** ids ascending (the sim appends people with rising ids and compacts in order): look-ups are merge/binary search */
  sorted: boolean;
  /** id -> index, built only if the ids ever arrive out of order */
  map: Map<number, number> | null;
}

function makeSnap(cap: number): Snap {
  return {
    n: 0, ids: new Int32Array(cap), x: new Float32Array(cap), y: new Float32Array(cap), vis: new Uint8Array(cap), dir: new Int8Array(cap),
    moving: new Uint8Array(cap), inCar: new Uint8Array(cap), look: new Uint16Array(cap), band: new Uint8Array(cap),
    born: new Float64Array(cap), prevIdx: new Int32Array(cap), sorted: true, map: null,
  };
}

/** Index of `id` in a snapshot, or -1. */
function indexOf(s: Snap, id: number): number {
  if (!s.sorted) {
    if (!s.map) { s.map = new Map(); for (let i = 0; i < s.n; i++) s.map.set(s.ids[i]!, i); }
    return s.map.get(id) ?? -1;
  }
  let lo = 0, hi = s.n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = s.ids[mid]!;
    if (v === id) return mid;
    if (v < id) lo = mid + 1; else hi = mid - 1;
  }
  return -1;
}

interface Fade { x: number; y: number; dir: number; look: number; t0: number; moving: boolean; edge: number }

/** People entering or leaving at the lot edge walk in from / out to the street over this long. */
const STREET_WALK_MS = 1500;
const EDGE_TILES = 4;
const FEET0 = feetY(0);
/** -1 / +1 when a ground-floor position is within a few tiles of the left / right lot edge, else 0. */
export function streetEdge(x: number, y: number): number {
  if (Math.abs(y - FEET0) > 3) return 0;
  if (x < EDGE_TILES * TILE_PX) return -1;
  if (x > LOT_PX - EDGE_TILES * TILE_PX) return 1;
  return 0;
}

export interface PeopleStats { total: number; drawn: number; particles: number; lod: PersonLod }

export class PeopleView {
  readonly layer: ParticleContainer;
  private cur: Snap;
  private prev: Snap;
  private cap = 1024;
  private lastTick = -1;
  private ticksDelta = 1;
  private pool: Particle[] = [];
  private fades: Fade[] = [];
  private placed: Placed = { x: 0, y: 0, dir: 1, visible: true, moving: false, inCar: false };
  private firstSnap = true;
  private lastAlpha = 0;
  stats: PeopleStats = { total: 0, drawn: 0, particles: 0, lod: 'full' };
  /** The sim time (in ticks, fractional) people were drawn at this frame: perf harness measures its smoothness. */
  motionTick = 0;
  private carMap = new Map<number, { shaft: Shaft; car: Car }>();
  private roomMap = new Map<number, Room>();
  private roomMapN = -1;
  private md: MoodDot = { size: 0, alpha: 1, ring: false };
  /** per previous-snapshot index: its index in the current snapshot, or -1 (scratch, reused every tick) */
  private prevToCur = new Int32Array(1024);
  private readonly lookRoom = (id: number): Room | null => this.roomMap.get(id) ?? null;
  private readonly lookCar = (id: number): { shaft: Shaft; car: Car } | null => this.carMap.get(id) ?? null;
  private readonly look = { room: this.lookRoom, car: this.lookCar };

  constructor(private tex: Textures) {
    this.layer = new ParticleContainer({
      texture: tex.people.source,
      dynamicProperties: { position: true, vertex: true, uvs: true, color: true, rotation: false },
      roundPixels: false,
    });
    this.cur = makeSnap(this.cap);
    this.prev = makeSnap(this.cap);
  }

  reset(): void {
    this.cur.n = 0;
    this.prev.n = 0;
    this.cur.map = this.prev.map = null;
    this.cur.sorted = this.prev.sorted = true;
    this.fades.length = 0;
    this.lastTick = -1;
    this.firstSnap = true;
    this.layer.particleChildren.length = 0;
    this.layer.update();
  }

  private grow(n: number): void {
    if (n <= this.cap) return;
    let c = this.cap;
    while (c < n) c *= 2;
    this.cap = c;
    this.cur = makeSnap(c);
    this.prev = makeSnap(c);
    this.prevToCur = new Int32Array(c);
    this.lastTick = -1; // force a clean snapshot (no interpolation across the resize)
    this.firstSnap = true;
  }

  private snapshot(sim: Sim, now: number): void {
    const s = sim.state;
    const people = s.people;
    this.grow(people.length);
    // swap
    const old = this.cur;
    this.cur = this.prev;
    this.prev = old;
    const cur = this.cur;
    const prev = this.prev;
    cur.map = null;
    cur.n = people.length;
    // lookups
    this.carMap.clear();
    for (const sh of s.shafts) for (const c of sh.cars) this.carMap.set(c.id, { shaft: sh, car: c });
    if (this.roomMapN !== s.rooms.length || this.roomMap.size !== s.rooms.length) {
      this.roomMap.clear();
      for (const r of s.rooms) this.roomMap.set(r.id, r);
      this.roomMapN = s.rooms.length;
    }
    const look = this.look;
    const pl = this.placed;
    const p2c = this.prevToCur;
    p2c.fill(-1, 0, prev.n);
    // match people to the previous snapshot by id: a merge walk while both id lists ascend (no Map rebuilt per tick)
    let sorted = true;
    let lastId = -Infinity;
    let pj = 0;
    const pa = this.tex.people;
    for (let i = 0; i < people.length; i++) {
      const p: Person = people[i]!;
      placePerson(p, look, pl);
      cur.ids[i] = p.id;
      cur.x[i] = pl.x;
      cur.y[i] = pl.y;
      cur.vis[i] = pl.visible ? 1 : 0;
      cur.dir[i] = pl.dir;
      cur.moving[i] = pl.moving ? 1 : 0;
      cur.inCar[i] = pl.inCar ? (this.carMap.get(p.car)?.car.phase === 'doors' ? 2 : 1) : 0;
      cur.band[i] = p.mood >= 55 ? 0 : p.mood >= 30 ? 1 : 2;
      if (p.id <= lastId) sorted = false;
      lastId = p.id;
      let j = -1;
      if (sorted && prev.sorted) {
        while (pj < prev.n && prev.ids[pj]! < p.id) pj++;
        if (pj < prev.n && prev.ids[pj] === p.id) j = pj;
      } else j = indexOf(prev, p.id);
      if (j >= 0) p2c[j] = i;
      if (j < 0) {
        cur.prevIdx[i] = -1;
        cur.born[i] = this.firstSnap ? -1e12 : now;
        const ri = pa.roleIndex(p.role);
        cur.look[i] = (ri << 8) | clothesIndex(p.id, pa.paletteCount(ri));
      } else {
        cur.prevIdx[i] = j;
        cur.born[i] = prev.born[j]!;
        cur.look[i] = prev.look[j]!;
      }
    }
    // people who were visible and are not any more fade out where they stood
    if (!this.firstSnap) {
      for (let j = 0; j < prev.n; j++) {
        if (!prev.vis[j]) continue;
        const i = p2c[j]!;
        if (i >= 0 && cur.vis[i]) continue;
        if (this.fades.length < MAX_FADES) {
          this.fades.push({ x: prev.x[j]!, y: prev.y[j]!, dir: prev.dir[j]!, look: prev.look[j]!, t0: now, moving: prev.moving[j] === 1, edge: streetEdge(prev.x[j]!, prev.y[j]!) });
        }
      }
    }
    cur.sorted = sorted;
    this.firstSnap = false;
  }

  private particle(k: number): Particle {
    let p = this.pool[k];
    if (!p) {
      p = new Particle({ texture: this.tex.people.shapes.pixel, anchorX: 0.5, anchorY: 0.5 });
      this.pool[k] = p;
    }
    return p;
  }

  update(
    sim: Sim, alpha: number, now: number, vis: Rect, zoom: number, lod: PersonLod,
    opts: { show: boolean; colorBlind: boolean; reduced: boolean; moodOverlay?: boolean },
  ): void {
    const tick = sim.state.tick;
    if (tick !== this.lastTick || sim.state.people.length !== this.cur.n) {
      this.ticksDelta = this.lastTick < 0 ? 1 : Math.max(1, tick - this.lastTick);
      this.snapshot(sim, now);
      this.lastTick = tick;
    }
    this.lastAlpha = lerpU(this.ticksDelta, alpha);
    this.motionTick = this.lastTick - this.ticksDelta * (1 - this.lastAlpha);
    const arr = this.layer.particleChildren;
    this.stats.total = this.cur.n;
    this.stats.lod = lod;
    if (!opts.show) {
      arr.length = 0;
      this.layer.update();
      this.stats.drawn = 0;
      this.stats.particles = 0;
      return;
    }
    const cur = this.cur;
    const prev = this.prev;
    const a = this.lastAlpha;
    const m = 70;
    const x0 = vis.x0 - m, x1 = vis.x1 + m, y0 = vis.y0 - m, y1 = vis.y1 + m + 100;
    const moodCols = opts.colorBlind ? MOOD_COLORS.colorBlind : MOOD_COLORS.normal;
    const bandCol = [moodCols.calm, moodCols.uneasy, moodCols.fuming];
    const sh = this.tex.people.shapes;
    const shapeFor = [sh.dot, opts.colorBlind ? sh.diamond : sh.dot, opts.colorBlind ? sh.tri : sh.dot];
    const frames = this.tex.people.frames;
    const fps = 12;
    const walkT = Math.floor(now / (1000 / fps));
    const idleT = Math.floor(now / 520);
    const sc = PERSON_SCALE;
    const px = 1 / zoom; // world px per screen px
    let k = 0;
    let drawn = 0;
    const fade = opts.reduced ? 0 : FADE_MS;
    for (let i = 0; i < cur.n; i++) {
      if (cur.vis[i] === 0) continue;
      let x = cur.x[i]!;
      let y = cur.y[i]!;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      const j = cur.prevIdx[i]!;
      if (j >= 0 && prev.vis[j] === 1) {
        const dx = x - prev.x[j]!;
        const dy = y - prev.y[j]!;
        if (dx < 400 && dx > -400 && dy < FLOOR_PX * 3 && dy > -FLOOR_PX * 3) {
          x = prev.x[j]! + dx * a;
          y = prev.y[j]! + dy * a;
        }
      }
      let al = 1;
      if (fade > 0) { const age = now - cur.born[i]!; if (age < fade) al = Math.max(0, age / fade); }
      const inCar = cur.inCar[i]!;
      const car = inCar > 0;
      const band = cur.band[i]!;
      // riders show only while the doors are open; a moving car's doors hide them (the load indicator counts them)
      if (inCar === 1 && lod !== 'dots') continue;
      // arrivals at the lot edge walk in from the street
      if (!opts.reduced && lod !== 'dots' && cur.born[i]! > 0) {
        const age = now - cur.born[i]!;
        if (age < STREET_WALK_MS) {
          const e = streetEdge(x, y);
          if (e !== 0) { const u = 1 - age / STREET_WALK_MS; x += e * u * u * 6 * TILE_PX; }
        }
      }
      drawn++;
      if (lod === 'dots') {
        // a mood-coloured disc (diamond / triangle for colour-blind mood) with a dark rim: readable on any plan tile
        const p = this.particle(k);
        p.texture = shapeFor[band]!;
        const size = 5.5 * px;
        p.scaleX = p.scaleY = size / 26;
        p.x = x;
        p.y = y - 30 * sc;
        p.tint = bandCol[band]!;
        p.alpha = al;
        arr[k++] = p;
        continue;
      }
      const lk = cur.look[i]!;
      const f = cur.moving[i] === 1 ? (walkT + cur.ids[i]!) & 7 : 8 + ((idleT + cur.ids[i]!) & 1);
      const body = this.particle(k);
      body.texture = frames[lk >> 8]![lk & 255]![f]!;
      body.anchorX = 0.5;
      body.anchorY = 1;
      const s = car ? sc * 0.82 : sc;
      body.scaleX = cur.dir[i]! < 0 ? -s : s;
      body.scaleY = s;
      body.x = x;
      body.y = y;
      body.tint = 0xffffff;
      body.alpha = al * (car ? 0.95 : 1);
      arr[k++] = body;
      // mood marker
      const mk = this.particle(k);
      mk.texture = shapeFor[band]!;
      mk.anchorX = 0.5;
      mk.anchorY = 0.5;
      const md = moodDot(zoom, band, !!opts.moodOverlay, this.md);
      const msz = lod === 'full' ? md.size : Math.max(md.size, 28);
      mk.scaleX = mk.scaleY = msz / 32;
      mk.x = x;
      mk.y = y - 56 * s - msz * 0.55;
      mk.tint = bandCol[band]!;
      mk.alpha = al * md.alpha;
      arr[k++] = mk;
      if (band === 2 && lod === 'full') {
        const ring = this.particle(k);
        ring.texture = sh.ring;
        ring.anchorX = 0.5;
        ring.anchorY = 0.5;
        ring.scaleX = ring.scaleY = (msz * 1.7) / 32;
        ring.x = x;
        ring.y = mk.y;
        ring.tint = bandCol[2]!;
        ring.alpha = al * 0.8 * md.alpha;
        arr[k++] = ring;
      }
    }
    // fading-out people (arrived/departed at the street)
    for (let q = this.fades.length - 1; q >= 0; q--) {
      const fd = this.fades[q]!;
      const age = now - fd.t0;
      const life = fd.edge !== 0 ? STREET_WALK_MS : FADE_MS;
      if (age >= life || opts.reduced) { this.fades.splice(q, 1); continue; }
      if (fd.x < x0 || fd.x > x1 || fd.y < y0 || fd.y > y1) continue;
      const al = 1 - age / life;
      const fx = fd.edge !== 0 ? fd.x + fd.edge * (age / life) * (age / life) * 6 * TILE_PX : fd.x;
      if (lod === 'dots') {
        const p = this.particle(k);
        p.texture = sh.pixel;
        p.scaleX = p.scaleY = (3.6 * px) / 16;
        p.x = fx; p.y = fd.y - 30 * sc; p.tint = 0xdddddd; p.alpha = al;
        arr[k++] = p;
      } else {
        const body = this.particle(k);
        body.texture = frames[fd.look >> 8]![fd.look & 255]![fd.moving || fd.edge !== 0 ? (walkT & 7) : 8]!;
        body.anchorX = 0.5; body.anchorY = 1;
        body.scaleX = fd.dir < 0 ? -sc : sc; body.scaleY = sc;
        body.x = fx; body.y = fd.y; body.tint = 0xffffff; body.alpha = al;
        arr[k++] = body;
      }
    }
    arr.length = k;
    this.layer.update();
    this.stats.drawn = drawn;
    this.stats.particles = k;
  }

  /** Interpolated world position of a person (feet), or null when not drawn. */
  positionOf(id: number): { x: number; y: number; height: number } | null {
    const i = indexOf(this.cur, id);
    if (i < 0 || this.cur.vis[i] === 0) return null;
    let x = this.cur.x[i]!;
    let y = this.cur.y[i]!;
    const j = this.cur.prevIdx[i]!;
    if (j >= 0 && this.prev.vis[j] === 1) {
      const dx = x - this.prev.x[j]!;
      const dy = y - this.prev.y[j]!;
      if (Math.abs(dx) < 400 && Math.abs(dy) < FLOOR_PX * 3) { x = this.prev.x[j]! + dx * this.lastAlpha; y = this.prev.y[j]! + dy * this.lastAlpha; }
    }
    return { x, y, height: 56 * PERSON_SCALE };
  }

  /** Nearest visible person to a world point within `radius` world px (measured to the body centre). */
  pick(wx: number, wy: number, radius: number): number {
    const c = this.cur;
    let best = -1;
    let bestD = radius * radius;
    for (let i = 0; i < c.n; i++) {
      if (c.vis[i] === 0) continue;
      const dx = c.x[i]! - wx;
      if (dx > radius || dx < -radius) continue;
      const dy = c.y[i]! - 28 * PERSON_SCALE - wy;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = c.ids[i]!; }
    }
    return best;
  }

  destroy(): void {
    this.reset();
    this.layer.destroy();
  }
}

export { TILE_PX };
