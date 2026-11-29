// Small animated touches that make occupied rooms feel inhabited without redrawing their sprites: flickering screens in
// offices, TV glow in apartments at night, steam over open cafe and diner counters, a sweeping spotlight on the hall
// stage during shows, the Beacon's lantern beam at night. Pooled additive sprites, viewport-culled, off when far out.
import { Container, Sprite } from 'pixi.js';
import type { Sim } from '../sim';
import { ROOM_DEFS } from '../sim';
import type { Fx } from './fx';
import { FLOOR_PX, TILE_PX, cellTop, hash01 } from './geom';
import type { Rect } from './geom';
import type { Textures } from './textures';

/** Below this zoom (screen px per world px) the details are sub-pixel and skipped. */
export const ROOM_LIFE_MIN_ZOOM = 0.16;
const MAX_SPRITES = 220;

const OFFICE_S = [0.13, 0.31, 0.5, 0.68];
const OFFICE_L = [0.07, 0.17, 0.27, 0.4, 0.53, 0.64, 0.76, 0.88];
const TV_COLORS = [0x6fa8ff, 0xb48cff, 0x62e0d0, 0xff9ac0];

export class RoomLife {
  readonly layer = new Container();
  private pool: Sprite[] = [];
  private used = 0;
  private steamAcc = new Map<number, number>();
  /** effect sprites drawn this frame (stats) */
  shown = 0;

  constructor(private tex: Textures, private fx: Fx) {}

  reset(): void {
    this.steamAcc.clear();
    for (const s of this.pool) s.visible = false;
    this.used = 0;
    this.shown = 0;
  }

  private spr(kind: 'glow' | 'beam'): Sprite | null {
    if (this.used >= MAX_SPRITES) return null;
    let s = this.pool[this.used];
    if (!s) {
      s = new Sprite(this.tex.fx.glow);
      s.anchor.set(0.5);
      s.blendMode = 'add';
      this.pool[this.used] = s;
      this.layer.addChild(s);
    }
    this.used++;
    s.visible = true;
    s.texture = kind === 'glow' ? this.tex.fx.glow : this.tex.fx.beam;
    s.anchor.set(kind === 'glow' ? 0.5 : 0, 0.5);
    s.rotation = 0;
    return s;
  }

