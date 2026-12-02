// Readability helpers shared by the views: the room-family colour language (the same colours as the build palette's
// family chips and the minimap: src/ui/tokens.css --fam-*), level-of-detail amounts by zoom, the "in use" rule for
// rooms, floor names, and the family glyph textures used by the far-zoom plan view.
import { Texture } from 'pixi.js';
import type { Family, RoomKind } from '../sim';
import { ROOM_DEFS } from '../sim';

/** Room family accents (one shared table, see ./familyColors; in step with --fam-* in src/ui/tokens.css). */
export { FAMILY_COLOR } from './familyColors';

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Zoom below which rooms are drawn as flat family-coloured plan tiles (fully at PLAN_FULL and under). */
export const PLAN_FULL = 0.11;
export const PLAN_NONE = 0.17;
/** 0 = room art only .. 1 = plan tiles only. */
export const planAmount = (zoom: number): number => 1 - smooth(PLAN_FULL, PLAN_NONE, zoom);

/** Family accent strip along the top of each room at middle zooms (screen px tall; 0 = hidden). */
export function bandPx(zoom: number): number {
  if (zoom >= 0.42) return 0;
  return 3 * (1 - smooth(0.3, 0.42, zoom));
}

/** Is the room let / booked / open, i.e. does it read as "in use"? Unlettable rooms (lobbies, services) always are. */
export function roomInUse(r: { kind: RoomKind; tenant: unknown | null; members: readonly unknown[]; closedUntil: number }, tick: number): boolean {
  const def = ROOM_DEFS[r.kind];
  if (r.closedUntil > tick) return false;
  if (def.hotel) return r.members.length > 0;
  if (def.rentable) return r.tenant !== null;
  return true;
}

/** Short floor name, as the UI writes it (B2, G, 14). */
export const floorShort = (f: number): string => (f < 0 ? `B${-f}` : f === 0 ? 'G' : String(f));

/** Mix a colour toward another: t 0 = a, 1 = b. */
export function mixInt(a: number, b: number, t: number): number {
  const r = ((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * t);
  const g = ((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * t);
  const bl = (a & 255) + (((b & 255) - (a & 255)) * t);
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}

// ───────── family glyphs (24x24 stroke icons, drawn once into small textures) ─────────

const GLYPH: Record<Family, string> = {
  work: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16',
  live: 'M4 11l8-7 8 7M6 10v10h12V10M10 20v-5h4v5',
  stay: 'M3 18V7M3 14h18v4M21 18v-4M7 11.5a1.8 1.8 0 100-.1M11 11h8a2 2 0 012 2v1',
  eat: 'M4 8h13v6a5 5 0 01-5 5H9a5 5 0 01-5-5zM17 9h2a2 2 0 010 5h-2',
  shop: 'M5 8h14l-1 12H6zM9 8a3 3 0 016 0',
  leisure: 'M12 21v-6M12 15a6 6 0 01-6-6 6 6 0 0112-1 4 4 0 01-6 7z',
  service: 'M14.5 4a4.5 4.5 0 00-4.2 6.1L4 16.4 7.6 20l6.3-6.3A4.5 4.5 0 0020 9.5l-3 1-2.5-2.5 1-3z',
  transit: 'M8 4v16M8 4l-3 3M8 4l3 3M16 20V4M16 20l-3-3M16 20l3-3',
};

const ICON_PX = 64;

/** White glyph textures per family (tint them). The caller owns (and destroys) them. */
export function makeFamilyGlyphs(): Record<Family, Texture> {
  const out = {} as Record<Family, Texture>;
  for (const fam of Object.keys(GLYPH) as Family[]) {
    const c = document.createElement('canvas');
    c.width = c.height = ICON_PX;
    const g = c.getContext('2d');
    if (g) {
      g.scale(ICON_PX / 24, ICON_PX / 24);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.strokeStyle = '#ffffff';
      g.lineWidth = 2.6;
      try { g.stroke(new Path2D(GLYPH[fam])); } catch { g.strokeRect(5, 5, 14, 14); }
    }
    const t = Texture.from(c, true);
    t.source.scaleMode = 'linear';
    t.source.autoGenerateMipmaps = true;
    out[fam] = t;
  }
  return out;
}
