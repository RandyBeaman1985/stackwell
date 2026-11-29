// Commissioned civic projects, drawn procedurally in the room-sprite style (warm, soft, dark-brown outlines):
// lobbyMural (framed painting in the ground concourse), atriumFountain (concourse basin with animated jets),
// lightSculpture (plaza piece beside the tower that glows at night) and skyTelescope (on the roof).
import { Container, Graphics, Sprite } from 'pixi.js';
import type { CommissionId, Sim } from '../sim';
import { FLOOR_PX, TILE_PX, cellTop } from './geom';
import type { Rect, StreetGeom } from './geom';
import type { Textures } from './textures';

export interface CivicSpot { x: number; y: number; w: number; h: number }

const OUT = 0x3d3431;
const BRASS = 0xb98a3a;
const BRASS_HI = 0xf0d48a;

export class CivicView {
  readonly layer = new Container();
  private stat = new Graphics();
  private dyn = new Graphics();
  private glowA: Sprite;
  private glowB: Sprite;
  private sig = '';
  private spots = new Map<string, CivicSpot>();
  /** commissions drawn (stats) */
  count = 0;

  constructor(tex: Textures, private geom: StreetGeom) {
    this.glowA = new Sprite(tex.fx.glow);
    this.glowB = new Sprite(tex.fx.glow);
    for (const g of [this.glowA, this.glowB]) { g.anchor.set(0.5); g.blendMode = 'add'; g.visible = false; }
    this.layer.addChild(this.stat, this.dyn, this.glowA, this.glowB);
  }

  /** World rect of a commission, for sparkles when it is delivered. */
  locate(id: string): CivicSpot | null {
    return this.spots.get(id) ?? null;
  }

  reset(): void {
    this.sig = '';
    this.spots.clear();
    this.stat.clear();
    this.dyn.clear();
    this.count = 0;
  }

  /** Widest contiguous ground-floor concourse run, in tiles. */
  private groundRun(sim: Sim): { a: number; b: number } | null {
    const row: { a: number; b: number }[] = [];
    for (const r of sim.state.rooms) if (r.kind === 'concourse' && r.floor === 0) row.push({ a: r.x, b: r.x + r.w });
    row.sort((p, q) => p.a - q.a);
    let best: { a: number; b: number } | null = null;
    let cur: { a: number; b: number } | null = null;
    for (const s of row) {
      if (cur && s.a <= cur.b) cur.b = Math.max(cur.b, s.b);
      else { cur = { a: s.a, b: s.b }; }
      if (!best || cur.b - cur.a > best.b - best.a) best = cur;
    }
    return best ? { a: best.a, b: best.b } : null;
  }

