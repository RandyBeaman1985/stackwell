// Canvas input: camera control (trackpad scroll pans, pinch / mouse wheel zoom to cursor, drag pan, hold-Space
// pan, keys, edge pan, drag auto-scroll) and tool actions (build with ghost + drag runs, demolish sweep,
// inspect/select/follow, rent paint, eyedropper) -> app commands.
import type { App } from '../app/contract';
import type { BuildableId, GhostResult, ShaftKind } from '../sim';
import { LOT_W, MAX_FLOOR, MIN_FLOOR, ROOM_DEFS, formatMoney, isShaftKind } from '../sim';
import type { Camera, WheelStream } from './camera';
import { ZOOM_STEP, newWheelStream, towerFrame, wheelIntent } from './camera';
import type { CursorView, GhostDraw, GhostItem, Highlight } from './cursor';
import { FLOOR_PX, TILE_PX, cellTop, worldToCell } from './geom';
import { runXs, shaftSpan, snapLeft, stretchSpan } from './logic';
import type { PeopleView } from './people';

/** How far (screen px) a press may wander and still count as a click: a slightly shaky click stays a click. */
export const CLICK_SLOP = { mouse: 6, pen: 8, touch: 12 } as const;
/** Auto-scroll zone at the canvas edges while dragging a build, a lift end or a sweep (screen px). */
const AUTO_EDGE = 48;
/** Auto-scroll speed at the very edge (screen px / s); faster past it, up to twice that. */
const AUTO_SPEED = 900;
const RENT_COLORS = { budget: 0x6fb3d9, fair: 0x8fd18a, premium: 0xe8a33d, luxe: 0xd9366f } as const;

type Mode =
  | 'none'
  | 'pan'
  | 'pinch'
  | 'build'
  | 'resize'
  | 'sweep'
  | 'pending'; // pressed, deciding between click and pan

interface Ptr { id: number; x: number; y: number; type: string; button: number; startX: number; startY: number }

type Guide = NonNullable<App['view']['guide']>;

export interface InputDeps {
  app: App;
  canvas: HTMLCanvasElement;
  camera: Camera;
  people: PeopleView;
  cursor: CursorView;
  /** frame the whole tower in the open part of the screen (the renderer knows where the chrome is) */
  fitTower?: (instant: boolean) => void;
}

const floorName = (f: number): string => (f < 0 ? `B${-f}` : f === 0 ? 'Ground' : `F${f}`);
const dollars = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;
/** The canvas tag has room for one sentence; the status bar keeps the full explanation. */
const firstSentence = (t: string): string => { const i = t.indexOf('. '); return i > 0 ? t.slice(0, i + 1) : t; };
const slopFor = (type: string): number => (type === 'touch' ? CLICK_SLOP.touch : type === 'pen' ? CLICK_SLOP.pen : CLICK_SLOP.mouse);

/** Pure: is a tile inside a guide rectangle? */
export function inGuide(g: { floor: number; x: number; w: number; h: number }, c: { floor: number; x: number }): boolean {
  return c.x >= g.x && c.x < g.x + g.w && c.floor >= g.floor && c.floor < g.floor + Math.max(1, g.h);
}

/** Pure: auto-scroll strength (-2..2) along one axis for a pointer at `p` in a view `size` long. */
export function edgePush(p: number, size: number, edge = AUTO_EDGE): number {
  if (p < edge) return -Math.min(2, (edge - p) / edge);
  if (p > size - edge) return Math.min(2, (p - (size - edge)) / edge);
  return 0;
}

/** Time constants (s) for scroll speed: a gentle run-up, a quick but not instant stop. */
export const SCROLL_RISE_S = 0.32;
export const SCROLL_FALL_S = 0.07;

/**
 * Pure: ease a scroll speed `v` toward `target` over `dt` seconds. Speeding up (or starting) takes a gentle
 * run-up so an edge scroll never lurches into motion; slowing down, stopping or turning round is quick, so
 * the view stops when the pointer leaves the edge. Tiny leftovers snap to zero.
 */
export function easeSpeed(v: number, target: number, dt: number): number {
  const speeding = target !== 0 && (v === 0 || (Math.sign(target) === Math.sign(v) && Math.abs(target) > Math.abs(v)));
  const k = 1 - Math.exp(-Math.max(0, dt) / (speeding ? SCROLL_RISE_S : SCROLL_FALL_S));
  const n = v + (target - v) * k;
  // under ~30 px/s the view creeps half a pixel a frame: call that stopped
  return target === 0 && Math.abs(n) < 30 ? 0 : n;
}

export class InputController {
  private ptrs = new Map<number, Ptr>();
  private mode: Mode = 'none';
  private shift = false;
  private inside = false;
  private cx = 0;
  private cy = 0;
  private hoverKey = '';
  private lastTool: unknown = null;
  private moveSamples: { t: number; x: number; y: number }[] = [];
  private pinch: { d0: number; z0: number; mx: number; my: number } | null = null;
  private rightPan = false;
  private pendingButton = 0;
  /** the press has moved past the click slop (it is a drag now) */
  private moved = false;
  private downAt = { x: 0, y: 0, type: 'mouse' };
  // build drag
  private buildAnchor: { floor: number; x: number } | null = null;
  private buildCur: { floor: number; x: number } | null = null;
  /** the tutorial outline the current build drag started in: placements snap to it */
  private buildGuide: Guide | null = null;
  /**
   * The drag's far end has been on another tile than the pressed one. Until then a lobby drag still shows
   * (and builds) the click placement; after it, coming back to the pressed tile means "just this tile",
   * so the preview never jumps back to the wider click placement mid-drag.
   */
  private leftStart = false;
  private ghostKey = '';
  private ghostResults: GhostResult[] = [];
  private ghostNeed = true;
  private lastGhostMs = 0;
  // resize drag
  private resize: { id: number; end: 'top' | 'bottom'; kind: ShaftKind; bottom: number; top: number; x: number; w: number; nb: number; nt: number } | null = null;
  // sweep
  private sweepRooms = new Set<number>();
  private sweepShafts = new Set<number>();
  private sweepLast: { x: number; y: number } | null = null;
  private lastClick = { t: 0, id: -2, x: 0, y: 0 };
  private offs: (() => void)[] = [];
  private keysDown = new Set<string>();
  private winX = -1;
  private winY = -1;
  private inWindow = false;
  private wheelSt: WheelStream = newWheelStream();
  private gestureScale = 1;
  /** pan limit: eased toward the target so it never yanks the view */
  private limitTop = Number.NaN;
  private limitSig = '';
  /** canvas top-left in client px, measured once and again only when the layout may have moved it */
  private origin: { left: number; top: number } | null = null;
  /** drag auto-scroll and edge-pan speeds (screen px / s), eased in and out */
  private autoV = { x: 0, y: 0 };
  private edgeV = { x: 0, y: 0 };
  /** whether the pointer is over an interface panel rather than the canvas (cached per pointer position) */
  private overPanel = { x: Number.NaN, y: Number.NaN, over: false };

