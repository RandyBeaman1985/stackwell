// Texture loading: sprites come from public/art/manifest.json; anything missing gets a procedural fallback.
// Also builds the people atlas (recoloured per clothing palette) and small procedural FX textures.
import { Rectangle, Texture } from 'pixi.js';
import type { Role, RoomKind } from '../sim';
import { ROOM_DEFS } from '../sim';
import { FLOOR_PX, TILE_PX, hash01 } from './geom';
import { makeScenery } from './scenery';
import type { SceneryName } from './scenery';

export interface ManifestFile {
  path: string;
  width: number;
  height: number;
  kind: string;
  id?: string;
  variant?: string;
  state?: string;
  lift?: string;
  piece?: string;
  role?: string;
  frameWidth?: number;
  frameHeight?: number;
  frames?: number;
  tilesW?: number;
  tilesH?: number;
}
export interface Manifest {
  pxPerTile: number;
  pxPerFloor: number;
  frame?: { wallPx: number; ceilingPx: number; slabPx: number };
  floorLinePx?: { front: number; back: number };
  rooms: Record<string, { tilesW: number; tilesH: number; variants: string[]; states: string[]; family?: string }>;
  files: ManifestFile[];
}

const FAMILY_COLORS: Record<string, [number, number]> = {
  work: [0x8fa3b8, 0x5d7189], live: [0xe3b567, 0xb98a3a], stay: [0xb98ab0, 0x84588a], eat: [0xe27860, 0xb24a38],
  shop: [0x8fd3b5, 0x4ea383], leisure: [0x8fcb78, 0x4e9a4a], service: [0x9aa4ae, 0x5f6a75], transit: [0x7cc0c8, 0x3f8a96],
};

export const PEOPLE_FRAME_W = 32;
export const PEOPLE_FRAME_H = 56;
export const SHEET_ROLES = ['worker', 'resident', 'guest', 'visitor', 'cleaner', 'guard', 'porter'] as const;
export type SheetRole = (typeof SHEET_ROLES)[number];

/** Clothing colours (shirt) for civilians; staff get fixed uniforms. */
export const SHIRT_PALETTE: number[] = [
  0xd9534f, 0x4a90d9, 0x58b368, 0xe8a33d, 0x8e6bbf, 0x2aa7a0, 0xe0648f, 0xd8d0b8, 0x6e7fd0, 0xbf7a4a, 0x7fb04a, 0xcf4f2f,
];
const PANTS_PALETTE: number[] = [0x39435a, 0x3f3f46, 0x6b5a45, 0x2d4a5e, 0x514a6e];
const UNIFORMS: Record<string, number[]> = { cleaner: [0x3fb7ae, 0x4a90d9], guard: [0x2f4f8f, 0x25396b], porter: [0xe8903d, 0xd8742a] };
export const civilianRoles: readonly string[] = ['worker', 'resident', 'guest', 'visitor'];

export interface PeopleAtlas {
  source: Texture;
  /** frame texture: frames[roleIndex][paletteIndex][frame 0..9] */
  frames: Texture[][][];
  paletteCount: (roleIndex: number) => number;
  shapes: { dot: Texture; diamond: Texture; tri: Texture; ring: Texture; pixel: Texture };
  roleIndex(role: Role): number;
}

export interface FxTextures {
  glow: Texture; puff: Texture; spark: Texture; confetti: Texture; flame: Texture[]; drop: Texture; star: Texture;
  coin: Texture; pixel: Texture;
  /** soft headlight cone pointing right, 1 world unit = 1 px at scale 1 (200x90) */
  cone: Texture;
  /** one rain streak (tileable vertically) */
  rain: Texture;
  /** paper lantern with baked halo */
  lantern: Texture;
  /** spotlight / sweep beam: narrow at the left, widening to the right (256x128) */
  beam: Texture;
  /** tiny ember */
  ember: Texture;
  badge: Record<'unreachable' | 'dirty' | 'power' | 'closed' | 'pipe' | 'fire' | 'broken' | 'noRoute', Texture>;
}