  update(sim: Sim, vis: Rect, now: number, night: number, zoom: number, reduced: boolean, roof: { x0: number; x1: number; y: number } | null): void {
    const have = sim.state.commissions;
    const run = this.groundRun(sim);
    const sig = `${have.join(',')}|${run ? `${run.a}-${run.b}` : ''}|${roof ? `${roof.x0}-${roof.x1}-${Math.round(roof.y)}` : ''}`;
    if (sig !== this.sig) { this.sig = sig; this.rebuild(sim, have, run, roof); }
    this.count = have.length;
    const d = this.dyn;
    d.clear();
    this.glowA.visible = this.glowB.visible = false;
    if (!have.length) return;
    const t = now / 1000;
    const within = (s: CivicSpot | undefined): s is CivicSpot => !!s && s.x + s.w > vis.x0 - 100 && s.x < vis.x1 + 100 && s.y + s.h > vis.y0 - 100 && s.y < vis.y1 + 100;
    // fountain jets
    const f = this.spots.get('atriumFountain');
    if (within(f) && zoom > 0.1) {
      const cx = f.x + f.w / 2;
      const by = f.y + f.h * 0.45;
      const n = 7;
      for (let i = 0; i < n; i++) {
        const u = (i - (n - 1) / 2) / ((n - 1) / 2);
        const wob = reduced ? 0 : Math.sin(t * 3.2 + i * 1.7) * 3;
        const peak = by - 62 - (1 - Math.abs(u)) * 36 - wob;
        const reach = u * 40;
        d.moveTo(cx, by).quadraticCurveTo(cx + reach * 0.6, peak - 8, cx + reach, by + 6).stroke({ width: 3.4, color: 0xcfeaff, alpha: 0.85 });
        d.moveTo(cx, by).quadraticCurveTo(cx + reach * 0.6, peak - 8, cx + reach, by + 6).stroke({ width: 1.4, color: 0xffffff, alpha: 0.9 });
        if (!reduced) {
          const ph = (t * 1.4 + i * 0.37) % 1;
          const px = cx + reach * ph;
          const py = by - (1 - Math.pow(2 * ph - 1, 2)) * (by - peak);
          d.circle(px, py, 3.2).fill({ color: 0xffffff, alpha: 0.9 * (1 - ph * 0.5) });
        }
      }
      // ripples on the water
      for (let i = 0; i < 3; i++) {
        const k = reduced ? 0.4 : (t * 0.6 + i / 3) % 1;
        d.ellipse(cx, by + 8, 20 + k * 60, 4 + k * 10).stroke({ width: 1.6, color: 0xffffff, alpha: 0.5 * (1 - k) });
      }
      if (night > 0.2) {
        this.glowA.visible = true;
        this.glowA.position.set(cx, by - 10);
        this.glowA.width = 250; this.glowA.height = 150;
        this.glowA.tint = 0x8ad0ff;
        this.glowA.alpha = 0.3 * night;
      }
    }
    // light sculpture: three rings turning about a vertical axis, colour drifting at night
    const sc = this.spots.get('lightSculpture');
    if (within(sc)) {
      const cx = sc.x + sc.w / 2;
      const cy = sc.y + sc.h * 0.4;
      const hue = reduced ? 0.55 : (t * 0.05) % 1;
      const col = (k: number): number => {
        const h = (hue + k * 0.18) % 1;
        const a = h * 6, i = Math.floor(a), fr = a - i;
        const q = 1 - fr;
        const m = [[1, fr, 0], [q, 1, 0], [0, 1, fr], [0, q, 1], [fr, 0, 1], [1, 0, q]][i % 6]!;
        return (Math.round(110 + m[0]! * 145) << 16) | (Math.round(110 + m[1]! * 145) << 8) | Math.round(110 + m[2]! * 145);
      };
      for (let i = 0; i < 3; i++) {
        const ang = reduced ? i * 1.05 : t * 0.5 + i * 1.047;
        const rx = Math.abs(Math.cos(ang)) * 62 + 6;
        const ry = 94 - i * 8;
        const c = night > 0.2 ? col(i) : 0xcfd4dc;
        d.ellipse(cx, cy, rx, ry).stroke({ width: 8, color: OUT, alpha: 0.85 });
        d.ellipse(cx, cy, rx, ry).stroke({ width: 5, color: c, alpha: 1 });
        d.ellipse(cx, cy, rx, ry).stroke({ width: 1.6, color: 0xffffff, alpha: 0.6 });
      }
      if (night > 0.2) {
        this.glowB.visible = true;
        this.glowB.position.set(cx, cy);
        this.glowB.width = 420; this.glowB.height = 420;
        this.glowB.tint = col(0);
        this.glowB.alpha = 0.34 * night;
      }
    }
    // telescope: slow pan, a glint at the lens
    const ts = this.spots.get('skyTelescope');
    if (within(ts)) {
      const ang = -0.9 + (reduced ? 0 : Math.sin(t * 0.12) * 0.25);
      const px = ts.x + ts.w * 0.4, py = ts.y + ts.h - 40;
      const len = 78;
      const ex = px + Math.cos(ang) * len, ey = py + Math.sin(ang) * len;
      d.moveTo(px, py).lineTo(ex, ey).stroke({ width: 17, color: OUT });
      d.moveTo(px, py).lineTo(ex, ey).stroke({ width: 12, color: 0xd6d8de });
      d.moveTo(px, py).lineTo(ex, ey).stroke({ width: 4, color: 0xffffff, alpha: 0.5 });
      d.moveTo(px + Math.cos(ang) * 40, py + Math.sin(ang) * 40).lineTo(ex, ey).stroke({ width: 15, color: BRASS });
      d.circle(ex, ey, 8).fill(0x2f3a55);
      if (night > 0.3) d.circle(ex, ey, 3).fill({ color: 0xbfd8ff, alpha: 0.6 + (reduced ? 0 : 0.4 * Math.sin(t * 4)) });
    }
  }

