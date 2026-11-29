// World-space effects: dust, crumble, fire and smoke, pipe drips, sparks, money popups, charter fireworks/confetti.
import { Container, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import type { Incident, Room, Sim, SimEvent } from '../sim';
import { FLOOR_PX, TILE_PX, cellBottom, cellTop, hash01 } from './geom';
import type { Textures } from './textures';
import { SHOW_SECONDS, fireLayout, fireworkPlan, fireworkScale, lanternBudget, skyDimAt } from './effects';
import type { Burst } from './effects';

interface P {
  s: Sprite;
  vx: number; vy: number; ax: number; ay: number;
  life: number; age: number;
  s0: number; s1: number; a0: number; a1: number;
  vr: number; delay: number;
  ownTex: Texture | null;
  fadeIn: number;
  sway: number;
  swayPh: number;
  lantern: boolean;
}

/** Where things are, for effects that attach to rooms, lifts and commissions. */
export interface EventCtx {
  room(id: number): { x: number; floor: number; w: number; h: number } | null;
  shaft(id: number): { x: number; w: number; top: number; bottom: number } | null;
  commission(id: string): { x: number; y: number; w: number; h: number } | null;
}

interface Rocket { x: number; y: number; ty: number; t: number; dur: number; burst: Burst; trailAcc: number }
interface Show { t: number; idx: number; plan: Burst[]; cx: number; roofY: number; halfW: number; scale: number; rockets: Rocket[] }

const MAX_PARTICLES = 1900;

export class Fx {
  readonly layer = new Container();
  readonly top = new Container();
  private active: P[] = [];
  private pool: P[] = [];
  private popupPool: Text[] = [];
  private popups: { t: Text; age: number; life: number; vy: number }[] = [];
  private flames = new Map<number, { sprites: Sprite[]; acc: number; smokeAcc: number; glow: Sprite }>();
  private flamePool: Sprite[] = [];
  private glowPool: Sprite[] = [];
  private pipeAcc = new Map<number, number>();
  private lastPopupMs = -1e9;
  private popupBudget = 0;
  private show: Show | null = null;
  private showSeed = 1;
  /** 0..1: how much the sky should dim for the fireworks (read by the renderer) */
  skyDim = 0;
  private lanternCount = 0;
  private lanternLive = false;
  private lanternAcc = 0;
  private towerBox = { x0: 0, x1: 0, top: 0 };
  /** current camera zoom (set per frame): sizes effects so they stay readable when far out */
  zoom = 0.4;
  reducedMotion = false;

  constructor(private tex: Textures) {
    this.layer.sortableChildren = false;
  }

  get count(): number { return this.active.length; }

  spawnRaw(o: Partial<P> & { tex: Texture; x: number; y: number }, tint = 0xffffff, blend: 'normal' | 'add' = 'normal'): P | null {
    if (this.active.length >= MAX_PARTICLES) return null;
    let p = this.pool.pop();
    if (!p) {
      const s = new Sprite(o.tex);
      s.anchor.set(0.5);
      p = { s, vx: 0, vy: 0, ax: 0, ay: 0, life: 1, age: 0, s0: 1, s1: 1, a0: 1, a1: 0, vr: 0, delay: 0, ownTex: null, fadeIn: 0, sway: 0, swayPh: 0, lantern: false };
    }
    p.s.texture = o.tex;
    p.s.position.set(o.x, o.y);
    p.s.tint = tint;
    p.s.blendMode = blend;
    p.s.rotation = 0;
    p.s.visible = true;
    p.vx = o.vx ?? 0; p.vy = o.vy ?? 0; p.ax = o.ax ?? 0; p.ay = o.ay ?? 0;
    p.life = o.life ?? 1; p.age = 0;
    p.s0 = o.s0 ?? 1; p.s1 = o.s1 ?? p.s0;
    p.a0 = o.a0 ?? 1; p.a1 = o.a1 ?? 0;
    p.vr = o.vr ?? 0; p.delay = o.delay ?? 0;
    p.ownTex = o.ownTex ?? null;
    p.fadeIn = o.fadeIn ?? 0;
    p.sway = o.sway ?? 0;
    p.swayPh = o.swayPh ?? 0;
    p.lantern = o.lantern ?? false;
    if (p.lantern) this.lanternCount++;
    p.s.scale.set(p.s0);
    p.s.alpha = p.delay > 0 ? 0 : p.a0;
    if (!p.s.parent) this.layer.addChild(p.s);
    this.active.push(p);
    return p;
  }

  private kill(i: number): void {
    const p = this.active[i]!;
    p.s.visible = false;
    if (p.lantern) { this.lanternCount--; p.lantern = false; }
    if (p.ownTex) { p.ownTex.destroy(false); p.ownTex = null; }
    this.active[i] = this.active[this.active.length - 1]!;
    this.active.pop();
    this.pool.push(p);
  }

  update(dtMs: number): void {
    const dt = Math.min(0.1, dtMs / 1000);
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i]!;
      if (p.delay > 0) { p.delay -= dt; if (p.delay > 0) continue; p.s.alpha = p.a0; }
      p.age += dt;
      if (p.age >= p.life) { this.kill(i); continue; }
      const t = p.age / p.life;
      p.vx += p.ax * dt; p.vy += p.ay * dt;
      p.s.x += p.vx * dt; p.s.y += p.vy * dt;
      if (p.sway !== 0) p.s.x += Math.cos(p.age * 0.8 + p.swayPh) * p.sway * dt;
      p.s.rotation += p.vr * dt;
      p.s.scale.set(p.s0 + (p.s1 - p.s0) * t);
      let a = p.a0 + (p.a1 - p.a0) * t;
      if (p.fadeIn > 0 && p.age < p.fadeIn) a *= p.age / p.fadeIn;
      p.s.alpha = a;
    }
    // popups
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const q = this.popups[i]!;
      q.age += dt;
      if (q.age >= q.life) {
        q.t.visible = false;
        this.popupPool.push(q.t);
        this.popups.splice(i, 1);
        continue;
      }
      q.t.y += q.vy * dt;
      q.t.alpha = q.age < 0.15 ? q.age / 0.15 : Math.min(1, (q.life - q.age) / 0.5);
    }
    this.popupBudget = Math.min(4, this.popupBudget + dt * 2.4);
    this.updateShow(dt);
    this.updateLanterns(dt);
  }

  // ───────── one-shots ─────────

  dust(x: number, y: number, w: number, n = 14): void {
    if (this.reducedMotion) return;
    for (let i = 0; i < n; i++) {
      const px = x + Math.random() * w;
      this.spawnRaw({
        tex: this.tex.fx.puff, x: px, y: y - 6 - Math.random() * 10,
        vx: (px - (x + w / 2)) * 0.5 + (Math.random() - 0.5) * 30, vy: -20 - Math.random() * 40,
        ay: 10, life: 0.9 + Math.random() * 0.6, s0: 0.5 + Math.random() * 0.4, s1: 1.5 + Math.random(), a0: 0.55, a1: 0,
      }, 0xd9d0c0);
    }
  }

  /** Break a room texture into falling strips. */
  crumble(tex: Texture, x: number, bottomY: number, w: number, h: number): void {
    if (this.reducedMotion) { this.dust(x, bottomY, w, 6); return; }
    const strips = Math.min(16, Math.max(4, Math.round(w / 48)));
    const sw = tex.width / strips;
    for (let i = 0; i < strips; i++) {
      const frame = new Rectangle(tex.frame.x + i * sw, tex.frame.y, sw, tex.frame.height);
      const sub = new Texture({ source: tex.source, frame });
      const p = this.spawnRaw({
        tex: sub, ownTex: sub, x: x + (i + 0.5) * (w / strips), y: bottomY - h / 2,
        vx: (Math.random() - 0.5) * 60, vy: -30 - Math.random() * 40, ay: 900 + Math.random() * 300,
        life: 1.1 + Math.random() * 0.4, s0: 1, s1: 0.92, a0: 1, a1: 0, vr: (Math.random() - 0.5) * 1.6,
        delay: Math.random() * 0.25,
      });
      if (p) p.s.anchor.set(0.5);
    }
    this.dust(x, bottomY, w, 24);
  }

  popup(text: string, x: number, y: number, color: number): void {
    if (this.popupBudget < 1 || this.popups.length > 14) return;
    this.popupBudget -= 1;
    let t = this.popupPool.pop();
    if (!t) {
      t = new Text({ text, style: { fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: 34, fontWeight: '800', fill: 0xffffff, stroke: { color: 0x1b1722, width: 7 } } });
      t.anchor.set(0.5);
      this.top.addChild(t);
    }
    t.text = text;
    t.style.fill = color;
    t.visible = true;
    t.alpha = 0;
    t.position.set(x, y);
    this.popups.push({ t, age: 0, life: 1.7, vy: -46 });
  }

  coins(x: number, y: number, n = 5): void {
    if (this.reducedMotion) return;
    for (let i = 0; i < n; i++) {
      this.spawnRaw({ tex: this.tex.fx.coin, x: x + (Math.random() - 0.5) * 40, y, vx: (Math.random() - 0.5) * 120, vy: -200 - Math.random() * 120, ay: 500, life: 0.9, s0: 0.6, s1: 0.5, a0: 1, a1: 0 });
    }
  }

  confettiPiece(x: number, y: number): void {
    const cols = [0xf2c94c, 0xd9366f, 0x2fb8a6, 0x3b8fd9, 0xffffff, 0xf2a93b, 0x8e6bbf];
    this.spawnRaw({
      tex: this.tex.fx.confetti, x, y, vx: (Math.random() - 0.5) * 140, vy: 60 + Math.random() * 120, ay: 30,
      life: 5 + Math.random() * 2.5, s0: 0.5 + Math.random() * 0.5, s1: 0.5, a0: 1, a1: 0.2, vr: (Math.random() - 0.5) * 9,
    }, cols[Math.floor(Math.random() * cols.length)]!);
  }

  /** One burst of a given kind at (x,y). `sc` scales the radius (tower width, zoom). */
  burst(x: number, y: number, kind: Burst['kind'], hue: number, sc: number, finale = false): void {
    const pal = [0xffd45a, 0xff6b9a, 0x6bd5ff, 0xa4ff8a, 0xffffff, 0xff9a4a, 0xc79bff];
    const col = pal[Math.floor(hue * pal.length) % pal.length]!;
    const col2 = pal[(Math.floor(hue * pal.length) + 3) % pal.length]!;
    const sz = 1.5 * sc;
    const flash = this.spawnRaw({ tex: this.tex.fx.glow, x, y, life: 0.7, s0: 1.2 * sc, s1: 7 * sc, a0: 0.9, a1: 0 }, col, 'add');
    void flash;
    const n = this.reducedMotion ? 24 : finale ? 56 : 46;
    switch (kind) {
      case 'peony':
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + Math.random() * 0.12;
          const sp = (230 + Math.random() * 120) * sc;
          this.spawnRaw({ tex: this.tex.fx.spark, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, ay: 150 * sc, life: 2.2 + Math.random() * 0.6, s0: sz, s1: 0.3, a0: 1, a1: 0 }, i % 5 === 0 ? col2 : col, 'add');
        }
        break;
      case 'ring':
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          this.spawnRaw({ tex: this.tex.fx.spark, x, y, vx: Math.cos(a) * 330 * sc, vy: Math.sin(a) * 330 * sc * 0.92, ay: 90 * sc, life: 2.1, s0: sz, s1: 0.35, a0: 1, a1: 0 }, col, 'add');
        }
        for (let i = 0; i < n / 2; i++) {
          const a = (i / (n / 2)) * Math.PI * 2 + 0.1;
          this.spawnRaw({ tex: this.tex.fx.spark, x, y, vx: Math.cos(a) * 160 * sc, vy: Math.sin(a) * 160 * sc, ay: 70 * sc, life: 1.7, s0: sz * 0.8, s1: 0.3, a0: 1, a1: 0 }, col2, 'add');
        }
        break;
      case 'willow':
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + Math.random() * 0.2;
          const sp = (150 + Math.random() * 170) * sc;
          this.spawnRaw({ tex: this.tex.fx.spark, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, ay: 210 * sc, life: 3.4 + Math.random() * 0.8, s0: sz * 1.1, s1: 0.4, a0: 1, a1: 0 }, 0xffd27a, 'add');
        }
        break;
      case 'crackle':
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + Math.random() * 0.2;
          const sp = (210 + Math.random() * 110) * sc;
          this.spawnRaw({ tex: this.tex.fx.spark, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, ay: 130 * sc, life: 1.6, s0: sz, s1: 0.4, a0: 1, a1: 0.1 }, 0xffffff, 'add');
          if (i % 2 === 0 && !this.reducedMotion) {
            const delay = 0.9 + Math.random() * 0.5;
            // the secondary pop: a tiny sparkle at about where the parent has reached
            this.spawnRaw({ tex: this.tex.fx.spark, x: x + Math.cos(a) * sp * delay, y: y + Math.sin(a) * sp * delay + 65 * sc * delay * delay, life: 0.35, s0: sz * 1.4, s1: 0.2, a0: 1, a1: 0, delay }, col, 'add');
          }
        }
        break;
      case 'palm':
        for (let arm = 0; arm < 8; arm++) {
          const a = (arm / 8) * Math.PI * 2 + 0.2;
          for (let k = 0; k < 6; k++) {
            const sp = (150 + k * 50) * sc;
            this.spawnRaw({ tex: this.tex.fx.spark, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40 * sc, ay: 260 * sc, life: 1.8 + k * 0.1, s0: sz * (1.2 - k * 0.1), s1: 0.3, a0: 1, a1: 0 }, k % 2 ? col : col2, 'add');
          }
        }
        break;
    }
  }

  firework(x: number, y: number): void {
    this.burst(x, y, 'peony', Math.random(), 1.1);
  }

  /**
   * The charter ceremony: a staged show over the roofline. Rockets climb from the roof, burst at staggered heights across
   * the tower's width, build to a finale, and the sky dims briefly. `widthPx` is the tower width.
   */
  startCelebration(cx: number, roofY: number, widthPx = 20 * TILE_PX): void {
    const scale = fireworkScale(widthPx / TILE_PX, this.zoom);
    if (this.reducedMotion) {
      this.burst(cx, roofY - 360 * scale, 'ring', 0.1, scale);
      return;
    }
    this.showSeed = (this.showSeed * 48271 + 11) % 2147483647;
    this.show = { t: 0, idx: 0, plan: fireworkPlan(this.showSeed, 28), cx, roofY, halfW: Math.max(6 * TILE_PX, widthPx / 2) + 4 * TILE_PX, scale, rockets: [] };
  }

  private updateShow(dt: number): void {
    const sh = this.show;
    if (!sh) { this.skyDim = Math.max(0, this.skyDim - dt * 0.6); return; }
    sh.t += dt;
    this.skyDim = skyDimAt(sh.t);
    // launch rockets so they burst on schedule (rise takes ~0.9 s)
    while (sh.idx < sh.plan.length && sh.plan[sh.idx]!.t - 0.9 <= sh.t) {
      const b = sh.plan[sh.idx++]!;
      const tx = sh.cx + b.dx * sh.halfW;
      const ty = sh.roofY - Math.min(1300, (220 + b.h * 700) * Math.min(1.4, sh.scale));
      sh.rockets.push({ x: tx + (Math.random() - 0.5) * 40, y: sh.roofY - 20, ty, t: 0, dur: 0.9, burst: b, trailAcc: 0 });
    }
    for (let i = sh.rockets.length - 1; i >= 0; i--) {
      const r = sh.rockets[i]!;
      r.t += dt;
      const u = Math.min(1, r.t / r.dur);
      const e = 1 - (1 - u) * (1 - u);
      const y = sh.roofY - 20 + (r.ty - (sh.roofY - 20)) * e;
      r.trailAcc += dt;
      while (r.trailAcc > 0.02) {
        r.trailAcc -= 0.02;
        this.spawnRaw({ tex: this.tex.fx.spark, x: r.x + (Math.random() - 0.5) * 6, y, vx: (Math.random() - 0.5) * 24, vy: 30, life: 0.55, s0: 1.1 * sh.scale, s1: 0.2, a0: 0.9, a1: 0 }, 0xffe0a0, 'add');
      }
      if (u >= 1) {
        this.burst(r.x, r.ty, r.burst.kind, r.burst.hue, Math.min(1.8, sh.scale), r.burst.finale);
        if (r.burst.finale) for (let k = 0; k < 4; k++) this.confettiPiece(r.x + (Math.random() - 0.5) * 400, r.ty + 80);
        sh.rockets.splice(i, 1);
      }
    }
    // a little confetti shower from the finale on
    if (sh.t > SHOW_SECONDS - 3.8 && sh.t < SHOW_SECONDS) for (let k = 0; k < 3; k++) this.confettiPiece(sh.cx + (Math.random() - 0.5) * 2 * sh.halfW, sh.roofY - 700 * Math.min(1.4, sh.scale) - Math.random() * 300);
    if (sh.t > SHOW_SECONDS + 3 && !sh.rockets.length) this.show = null;
  }

  /** True while a ceremony show is running (tests / UI). */
  get showing(): boolean { return this.show !== null; }

  sparks(x: number, y: number, n = 6): void {
    for (let i = 0; i < n; i++) {
      this.spawnRaw({ tex: this.tex.fx.spark, x, y, vx: (Math.random() - 0.5) * 260, vy: -80 - Math.random() * 160, ay: 600, life: 0.5, s0: 0.9, s1: 0.2, a0: 1, a1: 0 }, 0xffd45a, 'add');
    }
  }

  // ───────── incident visuals ─────────

  private newFlame(): Sprite {
    const s = this.flamePool.pop() ?? new Sprite(this.tex.fx.flame[0]);
    s.anchor.set(0.5, 1);
    s.visible = true;
    s.tint = 0xffffff;
    s.blendMode = 'normal';
    if (!s.parent) this.layer.addChild(s);
    return s;
  }

  /** Per frame: animate fires, drips for the visible incidents. */
  syncIncidents(sim: Sim, nowMs: number, dtMs: number, vis: { x0: number; x1: number; y0: number; y1: number }): void {
    const dt = Math.min(0.1, dtMs / 1000);
    const seen = new Set<number>();
    for (const inc of sim.state.incidents) {
      if (inc.kind === 'fire') {
        seen.add(inc.id);
        this.updateFire(inc, nowMs, dt, vis);
      } else if (inc.kind === 'pipe' && inc.roomId >= 0) {
        const r = sim.query.room(inc.roomId);
        if (r) this.updatePipe(inc, r, dt, vis);
      }
    }
    for (const [id, f] of this.flames) {
      if (!seen.has(id)) {
        for (const s of f.sprites) { s.visible = false; this.flamePool.push(s); }
        f.glow.visible = false;
        this.glowPool.push(f.glow);
        this.flames.delete(id);
      }
    }
  }

  /**
   * A kitchen fire scaled to the room it burns in: low layered tongues (dark back, orange body, pale core, flickering
   * out of step), embers, smoke that drifts up through the floors above, and a warm light on the neighbouring rooms.
   */
  private updateFire(inc: Incident, nowMs: number, dt: number, vis: { x0: number; x1: number; y0: number; y1: number }): void {
    let f = this.flames.get(inc.id);
    if (!f) {
      const glow = this.glowPool.pop() ?? new Sprite(this.tex.fx.glow);
      glow.anchor.set(0.5);
      glow.blendMode = 'add';
      glow.tint = 0xff8a3a;
      if (!glow.parent) this.layer.addChild(glow);
      f = { sprites: [], acc: 0, smokeAcc: 0, glow };
      this.flames.set(inc.id, f);
    }
    const x0 = inc.x0 * TILE_PX;
    const x1 = Math.max(inc.x1, inc.x0 + 1) * TILE_PX;
    const yb = cellBottom(inc.floor) - 20;
    const onScreen = x1 > vis.x0 - 200 && x0 < vis.x1 + 200 && yb + 80 > vis.y0 && yb - 3 * FLOOR_PX < vis.y1;
    const lay = fireLayout(x1 - x0, Math.min(1, (x1 - x0) / (6 * TILE_PX)));
    const n = lay.tongues * 3; // back, body, core per tongue
    while (f.sprites.length < n) f.sprites.push(this.newFlame());
    while (f.sprites.length > n) { const s = f.sprites.pop()!; s.visible = false; this.flamePool.push(s); }
    f.glow.visible = onScreen;
    if (!onScreen) { for (const s of f.sprites) s.visible = false; return; }
    const still = this.reducedMotion;
    const flick = still ? 0 : 1;
    const cx = (x0 + x1) / 2;
    f.glow.position.set(cx, yb - FLOOR_PX * 0.35);
    f.glow.width = (x1 - x0) + 7 * TILE_PX;
    f.glow.height = FLOOR_PX * 1.9;
    f.glow.alpha = 0.62 + flick * (0.14 * Math.sin(nowMs / 90) + 0.08 * Math.sin(nowMs / 37));
    for (let i = 0; i < lay.tongues; i++) {
      const ph = hash01(inc.id, i, 3) * 10;
      const frame = Math.floor(still ? i : nowMs / 105 + ph * 4) % 4;
      const tx = x0 + ((i + 0.5) / lay.tongues) * (x1 - x0);
      // taller toward the middle of the span, shorter at the ends, each flickering with its own phase
      // a few hot spots of different height rather than a uniform row
      const spot = 0.5 + 0.5 * Math.sin(i * 1.9 + inc.id) * Math.cos(i * 0.7 + 1.3);
      const mid = 1 - Math.abs((i + 0.5) / lay.tongues - 0.5) * 0.9;
      const hh = lay.maxH * (0.28 + 0.36 * mid * spot + 0.3 * hash01(inc.id, i, 4) + flick * 0.1 * Math.sin(nowMs / 130 + ph));
      const k = hh / 96;
      const wob = flick * Math.sin(nowMs / 210 + ph) * 5;
      const back = f.sprites[i * 3]!, body = f.sprites[i * 3 + 1]!, core = f.sprites[i * 3 + 2]!;
      const tex = this.tex.fx.flame;
      back.texture = tex[(frame + 2) % 4]!;
      body.texture = tex[frame]!;
      core.texture = tex[(frame + 1) % 4]!;
      back.visible = body.visible = core.visible = true;
      back.tint = 0x9a2a18; back.alpha = 0.7;
      back.position.set(tx + wob * 0.6, yb);
      back.scale.set(k * 1.3 * (lay.tongueW / 50), k * 1.12);
      body.position.set(tx + wob, yb);
      body.scale.set(k * (lay.tongueW / 50), k);
      core.blendMode = 'add';
      core.tint = 0xffc870; core.alpha = 0.85;
      core.position.set(tx + wob * 1.2, yb);
      core.scale.set(k * 0.62 * (lay.tongueW / 50), k * 0.7);
    }
    if (!still) {
      f.acc += dt;
      f.smokeAcc += dt;
      const span = x1 - x0;
      while (f.acc > 0.11) {
        f.acc -= 0.11;
        const x = x0 + Math.random() * span;
        // embers: small, fast, drifting up and sideways, additive
        this.spawnRaw({ tex: this.tex.fx.ember, x, y: yb - lay.maxH * 0.4, vx: (Math.random() - 0.3) * 40, vy: -70 - Math.random() * 110, ay: -10, life: 0.9 + Math.random() * 1.1, s0: 0.5 + Math.random() * 0.5, s1: 0.1, a0: 1, a1: 0, sway: 18, swayPh: Math.random() * 6 }, 0xffffff, 'add');
      }
      while (f.smokeAcc > 0.22) {
        f.smokeAcc -= 0.22;
        const x = x0 + Math.random() * span;
        // smoke rises through the floors above, slowing, widening, going pale
        this.spawnRaw({ tex: this.tex.fx.puff, x, y: yb - lay.maxH * 0.9, vx: 8 + Math.random() * 16, vy: -75 - Math.random() * 40, ay: 12, life: 4.2 + Math.random() * 1.2, s0: 0.9, s1: 3.2, a0: 0.42, a1: 0, vr: 0.12, fadeIn: 0.4, sway: 14, swayPh: Math.random() * 6 }, 0x4a4442);
      }
    }
  }

  private updatePipe(inc: Incident, r: Room, dt: number, vis: { x0: number; x1: number; y0: number; y1: number }): void {
    const x0 = r.x * TILE_PX;
    const top = cellTop(r.floor + r.h - 1);
    if (x0 > vis.x1 || x0 + r.w * TILE_PX < vis.x0 || top > vis.y1 || top + FLOOR_PX < vis.y0 || this.reducedMotion) return;
    let a = (this.pipeAcc.get(inc.id) ?? 0) + dt;
    while (a > 0.06) {
      a -= 0.06;
      const px = x0 + (0.3 + Math.random() * 0.4) * r.w * TILE_PX;
      this.spawnRaw({ tex: this.tex.fx.drop, x: px, y: top + 20, vx: (Math.random() - 0.5) * 20, vy: 20, ay: 900, life: 0.55, s0: 0.8, s1: 0.8, a0: 0.9, a1: 0.3 }, 0xaedcff);
    }
    this.pipeAcc.set(inc.id, a);
  }

  /** Map sim events to effects. Construction money is paired with the room it built (events arrive in pairs). */
  handleEvents(events: readonly SimEvent[], anchor: { lobbyX: number; lobbyY: number }, ctx?: EventCtx): void {
    const moneyQ: number[] = [];
    const posQ: { x: number; y: number }[] = [];
    for (const e of events) {
      switch (e.type) {
        case 'money':
          if (e.category === 'construction' || e.category === 'refund') moneyQ.push(e.amount);
          else if (e.category !== 'cheat' && e.category !== 'upkeep') {
            if (e.amount > 0) this.popup(`+$${Math.round(e.amount).toLocaleString('en-US')}`, anchor.lobbyX + (Math.random() - 0.5) * 6 * TILE_PX, anchor.lobbyY - 140, 0x8fe39a);
            else if (e.amount < 0 && e.category === 'damage') this.popup(`-$${Math.round(-e.amount).toLocaleString('en-US')}`, anchor.lobbyX, anchor.lobbyY - 140, 0xff7a8f);
          }
          break;
        case 'roomBuilt':
        case 'roomDemolished':
          posQ.push({ x: e.x * TILE_PX + 80, y: cellTop(e.floor) + 40 });
          break;
        case 'roomRefitted': {
          const r = ctx?.room(e.roomId);
          if (r) this.sparkle(r.x * TILE_PX, cellTop(r.floor + r.h - 1), r.w * TILE_PX, r.h * FLOOR_PX, 0xffd27a, 8 + e.tier * 4);
          break;
        }
        case 'shaftUpgraded': {
          const sh = ctx?.shaft(e.shaftId);
          if (sh) this.sparkle(sh.x * TILE_PX, cellTop(sh.top), sh.w * TILE_PX, Math.min(6 * FLOOR_PX, (sh.top - sh.bottom + 1) * FLOOR_PX), 0xe8c26a, 16);
          break;
        }
        case 'commissioned': {
          const c = ctx?.commission(e.project);
          if (c) this.sparkle(c.x, c.y, c.w, c.h, 0xfff0b8, 34);
          break;
        }
        case 'lantern':
          if (e.phase === 'started') this.lanternBurst(24);
          else if (e.phase === 'sample') this.lanternBurst(4);
          else if (e.phase === 'ended') this.lanternBurst(10);
          break;
        default:
          break;
      }
    }
    const n = Math.min(moneyQ.length, posQ.length);
    for (let i = 0; i < n; i++) {
      const amt = moneyQ[i]!;
      this.popup(`${amt > 0 ? '+' : '-'}$${Math.abs(Math.round(amt)).toLocaleString('en-US')}`, posQ[i]!.x, posQ[i]!.y, amt > 0 ? 0x8fe39a : 0xffd27a);
    }
  }

  /** Twinkling stars drifting up around a rect: refits, upgrades, commissions. */
  sparkle(x: number, y: number, w: number, h: number, color: number, n = 16): void {
    this.spawnRaw({ tex: this.tex.fx.glow, x: x + w / 2, y: y + h / 2, life: 0.9, s0: 0.3, s1: Math.min(10, (w + h) / 70), a0: 0.55, a1: 0 }, color, 'add');
    if (this.reducedMotion) return;
    for (let i = 0; i < n; i++) {
      this.spawnRaw({
        tex: this.tex.fx.star, x: x + Math.random() * w, y: y + Math.random() * h,
        vx: (Math.random() - 0.5) * 30, vy: -35 - Math.random() * 60, ay: -10, life: 0.9 + Math.random() * 0.9,
        s0: 0.2, s1: 1.1 + Math.random() * 0.8, a0: 1, a1: 0, vr: (Math.random() - 0.5) * 4, delay: Math.random() * 0.35, fadeIn: 0.1,
      }, i % 3 === 0 ? 0xffffff : color, 'add');
    }
  }

  /** A wisp of steam rising from a counter (cafe, diner). */
  steam(x: number, y: number): void {
    this.spawnRaw({ tex: this.tex.fx.puff, x, y, vx: (Math.random() - 0.4) * 8, vy: -26 - Math.random() * 16, life: 1.7, s0: 0.28, s1: 0.8, a0: 0.0, a1: 0, fadeIn: 0.4, sway: 8, swayPh: Math.random() * 6 }, 0xf4f1ea);
  }

  setTowerBox(x0: number, x1: number, top: number): void {
    this.towerBox.x0 = x0; this.towerBox.x1 = x1; this.towerBox.top = top;
  }

  setLanternNight(live: boolean): void { this.lanternLive = live; }

  private spawnLantern(startLow = true): void {
    const b = this.towerBox;
    if (b.x1 <= b.x0) return;
    const zs = Math.min(2.2, Math.max(1, 0.4 / Math.max(this.zoom, 0.05)));
    const x = b.x0 - 7 * TILE_PX + Math.random() * (b.x1 - b.x0 + 14 * TILE_PX);
    const span = Math.max(FLOOR_PX * 4, -b.top);
    const y = -14 - (startLow ? Math.pow(Math.random(), 1.6) : Math.random()) * span;
    const cols = [0xffffff, 0xffd9b0, 0xffb8a0, 0xfff0a0, 0xffc0d8];
    this.spawnRaw({
      tex: this.tex.fx.lantern, x, y, vx: 0, vy: -20 - Math.random() * 16, life: 24 + Math.random() * 12,
      s0: (0.9 + Math.random() * 0.7) * zs, s1: (0.8 + Math.random() * 0.6) * zs, a0: 0.95, a1: 0, fadeIn: 2.2,
      sway: 16 + Math.random() * 14, swayPh: Math.random() * 6, lantern: true,
    }, cols[Math.floor(Math.random() * cols.length)]!, 'add');
  }

  lanternBurst(n: number): void {
    const cap = lanternBudget((this.towerBox.x1 - this.towerBox.x0) / TILE_PX, this.reducedMotion);
    for (let i = 0; i < n && this.lanternCount < cap; i++) this.spawnLantern(false);
  }

  private updateLanterns(dt: number): void {
    if (!this.lanternLive) return;
    const cap = lanternBudget((this.towerBox.x1 - this.towerBox.x0) / TILE_PX, this.reducedMotion);
    this.lanternAcc += dt;
    const every = this.reducedMotion ? 3 : 0.35;
    while (this.lanternAcc > every) {
      this.lanternAcc -= every;
      if (this.lanternCount < cap) this.spawnLantern(true);
    }
  }

  clear(): void {
    for (let i = this.active.length - 1; i >= 0; i--) this.kill(i);
    for (const q of this.popups) { q.t.visible = false; this.popupPool.push(q.t); }
    this.popups.length = 0;
    for (const f of this.flames.values()) { for (const s of f.sprites) { s.visible = false; this.flamePool.push(s); } f.glow.visible = false; this.glowPool.push(f.glow); }
    this.flames.clear();
    this.pipeAcc.clear();
    this.show = null;
    this.skyDim = 0;
    this.lanternCount = 0;
    this.lanternLive = false;
  }

  destroy(): void {
    this.clear();
    this.layer.destroy({ children: true });
    this.top.destroy({ children: true });
  }
}
