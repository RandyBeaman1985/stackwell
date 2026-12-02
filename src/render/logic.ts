// Pure renderer logic: time of day, sprite-state selection, drag runs, level of detail, culling, person placement.
import type { Car, Leg, Person, Room, RoomKind, Shaft } from '../sim';
import { LOT_W, ROOM_DEFS } from '../sim';
import { FLOOR_PX, TILE_PX, feetY, hash01 } from './geom';
import type { Rect } from './geom';
import { HEAT_RAMP } from '../app/contract';

// ───────────────────────────── time of day ─────────────────────────────

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 1 = full daylight, 0 = deep night. Hours are 0..24. */
export function daylight(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  return smooth(5.2, 7.2, h) * (1 - smooth(17.4, 19.6, h));
}

/** 0 = day .. 1 = night (the cross-fade amount toward night sprites). */
export const nightAmount = (hour: number): number => 1 - daylight(hour);

/** 0..1 amount of sunrise/sunset warmth (peaks mid transition). */
export function twilight(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  const dawn = Math.exp(-Math.pow((h - 6.3) / 0.9, 2));
  const dusk = Math.exp(-Math.pow((h - 18.5) / 1.0, 2));
  return Math.max(dawn, dusk);
}

/** Fractional hour of day from a tick and fractional progress to the next tick. */
export function hourOfDay(tick: number, alpha = 0): number {
  return (((tick + alpha) % 5760) / 240 + 24) % 24;
}

export type RGB = [number, number, number];
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const rgbToInt = (c: RGB): number => (Math.round(c[0]) << 16) | (Math.round(c[1]) << 8) | Math.round(c[2]);
export const intToRgb = (n: number): RGB => [(n >> 16) & 255, (n >> 8) & 255, n & 255];

interface SkyKey { h: number; top: RGB; bottom: RGB }
const SKY: SkyKey[] = [
  { h: 0, top: [10, 14, 38], bottom: [30, 38, 82] },
  { h: 4.8, top: [14, 20, 52], bottom: [44, 52, 104] },
  { h: 5.9, top: [58, 70, 130], bottom: [236, 150, 120] },
  { h: 6.8, top: [92, 150, 214], bottom: [252, 208, 160] },
  { h: 8.5, top: [86, 152, 226], bottom: [186, 220, 244] },
  { h: 13, top: [74, 146, 230], bottom: [176, 218, 246] },
  { h: 16.8, top: [88, 144, 214], bottom: [212, 220, 232] },
  { h: 18.2, top: [88, 94, 160], bottom: [255, 160, 104] },
  { h: 19.3, top: [38, 40, 94], bottom: [190, 96, 112] },
  { h: 20.4, top: [14, 18, 50], bottom: [52, 52, 108] },
  { h: 24, top: [10, 14, 38], bottom: [30, 38, 82] },
];

export function skyColors(hour: number): { top: RGB; bottom: RGB } {
  const h = ((hour % 24) + 24) % 24;
  for (let i = 0; i < SKY.length - 1; i++) {
    const a = SKY[i]!;
    const b = SKY[i + 1]!;
    if (h >= a.h && h <= b.h) {
      const t = (h - a.h) / (b.h - a.h);
      return { top: mix(a.top, b.top, t), bottom: mix(a.bottom, b.bottom, t) };
    }
  }
  return { top: SKY[0]!.top, bottom: SKY[0]!.bottom };
}

/** Sun/moon placement along the sky arc: x 0..1 across, y 0 (horizon) .. 1 (zenith). null when below the horizon. */
export function bodyArc(hour: number): { sun: { x: number; y: number } | null; moon: { x: number; y: number } | null } {
  const h = ((hour % 24) + 24) % 24;
  const arc = (t: number): { x: number; y: number } => ({ x: t, y: Math.sin(Math.PI * t) });
  const sunT = (h - 5.6) / 13.2; // 5:36 .. 18:48
  const moonT = (((h - 18.2 + 24) % 24)) / 11.8; // 18:12 .. 06:00
  return {
    sun: sunT >= -0.02 && sunT <= 1.02 ? arc(Math.min(1, Math.max(0, sunT))) : null,
    moon: moonT >= -0.02 && moonT <= 1.02 ? arc(Math.min(1, Math.max(0, moonT))) : null,
  };
}

// ───────────────────────────── room sprite state ─────────────────────────────

export type SpriteState = 'day' | 'night' | 'vacant' | 'dirty' | 'closed';

/** Opening hours [open, close) for kinds that show a "closed" sprite outside them. */
const OPEN_HOURS: Partial<Record<RoomKind, [number, number]>> = { cafe: [7, 18], diner: [11, 23], shop: [10, 21], grocer: [8, 22] };