export interface Textures {
  manifest: Manifest | null;
  missing: Set<string>;
  room(kind: RoomKind, variant: string, state: string): Texture;
  hasState(kind: RoomKind): readonly string[];
  shaft(kind: 'local' | 'express' | 'service', piece: 'top' | 'mid' | 'bottom'): Texture;
  car(kind: 'local' | 'express' | 'service', open: boolean): Texture;
  /** night art for a shaft piece / car, or null when the manifest has none (the renderer then dims the day art) */
  shaftNight(kind: 'local' | 'express' | 'service', piece: 'top' | 'mid' | 'bottom'): Texture | null;
  carNight(kind: 'local' | 'express' | 'service', open: boolean): Texture | null;
  /** street scenery: manifest sprite when present, procedural fallback otherwise */
  scenery(name: SceneryName): Texture;
  /** true when `scenery(name)` is real art from the manifest */
  sceneryArt(name: SceneryName): boolean;
  /** the procedural version of a scenery sprite even when art exists (used for the deep soil below the art's strip) */
  sceneryProc(name: SceneryName): Texture;
  people: PeopleAtlas;
  fx: FxTextures;
  /**
   * Every loaded art texture (rooms, lifts, scenery), night and vacant states last: the renderer uploads them to
   * the GPU a few per frame while idle, so the first sight of a room kind, nightfall or a new build never stalls
   * a frame on texture upload and mipmap generation.
   */
  all(): Texture[];
  destroy(): void;
}

const ART_BASE = (): string => `${import.meta.env.BASE_URL}art/`;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error(`failed to load ${url}`));
    img.src = url;
  });
}

function canvas(w: number, h: number): { c: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('2d canvas unavailable');
  return { c, g };
}

const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;
const shade = (n: number, k: number): number => {
  const r = Math.min(255, Math.round(((n >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((n >> 8) & 255) * k));
  const b = Math.min(255, Math.round((n & 255) * k));
  return (r << 16) | (g << 8) | b;
};

function mipTexture(src: CanvasImageSource, mips: boolean): Texture {
  const t = Texture.from(src as HTMLImageElement, true);
  t.source.autoGenerateMipmaps = mips;
  t.source.scaleMode = 'linear';
  return t;
}

// ───────────────────────────── procedural room fallback ─────────────────────────────

function fallbackRoom(kind: RoomKind, state: string): Texture {
  const def = ROOM_DEFS[kind];
  const w = (kind === 'concourse' ? 4 : def.w) * TILE_PX;
  const h = def.h * FLOOR_PX;
  const { c, g } = canvas(w, h);
  const [light, dark] = FAMILY_COLORS[def.family] ?? FAMILY_COLORS['service']!;
  const night = state === 'night';
  const vacant = state === 'vacant';
  g.fillStyle = '#3d3431';
  g.fillRect(0, 0, w, h);
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, hex(shade(light, night ? 0.55 : vacant ? 0.8 : 1.05)));
  grad.addColorStop(1, hex(shade(dark, night ? 0.55 : vacant ? 0.8 : 1)));
  g.fillStyle = grad;
  g.fillRect(6, 8, w - 12, h - 22);
  g.fillStyle = hex(shade(dark, 0.7));
  g.fillRect(6, h - 36, w - 12, 22);
  // windows
  const n = Math.max(1, Math.floor(w / TILE_PX / 3));
  g.fillStyle = night ? '#ffd890' : '#bfe4f5';
  for (let i = 0; i < n; i++) {
    const ww = Math.min(110, (w / n) * 0.55);
    const x = (w / n) * (i + 0.5) - ww / 2;
    g.fillRect(x, 40, ww, Math.min(70, h * 0.3));
  }
  g.fillStyle = '#57493f';
  g.fillRect(0, h - 14, w, 14);
  g.fillStyle = 'rgba(255,255,255,0.9)';
  g.font = '700 22px system-ui, sans-serif';
  g.textAlign = 'center';
  g.fillText(def.name, w / 2, h - 52);
  return mipTexture(c, true);
}

function fallbackShaft(piece: string, w: number): Texture {
  const { c, g } = canvas(w * TILE_PX, FLOOR_PX);
  g.fillStyle = '#2a2a33';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#4a4a58';
  g.fillRect(6, 0, 6, c.height);
  g.fillRect(c.width - 12, 0, 6, c.height);
  if (piece === 'top') { g.fillStyle = '#57493f'; g.fillRect(0, 0, c.width, 14); }
  if (piece === 'bottom') { g.fillStyle = '#57493f'; g.fillRect(0, c.height - 14, c.width, 14); }
  return mipTexture(c, true);
}

function fallbackCar(w: number, open: boolean): Texture {
  const { c, g } = canvas(w * TILE_PX, FLOOR_PX);
  g.fillStyle = '#4a6a96';
  g.fillRect(12, 18, c.width - 24, FLOOR_PX - 40);
  g.fillStyle = open ? '#f1e6c0' : '#8fa3b8';
  g.fillRect(20, 26, c.width - 40, FLOOR_PX - 56);
  return mipTexture(c, true);
}

// ───────────────────────────── FX textures ─────────────────────────────

function radial(size: number, stops: [number, string][]): Texture {
  const { c, g } = canvas(size, size);
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) gr.addColorStop(o, col);
  g.fillStyle = gr;
  g.fillRect(0, 0, size, size);
  return mipTexture(c, false);
}

