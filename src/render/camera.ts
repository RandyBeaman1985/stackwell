// Camera model: pure logic (no Pixi). World px <-> screen px, zoom to cursor, inertia, easing, follow, clamping.
import type { Rect } from './geom';

export interface CameraOptions {
  bounds: Rect;
  viewW: number;
  viewH: number;
  minZoom?: number;
  maxZoom?: number;
}

/** 1 = sprites at their rendered resolution; closer than that only blurs them. */
export const MAX_ZOOM = 1;

export function fitZoom(bounds: Rect, viewW: number, viewH: number): number {
  return Math.min(viewW / (bounds.x1 - bounds.x0), viewH / (bounds.y1 - bounds.y0));
}

/** One step of the zoom keys / zoom buttons (multiplies or divides the zoom). */
export const ZOOM_STEP = 1.25;

/** Intersection of two rects; `b` null = `a`. */
export function intersectRect(a: Rect, b: Rect | null): Rect {
  if (!b) return a;
  const r = { x0: Math.max(a.x0, b.x0), x1: Math.min(a.x1, b.x1), y0: Math.max(a.y0, b.y0), y1: Math.min(a.y1, b.y1) };
  // a limit that misses the bounds entirely is ignored rather than producing an empty rect
  return r.x1 > r.x0 && r.y1 > r.y0 ? r : a;
}

// ───────────────────────────── wheel: trackpad scroll vs mouse wheel vs pinch ─────────────────────────────

export type WheelMode = 'auto' | 'pan' | 'zoom';

/** The fields of a WheelEvent the classifier reads (a plain object in tests). */
export interface WheelLike {
  deltaX: number; deltaY: number; deltaMode: number;
  ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean;
}

/**
 * What a run of wheel events turned out to be. Trackpads send a dense stream of small, often fractional,
 * two-axis deltas (then the browser's momentum tail); a notched mouse wheel sends sparse, whole-number,
 * vertical-only steps. The decision is kept for the rest of a burst so a momentum tail or a fast flick
 * never flips a trackpad gesture into zooming half-way through.
 */
export interface WheelStream { device: 'trackpad' | 'mouse' | null; lastMs: number }

export const newWheelStream = (): WheelStream => ({ device: null, lastMs: -1e9 });

/** A gap longer than this (ms) starts a new burst, so the device is decided afresh. */
export const WHEEL_BURST_GAP_MS = 320;

const MAC_NOTCH = 4.000244140625; // Chrome/Safari on macOS: one mouse-wheel line

/** True for a single event that looks like one or more notches of a real mouse wheel. */
export function isNotchLike(e: WheelLike): boolean {
  if (e.deltaMode === 1 || e.deltaMode === 2) return true; // lines / pages: only wheels do this
  // shift+wheel arrives as deltaX in most browsers: judge the axis that moved
  const main = e.deltaY !== 0 ? e.deltaY : e.deltaX;
  const other = e.deltaY !== 0 ? e.deltaX : 0;
  if (main === 0 || other !== 0) return false;
  const a = Math.abs(main);
  if (Number.isInteger(a) && a >= 50) return true; // Windows / Linux Chrome & Edge: 100 or 120 per notch (more when spun fast)
  const k = a / MAC_NOTCH;
  return k >= 0.99 && Math.abs(k - Math.round(k)) < 1e-3;
}

export type WheelIntent =
  | { kind: 'pan'; dx: number; dy: number } // screen px the content should move by (like a page scroll)
  | { kind: 'zoom'; factor: number };

/**
 * Pure: turn one wheel event into a camera action. Mutates `st` (the burst memory).
 * - pinch on a trackpad (the browser sets ctrlKey) or Ctrl/Cmd + wheel: zoom at the cursor
 * - two-finger trackpad scroll: pan both axes, 1:1 with the fingers (momentum events included)
 * - notched mouse wheel: zoom at the cursor; Shift + wheel pans sideways
 * `mode` 'pan' / 'zoom' override the device guess for the unmodified wheel.
 */
