// Lift shafts and cars: tiled shaft pieces, interpolated car positions, doors, load pips and breakdown look.
import { BitmapFont, BitmapText, Container, Graphics, GraphicsContext, Sprite, Texture } from 'pixi.js';
import type { Car, Shaft, ShaftKind, Sim } from '../sim';
import { ROOM_DEFS } from '../sim';
import type { Fx } from './fx';
import { MAX_LERP_TICKS, lerpU } from './interp';
import { FLOOR_PX, TILE_PX, cellTop } from './geom';
import { planAmount } from './legend';
import type { Rect } from './geom';
import type { Textures } from './textures';

type LiftArt = 'local' | 'express' | 'service';
const artOf = (k: ShaftKind): LiftArt => (k === 'lift_express' ? 'express' : k === 'lift_service' ? 'service' : 'local');

/** Opaque box of the car art inside its 1-floor cell (world px; the art is 11 px in from each side, 42..184 down). */
const CAR_INSET_X = 11;
const CAR_TOP = 42;
const CAR_BOTTOM = 184;
/** cabin rim colours by lift kind: pale steel (local), brass (express), amber (service) */
const RIM: Record<LiftArt, number> = { local: 0xe6eeff, express: 0xffd45a, service: 0xffb35c };
const RIM_BROKEN = 0xff4d6d;

interface CarView {
  id: number;
  /** dark outer and light inner rim behind the car, so a cabin stands out from the shaft at any zoom and light */
  rimO: Sprite;
  rimI: Sprite;
  /** solid cabin marker over the car at plan zoom (created on first need) */
  fill: Sprite | null;
  spr: Sprite;
  nspr: Sprite | null;
  load: Graphics;
  loadKey: number;
  prev: number;
  cur: number;
  open: boolean;
  broken: Sprite | null;
  seen: number;
  sparkAcc: number;
}

interface ShaftView {
  id: number;
  shaft: Shaft;
  box: Container;
  pieces: Sprite[];
  npieces: (Sprite | null)[];
  /** dark plan-view column over the shaft at far zoom */
  plan: Sprite | null;
  /** kind/x/w/bottom/top the pieces were built for */
  built: { kind: ShaftKind | ''; x: number; w: number; bottom: number; top: number };
  seen: number;
  cars: Map<number, CarView>;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A queue this long gets a "×N" badge: the line itself runs off behind its neighbours. */
export const QUEUE_BADGE_MIN = 6;

interface QueueBadge { box: Container; bg: Graphics; t: BitmapText; n: number; tone: number }

/**
 * Queue counts change many times a second at 4x across dozens of badges: a bitmap font turns a count change into
 * a few glyph quads instead of re-rasterising a canvas Text and uploading it as a new texture each time.
 */
const BADGE_FONT = 'sw-queue-badge';
let badgeFontReady = false;
function ensureBadgeFont(): void {
  if (badgeFontReady) return;
  badgeFontReady = true;
  BitmapFont.install({
    name: BADGE_FONT,
    style: { fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: 26, fontWeight: '800', fill: 0xffffff },
    chars: [['0', '9'], '×'],
    resolution: 3,
  });
}

export class LiftsView {
  readonly layer = new Container();
  readonly carLayer = new Container();
  /** queue-length badges; drawn above people */
  readonly badgeLayer = new Container();
  private badges: QueueBadge[] = [];
  /** badges shown this frame (tests) */
  queueBadges = 0;
  private shafts = new Map<number, ShaftView>();
  private lastTick = -1;
  private frameNo = 0;
  /** ticks advanced since the previous frame (for interpolation decisions) */
  private ticksDelta = 0;
  /**
   * Load-pip drawings shared by every car, one per look (lit pips, colour, broken, screen scale). Cars swap
   * contexts instead of redrawing: with 100+ cars changing load at 4x, redrawing meant re-triangulating dozens of
   * Graphics every frame (the largest source of garbage in a zoomed-out late-game tower).
   */
  private loadLooks = new Map<number, GraphicsContext>();
  /** queue badge backgrounds by width and tone, shared like the load pips */
  private badgeLooks = new Map<number, GraphicsContext>();

