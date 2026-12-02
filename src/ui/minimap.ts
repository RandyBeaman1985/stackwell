// Minimap: silhouette of the whole lot drawn from sim state, with the camera viewport on top.
import type { GameState, Family } from '../sim';
import { LOT_W, MAX_FLOOR, MIN_FLOOR, ROOM_DEFS } from '../sim';
import type { Panel, UICtx } from './ctx';
import { ticker } from './ctx';
import { h } from './dom';
import { FAMILY_HEX } from '../render/familyColors';

export interface MapLayout {
  lo: number; hi: number; w: number; h: number;
  px(x: number): number;
  /** top edge of a floor row */
  py(floor: number): number;
  /** pixel to tile/floor */
  at(px: number, py: number): { x: number; floor: number };
}

/** Pure: how the lot maps onto a w x h canvas for the current build height. */
export function minimapLayout(s: Pick<GameState, 'rooms' | 'shafts'>, w: number, hgt: number): MapLayout {
  let lo = 0, hi = 0;
  for (const r of s.rooms) { lo = Math.min(lo, r.floor); hi = Math.max(hi, r.floor + r.h - 1); }
  for (const sh of s.shafts) { lo = Math.min(lo, sh.bottom); hi = Math.max(hi, sh.top); }
  lo = Math.max(MIN_FLOOR, lo - 1);
  hi = Math.min(MAX_FLOOR, Math.max(hi + 5, lo + 16));
  const rows = hi - lo + 1;
  const rowH = hgt / rows;
  return {
    lo, hi, w, h: hgt,
    px: (x) => (x / LOT_W) * w,
    py: (floor) => (hi - floor) * rowH,
    at: (px, py) => ({ x: Math.max(0, Math.min(LOT_W, (px / w) * LOT_W)), floor: Math.max(lo, Math.min(hi, hi - py / rowH)) }),
  };
}

/** the shared family colours (the same as --fam-* in tokens.css and the tower's plan tiles) */
const FAMILY_COLOR: Record<Family, string> = FAMILY_HEX;