function badgeTex(draw: (g: CanvasRenderingContext2D) => void, bg: string): Texture {
  const s = 64;
  const { c, g } = canvas(s, s);
  g.beginPath();
  g.arc(s / 2, s / 2, s / 2 - 3, 0, Math.PI * 2);
  g.fillStyle = bg;
  g.fill();
  g.lineWidth = 5;
  g.strokeStyle = '#ffffff';
  g.stroke();
  g.strokeStyle = '#ffffff';
  g.fillStyle = '#ffffff';
  g.lineCap = 'round';
  g.lineJoin = 'round';
  draw(g);
  return mipTexture(c, true);
}

function makeFx(): FxTextures {
  const flame: Texture[] = [];
  // soft layered tongues: red outer, orange body, pale core; each frame leans and flickers differently
  for (let f = 0; f < 4; f++) {
    const { c, g } = canvas(64, 96);
    const lean = [-5, 3, 6, -2][f]!;
    const hts = [78, 86, 72, 82][f]!;
    const tongue = (k: number, hh: number, top: string, mid: string, bot: string, dx: number): void => {
      const cx = 32 + dx;
      const gr = g.createLinearGradient(0, 94 - hh, 0, 94);
      gr.addColorStop(0, top); gr.addColorStop(0.45, mid); gr.addColorStop(1, bot);
      g.fillStyle = gr;
      g.beginPath();
      g.moveTo(cx - 24 * k, 94);
      g.bezierCurveTo(cx - 30 * k, 94 - hh * 0.4, cx - 14 * k + lean * 0.6, 94 - hh * 0.55, cx - 3 * k + lean, 94 - hh);
      g.bezierCurveTo(cx + 4 * k + lean * 0.5, 94 - hh * 0.62, cx + 12 * k, 94 - hh * 0.78, cx + 15 * k + lean * 0.4, 94 - hh * 0.7);
      g.bezierCurveTo(cx + 30 * k, 94 - hh * 0.4, cx + 30 * k, 94 - hh * 0.2, cx + 24 * k, 94);
      g.closePath();
      g.fill();
    };
    g.filter = 'blur(2.6px)';
    tongue(1, hts, 'rgba(214,60,34,0)', 'rgba(224,72,38,0.92)', 'rgba(170,40,28,0.95)', 0);
    tongue(0.62, hts * 0.78, 'rgba(255,170,60,0)', 'rgba(255,150,48,0.95)', 'rgba(240,110,36,0.95)', lean * 0.15);
    tongue(0.3, hts * 0.5, 'rgba(255,240,170,0)', 'rgba(255,226,130,0.98)', 'rgba(255,214,110,0.98)', lean * 0.1);
    flame.push(mipTexture(c, false));
  }
  const coin = (() => {
    const { c, g } = canvas(48, 48);
    g.beginPath(); g.arc(24, 24, 20, 0, 7); g.fillStyle = '#f4c542'; g.fill();
    g.lineWidth = 4; g.strokeStyle = '#b8860b'; g.stroke();
    g.fillStyle = '#b8860b'; g.font = '700 26px system-ui'; g.textAlign = 'center'; g.fillText('$', 24, 33);
    return mipTexture(c, false);
  })();
  const star = (() => {
    const { c, g } = canvas(32, 32);
    g.fillStyle = '#fff';
    g.beginPath();
    for (let i = 0; i < 8; i++) { const r = i % 2 ? 4 : 14; const a = (i / 8) * Math.PI * 2; g.lineTo(16 + Math.cos(a) * r, 16 + Math.sin(a) * r); }
    g.fill();
    return mipTexture(c, false);
  })();
  const drop = (() => {
    const { c, g } = canvas(24, 36);
    g.fillStyle = '#7fc7ff';
    g.beginPath(); g.moveTo(12, 2); g.bezierCurveTo(22, 18, 22, 32, 12, 34); g.bezierCurveTo(2, 32, 2, 18, 12, 2); g.fill();
    return mipTexture(c, false);
  })();
  const confetti = (() => {
    const { c, g } = canvas(12, 20);
    g.fillStyle = '#fff'; g.fillRect(0, 0, 12, 20);
    return mipTexture(c, false);
  })();
  const pixel = (() => { const { c, g } = canvas(4, 4); g.fillStyle = '#fff'; g.fillRect(0, 0, 4, 4); return mipTexture(c, false); })();
  const badge = {
    unreachable: badgeTex((g) => { g.lineWidth = 7; g.beginPath(); g.moveTo(32, 14); g.lineTo(32, 36); g.stroke(); g.beginPath(); g.arc(32, 47, 3.5, 0, 7); g.fill(); }, '#d9366f'),
    noRoute: badgeTex((g) => { g.lineWidth = 6; g.beginPath(); g.moveTo(18, 32); g.lineTo(46, 32); g.moveTo(38, 22); g.lineTo(48, 32); g.lineTo(38, 42); g.stroke(); }, '#c75a2a'),
    dirty: badgeTex((g) => { g.lineWidth = 6; g.beginPath(); g.moveTo(40, 14); g.lineTo(26, 38); g.stroke(); g.beginPath(); g.moveTo(18, 38); g.lineTo(36, 38); g.lineTo(32, 50); g.lineTo(16, 50); g.closePath(); g.fill(); }, '#a07a3a'),
    power: badgeTex((g) => { g.beginPath(); g.moveTo(36, 10); g.lineTo(20, 35); g.lineTo(31, 35); g.lineTo(27, 54); g.lineTo(45, 27); g.lineTo(33, 27); g.closePath(); g.fill(); }, '#5a5f8a'),
    closed: badgeTex((g) => { g.lineWidth = 7; g.beginPath(); g.moveTo(21, 21); g.lineTo(43, 43); g.moveTo(43, 21); g.lineTo(21, 43); g.stroke(); }, '#6d6a74'),
    pipe: badgeTex((g) => { g.beginPath(); g.moveTo(32, 12); g.bezierCurveTo(48, 32, 46, 50, 32, 52); g.bezierCurveTo(18, 50, 16, 32, 32, 12); g.fill(); }, '#3f8ad9'),
    fire: badgeTex((g) => { g.beginPath(); g.moveTo(32, 10); g.bezierCurveTo(50, 28, 48, 54, 32, 54); g.bezierCurveTo(16, 54, 14, 36, 24, 26); g.bezierCurveTo(26, 34, 30, 34, 32, 10); g.fill(); }, '#e0432a'),
    broken: badgeTex((g) => { g.lineWidth = 6; g.beginPath(); g.moveTo(18, 46); g.lineTo(32, 16); g.lineTo(46, 46); g.closePath(); g.stroke(); g.beginPath(); g.moveTo(32, 26); g.lineTo(32, 36); g.stroke(); }, '#e08a1a'),
  };
  const cone = (() => {
    const { c, g } = canvas(200, 90);
    g.filter = 'blur(5px)';
    const gr = g.createLinearGradient(14, 0, 192, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0.75)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.28)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath(); g.moveTo(14, 40); g.lineTo(190, 10); g.lineTo(190, 80); g.lineTo(14, 50); g.closePath(); g.fill();
    return mipTexture(c, false);
  })();
  const rain = (() => {
    const { c, g } = canvas(64, 128);
    g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      const x = 4 + hash01(i, 21) * 56, y = hash01(i, 22) * 128, l = 12 + hash01(i, 23) * 22;
      g.lineWidth = 1 + hash01(i, 24) * 1.2;
      g.globalAlpha = 0.35 + hash01(i, 25) * 0.55;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - l * 0.16, y + l); g.stroke();
      if (y + l > 128) { g.beginPath(); g.moveTo(x, y - 128); g.lineTo(x - l * 0.16, y + l - 128); g.stroke(); }
    }
    return mipTexture(c, false);
  })();
  const lantern = (() => {
    const { c, g } = canvas(96, 128);
    const halo = g.createRadialGradient(48, 62, 4, 48, 62, 48);
    halo.addColorStop(0, 'rgba(255,200,110,0.55)'); halo.addColorStop(1, 'rgba(255,170,70,0)');
    g.fillStyle = halo; g.fillRect(0, 0, 96, 128);
    const body = g.createLinearGradient(0, 38, 0, 90);
    body.addColorStop(0, '#fff0c0'); body.addColorStop(0.5, '#ffc766'); body.addColorStop(1, '#f08a3a');
    g.fillStyle = body;
    g.beginPath(); g.moveTo(32, 40); g.quadraticCurveTo(48, 34, 64, 40); g.lineTo(66, 80); g.quadraticCurveTo(48, 92, 30, 80); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(130,60,20,0.6)'; g.lineWidth = 2;
    for (const x of [40, 48, 56]) { g.beginPath(); g.moveTo(x, 38); g.quadraticCurveTo(x + (x - 48) * 0.5, 62, x, 86); g.stroke(); }
    g.fillStyle = '#8a4a22'; g.fillRect(34, 36, 28, 5); g.fillRect(36, 85, 24, 4);
    return mipTexture(c, false);
  })();
  const beam = (() => {
    const { c, g } = canvas(256, 128);
    const gr = g.createLinearGradient(0, 0, 256, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0.85)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.28)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath(); g.moveTo(0, 60); g.lineTo(256, 4); g.lineTo(256, 124); g.lineTo(0, 68); g.closePath(); g.fill();
    return mipTexture(c, false);
  })();
  const ember = radial(16, [[0, 'rgba(255,230,160,1)'], [0.4, 'rgba(255,150,60,0.9)'], [1, 'rgba(255,90,30,0)']]);
  return {
    cone, rain, lantern, beam, ember,
    glow: radial(128, [[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.45)'], [1, 'rgba(255,255,255,0)']]),
    puff: radial(64, [[0, 'rgba(255,255,255,0.9)'], [0.6, 'rgba(255,255,255,0.35)'], [1, 'rgba(255,255,255,0)']]),
    spark: radial(16, [[0, 'rgba(255,255,255,1)'], [1, 'rgba(255,255,255,0)']]),
    confetti, flame, drop, star, coin, pixel, badge,
  };
}

// ───────────────────────────── people atlas ─────────────────────────────

const SHAPE_ROW_H = 64;

function recolour(g: CanvasRenderingContext2D, y0: number, w: number, h: number, shirt: number, pants: number): void {
  const img = g.getImageData(0, y0, w, h);
  const d = img.data;
  const sr = (shirt >> 16) & 255, sg = (shirt >> 8) & 255, sb = shirt & 255;
  const pr = (pants >> 16) & 255, pg = (pants >> 8) & 255, pb = pants & 255;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i]!, gg = d[i + 1]!, b = d[i + 2]!;
    if (Math.abs(r - gg) < 9 && Math.abs(gg - b) < 9 && r >= 0xa0 && r <= 0xd8) {
      if (r >= 0xc0) { d[i] = (sr * r) / 200; d[i + 1] = (sg * r) / 200; d[i + 2] = (sb * r) / 200; }
      else { d[i] = (pr * r) / 178; d[i + 1] = (pg * r) / 178; d[i + 2] = (pb * r) / 178; }
    }
  }
  g.putImageData(img, 0, y0);
}