  /** plan-view shaft columns: under the cars */
  private shaftPlan = new Container();
  /** plan amount used this frame */
  private pA = 0;

  constructor(private tex: Textures, private fx: Fx) {
    this.carLayer.addChild(this.shaftPlan);
  }

  reset(): void {
    for (const sv of this.shafts.values()) this.destroyShaft(sv);
    this.shafts.clear();
    this.lastTick = -1;
    for (const b of this.badges) b.box.visible = false;
    this.queueBadges = 0;
  }

  private loadLook(lit: number, col: number, broken: boolean, scB: number): GraphicsContext {
    const key = ((lit * 4 + (col === 0xd9366f ? 2 : col === 0xf2a93b ? 1 : 0)) * 2 + (broken ? 1 : 0)) * 64 + scB;
    let g = this.loadLooks.get(key);
    if (g) return g;
    g = new GraphicsContext();
    const sc = scB / 4;
    const pips = 5;
    const pw = 9 * sc, gap = 3 * sc, hh = 10 * sc;
    const total = pips * pw + (pips - 1) * gap + 8 * sc;
    g.roundRect(-total / 2, -hh - 4 * sc, total, hh + 8 * sc * 0.5, 4 * sc).fill({ color: 0x1b1722, alpha: 0.82 });
    for (let i = 0; i < pips; i++) {
      g.roundRect(-total / 2 + 4 * sc + i * (pw + gap), -hh - 2 * sc, pw, hh * 0.8, 2 * sc).fill(i < lit ? { color: col } : { color: 0x5b5566, alpha: 0.7 });
    }
    this.loadLooks.set(key, g);
    return g;
  }

  private destroyShaft(sv: ShaftView): void {
    for (const cv of sv.cars.values()) this.destroyCar(cv);
    sv.plan?.destroy();
    sv.box.destroy({ children: true });
  }

  private destroyCar(cv: CarView): void {
    cv.rimO.destroy(); cv.rimI.destroy(); cv.fill?.destroy();
    cv.spr.destroy(); cv.nspr?.destroy(); cv.load.destroy(); cv.broken?.destroy();
  }

  /** Interpolated car floor position (fractional). */
  carPos(shaftId: number, carId: number, alpha: number): number | null {
    const cv = this.shafts.get(shaftId)?.cars.get(carId);
    if (!cv) return null;
    return this.lerpPos(cv, alpha);
  }

  private lerpPos(cv: CarView, alpha: number): number {
    if (Math.abs(cv.cur - cv.prev) > 6) return cv.cur;
    return cv.prev + (cv.cur - cv.prev) * lerpU(this.ticksDelta, alpha);
  }

