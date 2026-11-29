// Heat-map overlays from sim.query.overlay(kind): translucent per-room colouring plus a per-floor strip.
import { Container, Graphics, Text } from 'pixi.js';
import type { OverlayKind, Sim } from '../sim';
import { MIN_FLOOR } from '../sim';
import { FLOOR_PX, TILE_PX, cellTop } from './geom';
import type { Rect } from './geom';
import { heatColor } from './logic';

/** Zoom from which each room also gets its value written on it. */
export const OVERLAY_LABEL_ZOOM = 0.3;
const LABEL_FONT = 30;
const LABEL_SCREEN_PX = 13;

interface LabelCell { x: number; y: number; w: number; text: string }

export class OverlayView {
  readonly layer = new Container();
  private g = new Graphics();
  private labelLayer = new Container();
  private labelPool: Text[] = [];
  private cells: LabelCell[] = [];
  /** labels drawn last frame (tests) */
  labelsShown = 0;
  private lastMs = -1e9;
  private lastKind: OverlayKind | null = null;
  private lastCB = false;
  private lastSimTick = -1;
  /** how many overlay rooms were drawn last refresh (tests) */
  drawn = 0;

  constructor() {
    this.layer.addChild(this.g, this.labelLayer);
  }

  reset(): void {
    this.g.clear();
    this.cells = [];
    for (const t of this.labelPool) t.visible = false;
    this.lastKind = null;
    this.lastMs = -1e9;
  }

  update(sim: Sim, kind: OverlayKind | null, nowMs: number, colorBlind: boolean, zoom: number): void {
    this.layer.visible = kind !== null;
    if (kind === null) { this.lastKind = null; return; }
    const changed = kind !== this.lastKind || colorBlind !== this.lastCB;
    if (!changed && nowMs - this.lastMs < 250) return;
    this.lastMs = nowMs;
    this.lastKind = kind;
    this.lastCB = colorBlind;
    this.lastSimTick = sim.state.tick;
    const data = sim.query.overlay(kind);
    const g = this.g;
    g.clear();
    // dim the whole tower a little so the heat colours read
    const covered = new Set<number>();
    for (const c of data.rooms) covered.add(c.roomId);
    for (const r of sim.state.rooms) {
      g.rect(r.x * TILE_PX, cellTop(r.floor + r.h - 1), r.w * TILE_PX, r.h * FLOOR_PX).fill({ color: 0x0c1020, alpha: covered.has(r.id) ? 0.28 : 0.5 });
    }
    for (const sh of sim.state.shafts) {
      g.rect(sh.x * TILE_PX, cellTop(sh.top), sh.w * TILE_PX, (sh.top - sh.bottom + 1) * FLOOR_PX).fill({ color: 0x0c1020, alpha: 0.45 });
    }
    const floorSum = new Map<number, { s: number; n: number }>();
    for (const c of data.rooms) {
      const col = heatColor(c.t, colorBlind);
      const x = c.x * TILE_PX;
      const y = cellTop(c.floor + c.h - 1);
      const w = c.w * TILE_PX;
      const h = c.h * FLOOR_PX;
      g.rect(x, y, w, h).fill({ color: col, alpha: 0.5 });
      g.rect(x + 3, y + 3, w - 6, h - 6).stroke({ width: 5, color: col, alpha: 0.95 });
      const f = floorSum.get(c.floor) ?? { s: 0, n: 0 };
      f.s += c.t;
      f.n++;
      floorSum.set(c.floor, f);
    }
    this.drawn = data.rooms.length;
    this.cells = data.rooms.map((c) => ({
      x: (c.x + c.w / 2) * TILE_PX,
      y: cellTop(c.floor + c.h - 1) + 30,
      w: c.w * TILE_PX,
      text: c.label ? c.label.charAt(0).toUpperCase() + c.label.slice(1) : '',
    }));
    // per-floor strip at the left edge of the lot
    const bw = Math.max(34, 10 / Math.max(zoom, 0.01));
    for (const [floor, v] of floorSum) {
      if (floor < MIN_FLOOR) continue;
      g.rect(-bw - 14, cellTop(floor) + 10, bw, FLOOR_PX - 20).fill({ color: heatColor(v.s / v.n, colorBlind), alpha: 0.95 });
      g.rect(-bw - 14, cellTop(floor) + 10, bw, FLOOR_PX - 20).stroke({ width: 3, color: 0x1b1722, alpha: 0.8 });
    }
  }

  /** Per-frame: write each room's value on it when zoomed in far enough to read it (kept at a constant screen size). */
  layoutLabels(vis: Rect, zoom: number, on: boolean): void {
    let n = 0;
    if (on && zoom >= OVERLAY_LABEL_ZOOM) {
      const sc = LABEL_SCREEN_PX / LABEL_FONT / zoom;
      for (const c of this.cells) {
        if (!c.text || c.x < vis.x0 - c.w || c.x > vis.x1 + c.w || c.y < vis.y0 - FLOOR_PX || c.y > vis.y1 + FLOOR_PX) continue;
        let t = this.labelPool[n];
        if (!t) {
          t = new Text({ text: '', style: { fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: LABEL_FONT, fontWeight: '800', fill: 0xffffff, stroke: { color: 0x10131c, width: 6 } } });
          t.anchor.set(0.5, 0);
          this.labelPool[n] = t;
          this.labelLayer.addChild(t);
        }
        if (t.text !== c.text) t.text = c.text;
        t.scale.set(sc);
        // too wide for the room on screen: skip rather than spill over the neighbours
        if (t.width > c.w - 8) { t.visible = false; continue; }
        t.position.set(c.x, c.y);
        t.visible = true;
        n++;
      }
    }
    for (let i = n; i < this.labelPool.length; i++) this.labelPool[i]!.visible = false;
    this.labelsShown = n;
  }

  destroy(): void {
    this.layer.destroy({ children: true });
  }
}
