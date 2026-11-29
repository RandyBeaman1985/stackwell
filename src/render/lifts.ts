// Lift shafts and cars: tiled shaft pieces, interpolated car positions, doors, load pips and breakdown look.
import { Container, Graphics, Sprite, Text } from 'pixi.js';
import type { Car, Shaft, ShaftKind, Sim } from '../sim';
import { ROOM_DEFS } from '../sim';
import type { Fx } from './fx';
import { FLOOR_PX, TILE_PX, cellTop } from './geom';
import type { Rect } from './geom';
import type { Textures } from './textures';

type LiftArt = 'local' | 'express' | 'service';
const artOf = (k: ShaftKind): LiftArt => (k === 'lift_express' ? 'express' : k === 'lift_service' ? 'service' : 'local');

interface CarView {
  id: number;
  spr: Sprite;
  nspr: Sprite | null;
  load: Graphics;
  loadKey: string;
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
  key: string;
  cars: Map<number, CarView>;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A queue this long gets a "×N" badge: the line itself runs off behind its neighbours. */
export const QUEUE_BADGE_MIN = 6;

interface QueueBadge { box: Container; bg: Graphics; t: Text; n: number; tone: number }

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

  constructor(private tex: Textures, private fx: Fx) {}

  reset(): void {
    for (const sv of this.shafts.values()) this.destroyShaft(sv);
    this.shafts.clear();
    this.lastTick = -1;
    for (const b of this.badges) b.box.visible = false;
    this.queueBadges = 0;
  }

  private destroyShaft(sv: ShaftView): void {
    for (const cv of sv.cars.values()) { cv.spr.destroy(); cv.nspr?.destroy(); cv.load.destroy(); cv.broken?.destroy(); }
    sv.box.destroy({ children: true });
  }

  /** Interpolated car floor position (fractional). */
  carPos(shaftId: number, carId: number, alpha: number): number | null {
    const cv = this.shafts.get(shaftId)?.cars.get(carId);
    if (!cv) return null;
    return this.lerpPos(cv, alpha);
  }

  private lerpPos(cv: CarView, alpha: number): number {
    if (Math.abs(cv.cur - cv.prev) > 6) return cv.cur;
    const a = this.ticksDelta > 1 ? 1 : alpha;
    return cv.prev + (cv.cur - cv.prev) * a;
  }