/**
 * A dark, soft outline round each figure (about 2 texels), baked once into the atlas: people stay distinct from
 * busy or dark room interiors at every zoom, at no cost per frame. Works per frame cell so nothing bleeds across.
 */
function outlineFrames(g: CanvasRenderingContext2D, y0: number, rows: number, fw: number, fh: number, cols: number): void {
  const W = fw * cols, H = fh * rows;
  const img = g.getImageData(0, y0, W, H);
  const d = img.data;
  const src = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) src[i] = d[i * 4 + 3]!;
  const OFF: [number, number, number][] = [[-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1], [-1, -1, 0.8], [1, -1, 0.8], [-1, 1, 0.8], [1, 1, 0.8], [-2, 0, 0.55], [2, 0, 0.55], [0, -2, 0.55], [0, 2, 0.55]];
  for (let y = 0; y < H; y++) {
    const cy = y % fh;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const a0 = src[i]!;
      if (a0 >= 200) continue;
      const cx = x % fw;
      let m = 0;
      for (const [dx, dy, k] of OFF) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || nx >= fw || ny < 0 || ny >= fh) continue;
        const v = (src[i + dy * W + dx]! / 255) * k;
        if (v > m) m = v;
      }
      if (m <= 0.02) continue;
      // composite the outline (16,19,28 at up to 0.72) under whatever is already there
      const oa = m * 0.72;
      const fa = a0 / 255;
      const outA = fa + oa * (1 - fa);
      if (outA <= 0) continue;
      const j = i * 4;
      d[j] = Math.round((d[j]! * fa + 16 * oa * (1 - fa)) / outA);
      d[j + 1] = Math.round((d[j + 1]! * fa + 19 * oa * (1 - fa)) / outA);
      d[j + 2] = Math.round((d[j + 2]! * fa + 28 * oa * (1 - fa)) / outA);
      d[j + 3] = Math.round(outA * 255);
    }
  }
  g.putImageData(img, 0, y0);
}