export function wheelIntent(e: WheelLike, st: WheelStream, nowMs: number, mode: WheelMode = 'auto'): WheelIntent {
  const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
  const dx = e.deltaX * unit;
  const dy = e.deltaY * unit;
  const notch = isNotchLike(e);
  // burst memory: a new burst is decided by its first event; a trackpad-looking event demotes a mouse burst
  if (nowMs - st.lastMs > WHEEL_BURST_GAP_MS || st.device === null) st.device = notch ? 'mouse' : 'trackpad';
  else if (st.device === 'mouse' && !notch) st.device = 'trackpad';
  st.lastMs = nowMs;
  if (e.ctrlKey || e.metaKey) {
    // pinch (small continuous deltas) or a modifier + wheel notch (one fixed step per notch)
    if (notch) return { kind: 'zoom', factor: notchZoom(e) };
    const d = Math.max(-60, Math.min(60, dy));
    return { kind: 'zoom', factor: Math.exp(-d * 0.011) };
  }
  if (e.shiftKey) {
    // sideways: browsers usually move a shifted wheel onto deltaX already
    const d = dx !== 0 ? dx : dy;
    return { kind: 'pan', dx: -(st.device === 'mouse' ? Math.sign(d) * Math.min(400, Math.max(60, Math.abs(d))) : d), dy: 0 };
  }
  const device = mode === 'pan' ? 'trackpad' : mode === 'zoom' ? 'mouse' : st.device;
  if (device === 'mouse') {
    if (mode === 'zoom' && !notch) {
      // "always zoom" with a trackpad: two-finger scroll zooms smoothly
      const d = Math.max(-60, Math.min(60, dy));
      return { kind: 'zoom', factor: Math.exp(-d * 0.006) };
    }
    return { kind: 'zoom', factor: notchZoom(e) };
  }
  if (mode === 'pan' && notch) {
    // "always pan" with a mouse wheel: a notch scrolls a fixed, comfortable distance
    const d = dy !== 0 ? dy : dx;
    const step = Math.sign(d) * Math.min(480, Math.max(90, Math.abs(d)));
    return dy !== 0 ? { kind: 'pan', dx: 0, dy: -step } : { kind: 'pan', dx: -step, dy: 0 };
  }
  return { kind: 'pan', dx: -dx, dy: -dy };
}

/** Zoom factor for a mouse-wheel event: one ZOOM_STEP-ish step per notch (at most three per event). */
function notchZoom(e: WheelLike): number {
  const d = e.deltaY !== 0 ? e.deltaY : e.deltaX;
  if (d === 0) return 1;
  const notches = e.deltaMode === 1 ? Math.abs(d) / 3 : e.deltaMode === 2 ? Math.abs(d) * 3 : Math.abs(d) / 100 >= 0.5 ? Math.abs(d) / 100 : 1;
  const n = Math.min(3, Math.max(1, notches));
  return Math.pow(1.18, -Math.sign(d) * n);
}

/**
 * World rect that frames everything built (with headroom above the roof and a little street), and the zoom
 * that fits it in a `viewW` x `viewH` screen, capped at `maxZoom`. Empty lot: the middle of the street.
 */
export function towerFrame(
  rooms: readonly { x: number; w: number; floor: number; h: number }[],
  shafts: readonly { x: number; w: number; bottom: number; top: number }[],
  viewW: number, viewH: number, tilePx: number, floorPx: number, lotW: number, maxZoom = 0.5,
): { cx: number; cy: number; zoom: number } {
  if (!rooms.length && !shafts.length) return { cx: (lotW / 2) * tilePx, cy: -2.5 * floorPx, zoom: Math.min(maxZoom, 0.45) };
  let x0 = Infinity, x1 = -Infinity, f0 = Infinity, f1 = -Infinity;
  for (const r of rooms) { x0 = Math.min(x0, r.x); x1 = Math.max(x1, r.x + r.w); f0 = Math.min(f0, r.floor); f1 = Math.max(f1, r.floor + r.h); }
  for (const s of shafts) { x0 = Math.min(x0, s.x); x1 = Math.max(x1, s.x + s.w); f0 = Math.min(f0, s.bottom); f1 = Math.max(f1, s.top + 1); }
  const lo = Math.min(f0, 0);
  const wpx = (x1 - x0 + 12) * tilePx;
  const hpx = (f1 - lo + 7) * floorPx;
  const zoom = Math.min(maxZoom, viewW / wpx, viewH / hpx);
  return { cx: ((x0 + x1) / 2) * tilePx, cy: -((lo + f1) / 2 + 2) * floorPx, zoom };
}

/** Clamp a camera centre so the viewport stays inside `bounds` (centred when the view is bigger). */
export function clampCenter(cx: number, cy: number, zoom: number, viewW: number, viewH: number, b: Rect): { cx: number; cy: number } {
  const hw = viewW / (2 * zoom);
  const hh = viewH / (2 * zoom);
  const fx = (lo: number, hi: number, h: number, v: number): number => (hi - lo <= 2 * h ? (lo + hi) / 2 : Math.min(hi - h, Math.max(lo + h, v)));
  return { cx: fx(b.x0, b.x1, hw, cx), cy: fx(b.y0, b.y1, hh, cy) };
}