export interface RoomStateInput {
  kind: RoomKind;
  tenant: unknown | null;
  members: readonly unknown[];
  dirty: boolean;
  closedUntil: number;
}

/**
 * The sprite state a room should show, ignoring the day/night cross-fade (that is applied on top for
 * day/night). `states` is the list available in the manifest for this kind.
 */
export function roomSpriteState(r: RoomStateInput, tick: number, hour: number, states: readonly string[], quietDiner = false): SpriteState {
  const def = ROOM_DEFS[r.kind];
  const has = (s: string): boolean => states.includes(s);
  if (r.closedUntil > tick) return has('closed') ? 'closed' : has('vacant') ? 'vacant' : 'day';
  if (def.hotel) {
    if (r.dirty && has('dirty')) return 'dirty';
    if (r.members.length === 0 && has('vacant')) return 'vacant';
    return 'day';
  }
  if (def.rentable && r.tenant === null && has('vacant')) return 'vacant';
  const oh = OPEN_HOURS[r.kind];
  if (oh && has('closed')) {
    let close = oh[1];
    if (quietDiner && r.kind === 'diner' && close > 22) close = 22;
    if (hour < oh[0] || hour >= close) return 'closed';
  }
  return 'day';
}

/** Per-room jitter so lights do not all switch on in the same instant: effective night amount. */
export function roomNightAmount(roomId: number, night: number): number {
  const j = (hash01(roomId, 7) - 0.5) * 0.35;
  return Math.min(1, Math.max(0, night + j * (night > 0.02 && night < 0.98 ? 1 : 0)));
}

export const VARIANT_LETTERS = ['a', 'b', 'c', 'd'] as const;

// ───────────────────────────── drag runs ─────────────────────────────

/** Left tile of a w-wide piece centred on tile `t`, clamped into the lot. */
export const snapLeft = (t: number, w: number): number => Math.min(LOT_W - w, Math.max(0, t - Math.floor(w / 2)));

/**
 * Left tiles of a horizontal run of w-wide pieces: the first is centred on the press tile `anchor`; the run
 * extends toward the cursor tile `cur` until the last piece contains it. Stops at the lot edge.
 */
export function runXs(anchor: number, cur: number, w: number, max = 200): number[] {
  const left0 = snapLeft(anchor, w);
  const xs: number[] = [left0];
  if (cur >= left0 + w) {
    const n = Math.floor((cur - left0) / w);
    for (let i = 1; i <= n && xs.length < max; i++) {
      const x = left0 + i * w;
      if (x + w > LOT_W) break;
      xs.push(x);
    }
  } else if (cur < left0) {
    const n = Math.ceil((left0 - cur) / w);
    for (let i = 1; i <= n && xs.length < max; i++) {
      const x = left0 - i * w;
      if (x < 0) break;
      xs.push(x);
    }
  }
  return xs;
}

/**
 * Concourse stretch: left tile and width for a drag from `anchor` to `cur` (both tiles included). A plain
 * click gives `clickW` tiles starting at the pressed tile (shifted left only at the lot's right edge), so the
 * preview under a still pointer starts where a drag from that tile starts: pressing and dragging right keeps
 * the left edge exactly where the player saw it.
 */
export function stretchSpan(anchor: number, cur: number, dragged: boolean, clickW = 4): { x: number; w: number } {
  if (!dragged || anchor === cur) {
    if (dragged) return { x: Math.min(LOT_W - 1, Math.max(0, anchor)), w: 1 };
    return { x: Math.min(LOT_W - clickW, Math.max(0, anchor)), w: clickW };
  }
  const a = Math.min(Math.max(anchor, 0), LOT_W - 1);
  const c = Math.min(Math.max(cur, 0), LOT_W - 1);
  return { x: Math.min(a, c), w: Math.abs(c - a) + 1 };
}

/** Vertical span for lift drags: floors inclusive; a click gives `minSpan` floors from the pressed floor up. */
export function shaftSpan(f0: number, f1: number, minFloor: number, maxFloor: number): { bottom: number; top: number } {
  let bottom = Math.min(f0, f1);
  let top = Math.max(f0, f1);
  if (top === bottom) top = bottom + 1;
  if (top > maxFloor) { top = maxFloor; bottom = Math.min(bottom, top - 1); }
  bottom = Math.max(bottom, minFloor);
  return { bottom, top };
}

// ───────────────────────────── level of detail, culling ─────────────────────────────

export type PersonLod = 'full' | 'mid' | 'dots';