export function createMinimap(ctx: UICtx): Panel {
  const W = 200, H = 150;
  const canvas = h('canvas', { class: 'minimap-canvas', role: 'img', 'aria-label': 'Minimap of the whole tower. Click or drag to move the camera.', tabindex: 0 });
  const c2d = canvas.getContext('2d');
  const label = h('span', { class: 'minimap-label', text: 'Map' });
  const el = h('div', { class: 'minimap panel', 'data-tut': 'minimap' }, label, canvas);
  const dpr = (): number => Math.min(2, window.devicePixelRatio || 1);
  let layout: MapLayout = minimapLayout({ rooms: [], shafts: [] }, W, H);
  let dirty = true;

  function sizeCanvas(): void {
    const d = dpr();
    canvas.width = Math.round(W * d); canvas.height = Math.round(H * d);
    canvas.style.aspectRatio = `${W} / ${H}`;
    dirty = true;
  }
  sizeCanvas();

  function draw(): void {
    if (!c2d) return;
    const s = ctx.sim().state;
    layout = minimapLayout(s, W, H);
    const d = dpr();
    c2d.setTransform(d, 0, 0, d, 0, 0);
    const sky = c2d.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#2a3a5a'); sky.addColorStop(1, '#6d86a8');
    c2d.fillStyle = sky; c2d.fillRect(0, 0, W, H);
    const rowH = H / (layout.hi - layout.lo + 1);
    const ground = layout.py(-1);
    c2d.fillStyle = '#3d3a33'; c2d.fillRect(0, ground, W, H - ground);
    c2d.fillStyle = '#5d8a45'; c2d.fillRect(0, ground - 1.5, W, 1.5);
    // slab silhouette
    c2d.fillStyle = 'rgba(30,34,48,0.55)';
    for (let f = layout.lo; f <= layout.hi; f++) {
      const row = s.slab[f - MIN_FLOOR];
      if (!row) continue;
      let start = -1;
      for (let x = 0; x <= LOT_W; x++) {
        const on = x < LOT_W && row[x] === 1;
        if (on && start < 0) start = x;
        else if (!on && start >= 0) { c2d.fillRect(layout.px(start), layout.py(f), layout.px(x) - layout.px(start), Math.max(1, rowH)); start = -1; }
      }
    }
    for (const r of s.rooms) {
      c2d.fillStyle = FAMILY_COLOR[ROOM_DEFS[r.kind].family];
      const top = layout.py(r.floor + r.h - 1);
      c2d.fillRect(layout.px(r.x), top, Math.max(1, layout.px(r.x + r.w) - layout.px(r.x) - 0.4), Math.max(1, rowH * r.h - 0.4));
    }
    for (const sh of s.shafts) {
      c2d.fillStyle = '#12151f';
      c2d.fillRect(layout.px(sh.x), layout.py(sh.top), Math.max(1.5, layout.px(sh.x + sh.w) - layout.px(sh.x)), Math.max(1, layout.py(sh.bottom - 1) - layout.py(sh.top)));
      c2d.fillStyle = '#e8edf7';
      c2d.fillRect(layout.px(sh.x) + 0.5, layout.py(sh.top), 0.8, Math.max(1, layout.py(sh.bottom - 1) - layout.py(sh.top)));
    }
    // viewport
    const vp = ctx.renderer.viewport();
    const x0 = layout.px(Math.max(0, vp.x0)), x1 = layout.px(Math.min(LOT_W, vp.x1));
    const y0 = layout.py(Math.min(layout.hi, vp.floor1)), y1 = layout.py(Math.max(layout.lo - 1, vp.floor0));
    c2d.lineWidth = 1.5;
    c2d.strokeStyle = '#000000'; c2d.strokeRect(x0 - 0.5, y0 - 0.5, Math.max(3, x1 - x0) + 1, Math.max(3, y1 - y0) + 1);
    c2d.strokeStyle = '#ffd37a'; c2d.strokeRect(x0, y0, Math.max(3, x1 - x0), Math.max(3, y1 - y0));
    dirty = false;
  }

  let dragging = false;
  function moveTo(e: PointerEvent): void {
    const r = canvas.getBoundingClientRect();
    const p = layout.at(((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H);
    // the player is steering the camera now: stop following a person, or the follow would snap it back
    if (ctx.app.view.follow !== null) ctx.app.setView({ follow: null });
    ctx.renderer.centerOn(p.floor, p.x, { instant: true });
    dirty = true;
  }
  canvas.addEventListener('pointerdown', (e) => { dragging = true; canvas.setPointerCapture(e.pointerId); moveTo(e); });
  canvas.addEventListener('pointermove', (e) => { if (dragging) moveTo(e); });
  canvas.addEventListener('pointerup', (e) => { dragging = false; canvas.releasePointerCapture?.(e.pointerId); });
  canvas.addEventListener('keydown', (e) => {
    const vp = ctx.renderer.viewport();
    const cx = (vp.x0 + vp.x1) / 2, cf = (vp.floor0 + vp.floor1) / 2;
    const dx = (vp.x1 - vp.x0) * 0.25, df = (vp.floor1 - vp.floor0) * 0.25;
    const m: Record<string, [number, number]> = { ArrowLeft: [-dx, 0], ArrowRight: [dx, 0], ArrowUp: [0, df], ArrowDown: [0, -df] };
    const d = m[e.key];
    if (d) { e.preventDefault(); if (ctx.app.view.follow !== null) ctx.app.setView({ follow: null }); ctx.renderer.centerOn(cf + d[1], cx + d[0], { instant: true }); }
  });

  const slow = ticker(120);
  draw();
  return {
    el,
    frame(dt) { if (slow(dt) || dirty) { if (!document.hidden) draw(); } },
    reset() { dirty = true; },
  };
}