async function buildPeople(manifest: Manifest | null, missing: Set<string>): Promise<PeopleAtlas> {
  const sheets: (HTMLImageElement | null)[] = [];
  for (const role of SHEET_ROLES) {
    const f = manifest?.files.find((x) => x.kind === 'person' && x.role === role);
    if (!f) { sheets.push(null); missing.add(`people/${role}`); continue; }
    try { sheets.push(await loadImage(ART_BASE() + f.path)); } catch { sheets.push(null); missing.add(f.path); }
  }
  const counts = SHEET_ROLES.map((r) => (civilianRoles.includes(r) ? SHIRT_PALETTE.length : (UNIFORMS[r]?.length ?? 1)));
  const rows = counts.reduce((a, b) => a + b, 0);
  const W = PEOPLE_FRAME_W * 10;
  const { c, g } = canvas(W, SHAPE_ROW_H + rows * PEOPLE_FRAME_H);
  // shapes row: dot, diamond, triangle, ring, pixel (each 32x32 cell in the first 64px band)
  const shape = (i: number, draw: () => void): void => { g.save(); g.translate(i * 32, 0); draw(); g.restore(); };
  g.lineWidth = 3;
  shape(0, () => { g.beginPath(); g.arc(16, 16, 12, 0, 7); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = 'rgba(20,16,30,.95)'; g.stroke(); });
  shape(1, () => { g.beginPath(); g.moveTo(16, 2); g.lineTo(30, 16); g.lineTo(16, 30); g.lineTo(2, 16); g.closePath(); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = 'rgba(20,16,30,.95)'; g.stroke(); });
  shape(2, () => { g.beginPath(); g.moveTo(16, 3); g.lineTo(30, 28); g.lineTo(2, 28); g.closePath(); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = 'rgba(20,16,30,.95)'; g.lineJoin = 'round'; g.stroke(); });
  shape(3, () => { g.beginPath(); g.arc(16, 16, 13, 0, 7); g.strokeStyle = '#fff'; g.lineWidth = 4; g.stroke(); });
  g.fillStyle = '#fff';
  g.fillRect(4 * 32, 0, 32, 32); // pixel cell (solid white)
  let row = 0;
  const frames: Texture[][][] = [];
  const tmp: { rowIdx: number; roleIdx: number; palIdx: number }[] = [];
  for (let ri = 0; ri < SHEET_ROLES.length; ri++) {
    const role = SHEET_ROLES[ri]!;
    const img = sheets[ri];
    for (let pi = 0; pi < counts[ri]!; pi++) {
      const y0 = SHAPE_ROW_H + row * PEOPLE_FRAME_H;
      if (img) {
        g.drawImage(img, 0, y0);
        const shirt = civilianRoles.includes(role) ? SHIRT_PALETTE[pi]! : UNIFORMS[role]![pi]!;
        const pants = civilianRoles.includes(role) ? PANTS_PALETTE[(pi * 3 + 1) % PANTS_PALETTE.length]! : shade(shirt, 0.6);
        recolour(g, y0, W, PEOPLE_FRAME_H, shirt, pants);
      } else {
        // fallback stick figure
        for (let f = 0; f < 10; f++) {
          g.fillStyle = hex(civilianRoles.includes(role) ? SHIRT_PALETTE[pi]! : UNIFORMS[role]![pi]!);
          g.fillRect(f * 32 + 10, y0 + 18, 12, 24);
          g.fillStyle = '#e8c4a0';
          g.beginPath(); g.arc(f * 32 + 16, y0 + 12, 7, 0, 7); g.fill();
          g.fillStyle = '#39435a';
          g.fillRect(f * 32 + 11, y0 + 42, 4, 12 + (f < 8 ? Math.sin(f) * 2 : 0));
          g.fillRect(f * 32 + 17, y0 + 42, 4, 12 - (f < 8 ? Math.sin(f) * 2 : 0));
        }
      }
      tmp.push({ rowIdx: row, roleIdx: ri, palIdx: pi });
      row++;
    }
  }
  if (sheets.some((x) => x)) outlineFrames(g, SHAPE_ROW_H, row, PEOPLE_FRAME_W, PEOPLE_FRAME_H, 10);
  const source = Texture.from(c, true);
  source.source.scaleMode = 'linear';
  source.source.autoGenerateMipmaps = false;
  for (const t of tmp) {
    (frames[t.roleIdx] ??= [])[t.palIdx] = Array.from({ length: 10 }, (_, f) =>
      new Texture({ source: source.source, frame: new Rectangle(f * PEOPLE_FRAME_W, SHAPE_ROW_H + t.rowIdx * PEOPLE_FRAME_H, PEOPLE_FRAME_W, PEOPLE_FRAME_H) }));
  }
  const sub = (i: number, size = 32): Texture => new Texture({ source: source.source, frame: new Rectangle(i * 32, 0, size, size) });
  const roleIndexMap: Record<Role, number> = { worker: 0, resident: 1, guest: 2, visitor: 3, cleaner: 4, guard: 5, porter: 6, inspector: 3 };
  return {
    source,
    frames,
    paletteCount: (ri) => counts[ri] ?? 1,
    shapes: { dot: sub(0), diamond: sub(1), tri: sub(2), ring: sub(3), pixel: new Texture({ source: source.source, frame: new Rectangle(4 * 32 + 8, 8, 16, 16) }) },
    roleIndex: (role) => roleIndexMap[role] ?? 0,
  };
}