  update(sim: Sim, alpha: number, now: number, vis: Rect, reduced: boolean, zoom = 0.5, night = 0): void {
    this.frameNo++;
    const s = sim.state;
    const tickChanged = s.tick !== this.lastTick;
    if (tickChanged) this.ticksDelta = this.lastTick < 0 ? 1 : s.tick - this.lastTick;
    const pA = planAmount(zoom);
    this.pA = pA;
    for (const sh of s.shafts) {
      let sv = this.shafts.get(sh.id);
      const art = artOf(sh.kind);
      if (!sv) {
        const box = new Container();
        sv = { id: sh.id, shaft: sh, box, pieces: [], npieces: [], plan: null, built: { kind: '', x: 0, w: 0, bottom: 0, top: 0 }, seen: 0, cars: new Map(), x: sh.x * TILE_PX, y: 0, w: sh.w * TILE_PX, h: 0 };
        this.layer.addChild(box);
        this.shafts.set(sh.id, sv);
      }
      sv.shaft = sh;
      sv.seen = this.frameNo;
      const b = sv.built;
      if (b.kind !== sh.kind || b.x !== sh.x || b.w !== sh.w || b.bottom !== sh.bottom || b.top !== sh.top) {
        b.kind = sh.kind; b.x = sh.x; b.w = sh.w; b.bottom = sh.bottom; b.top = sh.top;
        for (const p of sv.pieces) p.destroy();
        for (const p of sv.npieces) p?.destroy();
        sv.pieces.length = 0;
        sv.npieces.length = 0;
        for (let f = sh.bottom; f <= sh.top; f++) {
          const piece = f === sh.top ? 'top' : f === sh.bottom ? 'bottom' : 'mid';
          const p = new Sprite(this.tex.shaft(art, piece));
          p.roundPixels = true;
          p.position.set(sh.x * TILE_PX, cellTop(f));
          sv.box.addChild(p);
          sv.pieces.push(p);
          const nt = this.tex.shaftNight(art, piece);
          let np: Sprite | null = null;
          if (nt) {
            np = new Sprite(nt);
            np.roundPixels = true;
            np.position.set(sh.x * TILE_PX, cellTop(f));
            np.alpha = 0;
            sv.box.addChild(np);
          }
          sv.npieces.push(np);
        }
        sv.y = cellTop(sh.top);
        sv.h = (sh.top - sh.bottom + 1) * FLOOR_PX;
        sv.w = sh.w * TILE_PX;
        sv.x = sh.x * TILE_PX;
      }
      const inView = sv.x + sv.w > vis.x0 - 64 && sv.x < vis.x1 + 64 && sv.y + sv.h > vis.y0 - 64 && sv.y < vis.y1 + 64;
      sv.box.visible = inView && pA < 0.995;
      if (inView && pA > 0.005) {
        if (!sv.plan) { sv.plan = new Sprite(Texture.WHITE); sv.plan.tint = 0x262b38; this.shaftPlan.addChild(sv.plan); }
        const gap = Math.min(sv.w * 0.15, 0.75 / zoom);
        sv.plan.visible = true;
        sv.plan.position.set(sv.x + gap, sv.y + gap);
        sv.plan.width = sv.w - gap * 2;
        sv.plan.height = sv.h - gap * 2;
        sv.plan.alpha = pA;
      } else if (sv.plan) sv.plan.visible = false;
      if (inView) {
        // night art cross-fades over the day art; without night art the day sprite is simply dimmed
        const dim = 1 - 0.34 * night;
        const dimTint = (Math.round(255 * dim) << 16) | (Math.round(255 * dim) << 8) | Math.round(255 * Math.min(1, dim + 0.06));
        for (let i = 0; i < sv.pieces.length; i++) {
          const np = sv.npieces[i];
          if (np) { np.alpha = night; sv.pieces[i]!.tint = 0xffffff; } else sv.pieces[i]!.tint = dimTint;
        }
      }
      for (const car of sh.cars) {
        let cv = sv.cars.get(car.id);
        if (!cv) {
          const rimO = new Sprite(Texture.WHITE);
          const rimI = new Sprite(Texture.WHITE);
          rimO.tint = 0x10131c;
          const spr = new Sprite(this.tex.car(art, false));
          spr.roundPixels = true;
          const nt = this.tex.carNight(art, false);
          const nspr = nt ? new Sprite(nt) : null;
          if (nspr) nspr.roundPixels = true;
          const load = new Graphics();
          cv = { id: car.id, rimO, rimI, fill: null, spr, nspr, load, loadKey: -1, prev: car.pos, cur: car.pos, open: false, broken: null, seen: this.frameNo, sparkAcc: 0 };
          this.carLayer.addChild(rimO, rimI, spr);
          if (nspr) this.carLayer.addChild(nspr);
          this.carLayer.addChild(load);
          sv.cars.set(car.id, cv);
        }
        cv.seen = this.frameNo;
        if (tickChanged) { cv.prev = this.ticksDelta > MAX_LERP_TICKS ? car.pos : cv.cur; cv.cur = car.pos; }
        spr_update: {
          const vis2 = inView && cv.cur >= sh.bottom - 1;
          cv.spr.visible = vis2 && pA < 0.995;
          cv.rimO.visible = cv.rimI.visible = vis2;
          if (cv.fill) cv.fill.visible = vis2 && pA > 0.005;
          if (cv.nspr) cv.nspr.visible = vis2 && night > 0.01 && pA < 0.995;
          cv.load.visible = vis2;
          if (cv.broken) cv.broken.visible = vis2;
          if (!vis2) break spr_update;
          this.drawCar(sh, art, car, cv, alpha, now, reduced, night, zoom);
        }
      }
      for (const [id, cv] of sv.cars) {
        if (cv.seen !== this.frameNo) { this.destroyCar(cv); sv.cars.delete(id); }
      }
    }
    for (const [id, sv] of this.shafts) {
      if (sv.seen !== this.frameNo) { this.destroyShaft(sv); this.shafts.delete(id); }
    }
    this.lastTick = s.tick;
    this.updateBadges(s.shafts, vis, zoom);
  }