export class Camera {
  cx = 0;
  cy = 0;
  zoom = 0.25;
  viewW: number;
  viewH: number;
  bounds: Rect;
  minZoom: number;
  maxZoom: number;
  // smooth zoom
  private targetZoom = 0.25;
  private anchorSx = 0;
  private anchorSy = 0;
  private hasAnchor = false;
  // inertia (world px / s)
  vx = 0;
  vy = 0;
  // key pan direction (-1..1); the camera eases in and out of the key speed instead of jumping to it
  keyX = 0;
  keyY = 0;
  keyBoost = false;
  /** current key-pan velocity, screen px / s */
  private kvx = 0;
  private kvy = 0;
  /**
   * Extra pan limit inside `bounds` (e.g. a little above the roof of what is built), so a fling or a long
   * scroll can never leave the player staring at empty sky. Zoom limits still come from `bounds`.
   */
  limit: Rect | null = null;
  // ease-to target
  private ease: { cx: number; cy: number; zoom: number | null } | null = null;
  private followTarget: { x: number; y: number } | null = null;
  /** true while the user holds a drag (suppresses inertia decay and clamps softly). */
  dragging = false;

  constructor(o: CameraOptions) {
    this.viewW = o.viewW;
    this.viewH = o.viewH;
    this.bounds = o.bounds;
    this.minZoom = o.minZoom ?? Math.max(0.03, fitZoom(o.bounds, o.viewW, o.viewH));
    this.maxZoom = o.maxZoom ?? MAX_ZOOM;
  }

  resize(w: number, h: number): void {
    this.viewW = w;
    this.viewH = h;
    this.minZoom = Math.max(0.03, fitZoom(this.bounds, w, h));
    this.targetZoom = this.clampZoom(this.targetZoom);
    this.zoom = this.clampZoom(this.zoom);
    this.clamp();
  }

  clampZoom(z: number): number {
    return Math.min(this.maxZoom, Math.max(this.minZoom, z));
  }

  toScreen(wx: number, wy: number): { x: number; y: number } {
    return { x: (wx - this.cx) * this.zoom + this.viewW / 2, y: (wy - this.cy) * this.zoom + this.viewH / 2 };
  }

  toWorld(sx: number, sy: number): { x: number; y: number } {
    return { x: (sx - this.viewW / 2) / this.zoom + this.cx, y: (sy - this.viewH / 2) / this.zoom + this.cy };
  }

  /** Visible world rectangle. */
  visible(pad = 0): Rect {
    const hw = this.viewW / (2 * this.zoom) + pad;
    const hh = this.viewH / (2 * this.zoom) + pad;
    return { x0: this.cx - hw, x1: this.cx + hw, y0: this.cy - hh, y1: this.cy + hh };
  }

  clamp(): void {
    const c = clampCenter(this.cx, this.cy, this.zoom, this.viewW, this.viewH, intersectRect(this.bounds, this.limit));
    if (c.cx !== this.cx) this.vx = 0;
    if (c.cy !== this.cy) this.vy = 0;
    this.cx = c.cx;
    this.cy = c.cy;
  }

  /** Request a zoom change anchored at a screen point (wheel / pinch). `factor` multiplies the target zoom. */
  zoomAt(sx: number, sy: number, factor: number, instant = false): void {
    this.targetZoom = this.clampZoom(this.targetZoom * factor);
    this.anchorSx = sx;
    this.anchorSy = sy;
    this.hasAnchor = true;
    this.ease = null;
    if (instant) this.applyZoom(this.targetZoom);
  }

  setZoom(z: number): void {
    this.targetZoom = this.clampZoom(z);
    this.hasAnchor = false;
    this.zoom = this.targetZoom;
    this.clamp();
  }

  private applyZoom(z: number): void {
    z = this.clampZoom(z);
    if (this.hasAnchor) {
      const w = this.toWorld(this.anchorSx, this.anchorSy);
      this.zoom = z;
      this.cx = w.x - (this.anchorSx - this.viewW / 2) / z;
      this.cy = w.y - (this.anchorSy - this.viewH / 2) / z;
    } else this.zoom = z;
  }

  /** Pan by a screen-space delta (drag). Cancels easing/follow, records inertia. */
  panBy(dxScreen: number, dyScreen: number): void {
    this.cx -= dxScreen / this.zoom;
    this.cy -= dyScreen / this.zoom;
    this.ease = null;
    this.followTarget = null;
    this.clamp();
  }

