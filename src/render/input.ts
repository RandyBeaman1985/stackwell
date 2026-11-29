// Canvas input: camera control (wheel/pinch zoom to cursor, pan, keys, edge pan) and tool actions
// (build with ghost + drag runs, demolish sweep, inspect/select/follow, rent paint, eyedropper) -> app commands.
import type { App } from '../app/contract';
import type { BuildableId, GhostResult, ShaftKind } from '../sim';
import { LOT_W, MAX_FLOOR, MIN_FLOOR, ROOM_DEFS, isShaftKind } from '../sim';
import type { Camera } from './camera';
import type { CursorView, GhostDraw, GhostItem, Highlight } from './cursor';
import { FLOOR_PX, TILE_PX, cellTop, worldToCell } from './geom';
import { runXs, shaftSpan, snapLeft, stretchSpan } from './logic';
import type { PeopleView } from './people';

const DRAG_PX = 5;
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

export interface InputDeps {
  app: App;
  canvas: HTMLCanvasElement;
  camera: Camera;
  people: PeopleView;
  cursor: CursorView;
}

const floorName = (f: number): string => (f < 0 ? `B${-f}` : f === 0 ? 'Ground' : `F${f}`);

const isEditable = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
};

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
  // build drag
  private buildAnchor: { floor: number; x: number } | null = null;
  private buildCur: { floor: number; x: number } | null = null;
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

  constructor(private d: InputDeps) {
    const c = d.canvas;
    const on = (el: HTMLElement | Window, t: string, fn: (e: never) => void, opt?: AddEventListenerOptions): void => {
      el.addEventListener(t, fn as EventListener, opt);
      this.offs.push(() => el.removeEventListener(t, fn as EventListener, opt));
    };
    c.style.touchAction = 'none';
    on(c, 'pointerdown', (e: PointerEvent) => this.down(e));
    on(c, 'pointermove', (e: PointerEvent) => this.move(e));
    on(c, 'pointerup', (e: PointerEvent) => this.up(e));
    on(c, 'pointercancel', (e: PointerEvent) => this.cancelPtr(e));
    on(c, 'pointerleave', () => {
      this.inside = false;
      if (this.ptrs.size === 0) { this.setHover(null); this.setHint(null); this.d.cursor.handles = []; this.d.cursor.hoverBox = null; }
    });
    on(c, 'pointerenter', (e: PointerEvent) => { const p = this.local(e); this.cx = p.x; this.cy = p.y; this.inside = true; });
    on(c, 'contextmenu', (e: Event) => e.preventDefault());
    on(c, 'wheel', (e: WheelEvent) => this.wheel(e), { passive: false });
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
    this.offs.push(d.app.on('command', () => { this.ghostNeed = true; }));
  }

  destroy(): void {
    for (const o of this.offs) o();
    this.offs.length = 0;
    this.d.canvas.style.cursor = '';
    this.d.camera.keyX = this.d.camera.keyY = 0;
  }

  // ───────────────────────── helpers ─────────────────────────

  private get app(): App { return this.d.app; }
  private get cam(): Camera { return this.d.camera; }
  private get tool(): App['view']['tool'] { return this.app.view.tool; }

  private local(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const r = this.d.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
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

  // ───────────────────────── pointer events ─────────────────────────

  private down(e: PointerEvent): void {
    const p = this.local(e);
    try { this.d.canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    this.shift = e.shiftKey;
    this.ptrs.set(e.pointerId, { id: e.pointerId, x: p.x, y: p.y, type: e.pointerType, button: e.button, startX: p.x, startY: p.y });
    this.cx = p.x;
    this.cy = p.y;
    this.inside = true;
    if (this.d.canvas.tabIndex < 0) this.d.canvas.tabIndex = 0;
    // second finger: pinch/pan, aborting any one-finger action
    const touches = [...this.ptrs.values()].filter((q) => q.type === 'touch');
    if (touches.length >= 2) {
      this.abortAction();
      const [a, b] = touches as [Ptr, Ptr];
      this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: this.cam.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      this.mode = 'pinch';
      this.cam.dragging = true;
      this.app.setView({ follow: null });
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
      this.mode = 'pending';
      this.pendingButton = 1;
      this.rightPan = true;
      this.d.canvas.style.cursor = 'grabbing';
      return;
    }
    if (e.button !== 0) return;
    this.rightPan = false;
    this.pendingButton = 0;
    const t = this.tool;
    const c = this.cellAt(p.x, p.y);
    if (t.kind === 'build') {
      if (this.beginBuild(p.x, p.y, c)) return;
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
    if (this.mode === 'pending' && ptr) {
      if (Math.hypot(p.x - ptr.startX, p.y - ptr.startY) > DRAG_PX) {
        this.mode = 'pan';
        this.cam.dragging = true;
        this.cam.stop();
        this.moveSamples.length = 0;
        this.app.setView({ follow: null });
        this.d.canvas.style.cursor = 'grabbing';
      }
    }
    if (this.mode === 'pan') {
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
        this.mode = this.ptrs.size ? 'none' : 'none';
      }
      return;
    }
    if (!ptr) return;
    const mode = this.mode;
    this.mode = 'none';
    this.cam.dragging = false;
    this.d.canvas.style.cursor = '';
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
      if (ptr.button === 0) this.click(p.x, p.y);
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
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const dy = e.deltaY * unit;
    const factor = Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0016));
    this.cam.zoomAt(p.x, p.y, factor);
  }

  // ───────────────────────── keyboard ─────────────────────────

  /**
   * Key ownership: this controller owns only the camera keys (WASD / arrows, held) and Escape while a
   * drag is in progress. Everything else (Space = pause, Escape = cancel tool / selection / menu, tool
   * and panel hotkeys) belongs to the app's keymap (src/app/keys.ts), so no key ever fires twice.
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
    if (!this.keysDown.delete(k)) return;
    this.syncKeys();
  }

  private syncKeys(): void {
    const kd = this.keysDown;
    const x = (kd.has('arrowright') || kd.has('d') ? 1 : 0) - (kd.has('arrowleft') || kd.has('a') ? 1 : 0);
    const y = (kd.has('arrowdown') || kd.has('s') ? 1 : 0) - (kd.has('arrowup') || kd.has('w') ? 1 : 0);
    this.cam.keyX = x;
    this.cam.keyY = y;
    this.cam.keyBoost = this.shift;
    if (x || y) this.app.setView({ follow: null });
  }

  private blur(): void {
    this.keysDown.clear();
    this.cam.keyX = this.cam.keyY = 0;
    this.abortAction();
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
    this.resize = null;
    this.sweepRooms.clear();
    this.sweepShafts.clear();
    this.d.cursor.highlights = [];
    this.d.cursor.handles = [];
    this.ghostNeed = true;
    this.ghostKey = '';
    this.d.cursor.ghost = null;
    if (this.app.view.ghost) this.app.setView({ ghost: null });
    this.setHint(null);
    this.cam.dragging = false;
    this.d.canvas.style.cursor = '';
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
    const canvas = this.d.canvas;
    if (t.kind === 'build') {
      canvas.style.cursor = 'crosshair';
      const def = ROOM_DEFS[t.id];
      // shaft end handles
      if (def.lift && c) {
        const h = this.app.sim.query.hit(c.floor, c.x);
        const s = h.shaftId >= 0 ? this.app.sim.query.shaft(h.shaftId) : null;
        if (s && (c.floor === s.top || c.floor === s.bottom)) {
          const top = c.floor === s.top;
          cur.handles = [{ x: s.x * TILE_PX, y: top ? cellTop(s.top) : cellTop(s.bottom) + FLOOR_PX, w: s.w * TILE_PX, dir: top ? 1 : -1 }];
          canvas.style.cursor = 'ns-resize';
          cur.ghost = null;
          if (this.app.view.ghost) this.app.setView({ ghost: null });
          this.setHint(`Drag the ${top ? 'top' : 'bottom'} of ${this.shaftName(s)} (${floorName(s.bottom)}–${floorName(s.top)}) up or down to stretch or shorten it`);
          return;
        }
      }
      this.setHint(null);
      this.updateHoverGhost(c);
      return;
    }
    this.setHint(null);
    cur.ghost = null;
    if (this.app.view.ghost) this.app.setView({ ghost: null });
    const h = this.hitAt(c);
    if (t.kind === 'demolish') {
      canvas.style.cursor = h ? 'crosshair' : '';
      if (h) { const b = this.boxOf(h); if (b) cur.hoverBox = { ...b, color: 0xff4d6d }; }
    } else if (t.kind === 'rent') {
      canvas.style.cursor = h?.kind === 'room' ? 'cell' : '';
      if (h?.kind === 'room') { const b = this.boxOf(h); if (b) cur.hoverBox = { ...b, color: RENT_COLORS[this.app.view.rentBrush] }; }
    } else if (t.kind === 'eyedropper') {
      canvas.style.cursor = h ? 'copy' : '';
      if (h) { const b = this.boxOf(h); if (b) cur.hoverBox = { ...b, color: 0xffd45a }; }
    } else {
      // inspect
      const w = this.cam.toWorld(sx, sy);
      const pid = this.d.people.pick(w.x, w.y, this.personRadius());
      canvas.style.cursor = pid >= 0 || h ? 'pointer' : '';
      if (pid < 0 && h) { const b = this.boxOf(h); if (b) cur.hoverBox = { ...b, color: 0xffffff }; }
    }
  }

  // ───────────────────────── build ─────────────────────────

  private buildDef(): { id: BuildableId; w: number; h: number; shaft: boolean; concourse: boolean } | null {
    const t = this.tool;
    if (t.kind !== 'build') return null;
    const def = ROOM_DEFS[t.id];
    return { id: t.id, w: def.w, h: def.h, shaft: isShaftKind(t.id), concourse: t.id === 'concourse' };
  }

  /** Query the ghost for the pointer tile (not dragging). */
  private updateHoverGhost(c: { floor: number; x: number } | null): void {
    const b = this.buildDef();
    if (!b || !c) { this.d.cursor.ghost = null; if (this.app.view.ghost) this.app.setView({ ghost: null }); return; }
    let spec: { xs: number[]; w?: number; bottom?: number; top?: number; floor: number };
    if (b.shaft) {
      const left = snapLeft(c.x, b.w);
      const sp = shaftSpan(c.floor, c.floor + 1, MIN_FLOOR, MAX_FLOOR);
      spec = { xs: [left], floor: sp.bottom, bottom: sp.bottom, top: sp.top };
    } else if (b.concourse) {
      const s = stretchSpan(c.x, c.x, false);
      spec = { xs: [s.x], w: s.w, floor: c.floor };
    } else spec = { xs: [snapLeft(c.x, b.w)], floor: c.floor };
    this.applyGhost(b, spec, false);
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
    const prev = this.app.view.ghost;
    if (pub && (!prev || prev.x !== pub.x || prev.floor !== pub.floor || prev.ok !== pub.ok || prev.text !== pub.text || prev.runningCost !== pub.runningCost || prev.w !== pub.w)) {
      this.app.setView({ ghost: bad ? { ...bad, runningCost: res[res.length - 1]!.runningCost } : pub });
    }
  }

  private beginBuild(sx: number, sy: number, c: { floor: number; x: number } | null): boolean {
    const b = this.buildDef();
    if (!b) return false;
    const cc = c ?? this.cellClamped(sx, sy);
    if (b.shaft) {
      // resize an existing shaft by its end?
      const h = this.app.sim.query.hit(cc.floor, cc.x);
      const s = h.shaftId >= 0 ? this.app.sim.query.shaft(h.shaftId) : null;
      if (s && (cc.floor === s.top || cc.floor === s.bottom)) {
        this.resize = { id: s.id, end: cc.floor === s.top ? 'top' : 'bottom', kind: s.kind, bottom: s.bottom, top: s.top, x: s.x, w: s.w, nb: s.bottom, nt: s.top };
        this.mode = 'resize';
        this.d.cursor.handles = [];
        return true;
      }
    }
    this.buildAnchor = cc;
    this.buildCur = cc;
    this.mode = 'build';
    this.dragBuild(sx, sy);
    return true;
  }

  private dragBuild(sx: number, sy: number): void {
    const b = this.buildDef();
    const a = this.buildAnchor;
    if (!b || !a) return;
    const c = this.cellClamped(sx, sy);
    this.buildCur = c;
    this.setHover(c);
    if (b.shaft) {
      const sp = shaftSpan(a.floor, c.floor, MIN_FLOOR, MAX_FLOOR);
      this.applyGhost(b, { xs: [snapLeft(a.x, b.w)], floor: sp.bottom, bottom: sp.bottom, top: sp.top }, false);
    } else if (b.concourse) {
      const dragged = a.x !== c.x;
      const s = stretchSpan(a.x, c.x, dragged);
      this.applyGhost(b, { xs: [s.x], w: s.w, floor: a.floor }, false);
    } else {
      this.applyGhost(b, { xs: runXs(a.x, c.x, b.w), floor: a.floor }, false);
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
    let first = true;
    for (const r of res) {
      if (!r.ok && !single) continue;
      if (b.shaft) {
        const it = this.d.cursor.ghost?.items[0];
        this.app.run({ type: 'placeShaft', kind: b.id as ShaftKind, x: r.x, bottom: it?.bottom ?? r.floor, top: it?.top ?? r.floor + 1 }, 'canvas');
      } else if (b.concourse) {
        this.app.run({ type: 'placeRoom', kind: 'concourse', floor: r.floor, x: r.x, w: r.w }, 'canvas');
      } else {
        this.app.run({ type: 'placeRoom', kind: b.id as Exclude<BuildableId, ShaftKind>, floor: r.floor, x: r.x }, 'canvas');
      }
      first = false;
    }
    void first;
    this.buildAnchor = null;
    this.buildCur = null;
    this.ghostNeed = true;
    this.ghostKey = '';
    if (!keepTool) this.app.setView({ tool: { kind: 'inspect' }, ghost: null });
    // refresh the ghost under the cursor for the next placement
    const c = this.cellAt(sx, sy);
    this.d.cursor.ghost = null;
    if (keepTool) this.updateHoverGhost(c);
  }

  // ───────────────────────── resize shaft ─────────────────────────

  private dragResize(sx: number, sy: number): void {
    const r = this.resize;
    if (!r) return;
    const c = this.cellClamped(sx, sy);
    this.setHover(c);
    let nb = r.bottom;
    let nt = r.top;
    if (r.end === 'top') nt = Math.max(r.bottom + 1, Math.min(MAX_FLOOR, c.floor));
    else nb = Math.min(r.top - 1, Math.max(MIN_FLOOR, c.floor));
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
    const grow = nt - nb > r.top - r.bottom;
    this.setHint(nb === r.bottom && nt === r.top ? `${nm}: drag to a new ${r.end} floor` : `${grow ? 'Stretch' : 'Shorten'} ${nm} to ${floorName(nb)}–${floorName(nt)}`);
    const prev = this.app.view.ghost;
    if (!prev || prev.floor !== gr.floor || prev.h !== gr.h || prev.ok !== gr.ok || prev.text !== gr.text) this.app.setView({ ghost: gr });
  }

  private finishResize(): void {
    const r = this.resize;
    this.resize = null;
    this.d.cursor.ghost = null;
    this.app.setView({ ghost: null, hint: null });
    if (!r) return;
    if (r.nb !== r.bottom || r.nt !== r.top) this.app.run({ type: 'resizeShaft', shaftId: r.id, bottom: r.nb, top: r.nt }, 'canvas');
    this.ghostNeed = true;
  }

  // ───────────────────────── sweep (demolish / rent) ─────────────────────────

  private sweepTo(sx: number, sy: number): void {
    const last = this.sweepLast ?? { x: sx, y: sy };
    const dist = Math.hypot(sx - last.x, sy - last.y);
    const steps = Math.max(1, Math.ceil(dist / Math.max(4, (TILE_PX * this.cam.zoom) / 2)));
    const q = this.app.sim.query;
    const rent = this.tool.kind === 'rent';
    for (let i = 1; i <= steps; i++) {
      const x = last.x + ((sx - last.x) * i) / steps;
      const y = last.y + ((sy - last.y) * i) / steps;
      const h = this.hitAt(this.cellAt(x, y));
      if (!h) continue;
      if (h.kind === 'room') {
        if (rent) {
          const r = q.room(h.id);
          if (!r) continue;
          const d = ROOM_DEFS[r.kind];
          if (!(d.rentable || d.hotel || d.commercial)) continue;
        }
        this.sweepRooms.add(h.id);
      } else if (!rent) this.sweepShafts.add(h.id);
    }
    this.sweepLast = { x: sx, y: sy };
    this.setHover(this.cellAt(sx, sy));
    this.refreshSweepHighlights();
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
    } else {
      for (const id of this.sweepRooms) this.app.run({ type: 'demolishRoom', roomId: id }, 'canvas');
      for (const id of this.sweepShafts) this.app.run({ type: 'demolishShaft', shaftId: id }, 'canvas');
    }
    this.sweepRooms.clear();
    this.sweepShafts.clear();
    this.sweepLast = null;
    this.d.cursor.highlights = [];
    // what is under the pointer changed (room gone, or the hover box still sits where the sweep began)
    this.updateHover(this.cx, this.cy, this.cellAt(this.cx, this.cy));
  }

  // ───────────────────────── per frame ─────────────────────────

  frame(dtMs: number): void {
    const v = this.app.view;
    // tool changed from outside (UI): drop any half-finished action and stale ghost
    if (v.tool !== this.lastTool) {
      this.lastTool = v.tool;
      if (this.mode === 'build' || this.mode === 'resize' || this.mode === 'sweep') { this.abortAction(); this.mode = 'none'; }
      this.ghostNeed = true;
      this.ghostKey = '';
      this.d.cursor.highlights = [];
      if (v.tool.kind !== 'build') { this.d.cursor.ghost = null; if (v.ghost) this.app.setView({ ghost: null }); }
      this.d.canvas.style.cursor = '';
      if (this.inside && this.mode === 'none') this.updateHover(this.cx, this.cy, this.cellAt(this.cx, this.cy));
    }
    // refresh the hover ghost occasionally so cash/occupancy changes show
    if (this.mode === 'none' && v.tool.kind === 'build' && this.inside && performance.now() - this.lastGhostMs > 400) {
      this.ghostNeed = true;
      this.updateHover(this.cx, this.cy, this.cellAt(this.cx, this.cy));
    }
    if (this.mode === 'sweep') this.refreshSweepHighlights();
    // edge pan
    if (v.settings.edgePan && v.screen === 'game' && this.inWindow && this.mode === 'none' && this.ptrs.size === 0 && !this.cam.isFollowing && document.hasFocus()) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      // over the open tower a generous margin; over interface panels only the outermost pixels
      const m = this.inside ? 22 : 6;
      const ex = this.winX < m ? -1 : this.winX > w - m ? 1 : 0;
      const ey = this.winY < m ? -1 : this.winY > h - m ? 1 : 0;
      if (ex || ey) {
        const sp = (700 / this.cam.zoom) * (dtMs / 1000);
        this.cam.cx += ex * sp;
        this.cam.cy += ey * sp;
        this.cam.clamp();
      }
    }
    this.cam.keyBoost = this.shift;
  }

  /** Test hook: current mode name. */
  get modeName(): string { return this.mode; }
}
