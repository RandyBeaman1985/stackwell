// Hover, selection, follow marker, build ghosts and tool highlights (redrawn every frame; few primitives).
import { Container, Graphics, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import type { BuildableId, ShaftKind } from '../sim';
import { ROOM_DEFS, isShaftKind } from '../sim';
import { FLOOR_PX, TILE_PX, cellBottom, cellTop } from './geom';
import type { Textures } from './textures';

export interface GhostItem {
  x: number; floor: number; w: number; h: number; ok: boolean;
  /** shafts */
  bottom?: number; top?: number;
}
export interface GhostDraw { kind: BuildableId; items: GhostItem[]; variant?: number }
export interface Box { x: number; y: number; w: number; h: number }
export interface Highlight extends Box { color: number; alpha?: number; stroke?: boolean }

const OK = 0x3ddc84;
const BAD = 0xff4d6d;
/** dark halo drawn under every bright outline */
const HALO = 0x10131c;

/** Tag scale so the ghost label stays ~13 screen px tall at any zoom. */
export const ghostLabelScale = (zoom: number): number => Math.min(8, Math.max(0.6, 13 / (24 * Math.max(zoom, 0.02))));

export class CursorView {
  readonly layer = new Container();
  private g = new Graphics();
  private ghostSprites: Sprite[] = [];
  private ghostLayer = new Container();
  ghost: GhostDraw | null = null;
  highlights: Highlight[] = [];
  hoverBox: (Box & { color: number }) | null = null;
  selection: { box: Box; kind: 'room' | 'shaft' | 'person' } | null = null;
  followMarker: { x: number; y: number; h: number } | null = null;
  /** shaft end handles shown while hovering a lift's top/bottom in build mode */
  handles: { x: number; y: number; w: number; dir: 1 | -1 }[] = [];
  /**
   * Tag above the build ghost: the price when it fits, the reason in red when it does not.
   * `x` is the centre and `y` the top edge of the ghost, in world px.
   */
  label: { text: string; ok: boolean; x: number; y: number; below?: number } | null = null;
  /** visible world rect (set by the input controller each frame): the label is kept inside it */
  viewRect: { x0: number; x1: number; y0: number; y1: number } | null = null;

  private crops = new Map<string, Texture>();
  private labelText: Text;
  private labelBg = new Graphics();
  private lastLabel = '';

  constructor(private tex: Textures) {
    this.labelText = new Text({
      text: '',
      style: { fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: 24, fontWeight: '700', fill: 0xffffff },
    });
    this.labelText.anchor.set(0.5, 1);
    this.layer.addChild(this.ghostLayer, this.g, this.labelBg, this.labelText);
  }

  /** Shown label text (tests). */
  get labelShown(): string { return this.labelText.visible ? this.labelText.text : ''; }

  private drawLabel(zoom: number): void {
    const l = this.label;
    const on = !!l && l.text.length > 0;
    this.labelText.visible = on;
    this.labelBg.visible = on;
    if (!on || !l) { this.labelBg.clear(); return; }
    const text = l.text.length > 90 ? `${l.text.slice(0, 88)}…` : l.text;
    if (text !== this.lastLabel) { this.lastLabel = text; this.labelText.text = text; }
    const sc = ghostLabelScale(zoom);
    this.labelText.scale.set(sc);
    const gap = 8 * sc;
    const tw = this.labelText.width + 20 * sc;
    const th = this.labelText.height + 8 * sc;
    // above the ghost, or under it (l.below = its bottom edge) where the tutorial label already sits above
    let x = l.x;
    let top = l.below !== undefined ? l.below + gap : l.y - gap - th;
    // keep the whole tag on screen: a tall lift or a long run can reach past the edges of the view
    const v = this.viewRect;
    if (v) {
      const m = 6 * sc;
      x = Math.min(v.x1 - tw / 2 - m, Math.max(v.x0 + tw / 2 + m, x));
      top = Math.min(v.y1 - th - m, Math.max(v.y0 + m, top));
    }
    this.labelText.position.set(x, top + th - 4 * sc);
    const col = l.ok ? OK : BAD;
    this.labelBg.clear();
    this.labelBg.roundRect(x - tw / 2, top, tw, th, Math.min(th / 2, 10 * sc))
      .fill({ color: l.ok ? 0x13261c : 0x3a0f1a, alpha: 0.9 })
      .stroke({ width: 2 * sc, color: col, alpha: 0.95 });
  }

  /** Left part of a texture, `wTiles` wide (the last concourse piece of a run that is not a multiple of 4). */
  private crop(tex: Texture, wTiles: number): Texture {
    if (tex.width <= wTiles * TILE_PX + 0.5) return tex;
    const key = `${tex.uid}:${wTiles}`;
    let t = this.crops.get(key);
    if (!t) {
      t = new Texture({ source: tex.source, frame: new Rectangle(tex.frame.x, tex.frame.y, wTiles * TILE_PX, tex.height) });
      this.crops.set(key, t);
    }
    return t;
  }

  private ghostSprite(i: number): Sprite {
    let s = this.ghostSprites[i];
    if (!s) {
      s = new Sprite();
      this.ghostSprites[i] = s;
      this.ghostLayer.addChild(s);
    }
    return s;
  }

  update(nowMs: number, zoom: number, reduced: boolean): void {
    const g = this.g;
    g.clear();
    const lw = Math.max(3, 2.2 / zoom);
    const pulse = reduced ? 1 : 0.75 + 0.25 * Math.sin(nowMs / 220);
    // highlights (demolish sweep, rent paint)
    for (const h of this.highlights) {
      g.rect(h.x, h.y, h.w, h.h).fill({ color: h.color, alpha: h.alpha ?? 0.3 });
      g.rect(h.x, h.y, h.w, h.h).stroke({ width: lw, color: h.color, alpha: 0.95 });
    }
    if (this.hoverBox) {
      const b = this.hoverBox;
      g.rect(b.x, b.y, b.w, b.h).fill({ color: b.color, alpha: 0.14 });
      // dark halo under the bright edge: reads on lit rooms, night rooms and the sky alike
      g.rect(b.x, b.y, b.w, b.h).stroke({ width: lw * 2.4, color: HALO, alpha: 0.55 });
      g.rect(b.x, b.y, b.w, b.h).stroke({ width: lw, color: b.color, alpha: 0.95 });
    }
    if (this.selection) {
      const b = this.selection.box;
      if (this.selection.kind === 'person') {
        const r = 34 + 4 * pulse;
        g.ellipse(b.x + b.w / 2, b.y + b.h, r * 1.2, r * 0.42).stroke({ width: lw * 1.4, color: 0xffffff, alpha: 0.95 });
        g.ellipse(b.x + b.w / 2, b.y + b.h, r * 1.2, r * 0.42).stroke({ width: lw * 0.7, color: 0x1b1722, alpha: 0.9 });
      } else {
        g.rect(b.x, b.y, b.w, b.h).fill({ color: 0xfff3c4, alpha: 0.08 + 0.06 * pulse });
        g.rect(b.x - lw, b.y - lw, b.w + lw * 2, b.h + lw * 2).stroke({ width: lw * 3, color: HALO, alpha: 0.8 });
        g.rect(b.x, b.y, b.w, b.h).stroke({ width: lw * 1.4, color: 0xffffff, alpha: 0.55 + 0.45 * pulse });
        // corner ticks
        const c = Math.min(46, b.w / 3, b.h / 3);
        for (const [cx, cy, dx, dy] of [[b.x, b.y, 1, 1], [b.x + b.w, b.y, -1, 1], [b.x, b.y + b.h, 1, -1], [b.x + b.w, b.y + b.h, -1, -1]] as const) {
          g.moveTo(cx, cy + dy * c).lineTo(cx, cy).lineTo(cx + dx * c, cy).stroke({ width: lw * 3.4, color: HALO, alpha: 0.85 });
          g.moveTo(cx, cy + dy * c).lineTo(cx, cy).lineTo(cx + dx * c, cy).stroke({ width: lw * 2, color: 0xffd45a, alpha: 1 });
        }
      }
    }
    if (this.followMarker) {
      const m = this.followMarker;
      const bob = reduced ? 0 : Math.sin(nowMs / 260) * 6;
      const y = m.y - m.h - 46 + bob;
      g.poly([m.x - 22, y - 26, m.x + 22, y - 26, m.x, y]).fill(0xffd45a).stroke({ width: lw, color: 0x1b1722, alpha: 0.9 });
      g.circle(m.x, m.y - m.h / 2, m.h * 0.62).stroke({ width: lw, color: 0xffd45a, alpha: 0.5 * pulse });
    }
    for (const h of this.handles) {
      const y = h.dir > 0 ? h.y - 4 : h.y + 4;
      g.poly([h.x + h.w / 2 - 22, y, h.x + h.w / 2 + 22, y, h.x + h.w / 2, y - h.dir * 34]).fill({ color: 0xffd45a, alpha: 0.95 }).stroke({ width: lw, color: 0x1b1722 });
    }
    // ghost
    const gh = this.ghost;
    let n = 0;
    if (gh) {
      const def = ROOM_DEFS[gh.kind];
      for (const it of gh.items) {
        const col = it.ok ? OK : BAD;
        if (isShaftKind(gh.kind)) {
          const art = (gh.kind as ShaftKind) === 'lift_express' ? 'express' : gh.kind === 'lift_service' ? 'service' : 'local';
          const b = it.bottom ?? it.floor;
          const t = it.top ?? b + 1;
          for (let f = b; f <= t; f++) {
            const s = this.ghostSprite(n++);
            s.texture = this.tex.shaft(art, f === t ? 'top' : f === b ? 'bottom' : 'mid');
            s.position.set(it.x * TILE_PX, cellTop(f));
            s.tint = col;
            s.alpha = 0.62;
            s.visible = true;
          }
          g.rect(it.x * TILE_PX, cellTop(t), it.w * TILE_PX, (t - b + 1) * FLOOR_PX).stroke({ width: lw * 3.2, color: HALO, alpha: 0.7 });
          g.rect(it.x * TILE_PX, cellTop(t), it.w * TILE_PX, (t - b + 1) * FLOOR_PX).stroke({ width: lw * 1.6, color: col, alpha: 0.95 });
        } else {
          const s = this.ghostSprite(n++);
          const segs = gh.kind === 'concourse' ? Math.ceil(it.w / 4) : 1;
          const tx = this.tex.room(gh.kind, 'a', 'day');
          if (gh.kind === 'concourse') {
            // tile concourse pieces; extra segments use additional sprites, the last one cropped to the run
            for (let k = 1; k < segs; k++) {
              const e = this.ghostSprite(n++);
              e.texture = this.crop(tx, Math.min(4, it.w - k * 4));
              e.position.set((it.x + k * 4) * TILE_PX, cellTop(it.floor));
              e.tint = col; e.alpha = 0.55; e.visible = true;
            }
          }
          s.texture = gh.kind === 'concourse' ? this.crop(tx, Math.min(4, it.w)) : tx;
          s.position.set(it.x * TILE_PX, cellBottom(it.floor) - (ROOM_DEFS[gh.kind].h || it.h) * FLOOR_PX);
          s.tint = col;
          s.alpha = 0.58;
          s.visible = true;
          const w = it.w * TILE_PX;
          const h = (def.h || it.h) * FLOOR_PX;
          const top = cellBottom(it.floor) - h;
          g.rect(it.x * TILE_PX, top, w, h).fill({ color: col, alpha: it.ok ? 0.14 : 0.24 });
          g.rect(it.x * TILE_PX, top, w, h).stroke({ width: lw * 3.2, color: HALO, alpha: 0.7 });
          g.rect(it.x * TILE_PX, top, w, h).stroke({ width: lw * 1.6, color: col, alpha: 0.95 });
          if (!it.ok) {
            const cx = it.x * TILE_PX + w / 2;
            const cy = top + h / 2;
            const r = Math.min(46, h * 0.18);
            g.moveTo(cx - r, cy - r).lineTo(cx + r, cy + r).moveTo(cx + r, cy - r).lineTo(cx - r, cy + r).stroke({ width: lw * 3.6, color: HALO, alpha: 0.7 });
            g.moveTo(cx - r, cy - r).lineTo(cx + r, cy + r).moveTo(cx + r, cy - r).lineTo(cx - r, cy + r).stroke({ width: lw * 2.2, color: BAD, alpha: 0.95 });
          }
        }
      }
    }
    for (let i = n; i < this.ghostSprites.length; i++) this.ghostSprites[i]!.visible = false;
    this.drawLabel(zoom);
  }

  clear(): void {
    this.ghost = null;
    this.highlights = [];
    this.hoverBox = null;
    this.selection = null;
    this.followMarker = null;
    this.handles = [];
    this.label = null;
    this.g.clear();
    this.labelBg.clear();
    this.labelText.visible = false;
    for (const s of this.ghostSprites) s.visible = false;
  }

  destroy(): void {
    for (const t of this.crops.values()) t.destroy(false);
    this.crops.clear();
    this.layer.destroy({ children: true });
  }
}