  /** "×N" over long queues, left of the shaft door, sized for the screen rather than the world. */
  private updateBadges(shafts: readonly Shaft[], vis: Rect, zoom: number): void {
    let n = 0;
    const sc = Math.min(2.4, Math.max(0.9, 0.55 / Math.max(zoom, 0.05)));
    for (const sh of shafts) {
      const x = sh.x * TILE_PX;
      if (x < vis.x0 - 300 || x > vis.x1 + 300) continue;
      for (let i = 0; i < sh.queues.length; i++) {
        const q = sh.queues[i]!;
        const count = q.up.length + q.down.length;
        if (count < QUEUE_BADGE_MIN) continue;
        const floor = sh.bottom + i;
        const y = cellTop(floor) + 18;
        if (y < vis.y0 - FLOOR_PX || y > vis.y1 + FLOOR_PX) continue;
        const b = this.badge(n++);
        const tone = count >= 15 ? 0xd9366f : 0xf2a93b;
        if (b.n !== count || b.tone !== tone) {
          b.n = count;
          b.tone = tone;
          b.t.text = `×${count}`;
          const w = Math.round(b.t.width + 22);
          const key = w * 2 + (tone === 0xd9366f ? 1 : 0);
          let look = this.badgeLooks.get(key);
          if (!look) {
            look = new GraphicsContext().roundRect(-w, 0, w, 40, 20).fill({ color: 0x10131c, alpha: 0.88 }).stroke({ width: 4, color: tone });
            this.badgeLooks.set(key, look);
          }
          b.bg.context = look;
          b.t.position.set(-w / 2, 20);
        }
        b.box.scale.set(sc);
        b.box.position.set(x - 6, y);
        b.box.visible = true;
      }
    }
    for (let i = n; i < this.badges.length; i++) this.badges[i]!.box.visible = false;
    this.queueBadges = n;
  }

  private badge(i: number): QueueBadge {
    let b = this.badges[i];
    if (!b) {
      const box = new Container();
      const bg = new Graphics();
      ensureBadgeFont();
      const t = new BitmapText({ text: '', style: { fontFamily: BADGE_FONT, fontSize: 26 } });
      t.anchor.set(0.5);
      box.addChild(bg, t);
      this.badgeLayer.addChild(box);
      b = { box, bg, t, n: -1, tone: -1 };
      this.badges[i] = b;
    }
    return b;
  }