  private rebuild(sim: Sim, have: readonly CommissionId[], run: { a: number; b: number } | null, roof: { x0: number; x1: number; y: number } | null): void {
    const g = this.stat;
    g.clear();
    this.spots.clear();
    const gm = this.geom;
    const floorY = -22; // feet line on floor 0
    const lobbyTop = cellTop(0);
    const mid = run ? ((run.a + run.b) / 2) * TILE_PX : 60 * TILE_PX;
    const has = (c: CommissionId): boolean => have.includes(c);
    if (has('lobbyMural')) {
      // the mural takes the place of one lobby window: aligned to that segment's window so it sits in the wall, not on it
      const want = run && run.b - run.a >= 14 ? mid - 8.5 * TILE_PX : mid - 3 * TILE_PX;
      const seg = this.lobbySegment(sim, want);
      const x = seg + 46, y = lobbyTop + 27, w = 164, h = 76;
      this.mural(g, x, y, w, h);
      this.spots.set('lobbyMural', { x, y, w, h });
    }
    if (has('atriumFountain')) {
      const cx = run && run.b - run.a >= 14 ? mid + 8.5 * TILE_PX : mid + 3 * TILE_PX;
      const w = 4 * TILE_PX, h = 120;
      this.fountain(g, cx, floorY, w);
      this.spots.set('atriumFountain', { x: cx - w / 2, y: floorY - h, w, h });
    }
    if (has('lightSculpture')) {
      const x0 = run ? run.a * TILE_PX : 40 * TILE_PX;
      const cx = Math.max(-8.5 * TILE_PX, x0 - 6.5 * TILE_PX);
      const w = 150, h = 250;
      const y = gm.standY + 6 - h;
      this.sculptureBase(g, cx, gm.standY + 6, h);
      this.spots.set('lightSculpture', { x: cx - w / 2, y, w, h });
    }
    if (has('skyTelescope') && roof) {
      const cx = (roof.x0 + (roof.x1 - roof.x0) * 0.4) * TILE_PX;
      const w = 130, h = 120;
      const y = roof.y - h;
      this.telescopeStand(g, cx, roof.y);
      this.spots.set('skyTelescope', { x: cx - w * 0.4, y, w, h });
    }
  }

  /** World x of the left edge of the 4-tile lobby segment (not the door segment) nearest to `wantX`. */
  private lobbySegment(sim: Sim, wantX: number): number {
    let best = wantX - 128;
    for (const r of sim.state.rooms) {
      if (r.kind !== 'concourse' || r.floor !== 0) continue;
      if (wantX < r.x * TILE_PX || wantX >= (r.x + r.w) * TILE_PX) continue;
      const segs = Math.ceil(r.w / 4);
      let k = Math.floor((wantX - r.x * TILE_PX) / (4 * TILE_PX));
      if (segs >= 3 && k === Math.floor(segs / 2)) k = Math.max(0, k - 1); // the door piece
      best = r.x * TILE_PX + k * 4 * TILE_PX;
      break;
    }
    return best;
  }

  private mural(g: Graphics, x: number, y: number, w: number, h: number): void {
    // frame
    g.roundRect(x - 8, y - 8, w + 16, h + 16, 6).fill(OUT);
    g.roundRect(x - 5, y - 5, w + 10, h + 10, 4).fill(BRASS);
    g.roundRect(x - 5, y - 5, w + 10, h + 3, 4).fill({ color: BRASS_HI, alpha: 0.55 });
    // canvas: dusk sky, city blocks and a rising sun in the tower's colours
    g.rect(x, y, w, h).fill(0x2f4a78);
    const bands = [0x3b5f93, 0x5b79ab, 0xe08a6a, 0xf2b86a, 0xf8dc92];
    for (let i = 0; i < bands.length; i++) g.rect(x, y + (h * 0.62 * i) / bands.length, w, (h * 0.62) / bands.length + 1).fill(bands[i]!);
    g.circle(x + w * 0.64, y + h * 0.58, h * 0.24).fill(0xfff1c0);
    g.circle(x + w * 0.64, y + h * 0.58, h * 0.3).fill({ color: 0xffe8a0, alpha: 0.28 });
    // buildings (tower family colours) and a few lit windows
    const cols = [0x8fa3b8, 0xe3b567, 0xb98ab0, 0xe27860, 0x8fd3b5, 0x8fcb78];
    let bx = x + 6, i = 0;
    while (bx < x + w - 14) {
      const bw = 22 + (i * 7) % 18;
      const bh = h * (0.34 + ((i * 37) % 45) / 100);
      g.rect(bx, y + h - bh, bw, bh).fill(cols[i % cols.length]!);
      g.rect(bx, y + h - bh, bw, 4).fill({ color: 0xffffff, alpha: 0.3 });
      for (let wy = y + h - bh + 9; wy < y + h - 8; wy += 12) for (let wx = bx + 5; wx < bx + bw - 6; wx += 10) g.rect(wx, wy, 5, 6).fill({ color: ((wx + wy) | 0) % 3 === 0 ? 0xfff0b0 : 0x31395a, alpha: 0.85 });
      bx += bw + 3; i++;
    }
    g.rect(x, y + h - 8, w, 8).fill(0x3d3431);
    // picture light
    g.rect(x + w / 2 - 28, y - 18, 56, 5).fill(BRASS);
    g.poly([x + w / 2 - 20, y - 13, x + w / 2 + 20, y - 13, x + w / 2 + 34, y + 14, x + w / 2 - 34, y + 14]).fill({ color: 0xfff0b8, alpha: 0.1 });
  }