  update(sim: Sim, alpha: number, now: number, vis: Rect, reduced: boolean, zoom = 0.5, night = 0): void {
    this.frameNo++;
    const s = sim.state;
    const tickChanged = s.tick !== this.lastTick;
    if (tickChanged) this.ticksDelta = this.lastTick < 0 ? 1 : s.tick - this.lastTick;
    for (const sh of s.shafts) {
      let sv = this.shafts.get(sh.id);
      const art = artOf(sh.kind);
      const key = `${sh.kind}:${sh.x}:${sh.w}:${sh.bottom}:${sh.top}`;
      if (!sv) {
        const box = new Container();
        sv = { id: sh.id, shaft: sh, box, pieces: [], npieces: [], key: '', cars: new Map(), x: sh.x * TILE_PX, y: 0, w: sh.w * TILE_PX, h: 0 };
        this.layer.addChild(box);
        this.shafts.set(sh.id, sv);
      }
      sv.shaft = sh;
      if (sv.key !== key) {
        sv.key = key;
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
      sv.box.visible = inView;
      if (inView) {
        // night art cross-fades over the day art; without night art the day sprite is simply dimmed
        const dim = 1 - 0.34 * night;
        const dimTint = (Math.round(255 * dim) << 16) | (Math.round(255 * dim) << 8) | Math.round(255 * Math.min(1, dim + 0.06));
        for (let i = 0; i < sv.pieces.length; i++) {
          const np = sv.npieces[i];
          if (np) { np.alpha = night; sv.pieces[i]!.tint = 0xffffff; } else sv.pieces[i]!.tint = dimTint;
        }
      }
      const seenCars = new Set<number>();
      for (const car of sh.cars) {
        seenCars.add(car.id);
        let cv = sv.cars.get(car.id);
        if (!cv) {
          const spr = new Sprite(this.tex.car(art, false));
          spr.roundPixels = true;
          const nt = this.tex.carNight(art, false);
          const nspr = nt ? new Sprite(nt) : null;
          if (nspr) nspr.roundPixels = true;
          const load = new Graphics();
          cv = { id: car.id, spr, nspr, load, loadKey: '', prev: car.pos, cur: car.pos, open: false, broken: null, seen: this.frameNo, sparkAcc: 0 };
          this.carLayer.addChild(spr);
          if (nspr) this.carLayer.addChild(nspr);
          this.carLayer.addChild(load);
          sv.cars.set(car.id, cv);
        }
        cv.seen = this.frameNo;
        if (tickChanged) { cv.prev = this.ticksDelta > 1 ? car.pos : cv.cur; cv.cur = car.pos; }
        spr_update: {
          const vis2 = inView && cv.cur >= sh.bottom - 1;
          cv.spr.visible = vis2;
          if (cv.nspr) cv.nspr.visible = vis2 && night > 0.01;
          cv.load.visible = vis2;
          if (cv.broken) cv.broken.visible = vis2;
          if (!vis2) break spr_update;
          this.drawCar(sh, art, car, cv, alpha, now, reduced, night, zoom);
        }
      }
      for (const [id, cv] of sv.cars) {
        if (cv.seen !== this.frameNo) { cv.spr.destroy(); cv.nspr?.destroy(); cv.load.destroy(); cv.broken?.destroy(); sv.cars.delete(id); }
      }
    }
    for (const [id, sv] of this.shafts) {
      if (!s.shafts.some((x) => x.id === id)) { this.destroyShaft(sv); this.shafts.delete(id); }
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
          const w = b.t.width + 22;
          b.bg.clear();
          b.bg.roundRect(-w, 0, w, 40, 20).fill({ color: 0x10131c, alpha: 0.88 }).stroke({ width: 4, color: tone });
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
      const t = new Text({ text: '', style: { fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: 26, fontWeight: '800', fill: 0xffffff } });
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
    const dim = 1 - 0.34 * night;
    const dimTint = (Math.round(255 * dim) << 16) | (Math.round(255 * dim) << 8) | Math.round(255 * Math.min(1, dim + 0.06));
    const base = cv.nspr ? 0xffffff : dimTint;
    cv.spr.tint = broken ? 0x8d8795 : base;
    if (cv.nspr) { cv.nspr.position.set(x, y); cv.nspr.alpha = night; cv.nspr.tint = broken ? 0x8d8795 : 0xffffff; }
    // load indicator: a small pill of pips above the car (outside the door art), shown only while someone is aboard
    const cap = (ROOM_DEFS[sh.kind].lift?.capacity ?? 10) + (sh.cabin ?? 0) * 2;
    const n = car.riders.length;
    const sc = Math.min(2.2, Math.max(1, 0.34 / Math.max(zoom, 0.05)));
    const scB = Math.round(sc * 4);
    const lk = `${n}/${cap}/${broken ? 1 : 0}/${scB}`;
    if (lk !== cv.loadKey) {
      cv.loadKey = lk;
      const g = cv.load;
      g.clear();
      if (n > 0 || broken) {
        const pips = 5;
        const f = Math.min(1, n / cap);
        const lit = n > 0 ? Math.max(1, Math.ceil(f * pips)) : 0;
        const col = f > 0.85 ? 0xd9366f : f > 0.55 ? 0xf2a93b : 0x2fb8a6;
        const pw = 9 * sc, gap = 3 * sc, hh = 10 * sc;
        const total = pips * pw + (pips - 1) * gap + 8 * sc;
        g.roundRect(-total / 2, -hh - 4 * sc, total, hh + 8 * sc * 0.5, 4 * sc).fill({ color: 0x1b1722, alpha: 0.82 });
        for (let i = 0; i < pips; i++) {
          g.roundRect(-total / 2 + 4 * sc + i * (pw + gap), -hh - 2 * sc, pw, hh * 0.8, 2 * sc).fill(i < lit ? { color: col } : { color: 0x5b5566, alpha: 0.7 });
        }
      }
    }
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
    this.layer.destroy({ children: true });
    this.carLayer.destroy({ children: true });
    this.badgeLayer.destroy({ children: true });
  }
}