  fling(vxScreen: number, vyScreen: number): void {
    this.vx = -vxScreen / this.zoom;
    this.vy = -vyScreen / this.zoom;
  }

  stop(): void {
    this.vx = 0;
    this.vy = 0;
  }

  centerOn(wx: number, wy: number, zoom?: number, instant = false): void {
    this.followTarget = null;
    this.vx = this.vy = 0;
    const z = zoom !== undefined ? this.clampZoom(zoom) : null;
    if (instant) {
      if (z !== null) { this.zoom = z; this.targetZoom = z; }
      this.hasAnchor = false;
      this.cx = wx;
      this.cy = wy;
      this.ease = null;
      this.clamp();
    } else {
      this.ease = { cx: wx, cy: wy, zoom: z };
      if (z !== null) this.targetZoom = z;
      this.hasAnchor = false;
    }
  }

  follow(target: { x: number; y: number } | null): void {
    this.followTarget = target;
    if (target) this.ease = null;
  }

  get isFollowing(): boolean { return this.followTarget !== null; }

  /** True while key panning is still moving the view (held or gliding to a stop). */
  get keyPanning(): boolean { return this.kvx !== 0 || this.kvy !== 0; }

  /** The zoom the camera is easing toward (equal to `zoom` when settled). */
  get zoomTarget(): number { return this.targetZoom; }

  /** The player took hold of the view: stop any scripted glide (centerOn ease) and inertia where they are. */
  halt(): void {
    this.ease = null;
    this.vx = this.vy = 0;
    if (Math.abs(this.targetZoom - this.zoom) > 1e-6 && !this.hasAnchor) this.targetZoom = this.zoom;
  }

  /** Drop any key-pan glide at once (focus lost, camera taken over). */
  stopKeys(): void { this.keyX = this.keyY = 0; this.kvx = this.kvy = 0; }

  /** Advance by dt milliseconds. */
  update(dtMs: number): void {
    const dt = Math.min(0.1, Math.max(0, dtMs / 1000));
    // zoom smoothing
    if (Math.abs(this.targetZoom - this.zoom) > 1e-5 * this.zoom) {
      const k = 1 - Math.exp(-dt / 0.07);
      const z = this.zoom * Math.pow(this.targetZoom / this.zoom, k);
      this.applyZoom(z);
    } else if (this.zoom !== this.targetZoom) this.applyZoom(this.targetZoom);

    if (this.followTarget) {
      const k = 1 - Math.exp(-dt / 0.12);
      this.cx += (this.followTarget.x - this.cx) * k;
      this.cy += (this.followTarget.y - this.cy) * k;
    } else if (this.ease) {
      const k = 1 - Math.exp(-dt / 0.16);
      this.cx += (this.ease.cx - this.cx) * k;
      this.cy += (this.ease.cy - this.cy) * k;
      if (Math.abs(this.ease.cx - this.cx) < 0.5 && Math.abs(this.ease.cy - this.cy) < 0.5 && (this.ease.zoom === null || Math.abs(this.ease.zoom - this.zoom) < 2e-3 * this.zoom)) {
        this.cx = this.ease.cx; this.cy = this.ease.cy;
        if (this.ease.zoom !== null) this.zoom = this.ease.zoom;
        this.ease = null;
      }
    }

    // key pan: accelerate to the held speed (~0.1 s) and glide to a stop on release (~0.08 s)
    const kx = this.keyX * (this.keyBoost ? 2300 : 1150);
    const ky = this.keyY * (this.keyBoost ? 2300 : 1150);
    const held = this.keyX !== 0 || this.keyY !== 0;
    const ka = 1 - Math.exp(-dt / (held ? 0.1 : 0.08));
    this.kvx += (kx - this.kvx) * ka;
    this.kvy += (ky - this.kvy) * ka;
    if (!held && Math.hypot(this.kvx, this.kvy) < 20) this.kvx = this.kvy = 0;
    if (this.kvx || this.kvy) {
      this.cx += (this.kvx / this.zoom) * dt;
      this.cy += (this.kvy / this.zoom) * dt;
      this.ease = null;
      this.followTarget = null;
      this.vx = this.vy = 0;
    } else if (!this.dragging && (this.vx || this.vy)) {
      this.cx += this.vx * dt;
      this.cy += this.vy * dt;
      const d = Math.exp(-dt / 0.28);
      this.vx *= d;
      this.vy *= d;
      if (Math.hypot(this.vx, this.vy) * this.zoom < 8) this.vx = this.vy = 0;
    }
    this.clamp();
  }

}