/** Level of detail for people from the camera zoom (screen px per world px). */
export function personLod(zoom: number): PersonLod {
  const pxPerTile = zoom * TILE_PX;
  if (pxPerTile >= 20) return 'full';
  if (pxPerTile >= 8) return 'mid';
  return 'dots';
}

/** Cull test with a margin (world px). */
export function inView(x: number, y: number, v: Rect, margin = 0): boolean {
  return x >= v.x0 - margin && x <= v.x1 + margin && y >= v.y0 - margin && y <= v.y1 + margin;
}

/** Floors fully or partly inside a world-y range (inclusive), clamped. */
export function visibleFloors(y0: number, y1: number, minFloor: number, maxFloor: number): { lo: number; hi: number } {
  const hi = Math.min(maxFloor, Math.floor(-y0 / FLOOR_PX));
  const lo = Math.max(minFloor, Math.floor(-y1 / FLOOR_PX));
  return { lo, hi };
}

// ───────────────────────────── people placement ─────────────────────────────

export interface Placed {
  /** world px centre-x and feet y */
  x: number;
  y: number;
  /** facing -1 / +1 */
  dir: number;
  /** false for people who are not drawn */
  visible: boolean;
  /** true when the person is moving (walk animation) */
  moving: boolean;
  /** 0 = in the open, 1 = inside a lift car (drawn smaller/behind) */
  inCar: boolean;
}

export interface PlaceLookup {
  room(id: number): Room | null;
  car(carId: number): { shaft: Shaft; car: Car } | null;
}

export function shaftDoorX(sh: Shaft): number {
  return sh.x + sh.w / 2;
}

/** World placement of a person per the SIM-API table. Writes into `out`. */
export function placePerson(p: Person, look: PlaceLookup, out: Placed): Placed {
  out.visible = true;
  out.inCar = false;
  out.moving = false;
  out.dir = p.dir < 0 ? -1 : 1;
  switch (p.loc) {
    case 'offsite':
      out.visible = false;
      return out;
    case 'room':
      out.x = p.x * TILE_PX;
      out.y = feetY(p.floor);
      return out;
    case 'walk':
      out.x = p.x * TILE_PX;
      out.y = feetY(p.floor);
      out.moving = true;
      return out;
    case 'idle':
    case 'queue':
      out.x = p.x * TILE_PX;
      out.y = feetY(p.floor);
      return out;
    case 'flight': {
      const leg: Leg | undefined = p.route?.[p.leg];
      const room = look.room(p.transit);
      let f = p.floor;
      let x = p.x;
      if (leg) {
        f = leg.from + p.prog * (leg.to - leg.from);
        x = leg.x;
        out.dir = leg.to >= leg.from ? 1 : -1;
      }
      if (room) {
        const up = leg ? leg.to >= leg.from : true;
        if (room.kind === 'escalator') {
          const t = up ? p.prog : 1 - p.prog;
          x = room.x + 0.5 + t * (room.w - 1);
          out.dir = up ? 1 : -1;
        } else {
          // stairs: gentle zig-zag across the stairwell
          const t = Math.abs(((p.prog * 2) % 2) - 1);
          x = room.x + 0.4 + t * (room.w - 0.8);
          out.dir = (p.prog * 2) % 2 < 1 ? 1 : -1;
        }
      }
      out.x = x * TILE_PX;
      out.y = feetY(f);
      out.moving = true;
      return out;
    }
    case 'car': {
      const c = look.car(p.car);
      if (!c) {
        out.x = p.x * TILE_PX;
        out.y = feetY(p.floor);
        return out;
      }
      out.x = (c.shaft.x + c.shaft.w / 2) * TILE_PX + ((p.seed & 7) - 3.5) * 5;
      out.y = feetY(c.car.pos) - 6;
      out.inCar = true;
      return out;
    }
  }
}

/** Colour of a person's clothes from their id (palette index). */
export function clothesIndex(id: number, paletteSize: number): number {
  return Math.floor(hash01(id, 31) * paletteSize) % paletteSize;
}

const toRgb = (c: number): RGB => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
const HEAT_STOPS: RGB[] = HEAT_RAMP.normal.map(toRgb);
const HEAT_STOPS_CB: RGB[] = HEAT_RAMP.colorBlind.map(toRgb);

/** Heat ramp (good -> bad). t 0..1. Returns 0xRRGGBB. */
export function heatColor(t: number, colorBlind: boolean): number {
  const stops = colorBlind ? HEAT_STOPS_CB : HEAT_STOPS;
  const x = Math.min(1, Math.max(0, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  return rgbToInt(mix(stops[i]!, stops[i + 1]!, x - i));
}