  private drawCar(sh: Shaft, art: LiftArt, car: Car, cv: CarView, alpha: number, now: number, reduced: boolean, night: number, zoom: number): void {
    const pos = this.lerpPos(cv, alpha);
    const x = sh.x * TILE_PX;
    const y = cellTop(pos);
    const open = car.phase === 'doors';
    const broken = car.phase === 'broken';
    if (open !== cv.open) {
      cv.open = open;
      cv.spr.texture = this.tex.car(art, open);
      if (cv.nspr) { const nt = this.tex.carNight(art, open); if (nt) cv.nspr.texture = nt; }
    }
    cv.spr.position.set(x, y);
    // rim: a screen pixel or so of light cabin edge inside a dark outline, whatever the zoom
    const ww = sh.w * TILE_PX;
    const pIn = Math.max(2.5, 1.3 / zoom);
    const pOut = pIn + Math.max(2, 1.2 / zoom);
    const bx = x + CAR_INSET_X, by = y + CAR_TOP, bw = ww - CAR_INSET_X * 2, bh = CAR_BOTTOM - CAR_TOP;
    const rimCol = broken ? RIM_BROKEN : night > 0.5 ? 0xffe0a0 : RIM[art];
    cv.rimO.position.set(bx - pOut, by - pOut);
    cv.rimO.width = bw + pOut * 2;
    cv.rimO.height = bh + pOut * 2;
    cv.rimO.alpha = 0.85;
    cv.rimI.position.set(bx - pIn, by - pIn);
    cv.rimI.width = bw + pIn * 2;
    cv.rimI.height = bh + pIn * 2;
    cv.rimI.tint = rimCol;
    const pA = this.pA;
    if (pA > 0.005) {
      if (!cv.fill) {
        cv.fill = new Sprite(Texture.WHITE);
        this.carLayer.addChildAt(cv.fill, this.carLayer.getChildIndex(cv.spr) + 1);
      }
      cv.fill.visible = true;
      cv.fill.position.set(bx, by);
      cv.fill.width = bw;
      cv.fill.height = bh;
      cv.fill.tint = rimCol;
      cv.fill.alpha = pA * (car.riders.length > 0 ? 1 : 0.8);
    }
    const dim = 1 - 0.34 * night;
    const dimTint = (Math.round(255 * dim) << 16) | (Math.round(255 * dim) << 8) | Math.round(255 * Math.min(1, dim + 0.06));
    const base = cv.nspr ? 0xffffff : dimTint;
    cv.spr.tint = broken ? 0x8d8795 : base;
    if (cv.nspr) { cv.nspr.position.set(x, y); cv.nspr.alpha = night; cv.nspr.tint = broken ? 0x8d8795 : 0xffffff; }
    // load indicator: a small pill of pips above the car (outside the door art), shown only while someone is aboard
    const cap = (ROOM_DEFS[sh.kind].lift?.capacity ?? 10) + (sh.cabin ?? 0) * 2;
    const n = car.riders.length;
    const sc = Math.min(2.2, Math.max(1, 0.34 / Math.max(zoom, 0.05)));
    const scB = Math.min(63, Math.round(sc * 4));
    const lk = ((Math.min(n, 4095) * 128 + Math.min(cap, 127)) * 2 + (broken ? 1 : 0)) * 64 + scB;
    if (lk !== cv.loadKey) {
      cv.loadKey = lk;
      if (n > 0 || broken) {
        const f = Math.min(1, n / cap);
        const lit = n > 0 ? Math.max(1, Math.ceil(f * 5)) : 0;
        const col = f > 0.85 ? 0xd9366f : f > 0.55 ? 0xf2a93b : 0x2fb8a6;
        cv.load.context = this.loadLook(lit, col, broken, scB);
        cv.load.visible = cv.spr.visible;
      } else cv.load.visible = false;
    } else if (n === 0 && !broken) cv.load.visible = false;
    cv.load.position.set(x + (sh.w * TILE_PX) / 2, y - 2);
    if (broken) {
      if (!cv.broken) {
        cv.broken = new Sprite(this.tex.fx.badge.broken);
        cv.broken.anchor.set(0.5);
        this.carLayer.addChild(cv.broken);
      }
      cv.broken.visible = true;
      cv.broken.width = cv.broken.height = 44;
      cv.broken.position.set(x + sh.w * TILE_PX / 2, y + 80);
      if (!reduced) {
        cv.sparkAcc += 1;
        if (cv.sparkAcc % 40 === 0) this.fx.sparks(x + sh.w * TILE_PX / 2, y + 100, 5);
        cv.broken.alpha = 0.7 + 0.3 * Math.sin(now / 240);
      }
    } else if (cv.broken) cv.broken.visible = false;
  }

  /** Is the shaft's car out of service? */
  isBroken(shaftId: number, carId: number): boolean {
    const cv = this.shafts.get(shaftId)?.cars.get(carId);
    return !!cv?.broken?.visible;
  }

  get shaftCount(): number { return this.shafts.size; }

  destroy(): void {
    this.reset();
    for (const g of this.loadLooks.values()) g.destroy();
    this.loadLooks.clear();
    for (const g of this.badgeLooks.values()) g.destroy();
    this.badgeLooks.clear();
    this.layer.destroy({ children: true });
    this.carLayer.destroy({ children: true });
    this.badgeLayer.destroy({ children: true });
  }
}
