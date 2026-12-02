// Floor ruler: floor numbers (B2, G, 1, 2 ...) in small dark pills down the tower's left edge, kept at a constant
// screen size and, when the tower's edge is off screen or under the build palette, pinned to the open edge of the
// view so the floor of anything on screen can always be read. One bitmap-font label per floor, created once;
// per frame only positions, scales and visibility change.
import { BitmapFont, BitmapText, Container, Graphics, GraphicsContext } from 'pixi.js';
import type { Sim } from '../sim';
import { LOT_W, MAX_FLOOR, MIN_FLOOR } from '../sim';
import { FLOOR_PX, TILE_PX, cellTop } from './geom';
import type { Rect } from './geom';
import { floorShort } from './legend';

const FONT = 'sw-floor-ruler';
const FONT_PX = 24;
/** label text height on screen */
const SCREEN_PX = 13;
let fontReady = false;
function ensureFont(): void {
  if (fontReady) return;
  fontReady = true;
  BitmapFont.install({
    name: FONT,
    style: { fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: FONT_PX, fontWeight: '800', fill: 0xffffff },
    chars: [['0', '9'], 'B', 'G'],
    resolution: 3,
  });
}

interface Label { box: Container; bg: Graphics; t: BitmapText; w: number }

export class FloorRuler {
  readonly layer = new Container();
  /** by floor - MIN_FLOOR */
  private labels: (Label | undefined)[] = [];
  private looks = new Map<number, GraphicsContext>();
  private sig = NaN;
  private lo = 0;
  private hi = -1;
  private x0 = 0;
  /** labels shown this frame (tests) */
  shown = 0;

  private label(f: number): Label {
    let l = this.labels[f - MIN_FLOOR];
    if (l) return l;
    ensureFont();
    const box = new Container();
    const bg = new Graphics();
    const t = new BitmapText({ text: floorShort(f), style: { fontFamily: FONT, fontSize: FONT_PX } });
    t.anchor.set(0.5, 0.5);
    if (f === 0) t.tint = 0xffd37a;
    else if (f < 0) t.tint = 0xc9d1e0;
    const w = Math.max(34, Math.round(t.width + 18));
    let look = this.looks.get(w);
    if (!look) {
      look = new GraphicsContext().roundRect(-w, -16, w, 32, 16).fill({ color: 0x141824, alpha: 0.8 }).stroke({ width: 2, color: 0xffffff, alpha: 0.22 });
      this.looks.set(w, look);
    }
    bg.context = look;
    t.position.set(-w / 2, 1);
    box.addChild(bg, t);
    box.visible = false;
    this.layer.addChild(box);
    l = { box, bg, t, w };
    this.labels[f - MIN_FLOOR] = l;
    return l;
  }

  /** Floors built (lowest..highest) and the tower's left edge, recomputed only when the building changes. */
  private measure(sim: Sim): void {
    const s = sim.state;
    const rooms = s.rooms;
    const shafts = s.shafts;
    const sig = rooms.length * 7919 + shafts.length * 104729 + (rooms.length ? rooms[rooms.length - 1]!.id * 31 : 0) + (shafts.length ? shafts[shafts.length - 1]!.id * 17 : 0);
    if (sig === this.sig) return;
    this.sig = sig;
    let lo = MAX_FLOOR + 1, hi = MIN_FLOOR - 1, x0 = LOT_W;
    for (let i = 0; i < rooms.length; i++) {
      const r = rooms[i]!;
      if (r.floor < lo) lo = r.floor;
      if (r.floor + r.h - 1 > hi) hi = r.floor + r.h - 1;
      if (r.x < x0) x0 = r.x;
    }
    for (let i = 0; i < shafts.length; i++) {
      const sh = shafts[i]!;
      if (sh.bottom < lo) lo = sh.bottom;
      if (sh.top > hi) hi = sh.top;
      if (sh.x < x0) x0 = sh.x;
    }
    this.lo = lo;
    this.hi = hi;
    this.x0 = x0;
  }

  /**
   * `safeLeft` is the screen x (CSS px from the canvas's left edge) where the view is not covered by the build
   * palette; `overlayStrip` moves the labels clear of an overlay's per-floor strip at the lot's left edge.
   */
  update(sim: Sim, vis: Rect, zoom: number, safeLeft: number, show: boolean, overlayStrip: boolean): void {
    this.measure(sim);
    let n = 0;
    if (show && this.hi >= this.lo) {
      const floorScreen = FLOOR_PX * zoom;
      const step = floorScreen >= 22 ? 1 : floorScreen * 2 >= 22 ? 2 : floorScreen * 5 >= 22 ? 5 : 10;
      const sc = SCREEN_PX / FONT_PX / zoom;
      // right edge of the pills: just left of the tower, or pinned to the open edge of the view
      let xr = this.x0 * TILE_PX - 8 / zoom;
      if (overlayStrip) {
        const bw = Math.max(34, 10 / Math.max(zoom, 0.01));
        if (xr > -14 - bw) xr = Math.min(xr, -14 - bw - 6 / zoom);
      }
      const minR = vis.x0 + (safeLeft + 6) / zoom + 40 * sc;
      if (xr < minR) xr = minR;
      const fa = Math.max(this.lo, Math.floor(-vis.y1 / FLOOR_PX) - 1);
      const fb = Math.min(this.hi, Math.ceil(-vis.y0 / FLOOR_PX) + 1);
      for (let f = fa; f <= fb; f++) {
        if (f % step !== 0) continue;
        const l = this.label(f);
        l.box.visible = true;
        l.box.scale.set(sc);
        l.box.position.set(xr, cellTop(f) + FLOOR_PX / 2);
        n++;
      }
      // hide what is no longer in range
      for (let i = 0; i < this.labels.length; i++) {
        const l = this.labels[i];
        const f = i + MIN_FLOOR;
        if (l && l.box.visible && (f < fa || f > fb || f % step !== 0)) l.box.visible = false;
      }
    } else this.hideAll();
    this.shown = n;
  }

  private hideAll(): void {
    for (let i = 0; i < this.labels.length; i++) { const l = this.labels[i]; if (l) l.box.visible = false; }
  }

  reset(): void {
    this.sig = NaN;
    this.hideAll();
  }

  destroy(): void {
    this.layer.destroy({ children: true });
    for (const g of this.looks.values()) g.destroy();
    this.looks.clear();
    this.labels.length = 0;
  }
}