  update(sim: Sim, vis: Rect, now: number, hour: number, night: number, zoom: number, reduced: boolean, dt: number): void {
    this.used = 0;
    if (zoom >= ROOM_LIFE_MIN_ZOOM) {
      const tick = sim.state.tick;
      const margin = 80;
      const t = now / 1000;
      for (const r of sim.state.rooms) {
        const x = r.x * TILE_PX;
        const w = r.w * TILE_PX;
        const h = (ROOM_DEFS[r.kind].h || r.h) * FLOOR_PX;
        const y = cellTop(r.floor + (ROOM_DEFS[r.kind].h || r.h) - 1);
        const beaconReach = r.kind === 'beacon' ? 1200 : 0;
        if (x + w < vis.x0 - margin - beaconReach || x > vis.x1 + margin + beaconReach || y + h < vis.y0 - margin || y > vis.y1 + margin) continue;
        if (r.closedUntil > tick) continue;
        switch (r.kind) {
          case 'office_s':
          case 'office_l': {
            if (r.occupants <= 0 || (r.tenant === null)) break;
            const spots = r.kind === 'office_s' ? OFFICE_S : OFFICE_L;
            const lit = Math.min(spots.length, Math.max(1, Math.ceil(r.occupants / 2)));
            const base = 0.16 + 0.26 * night;
            for (let i = 0; i < lit; i++) {
              const g = this.spr('glow');
              if (!g) break;
              // each screen shows a "page" that changes every second or so, with a faint shimmer in between
              const ph = hash01(r.id, i, 7) * 10;
              const page = Math.floor(t * 0.9 + ph);
              const shimmer = reduced ? 0.8 : 0.78 + 0.22 * Math.sin(t * 6 + ph * 3);
              const lvl = 0.55 + 0.45 * hash01(r.id, page, i);
              g.position.set(x + spots[i]! * w, y + h * 0.6);
              g.width = 34; g.height = 26;
              g.tint = hash01(r.id, page, i + 40) < 0.2 ? 0xffe9b0 : 0xa8d0ff;
              g.alpha = base * lvl * shimmer;
            }
            break;
          }
          case 'apartment':
          case 'penthouse':
          case 'hotel_suite': {
            if (night < 0.45 || r.occupants <= 0) break;
            const g = this.spr('glow');
            if (!g) break;
            const ph = hash01(r.id, 3) * 20;
            const k = reduced ? 0 : t * 0.55 + ph;
            const ci = Math.floor(k) % TV_COLORS.length;
            g.position.set(x + w * (r.kind === 'penthouse' ? 0.52 : 0.6), y + h * 0.6);
            g.width = Math.min(150, w * 0.3); g.height = h * 0.34;
            g.tint = TV_COLORS[ci]!;
            g.alpha = (0.2 + (reduced ? 0 : 0.1 * Math.sin(t * 9 + ph) + 0.06 * Math.sin(t * 23 + ph * 2))) * Math.min(1, (night - 0.45) * 2.5);
            break;
          }
          case 'cafe':
          case 'diner': {
            const open = r.kind === 'cafe' ? hour >= 7 && hour < 18 : hour >= 11 && hour < 23;
            if (!open || r.occupants <= 0 || r.tenant === null || reduced) break;
            const a = (this.steamAcc.get(r.id) ?? 0) + dt / 1000;
            const rate = 1.7;
            let acc = a;
            while (acc > 1 / rate) {
              acc -= 1 / rate;
              this.fx.steam(x + w * (r.kind === 'cafe' ? 0.1 : 0.6) + (Math.random() - 0.5) * 22, y + h * 0.52);
            }
            this.steamAcc.set(r.id, acc);
            break;
          }
          case 'hall': {
            // spotlights sweep the stage while a show is on (evening hours, with an audience)
            if (r.occupants < 3 || hour < 19.4 || hour > 22.4) break;
            const stageX = x + w * 0.17;
            for (let i = 0; i < 2; i++) {
              const b = this.spr('beam');
              if (!b) break;
              const ph = i * 2.1;
              const sw = reduced ? 0 : Math.sin(t * 0.9 + ph);
              const col = [0xff6b9a, 0x6bd5ff, 0xffd45a, 0xa4ff8a][Math.floor(t / 2.5 + i) & 3]!;
              b.position.set(stageX + (i ? 70 : -70), y + h * 0.1);
              b.rotation = Math.PI / 2 + 0.55 * sw * (i ? -1 : 1) + (i ? 0.18 : -0.18);
              b.scale.set(h * 0.55 / 256, 0.9);
              b.tint = col;
              b.alpha = 0.42;
            }
            const g = this.spr('glow');
            if (g) {
              g.position.set(stageX, y + h * 0.85);
              g.width = w * 0.24; g.height = h * 0.2;
              g.tint = 0xffd9a0;
              g.alpha = 0.35 + (reduced ? 0 : 0.1 * Math.sin(t * 3));
            }
            break;
          }
          case 'beacon': {
            if (night < 0.25) break;
            const a = reduced ? 0.6 : t * 0.4;
            const cx = x + w * 0.5;
            const cy = y + h * 0.6;
            const k = Math.cos(a);
            for (let i = 0; i < 2; i++) {
              const b = this.spr('beam');
              if (!b) break;
              const dir = i ? -1 : 1;
              b.position.set(cx, cy);
              b.rotation = -0.05 * dir;
              b.scale.set((dir * k * 1500) / 256, 1.6 + 0.8 * Math.abs(k));
              b.tint = 0xffe4a0;
              b.alpha = 0.5 * night * Math.min(1, Math.abs(k) * 1.6 + 0.1);
            }
            const g = this.spr('glow');
            if (g) {
              g.position.set(cx, cy);
              g.width = g.height = 320;
              g.tint = 0xffd070;
              g.alpha = (0.45 + (reduced ? 0 : 0.08 * Math.sin(t * 2))) * night;
            }
            break;
          }
          default:
            break;
        }
      }
    }
    for (let i = this.used; i < this.pool.length; i++) this.pool[i]!.visible = false;
    this.shown = this.used;
  }

  destroy(): void {
    this.reset();
    this.layer.destroy({ children: true });
  }
}
