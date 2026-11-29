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
  // key pan direction (-1..1)
  keyX = 0;
  keyY = 0;
  keyBoost = false;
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
    const c = clampCenter(this.cx, this.cy, this.zoom, this.viewW, this.viewH, this.bounds);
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

    if (this.keyX || this.keyY) {
      const sp = (this.keyBoost ? 2200 : 1100) / this.zoom;
      this.cx += this.keyX * sp * dt;
      this.cy += this.keyY * sp * dt;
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