  private fountain(g: Graphics, cx: number, floorY: number, w: number): void {
    // shadow, stepped stone basin, pedestal, upper bowl
    g.ellipse(cx, floorY + 3, w * 0.52, 9).fill({ color: 0x1b1722, alpha: 0.3 });
    g.roundRect(cx - w / 2, floorY - 30, w, 30, 10).fill(OUT);
    g.roundRect(cx - w / 2 + 3, floorY - 28, w - 6, 26, 8).fill(0xcdbfa6);
    g.rect(cx - w / 2 + 3, floorY - 28, w - 6, 5).fill({ color: 0xffffff, alpha: 0.45 });
    g.ellipse(cx, floorY - 29, w / 2 - 12, 9).fill(0x6fb7d6);
    g.ellipse(cx, floorY - 31, w / 2 - 22, 5).fill({ color: 0xbfe6f7, alpha: 0.8 });
    g.rect(cx - 9, floorY - 66, 18, 38).fill(OUT);
    g.rect(cx - 7, floorY - 66, 14, 38).fill(0xbdae94);
    g.ellipse(cx, floorY - 66, 34, 10).fill(OUT);
    g.ellipse(cx, floorY - 67, 31, 8).fill(0xcdbfa6);
    g.ellipse(cx, floorY - 68, 24, 5).fill(0x7cc0dc);
    g.circle(cx, floorY - 76, 6).fill(BRASS);
  }

  private sculptureBase(g: Graphics, cx: number, y: number, h: number): void {
    g.ellipse(cx, y + 1, 70, 10).fill({ color: 0x1b1722, alpha: 0.3 });
    g.roundRect(cx - 44, y - 22, 88, 22, 6).fill(OUT);
    g.roundRect(cx - 41, y - 20, 82, 18, 5).fill(0xbfb5a0);
    g.rect(cx - 41, y - 20, 82, 4).fill({ color: 0xffffff, alpha: 0.4 });
    g.rect(cx - 5, y - h * 0.42, 10, h * 0.42 - 20).fill(OUT);
    g.rect(cx - 3, y - h * 0.42, 6, h * 0.42 - 20).fill(0x9aa3ad);
    g.roundRect(cx - 30, y - 28, 60, 8, 3).fill(BRASS);
  }

  private telescopeStand(g: Graphics, cx: number, y: number): void {
    g.ellipse(cx, y + 1, 44, 6).fill({ color: 0x1b1722, alpha: 0.3 });
    for (const dx of [-26, 0, 26]) g.moveTo(cx + dx * 0.15, y - 42).lineTo(cx + dx, y).stroke({ width: 7, color: OUT });
    for (const dx of [-26, 0, 26]) g.moveTo(cx + dx * 0.15, y - 42).lineTo(cx + dx, y).stroke({ width: 3.5, color: BRASS });
    g.circle(cx, y - 42, 9).fill(OUT);
    g.circle(cx, y - 42, 6.5).fill(BRASS_HI);
    void FLOOR_PX;
  }

  destroy(): void {
    this.layer.destroy({ children: true });
  }
}