  constructor(private d: InputDeps) {
    const c = d.canvas;
    const on = (el: HTMLElement | Window, t: string, fn: (e: never) => void, opt?: AddEventListenerOptions): void => {
      el.addEventListener(t, fn as EventListener, opt);
      this.offs.push(() => el.removeEventListener(t, fn as EventListener, opt));
    };
    c.style.touchAction = 'none';
    // the canvas fills the stage; its offset only changes when the window resizes or the page scrolls
    const moved = (): void => { this.origin = null; };
    on(window, 'resize', moved);
    on(window, 'scroll', moved, { capture: true, passive: true });
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(moved);
      ro.observe(c);
      this.offs.push(() => ro.disconnect());
    }
    // whatever moved the camera (easing, keys, glide, zoom settling, auto-scroll), the ghost and the drag's
    // far end follow the tile under the pointer in the same frame the view is drawn
    const onMove = (): void => this.afterCameraMove();
    d.camera.onMove = onMove;
    this.offs.push(() => { if (d.camera.onMove === onMove) d.camera.onMove = null; });
    on(c, 'pointerdown', (e: PointerEvent) => this.down(e));
    on(c, 'pointermove', (e: PointerEvent) => this.move(e));
    on(c, 'pointerup', (e: PointerEvent) => this.up(e));
    on(c, 'pointercancel', (e: PointerEvent) => this.cancelPtr(e));
    on(c, 'pointerleave', () => {
      this.inside = false;
      if (this.ptrs.size === 0) {
        this.setHover(null); this.setHint(null); this.d.cursor.handles = []; this.d.cursor.hoverBox = null;
        // no stale ghost or price tag left on the tower while the pointer is over the palette or the rail
        this.d.cursor.ghost = null; this.d.cursor.label = null; this.ghostKey = '';
        if (this.app.view.ghost) this.app.setView({ ghost: null });
      }
    });
    on(c, 'pointerenter', (e: PointerEvent) => { this.origin = null; const p = this.local(e); this.cx = p.x; this.cy = p.y; this.inside = true; });
    on(c, 'contextmenu', (e: Event) => {
      e.preventDefault();
      // right button during a drag (some platforms only report it here): cancel the drag, keep the tool
      if (this.mode === 'build' || this.mode === 'resize' || this.mode === 'sweep') { this.abortAction(); this.mode = 'none'; this.pendingButton = -1; }
    });
    on(c, 'wheel', (e: WheelEvent) => this.wheel(e), { passive: false });
    // Safari's trackpad pinch arrives as gesture events, not ctrl+wheel
    on(c, 'gesturestart', (e: Event) => { e.preventDefault(); this.gestureScale = 1; });
    on(c, 'gesturechange', (e: Event) => this.gesture(e as Event & { scale?: number; clientX?: number; clientY?: number }));
    on(c, 'gestureend', (e: Event) => e.preventDefault());
    // A pinch over the interface panels must not zoom the whole page (the game has its own zoom and a UI scale setting)
    on(window, 'wheel', (e: WheelEvent) => { if (e.ctrlKey && e.target !== c && !e.defaultPrevented) e.preventDefault(); }, { passive: false });
    on(window, 'gesturestart', (e: Event) => e.preventDefault());
    on(window, 'gesturechange', (e: Event) => e.preventDefault());
    // Capture phase: runs before the app's document-level key handler, so Escape during a drag can
    // cancel just the drag (and stop there) instead of also dropping the tool or the selection.
    on(window, 'keydown', (e: KeyboardEvent) => this.keydownCapture(e), { capture: true });
    on(window, 'keydown', (e: KeyboardEvent) => this.keydown(e));
    on(window, 'keyup', (e: KeyboardEvent) => this.keyup(e));
    on(window, 'blur', () => this.blur());
    // edge pan follows the pointer over the whole window: the palette, HUD and minimap cover the
    // canvas edges, so canvas-only tracking could never pan left or up
    on(window, 'pointermove', (e: PointerEvent) => { this.winX = e.clientX; this.winY = e.clientY; this.inWindow = true; }, { passive: true });
    on(document.documentElement, 'pointerleave', () => { this.inWindow = false; });
    this.offs.push(d.app.on('command', () => { this.ghostNeed = true; this.limitSig = ''; }));
    this.offs.push(d.app.on('simReplaced', () => { this.limitSig = ''; this.limitTop = Number.NaN; }));
    this.offs.push(d.app.on('camera', (e) => this.cameraOp(e.op)));
    this.offs.push(d.app.on('viewChanged', (e) => {
      if (e.keys.includes('panHold') && this.inside && this.mode === 'none') this.refreshHover();
    }));
  }

  destroy(): void {
    for (const o of this.offs) o();
    this.offs.length = 0;
    this.d.canvas.style.cursor = '';
    this.d.camera.stopKeys();
  }

  // ───────────────────────── helpers ─────────────────────────

  private get app(): App { return this.d.app; }
  private get cam(): Camera { return this.d.camera; }
  private get tool(): App['view']['tool'] { return this.app.view.tool; }
  private get panHeld(): boolean { return !!this.app.view.panHold; }

  /**
   * Client px -> canvas px (the camera's screen space). The canvas offset is cached: measuring it on every
   * pointer move forced a style and layout pass per event while the HUD rewrites the DOM every frame.
   */
  private local(e: { clientX: number; clientY: number }): { x: number; y: number } {
    let o = this.origin;
    if (!o) {
      const r = this.d.canvas.getBoundingClientRect();
      o = this.origin = { left: r.left, top: r.top };
    }
    return { x: e.clientX - o.left, y: e.clientY - o.top };
  }

  private cellAt(sx: number, sy: number): { floor: number; x: number } | null {
    const w = this.cam.toWorld(sx, sy);
    return worldToCell(w.x, w.y);
  }

  /** Cell clamped into the lot (so drags past the edge still work). */
  private cellClamped(sx: number, sy: number): { floor: number; x: number } {
    const w = this.cam.toWorld(sx, sy);
    return {
      x: Math.min(LOT_W - 1, Math.max(0, Math.floor(w.x / TILE_PX))),
      floor: Math.min(MAX_FLOOR, Math.max(MIN_FLOOR, Math.floor(-w.y / FLOOR_PX))),
    };
  }

  private setHover(c: { floor: number; x: number } | null): void {
    const key = c ? `${c.floor},${c.x}` : '';
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    this.app.setView({ hover: c ? { floor: c.floor, x: c.x } : null });
  }

  private setHint(text: string | null): void {
    if (this.app.view.hint !== text) this.app.setView({ hint: text });
  }

  private setCursor(c: string): void {
    if (this.d.canvas.style.cursor !== c) this.d.canvas.style.cursor = c;
  }

  private shaftName(s: { name?: string; kind: ShaftKind }): string {
    return s.name || ROOM_DEFS[s.kind].name;
  }

  private personRadius(): number {
    return Math.max(0.45 * TILE_PX, 14 / this.cam.zoom);
  }

  private hitAt(c: { floor: number; x: number } | null): { kind: 'room' | 'shaft'; id: number } | null {
    if (!c) return null;
    const h = this.app.sim.query.hit(c.floor, c.x);
    if (h.roomId >= 0) return { kind: 'room', id: h.roomId };
    if (h.shaftId >= 0) return { kind: 'shaft', id: h.shaftId };
    return null;
  }

  private boxOf(hit: { kind: 'room' | 'shaft'; id: number }): { x: number; y: number; w: number; h: number } | null {
    const q = this.app.sim.query;
    if (hit.kind === 'room') {
      const r = q.room(hit.id);
      if (!r) return null;
      return { x: r.x * TILE_PX, y: cellTop(r.floor + r.h - 1), w: r.w * TILE_PX, h: r.h * FLOOR_PX };
    }
    const s = q.shaft(hit.id);
    if (!s) return null;
    return { x: s.x * TILE_PX, y: cellTop(s.top), w: s.w * TILE_PX, h: (s.top - s.bottom + 1) * FLOOR_PX };
  }

  /** The camera moved under a still pointer: what is under it (ghost, hover box, drag end) changed. */
  private afterCameraMove(): void {
    if (this.mode === 'build') this.dragBuild(this.cx, this.cy);
    else if (this.mode === 'resize') this.dragResize(this.cx, this.cy);
    else if (this.mode === 'sweep') this.sweepTo(this.cx, this.cy);
    else if (this.mode === 'none' && this.inside && this.ptrs.size === 0) this.refreshHover();
  }

  private refreshHover(): void {
    const c = this.cellAt(this.cx, this.cy);
    this.setHover(c);
    this.updateHover(this.cx, this.cy, c);
  }

  private stopFollowing(): void {
    if (this.app.view.follow !== null) this.app.setView({ follow: null });
  }

  // ───────────────────────── pointer events ─────────────────────────

  private down(e: PointerEvent): void {
    this.origin = null; // a press is rare: measure afresh so a drag always starts from the true offset
    const p = this.local(e);
    try { this.d.canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    this.shift = e.shiftKey;
    this.ptrs.set(e.pointerId, { id: e.pointerId, x: p.x, y: p.y, type: e.pointerType, button: e.button, startX: p.x, startY: p.y });
    this.cx = p.x;
    this.cy = p.y;
    this.inside = true;
    this.moved = false;
    this.downAt = { x: p.x, y: p.y, type: e.pointerType || 'mouse' };
    // a press takes the view from any scripted camera move (tutorial framing, a jump): the world must not
    // slide under a drag that has just started
    this.cam.halt();
    if (this.d.canvas.tabIndex < 0) this.d.canvas.tabIndex = 0;
    // second finger: pinch/pan, aborting any one-finger action
    const touches = [...this.ptrs.values()].filter((q) => q.type === 'touch');
    if (touches.length >= 2) {
      this.abortAction();
      const [a, b] = touches as [Ptr, Ptr];
      this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: this.cam.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      this.mode = 'pinch';
      this.cam.dragging = true;
      this.cam.stop();
      this.stopFollowing();
      return;
    }
    if (e.button === 2) {
      // right button: cancel an active drag, else it pans (and cancels the tool on a plain click)
      if (this.mode === 'build' || this.mode === 'resize' || this.mode === 'sweep') {
        this.abortAction();
        this.rightPan = false;
        this.mode = 'none';
        this.pendingButton = -1; // swallow the release
        return;
      }
      this.mode = 'pending';
      this.pendingButton = 2;
      this.rightPan = true;
      return;
    }
    if (e.button === 1) {
      this.startPan();
      this.pendingButton = 1;
      return;
    }
    if (e.button !== 0) return;
    this.rightPan = false;
    this.pendingButton = 0;
    // hold Space (the pause key) and drag: pan with any tool; the key handler then skips the pause
    if (this.panHeld && e.pointerType !== 'touch') {
      if (this.app.view.panHold !== 'used') this.app.setView({ panHold: 'used' });
      this.startPan();
      return;
    }
    const c = this.cellAt(p.x, p.y);
    // the tutorial outline: a press inside it builds what the step asks for, whatever tool is in hand
    const guide = this.guideAt(c);
    if (guide) {
      const t = this.tool;
      const builds = guide.builds ?? [];
      if (!(t.kind === 'build' && builds.includes(t.id))) {
        const next = { kind: 'build' as const, id: builds[0]! };
        this.app.setView({ tool: next, ghost: null, selection: null });
        this.lastTool = this.app.view.tool; // a tool change we made ourselves: do not abort the drag in frame()
      }
      if (this.beginBuild(p.x, p.y, c, guide)) return;
    }
    const t = this.tool;
    if (t.kind === 'build') {
      if (this.beginBuild(p.x, p.y, c, null)) return;
      this.mode = 'none';
      return;
    }
    if (t.kind === 'demolish' || t.kind === 'rent') {
      this.mode = 'sweep';
      this.sweepRooms.clear();
      this.sweepShafts.clear();
      this.sweepLast = null;
      this.sweepTo(p.x, p.y);
      return;
    }
    // inspect / eyedropper: click or pan
    this.mode = 'pending';
  }

  private startPan(): void {
    this.mode = 'pan';
    this.rightPan = true;
    this.cam.dragging = true;
    this.cam.stop();
    this.moveSamples.length = 0;
    this.stopFollowing();
    this.setCursor('grabbing');
  }

  /** The tutorial guide under a tile, when it says what to build. */
  private guideAt(c: { floor: number; x: number } | null): Guide | null {
    const g = this.app.view.guide;
    if (!g || !c || !g.builds?.length) return null;
    return inGuide(g, c) ? g : null;
  }

  private move(e: PointerEvent): void {
    const p = this.local(e);
    this.shift = e.shiftKey;
    this.cx = p.x;
    this.cy = p.y;
    this.inside = true;
    const ptr = this.ptrs.get(e.pointerId);
    const px = ptr?.x ?? p.x;
    const py = ptr?.y ?? p.y;
    if (ptr) { ptr.x = p.x; ptr.y = p.y; }
    if (this.mode === 'pinch') {
      this.updatePinch();
      return;
    }
    // a second mouse button pressed mid-drag arrives as a move (one pointer per mouse): right button cancels the drag
    if (e.button === 2 && (e.buttons & 2) !== 0 && (this.mode === 'build' || this.mode === 'resize' || this.mode === 'sweep')) {
      this.abortAction();
      this.mode = 'none';
      this.pendingButton = -1; // swallow the release
      return;
    }
    if (ptr && !this.moved && Math.hypot(p.x - ptr.startX, p.y - ptr.startY) > slopFor(ptr.type)) this.moved = true;
    if (this.mode === 'pending' && ptr && this.moved) {
      this.mode = 'pan';
      this.cam.dragging = true;
      this.cam.stop();
      this.moveSamples.length = 0;
      this.stopFollowing();
      this.setCursor('grabbing');
    }
    if (this.mode === 'pan') {
      if (!ptr) return;
      this.cam.panBy(p.x - px, p.y - py);
      const t = performance.now();
      this.moveSamples.push({ t, x: p.x, y: p.y });
      if (this.moveSamples.length > 5) this.moveSamples.shift();
      return;
    }
    if (this.mode === 'build') { this.dragBuild(p.x, p.y); return; }
    if (this.mode === 'resize') { this.dragResize(p.x, p.y); return; }
    if (this.mode === 'sweep') { this.sweepTo(p.x, p.y); return; }
    // plain hover
    const c = this.cellAt(p.x, p.y);
    this.setHover(c);
    this.updateHover(p.x, p.y, c);
  }

  private up(e: PointerEvent): void {
    const p = this.local(e);
    this.shift = e.shiftKey;
    const ptr = this.ptrs.get(e.pointerId);
    this.ptrs.delete(e.pointerId);
    try { this.d.canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (this.mode === 'pinch') {
      if ([...this.ptrs.values()].filter((q) => q.type === 'touch').length < 2) {
        this.pinch = null;
        this.mode = 'none';
        this.cam.dragging = false;
        // swallow the remaining finger until it lifts
        for (const q of this.ptrs.values()) { q.startX = Infinity; }
      }
      return;
    }
    if (!ptr) return;
    const mode = this.mode;
    this.mode = 'none';
    this.cam.dragging = false;
    this.setCursor('');
    if (this.pendingButton === -1) { this.pendingButton = 0; return; }
    if (mode === 'pan') {
      // fling from the last samples
      const s = this.moveSamples;
      if (s.length >= 2) {
        const a = s[0]!;
        const b = s[s.length - 1]!;
        const dt = (b.t - a.t) / 1000;
        if (dt > 0.001 && performance.now() - b.t < 90 && !this.app.view.settings.reducedMotion) this.cam.fling((b.x - a.x) / dt, (b.y - a.y) / dt);
      }
      this.moveSamples.length = 0;
      this.rightPan = false;
      if (this.inside) this.refreshHover();
      return;
    }
    if (mode === 'pending') {
      if (this.rightPan && ptr.button === 2) {
        // plain right click: cancel the tool
        this.rightPan = false;
        this.cancelTool();
        return;
      }
      this.rightPan = false;
      if (ptr.button === 0) this.click(ptr.startX === Infinity ? p.x : ptr.startX, ptr.startX === Infinity ? p.y : ptr.startY);
      return;
    }
    if (mode === 'build') { this.finishBuild(p.x, p.y); return; }
    if (mode === 'resize') { this.finishResize(); return; }
    if (mode === 'sweep') { this.finishSweep(); return; }
  }

  private cancelPtr(e: PointerEvent): void {
    this.ptrs.delete(e.pointerId);
    this.abortAction();
    this.mode = 'none';
    this.cam.dragging = false;
    this.pinch = null;
  }

  private updatePinch(): void {
    const t = [...this.ptrs.values()].filter((q) => q.type === 'touch');
    if (t.length < 2 || !this.pinch) return;
    const [a, b] = t as [Ptr, Ptr];
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    this.cam.panBy(mx - this.pinch.mx, my - this.pinch.my);
    this.pinch.mx = mx;
    this.pinch.my = my;
    const target = this.pinch.z0 * (d / this.pinch.d0);
    // zoom is set absolutely around the midpoint (no smoothing lag while fingers are down)
    const w = this.cam.toWorld(mx, my);
    this.cam.setZoom(target);
    const w2 = this.cam.toWorld(mx, my);
    this.cam.cx += w.x - w2.x;
    this.cam.cy += w.y - w2.y;
    this.cam.clamp();
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    const p = this.local(e);
    this.cx = p.x;
    this.cy = p.y;
    const intent = wheelIntent(e, this.wheelSt, performance.now(), this.app.view.settings.wheelMode ?? 'auto');
    if (intent.kind === 'pan') {
      // 1:1 with the fingers; the browser's own momentum events carry the glide, so no extra inertia here
      this.cam.stop();
      this.cam.panBy(intent.dx, intent.dy);
      this.stopFollowing();
    } else {
      // a pinch tracks the fingers exactly; wheel notches ease (each notch is a big step)
      const pinch = e.ctrlKey && Math.abs(e.deltaY) < 50 && e.deltaMode === 0;
      this.cam.zoomAt(p.x, p.y, intent.factor, pinch);
    }
    this.afterCameraMove();
  }

  private gesture(e: Event & { scale?: number; clientX?: number; clientY?: number }): void {
    e.preventDefault();
    const s = typeof e.scale === 'number' && e.scale > 0 ? e.scale : 1;
    const f = s / this.gestureScale;
    this.gestureScale = s;
    const p = typeof e.clientX === 'number' && typeof e.clientY === 'number' ? this.local({ clientX: e.clientX, clientY: e.clientY }) : { x: this.cx, y: this.cy };
    if (Number.isFinite(f) && f > 0) this.cam.zoomAt(p.x, p.y, f, true);
    this.afterCameraMove();
  }

  /** Zoom keys, zoom buttons and "fit the tower". */
  private cameraOp(op: 'zoomIn' | 'zoomOut' | 'fit'): void {
    const cam = this.cam;
    if (op === 'fit' && this.d.fitTower) {
      this.stopFollowing();
      this.d.fitTower(this.app.view.settings.reducedMotion);
      return;
    }
    if (op === 'fit') {
      const s = this.app.sim.state;
      // the build palette and the right rail cover the sides: fit into the open middle
      const side = Math.min(330, cam.viewW * 0.24);
      const f = towerFrame(s.rooms, s.shafts, Math.max(200, cam.viewW - side * 2), cam.viewH * 0.82, TILE_PX, FLOOR_PX, LOT_W);
      this.stopFollowing();
      cam.centerOn(f.cx, f.cy, f.zoom, this.app.view.settings.reducedMotion);
      return;
    }
    const sx = cam.viewW / 2;
    const sy = cam.viewH / 2;
    cam.zoomAt(sx, sy, op === 'zoomIn' ? ZOOM_STEP : 1 / ZOOM_STEP, this.app.view.settings.reducedMotion);
    this.afterCameraMove();
  }

  // ───────────────────────── keyboard ─────────────────────────

  /**
   * Key ownership: this controller owns only the camera keys (WASD / arrows, held) and Escape while a
   * drag is in progress. Everything else (Space = tap to pause / hold to pan, Escape = cancel tool /
   * selection / menu, zoom keys, tool and panel hotkeys) belongs to the app's keymap (src/app/keys.ts),
   * so no key ever fires twice.
   */
  private keydownCapture(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (this.mode === 'build' || this.mode === 'resize' || this.mode === 'sweep') {
      this.abortAction();
      this.mode = 'none';
      e.preventDefault();
      e.stopPropagation();
    }
  }

  private keydown(e: KeyboardEvent): void {
    if (e.defaultPrevented || isEditable(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    this.shift = e.shiftKey;
    const k = e.key.toLowerCase();
    const arrow = k.startsWith('arrow');
    if (!arrow && !['a', 'd', 'w', 's'].includes(k)) return;
    // arrow keys on a focused control (palette list, tabs, menus, the minimap) move that control, not the camera
    if (arrow && !this.isFreeTarget(e.target)) return;
    this.keysDown.add(k);
    this.syncKeys();
    if (arrow) e.preventDefault();
  }

  private isFreeTarget(t: EventTarget | null): boolean {
    return t === null || t === window || t === document || t === document.body || t === document.documentElement || t === this.d.canvas;
  }

  private keyup(e: KeyboardEvent): void {
    this.shift = e.shiftKey;
    const k = e.key.toLowerCase();
    if (!this.keysDown.delete(k)) { if (e.key === 'Shift') this.syncKeys(); return; }
    this.syncKeys();
  }

  private syncKeys(): void {
    const kd = this.keysDown;
    const x = (kd.has('arrowright') || kd.has('d') ? 1 : 0) - (kd.has('arrowleft') || kd.has('a') ? 1 : 0);
    const y = (kd.has('arrowdown') || kd.has('s') ? 1 : 0) - (kd.has('arrowup') || kd.has('w') ? 1 : 0);
    this.cam.keyX = x;
    this.cam.keyY = y;
    this.cam.keyBoost = this.shift;
    if (x || y) this.stopFollowing();
  }

  private blur(): void {
    this.keysDown.clear();
    this.cam.stopKeys();
    this.abortAction();
    if (this.mode === 'pan' || this.mode === 'pending') { this.mode = 'none'; this.cam.dragging = false; this.setCursor(''); }
  }

  private cancelTool(): void {
    this.abortAction();
    if (this.tool.kind !== 'inspect') this.app.setView({ tool: { kind: 'inspect' }, ghost: null });
    else if (this.app.view.selection) this.app.setView({ selection: null });
  }

  private abortAction(): void {
    this.mode = this.mode === 'pinch' ? 'pinch' : 'none';
    this.buildAnchor = null;
    this.buildCur = null;
    this.buildGuide = null;
    this.leftStart = false;
    this.resize = null;
    this.sweepRooms.clear();
    this.sweepShafts.clear();
    this.d.cursor.highlights = [];
    this.d.cursor.handles = [];
    this.d.cursor.label = null;
    this.ghostNeed = true;
    this.ghostKey = '';
    this.d.cursor.ghost = null;
    if (this.app.view.ghost) this.app.setView({ ghost: null });
    this.setHint(null);
    this.cam.dragging = false;
    this.setCursor('');
  }

  // ───────────────────────── click / hover ─────────────────────────

  private click(sx: number, sy: number): void {
    const t = this.tool;
    const c = this.cellAt(sx, sy);
    const q = this.app.sim.query;
    if (t.kind === 'inspect') {
      const w = this.cam.toWorld(sx, sy);
      const pid = this.d.people.pick(w.x, w.y, this.personRadius());
      const now = performance.now();
      if (pid >= 0) {
        const dbl = this.lastClick.id === pid && now - this.lastClick.t < 380;
        this.lastClick = { t: now, id: pid, x: sx, y: sy };
        if (dbl) this.app.setView({ selection: { kind: 'person', id: pid }, follow: pid });
        else this.app.setView({ selection: { kind: 'person', id: pid } });
        return;
      }
      this.lastClick = { t: now, id: -1, x: sx, y: sy };
      const h = this.hitAt(c);
      if (h) this.app.setView({ selection: { kind: h.kind, id: h.id } });
      else this.app.setView({ selection: null });
      return;
    }
    if (t.kind === 'eyedropper') {
      const h = this.hitAt(c);
      if (!h) return;
      if (h.kind === 'room') { const r = q.room(h.id); if (r) this.app.setView({ tool: { kind: 'build', id: r.kind } }); }
      else { const s = q.shaft(h.id); if (s) this.app.setView({ tool: { kind: 'build', id: s.kind } }); }
    }
  }

  private updateHover(sx: number, sy: number, c: { floor: number; x: number } | null): void {
    const cur = this.d.cursor;
    const t = this.tool;
    cur.hoverBox = null;
    cur.handles = [];
    if (this.panHeld) {
      // hold Space: the pointer is a hand until the key comes up
      this.setCursor('grab');
      cur.ghost = null;
      cur.label = null;
      if (this.app.view.ghost) this.app.setView({ ghost: null });
      this.setHint('Drag to move the view. Let go of Space to go back to the tool.');
      return;
    }
    // over the tutorial outline: show what a press there will build
    const guide = this.guideAt(c);
    if (guide && !(t.kind === 'build' && (guide.builds ?? []).includes(t.id))) {
      this.setCursor('crosshair');
      this.setHint(null);
      this.updateHoverGhost(c, guide.builds![0]!, guide);
      return;
    }
    if (t.kind === 'build') {
      this.setCursor('crosshair');
      const def = ROOM_DEFS[t.id];
      // shaft end handles
      if (def.lift && c) {
        const h = this.app.sim.query.hit(c.floor, c.x);
        const s = h.shaftId >= 0 ? this.app.sim.query.shaft(h.shaftId) : null;
        if (s && (c.floor === s.top || c.floor === s.bottom)) {
          const top = c.floor === s.top;
          cur.handles = [{ x: s.x * TILE_PX, y: top ? cellTop(s.top) : cellTop(s.bottom) + FLOOR_PX, w: s.w * TILE_PX, dir: top ? 1 : -1 }];
          this.setCursor('ns-resize');
          cur.ghost = null;
          cur.label = null;
          if (this.app.view.ghost) this.app.setView({ ghost: null });
          this.setHint(`Drag the ${top ? 'top' : 'bottom'} of ${this.shaftName(s)} (${floorName(s.bottom)}–${floorName(s.top)}) up or down to stretch or shorten it`);
          return;
        }
      }
      this.setHint(null);
      this.updateHoverGhost(c, t.id, guide);
      return;
    }
    this.setHint(null);
    cur.ghost = null;
    cur.label = null;
    if (this.app.view.ghost) this.app.setView({ ghost: null });
    const h = this.hitAt(c);
    if (t.kind === 'demolish') {
      this.setCursor(h ? 'crosshair' : 'not-allowed');
      if (h) { const b = this.boxOf(h); if (b) cur.hoverBox = { ...b, color: 0xff4d6d }; }
    } else if (t.kind === 'rent') {
      const rentable = h?.kind === 'room' && this.rentable(h.id);
      this.setCursor(rentable ? 'cell' : 'not-allowed');
      if (rentable) { const b = this.boxOf(h); if (b) cur.hoverBox = { ...b, color: RENT_COLORS[this.app.view.rentBrush] }; }
    } else if (t.kind === 'eyedropper') {
      this.setCursor(h ? 'copy' : 'not-allowed');
      if (h) { const b = this.boxOf(h); if (b) cur.hoverBox = { ...b, color: 0xffd45a }; }
    } else {
      // inspect: a hand over the open tower says "drag to move"; a pointer over things says "click me"
      const w = this.cam.toWorld(sx, sy);
      const pid = this.d.people.pick(w.x, w.y, this.personRadius());
      this.setCursor(pid >= 0 || h ? 'pointer' : 'grab');
      if (pid < 0 && h) { const b = this.boxOf(h); if (b) cur.hoverBox = { ...b, color: 0xffffff }; }
    }
  }

  private rentable(roomId: number): boolean {
    const r = this.app.sim.query.room(roomId);
    if (!r) return false;
    const d = ROOM_DEFS[r.kind];
    return !!(d.rentable || d.hotel || d.commercial);
  }

  // ───────────────────────── build ─────────────────────────

  private buildDef(id?: BuildableId): { id: BuildableId; w: number; h: number; shaft: boolean; concourse: boolean } | null {
    const t = this.tool;
    const kind = id ?? (t.kind === 'build' ? t.id : null);
    if (!kind) return null;
    const def = ROOM_DEFS[kind];
    return { id: kind, w: def.w, h: def.h, shaft: isShaftKind(kind), concourse: kind === 'concourse' };
  }

  /** Where a press (no drag) puts things: the whole outline for a lobby or lift guide, the guide's slot for rooms. */
  private clickSpec(
    b: { id: BuildableId; w: number; shaft: boolean; concourse: boolean },
    c: { floor: number; x: number },
    g: Guide | null,
  ): { xs: number[]; w?: number; bottom?: number; top?: number; floor: number } {
    if (b.shaft) {
      if (g) return { xs: [g.x], floor: g.floor, bottom: g.floor, top: g.floor + Math.max(1, g.h - 1) };
      const sp = shaftSpan(c.floor, c.floor + 1, MIN_FLOOR, MAX_FLOOR);
      return { xs: [snapLeft(c.x, b.w)], floor: sp.bottom, bottom: sp.bottom, top: sp.top };
    }
    if (b.concourse) {
      if (g) return { xs: [g.x], w: g.w, floor: g.floor };
      const s = stretchSpan(c.x, c.x, false);
      return { xs: [s.x], w: s.w, floor: c.floor };
    }
    if (g) return { xs: [this.guideSlot(g, b.w, c.x)], floor: g.floor };
    return { xs: [snapLeft(c.x, b.w)], floor: c.floor };
  }

  /** Left x of the guide slot (a room-wide cell of the outline) under tile `x`. */
  private guideSlot(g: Guide, w: number, x: number): number {
    const n = Math.max(1, Math.floor(g.w / w));
    const i = Math.min(n - 1, Math.max(0, Math.floor((x - g.x) / w)));
    return g.x + i * w;
  }

  /** Query the ghost for the pointer tile (not dragging). */
  private updateHoverGhost(c: { floor: number; x: number } | null, id: BuildableId, guide: Guide | null): void {
    const b = this.buildDef(id);
    if (!b || !c) { this.d.cursor.ghost = null; this.d.cursor.label = null; if (this.app.view.ghost) this.app.setView({ ghost: null }); return; }
    this.applyGhost(b, this.clickSpec(b, c, guide), false);
  }

  private applyGhost(
    b: { id: BuildableId; w: number; h: number; shaft: boolean },
    spec: { xs: number[]; w?: number; bottom?: number; top?: number; floor: number },
    force: boolean,
  ): void {
    const key = `${b.id}|${spec.floor}|${spec.xs.join(',')}|${spec.w ?? ''}|${spec.bottom ?? ''}|${spec.top ?? ''}`;
    if (!force && key === this.ghostKey && !this.ghostNeed) return;
    this.ghostKey = key;
    this.ghostNeed = false;
    this.lastGhostMs = performance.now();
    const res = this.app.sim.query.ghost({ kind: b.id, floor: spec.floor, xs: spec.xs, w: spec.w, bottom: spec.bottom, top: spec.top });
    this.ghostResults = res;
    const items: GhostItem[] = res.map((r) => ({ x: r.x, floor: r.floor, w: r.w, h: r.h, ok: r.ok, bottom: spec.bottom, top: spec.top }));
    this.d.cursor.ghost = { kind: b.id, items } satisfies GhostDraw;
    // publish: first failure (reason) else the last placement with the running total
    const bad = res.find((r) => !r.ok);
    const pub = bad ?? res[res.length - 1];
    this.d.cursor.label = this.ghostLabel(b.id, res, spec);
    const prev = this.app.view.ghost;
    if (pub && (!prev || prev.x !== pub.x || prev.floor !== pub.floor || prev.ok !== pub.ok || prev.text !== pub.text || prev.runningCost !== pub.runningCost || prev.w !== pub.w)) {
      this.app.setView({ ghost: bad ? { ...bad, runningCost: res[res.length - 1]!.runningCost } : pub });
    }
  }

  /** The tag next to the ghost: the price when it fits, the reason when it does not. */
  private ghostLabel(id: BuildableId, res: GhostResult[], spec: { bottom?: number; top?: number }): CursorView['label'] {
    if (!res.length) return null;
    const bad = res.find((r) => !r.ok);
    const ok = res.filter((r) => r.ok);
    let x0 = Infinity, x1 = -Infinity, top = Infinity, bottom = -Infinity;
    for (const r of res) {
      x0 = Math.min(x0, r.x); x1 = Math.max(x1, r.x + r.w);
      const t = spec.top !== undefined ? spec.top : r.floor + Math.max(1, ROOM_DEFS[id].h || r.h) - 1;
      top = Math.min(top, cellTop(t));
      bottom = Math.max(bottom, cellTop((spec.bottom ?? r.floor) - 1));
    }
    // inside a tutorial outline its own label sits on top: put the price tag under the ghost instead
    const g = this.app.view.guide;
    const underGuide = !!g && x1 > g.x && x0 < g.x + g.w && Math.abs(top - cellTop(g.floor + Math.max(1, g.h) - 1)) < FLOOR_PX * 0.75;
    const name = ROOM_DEFS[id].name;
    const why = bad ? firstSentence(bad.text) : '';
    let text: string;
    if (bad && ok.length === 0) text = why;
    else if (bad) text = `${ok.length} of ${res.length} fit · ${dollars(ok.reduce((a, r) => a + r.cost, 0))} · ${why}`;
    else if (res.length > 1) text = `${res.length} × ${name} · ${dollars(res[res.length - 1]!.runningCost)}`;
    else if (spec.bottom !== undefined && spec.top !== undefined) text = `${name} ${floorName(spec.bottom)}–${floorName(spec.top)} · ${dollars(res[0]!.cost)}`;
    else text = `${name} · ${dollars(res[0]!.cost)}`;
    // a drag: the tag follows the end being dragged (a tall lift's top can be far off screen)
    let x = ((x0 + x1) / 2) * TILE_PX;
    let y = top;
    if (this.mode === 'build' && this.moved && this.buildCur && this.buildAnchor) {
      if (spec.bottom !== undefined && spec.top !== undefined && this.buildCur.floor < this.buildAnchor.floor) y = cellTop(spec.bottom);
      else if (spec.bottom === undefined && res.length > 1) x = (this.buildCur.x < this.buildAnchor.x ? x0 + 3 : x1 - 3) * TILE_PX;
    }
    return { text, ok: !bad, x, y, ...(underGuide ? { below: bottom } : {}) };
  }

  private beginBuild(sx: number, sy: number, c: { floor: number; x: number } | null, guide: Guide | null): boolean {
    const b = this.buildDef();
    if (!b) return false;
    const cc = c ?? this.cellClamped(sx, sy);
    if (b.shaft && !guide) {
      // resize an existing shaft by its end?
      const h = this.app.sim.query.hit(cc.floor, cc.x);
      const s = h.shaftId >= 0 ? this.app.sim.query.shaft(h.shaftId) : null;
      if (s && (cc.floor === s.top || cc.floor === s.bottom)) {
        this.resize = { id: s.id, end: cc.floor === s.top ? 'top' : 'bottom', kind: s.kind, bottom: s.bottom, top: s.top, x: s.x, w: s.w, nb: s.bottom, nt: s.top };
        this.mode = 'resize';
        this.d.cursor.handles = [];
        this.setCursor('ns-resize');
        return true;
      }
    }
    this.buildGuide = guide;
    // in a guide, the run starts where the outline says (a lift from its bottom floor, rooms on its slots)
    this.buildAnchor = guide ? { floor: guide.floor, x: b.shaft ? guide.x : b.concourse ? cc.x : this.guideSlot(guide, b.w, cc.x) } : cc;
    this.buildCur = this.buildAnchor;
    this.leftStart = false;
    this.mode = 'build';
    this.setCursor('crosshair');
    this.dragBuild(sx, sy);
    return true;
  }

  private dragBuild(sx: number, sy: number): void {
    const b = this.buildDef();
    const a = this.buildAnchor;
    if (!b || !a) return;
    const g = this.buildGuide;
    const c = this.cellClamped(sx, sy);
    this.buildCur = c;
    this.setHover(c);
    if (this.moved && c.x !== a.x) this.leftStart = true;
    // until the press has moved past the click slop it is a click: the default placement at the press point.
    // A lobby stays the click placement until the pointer reaches another tile (a nudge inside the pressed
    // tile is still a click); from then on it is exactly the tiles dragged over, the pressed one included.
    if (!this.moved || (b.concourse && !this.leftStart)) {
      this.applyGhost(b, this.clickSpec(b, a, g), false);
      return;
    }
    if (b.shaft) {
      const sp = shaftSpan(a.floor, g ? Math.max(c.floor, a.floor + 1) : c.floor, MIN_FLOOR, MAX_FLOOR);
      this.applyGhost(b, { xs: [g ? a.x : snapLeft(a.x, b.w)], floor: sp.bottom, bottom: sp.bottom, top: sp.top }, false);
    } else if (b.concourse) {
      const s = stretchSpan(a.x, c.x, true);
      this.applyGhost(b, { xs: [s.x], w: s.w, floor: a.floor }, false);
    } else {
      const xs = g ? runXs(a.x + Math.floor(b.w / 2), c.x, b.w) : runXs(a.x, c.x, b.w);
      this.applyGhost(b, { xs, floor: a.floor }, false);
    }
  }

  private finishBuild(sx: number, sy: number): void {
    const b = this.buildDef();
    const a = this.buildAnchor;
    if (!b || !a) { this.abortAction(); return; }
    this.dragBuild(sx, sy);
    const res = this.ghostResults;
    const single = res.length === 1;
    const keepTool = !b.shaft || this.shift;
    const it = this.d.cursor.ghost?.items[0];
    for (const r of res) {
      if (!r.ok && !single) continue;
      if (b.shaft) {
        this.app.run({ type: 'placeShaft', kind: b.id as ShaftKind, x: r.x, bottom: it?.bottom ?? r.floor, top: it?.top ?? r.floor + 1 }, 'canvas');
      } else if (b.concourse) {
        this.app.run({ type: 'placeRoom', kind: 'concourse', floor: r.floor, x: r.x, w: r.w }, 'canvas');
      } else {
        this.app.run({ type: 'placeRoom', kind: b.id as Exclude<BuildableId, ShaftKind>, floor: r.floor, x: r.x }, 'canvas');
      }
    }
    this.buildAnchor = null;
    this.buildCur = null;
    this.buildGuide = null;
    this.ghostNeed = true;
    this.ghostKey = '';
    this.d.cursor.ghost = null;
    this.d.cursor.label = null;
    if (!keepTool && this.tool.kind === 'build' && this.tool.id === b.id) this.app.setView({ tool: { kind: 'inspect' }, ghost: null });
    // refresh the ghost under the cursor for the next placement
    this.cx = sx;
    this.cy = sy;
    if (this.inside) this.refreshHover();
  }

  // ───────────────────────── resize shaft ─────────────────────────

  private dragResize(sx: number, sy: number): void {
    const r = this.resize;
    if (!r) return;
    const c = this.cellClamped(sx, sy);
    this.setHover(c);
    let nb = r.bottom;
    let nt = r.top;
    if (this.moved) {
      if (r.end === 'top') nt = Math.max(r.bottom + 1, Math.min(MAX_FLOOR, c.floor));
      else nb = Math.min(r.top - 1, Math.max(MIN_FLOOR, c.floor));
    }
    r.nb = nb;
    r.nt = nt;
    const res = this.app.sim.check({ type: 'resizeShaft', shaftId: r.id, bottom: nb, top: nt });
    const ok = res.ok;
    const gr: GhostResult = {
      x: r.x, floor: nb, w: r.w, h: nt - nb + 1, ok, reason: res.ok ? null : res.reason, text: res.text,
      cost: res.ok ? res.cost : 0, runningCost: res.ok ? res.cost : 0,
    };
    this.d.cursor.ghost = { kind: r.kind, items: [{ x: r.x, floor: nb, w: r.w, h: nt - nb + 1, ok, bottom: nb, top: nt }] };
    const sh = this.app.sim.query.shaft(r.id);
    const nm = sh ? this.shaftName(sh) : ROOM_DEFS[r.kind].name;
    const same = nb === r.bottom && nt === r.top;
    const grow = nt - nb > r.top - r.bottom;
    this.setHint(same ? `${nm}: drag to a new ${r.end} floor` : `${grow ? 'Stretch' : 'Shorten'} ${nm} to ${floorName(nb)}–${floorName(nt)}`);
    this.d.cursor.label = {
      text: same ? `${nm}: drag up or down` : ok ? `${floorName(nb)}–${floorName(nt)} · ${res.cost < 0 ? `refund ${dollars(-res.cost)}` : dollars(res.cost)}` : firstSentence(res.text),
      ok: ok || same, x: (r.x + r.w / 2) * TILE_PX, y: cellTop(nt),
    };
    const prev = this.app.view.ghost;
    if (!prev || prev.floor !== gr.floor || prev.h !== gr.h || prev.ok !== gr.ok || prev.text !== gr.text) this.app.setView({ ghost: gr });
  }

  private finishResize(): void {
    const r = this.resize;
    this.resize = null;
    this.d.cursor.ghost = null;
    this.d.cursor.label = null;
    this.app.setView({ ghost: null, hint: null });
    if (!r) return;
    if (r.nb !== r.bottom || r.nt !== r.top) this.app.run({ type: 'resizeShaft', shaftId: r.id, bottom: r.nb, top: r.nt }, 'canvas');
    this.ghostNeed = true;
    if (this.inside) this.refreshHover();
  }

  // ───────────────────────── sweep (demolish / rent) ─────────────────────────

  private sweepTo(sx: number, sy: number): void {
    // a shaky click must not sweep into the neighbour: only the pressed spot counts until it is a drag
    if (!this.moved) { sx = this.downAt.x; sy = this.downAt.y; }
    const last = this.sweepLast ?? { x: sx, y: sy };
    const dist = Math.hypot(sx - last.x, sy - last.y);
    const steps = Math.max(1, Math.ceil(dist / Math.max(4, (TILE_PX * this.cam.zoom) / 2)));
    const rent = this.tool.kind === 'rent';
    for (let i = 1; i <= steps; i++) {
      const x = last.x + ((sx - last.x) * i) / steps;
      const y = last.y + ((sy - last.y) * i) / steps;
      const h = this.hitAt(this.cellAt(x, y));
      if (!h) continue;
      if (h.kind === 'room') {
        if (rent && !this.rentable(h.id)) continue;
        this.sweepRooms.add(h.id);
      } else if (!rent) this.sweepShafts.add(h.id);
    }
    this.sweepLast = { x: sx, y: sy };
    this.setHover(this.cellAt(sx, sy));
    this.refreshSweepHighlights();
    if (!rent) this.setHint(this.sweepHint());
  }

  /** Status-bar line while a demolish drag is under way: what it holds so far, the refund, and what happens to the floor. */
  private sweepHint(): string | null {
    const rooms = this.sweepRooms.size, lifts = this.sweepShafts.size;
    if (!rooms && !lifts) return null;
    const q = this.app.sim.query;
    let refund = 0;
    for (const id of this.sweepRooms) { const r = q.room(id); if (r) refund += Math.round(r.cost * 0.4); }
    for (const id of this.sweepShafts) { const sh = q.shaft(id); if (sh) refund += Math.round(sh.cost * 0.4); }
    const count = (k: number, one: string, many: string): string => (k === 1 ? `1 ${one}` : `${k} ${many}`);
    const what = [rooms ? count(rooms, 'room', 'rooms') : '', lifts ? count(lifts, 'lift', 'lifts') : ''].filter(Boolean).join(' and ');
    return `Demolish ${what}: refund about ${formatMoney(refund)}. Where something stands on them the floor stays to hold it up. Let go to demolish, Esc to cancel.`;
  }

  /**
   * The order a demolish drag runs in: above ground the top floor first, below ground the deepest first, the street
   * last, so what rests on something always goes before the thing it rests on.
   */
  private sweepOrder(): ({ kind: 'room' | 'shaft'; id: number })[] {
    const q = this.app.sim.query;
    const out: { kind: 'room' | 'shaft'; id: number; lo: number; hi: number }[] = [];
    for (const id of this.sweepRooms) { const r = q.room(id); if (r) out.push({ kind: 'room', id, lo: r.floor, hi: r.floor + r.h - 1 }); }
    for (const id of this.sweepShafts) { const sh = q.shaft(id); if (sh) out.push({ kind: 'shaft', id, lo: sh.bottom, hi: sh.top }); }
    return sortForDemolish(out);
  }

  private refreshSweepHighlights(): void {
    const rent = this.tool.kind === 'rent';
    const color = rent ? RENT_COLORS[this.app.view.rentBrush] : 0xff4d6d;
    const out: Highlight[] = [];
    for (const id of this.sweepRooms) { const b = this.boxOf({ kind: 'room', id }); if (b) out.push({ ...b, color, alpha: 0.38 }); }
    for (const id of this.sweepShafts) { const b = this.boxOf({ kind: 'shaft', id }); if (b) out.push({ ...b, color, alpha: 0.38 }); }
    this.d.cursor.highlights = out;
  }

  private finishSweep(): void {
    const rent = this.tool.kind === 'rent';
    if (rent) {
      const ids = [...this.sweepRooms];
      if (ids.length) {
        const level = this.app.view.rentBrush;
        const res = this.app.run({ type: 'setRent', roomIds: ids, level }, 'canvas');
        if (res.ok) {
          const name = level.charAt(0).toUpperCase() + level.slice(1);
          this.app.emit({ type: 'toast', text: `Rent set to ${name} on ${ids.length} room${ids.length === 1 ? '' : 's'}.`, severity: 'good' });
        }
      }
    } else if (this.sweepRooms.size + this.sweepShafts.size === 0) {
      // a press on bare floor: say what it is and why there is nothing to take away
      const c = this.cellAt(this.downAt.x, this.downAt.y);
      const bare = c ? this.app.sim.query.bareFloor(c.floor, c.x) : null;
      if (bare) this.app.emit({ type: 'toast', text: bare.text, severity: 'info' });
    } else {
      for (const t of this.sweepOrder()) {
        this.app.run(t.kind === 'room' ? { type: 'demolishRoom', roomId: t.id } : { type: 'demolishShaft', shaftId: t.id }, 'canvas');
      }
    }
    this.setHint(null);
    this.sweepRooms.clear();
    this.sweepShafts.clear();
    this.sweepLast = null;
    this.d.cursor.highlights = [];
    // what is under the pointer changed (room gone, or the hover box still sits where the sweep began)
    this.updateHover(this.cx, this.cy, this.cellAt(this.cx, this.cy));
  }

  // ───────────────────────── per frame ─────────────────────────

  /**
   * Keep the camera near what is built: the view may rise a good way above the roof (to plan and to drag
   * lifts up) but never so far that the tower is lost in empty sky. Eased so a demolition never jerks it.
   */
  private updateLimit(dtMs: number): void {
    const s = this.app.sim.state;
    const sig = `${s.rooms.length}|${s.shafts.length}`;
    let top = 0;
    if (sig !== this.limitSig || Number.isNaN(this.limitTop)) {
      for (const r of s.rooms) top = Math.max(top, r.floor + r.h - 1);
      for (const sh of s.shafts) top = Math.max(top, sh.top);
      this.limitSig = sig;
      this.limitTarget = cellTop(Math.min(MAX_FLOOR, Math.max(22, top + 16)));
    }
    // a drag that is building upward may go to the top of the lot
    const target = this.mode === 'build' || this.mode === 'resize' ? this.cam.bounds.y0 : this.limitTarget;
    if (Number.isNaN(this.limitTop)) this.limitTop = target;
    else if (target < this.limitTop) this.limitTop = target; // growing: at once
    else {
      // shrinking: never below what is on screen right now, then ease down
      const viewTop = this.cam.cy - this.cam.viewH / (2 * this.cam.zoom);
      const k = 1 - Math.exp(-dtMs / 400);
      this.limitTop = Math.min(target, Math.max(this.limitTop + (target - this.limitTop) * k, Math.min(target, viewTop)));
    }
    this.cam.limit = { x0: -Infinity, x1: Infinity, y0: this.limitTop, y1: Infinity };
  }
  private limitTarget = 0;

  /** Is the pointer over an interface panel (not the canvas)? One hit test per pointer position, not per frame. */
  private pointerOverPanel(): boolean {
    if (!this.inWindow || typeof document.elementFromPoint !== 'function') return false;
    const o = this.overPanel;
    if (o.x !== this.winX || o.y !== this.winY) {
      const el = document.elementFromPoint(this.winX, this.winY);
      o.x = this.winX;
      o.y = this.winY;
      o.over = !!el && el !== this.d.canvas;
    }
    return o.over;
  }

  /**
   * While dragging a build, a lift end or a sweep near (or past) the edge of the view, scroll the view along.
   * The speed eases in (no lurch when the pointer touches the edge) and eases out quickly when it leaves.
   */
  private autoScroll(dtMs: number): void {
    const dt = Math.min(0.05, Math.max(0, dtMs / 1000));
    const active = (this.mode === 'build' || this.mode === 'resize' || this.mode === 'sweep') && this.moved;
    if (!active) { this.autoV.x = this.autoV.y = 0; return; }
    const b = this.mode === 'build' ? this.buildDef() : null;
    // a room run stays on its floor and a lift only moves vertically: scroll only along that axis
    const axisX = this.mode === 'sweep' || (b !== null && !b.shaft);
    const axisY = this.mode === 'sweep' || this.mode === 'resize' || (b !== null && b.shaft);
    let ex = axisX ? edgePush(this.cx, this.cam.viewW) : 0;
    let ey = axisY ? edgePush(this.cy, this.cam.viewH) : 0;
    // over an interface panel (palette, rail, HUD, status bar) the tower beneath is hidden: scroll toward that side
    if (!ex && !ey && this.pointerOverPanel()) {
      if (axisX) ex = this.cx < this.cam.viewW * 0.3 ? -0.7 : this.cx > this.cam.viewW * 0.7 ? 0.7 : 0;
      if (axisY) ey = this.cy < this.cam.viewH * 0.3 ? -0.7 : this.cy > this.cam.viewH * 0.7 ? 0.7 : 0;
    }
    // only toward where the drag is heading: a lift pressed near the bottom edge and dragged up must not scroll down
    if ((ex < 0 && this.cx >= this.downAt.x) || (ex > 0 && this.cx <= this.downAt.x)) ex = 0;
    if ((ey < 0 && this.cy >= this.downAt.y) || (ey > 0 && this.cy <= this.downAt.y)) ey = 0;
    this.autoV.x = easeSpeed(this.autoV.x, ex * AUTO_SPEED, dt);
    this.autoV.y = easeSpeed(this.autoV.y, ey * AUTO_SPEED, dt);
    if (!this.autoV.x && !this.autoV.y) return;
    this.cam.cx += (this.autoV.x * dt) / this.cam.zoom;
    this.cam.cy += (this.autoV.y * dt) / this.cam.zoom;
    this.cam.clamp();
    this.afterCameraMove();
  }

  /** Edge pan (setting): the pointer at the very edge of the window glides the view, easing in and out. */
  private edgePan(dtMs: number): void {
    const v = this.app.view;
    const dt = Math.min(0.05, Math.max(0, dtMs / 1000));
    let ex = 0;
    let ey = 0;
    if (v.settings.edgePan && v.screen === 'game' && this.inWindow && this.mode === 'none' && this.ptrs.size === 0 && !this.cam.isFollowing && document.hasFocus()) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      // over the open tower a generous margin; over interface panels only the outermost pixels
      const m = this.inside ? 22 : 6;
      ex = this.winX < m ? -1 : this.winX > w - m ? 1 : 0;
      ey = this.winY < m ? -1 : this.winY > h - m ? 1 : 0;
    }
    this.edgeV.x = easeSpeed(this.edgeV.x, ex * 700, dt);
    this.edgeV.y = easeSpeed(this.edgeV.y, ey * 700, dt);
    if (!this.edgeV.x && !this.edgeV.y) return;
    this.cam.cx += (this.edgeV.x * dt) / this.cam.zoom;
    this.cam.cy += (this.edgeV.y * dt) / this.cam.zoom;
    this.cam.clamp();
  }

  frame(dtMs: number): void {
    const v = this.app.view;
    // tool changed from outside (UI): drop any half-finished action and stale ghost
    if (v.tool !== this.lastTool) {
      this.lastTool = v.tool;
      if (this.mode === 'build' || this.mode === 'resize' || this.mode === 'sweep') { this.abortAction(); this.mode = 'none'; }
      this.ghostNeed = true;
      this.ghostKey = '';
      this.d.cursor.highlights = [];
      if (v.tool.kind !== 'build') { this.d.cursor.ghost = null; this.d.cursor.label = null; if (v.ghost) this.app.setView({ ghost: null }); }
      if (this.mode !== 'pan') this.setCursor('');
      if (this.inside && this.mode === 'none') this.refreshHover();
    }
    // refresh the hover ghost occasionally so cash/occupancy changes show
    if (this.mode === 'none' && (v.tool.kind === 'build' || v.guide) && this.inside && performance.now() - this.lastGhostMs > 400) {
      this.ghostNeed = true;
      this.refreshHover();
    }
    if (this.mode === 'sweep') this.refreshSweepHighlights();
    // (the camera easing, gliding or following under a still pointer is handled by camera.onMove, after the
    // camera has moved for this frame, so the ghost is never a frame behind the view)
    // the part of the view not covered by the HUD, the palette, the right rail and the status bar (roughly)
    {
      const vr = this.cam.visible();
      const w = vr.x1 - vr.x0, h = vr.y1 - vr.y0;
      this.d.cursor.viewRect = { x0: vr.x0 + w * 0.24, x1: vr.x1 - w * 0.26, y0: vr.y0 + h * 0.12, y1: vr.y1 - h * 0.12 };
    }
    if (v.screen === 'game') this.updateLimit(dtMs);
    else this.cam.limit = null;
    this.autoScroll(dtMs);
    this.edgePan(dtMs);
    this.cam.keyBoost = this.shift;
  }

  /** Test hook: current mode name. */
  get modeName(): string { return this.mode; }
}

const isEditable = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
};

/**
 * Demolish order for a drag: things reaching above ground go top floor first, things below ground deepest first, and
 * things on the street level only go last; ties keep the order they were swept in.
 */
export function sortForDemolish<T extends { lo: number; hi: number }>(items: readonly T[]): T[] {
  const key = (t: T): [number, number] => (t.hi >= 1 ? [0, -t.hi] : t.lo <= -1 ? [1, t.lo] : [2, 0]);
  return items.map((t, i) => ({ t, i, k: key(t) }))
    .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.i - b.i)
    .map((e) => e.t);
}