// ───────────────────────────── loader ─────────────────────────────

export async function loadTextures(): Promise<Textures> {
  const missing = new Set<string>();
  let manifest: Manifest | null = null;
  try {
    const r = await fetch(`${ART_BASE()}manifest.json`, { cache: 'no-cache' });
    if (r.ok) manifest = (await r.json()) as Manifest;
  } catch { /* fall back to procedural art */ }

  const roomTex = new Map<string, Texture>();
  const shaftTex = new Map<string, Texture>();
  const carTex = new Map<string, Texture>();
  const shaftNightTex = new Map<string, Texture>();
  const carNightTex = new Map<string, Texture>();
  const sceneTex = new Map<string, Texture>();
  const owned: Texture[] = [];
  const roomStateOf = new Map<Texture, string>();
  const jobs: Promise<void>[] = [];
  const queue = (f: ManifestFile, put: (t: Texture) => void): void => {
    jobs.push((async () => {
      try {
        const img = await loadImage(ART_BASE() + f.path);
        const t = mipTexture(img, true);
        if (/(sidewalk|soil)\.png$/.test(f.path)) t.source.addressMode = 'repeat';
        owned.push(t);
        put(t);
      } catch { missing.add(f.path); }
    })());
  };
  if (manifest) {
    for (const f of manifest.files) {
      if (f.kind === 'room' && f.id && f.variant && f.state) {
        const st = f.state;
        queue(f, (t) => { roomTex.set(`${f.id}.${f.variant}.${f.state}`, t); roomStateOf.set(t, st); });
      }
      else if (f.kind === 'shaft' || f.kind === 'car') {
        // lifts/shaft.{kind}.{mid|top|bottom}[.night].png and lifts/car.{kind}.{open|closed}[.night].png
        const m = /lifts\/(shaft|car)\.([a-z]+)\.([a-z]+)(\.night)?\.png$/.exec(f.path);
        if (!m) continue;
        const [, what, lift, part, night] = m;
        const key = `${lift}.${part}`;
        const map = what === 'shaft' ? (night ? shaftNightTex : shaftTex) : night ? carNightTex : carTex;
        queue(f, (t) => map.set(key, t));
      } else if (f.kind === 'scenery') {
        const name = /([^/]+)\.png$/.exec(f.path)?.[1];
        if (name) queue(f, (t) => sceneTex.set(name, t));
      }
    }
  }
  // limit concurrency by awaiting in chunks is unnecessary: the browser queues image requests.
  const [people] = await Promise.all([buildPeople(manifest, missing), Promise.all(jobs)]);
  const fx = makeFx();
  const fallbackCache = new Map<string, Texture>();
  const fb = (key: string, make: () => Texture): Texture => {
    let t = fallbackCache.get(key);
    if (!t) { t = make(); fallbackCache.set(key, t); }
    return t;
  };

  const states = (kind: RoomKind): readonly string[] => manifest?.rooms[kind]?.states ?? ['day', 'night', 'vacant'];
  return {
    manifest,
    missing,
    hasState: states,
    room(kind, variant, state) {
      return (
        roomTex.get(`${kind}.${variant}.${state}`) ??
        roomTex.get(`${kind}.a.${state}`) ??
        roomTex.get(`${kind}.${variant}.day`) ??
        roomTex.get(`${kind}.a.day`) ??
        fb(`${kind}.${state === 'night' ? 'night' : state === 'vacant' ? 'vacant' : 'day'}`, () => fallbackRoom(kind, state))
      );
    },
    shaft(kind, piece) {
      return shaftTex.get(`${kind}.${piece}`) ?? shaftTex.get(`${kind}.mid`) ?? fb(`shaft.${kind}.${piece}`, () => fallbackShaft(piece, kind === 'express' ? 3 : 2));
    },
    car(kind, open) {
      return carTex.get(`${kind}.${open ? 'open' : 'closed'}`) ?? fb(`car.${kind}.${open}`, () => fallbackCar(kind === 'express' ? 3 : 2, open));
    },
    shaftNight(kind, piece) {
      return shaftNightTex.get(`${kind}.${piece}`) ?? (piece === 'mid' ? null : shaftNightTex.get(`${kind}.mid`) ?? null);
    },
    carNight(kind, open) {
      return carNightTex.get(`${kind}.${open ? 'open' : 'closed'}`) ?? null;
    },
    scenery(name) {
      return sceneTex.get(name) ?? fb(`scenery.${name}`, () => makeScenery(name));
    },
    sceneryArt(name) { return sceneTex.has(name); },
    sceneryProc(name) { return fb(`scenery.${name}`, () => makeScenery(name)); },
    people,
    fx,
    all() {
      // the renderer pops from the end: put night / vacant art there (the day art of what is on screen gets
      // uploaded by the first frames anyway)
      const lit = (t: Texture): number => (roomStateOf.get(t) === 'day' ? 1 : 0);
      return [...owned].sort((a, b) => lit(b) - lit(a));
    },
    destroy() {
      for (const t of [...owned, ...fallbackCache.values(), ...Object.values(fx.badge), ...fx.flame, fx.glow, fx.puff, fx.spark, fx.confetti, fx.drop, fx.star, fx.coin, fx.pixel, fx.cone, fx.rain, fx.lantern, fx.beam, fx.ember]) t.destroy(true);
      for (const row of people.frames) for (const pal of row) for (const t of pal) t.destroy(false);
      for (const t of Object.values(people.shapes)) t.destroy(false);
      people.source.destroy(true);
    },
  };
}
