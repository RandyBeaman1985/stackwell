// Static world scenery: layered soil cross-section, road, kerb, sidewalk and lot boundary. Street furniture and
// everything that moves lives in street.ts; the foundation and retaining walls around built basements in tower.ts.
import { Container, Graphics, Sprite, Texture, TilingSprite } from 'pixi.js';
import { LOT_W, MAX_FLOOR, MIN_FLOOR } from '../sim';
import { FLOOR_PX, LOT_PX, SCENE_MARGIN_TILES, TILE_PX, hash01, streetGeom } from './geom';
import type { StreetGeom } from './geom';
import type { Textures } from './textures';

const EXTENT = SCENE_MARGIN_TILES * TILE_PX;
const DEPTH_PX = -MIN_FLOOR * FLOOR_PX; // bottom of B6
const SOIL_BOTTOM = DEPTH_PX + 2.2 * FLOOR_PX;

interface Layer { y0: number; y1: number; color: number; alpha: number; seed: number }

/** Wavy-topped band polygon points across [x0, x1]. */
function band(g: Graphics, x0: number, x1: number, yTop: number, yBottom: number, amp: number, seed: number): void {
  const pts: number[] = [];
  for (let x = x0; x <= x1 + 24; x += 24) {
    const w = Math.sin(x * 0.0021 + seed) * amp + Math.sin(x * 0.0067 + seed * 2.3) * amp * 0.45 + Math.sin(x * 0.017 + seed * 4.1) * amp * 0.15;
    pts.push(x, yTop + w);
  }
  pts.push(x1 + 24, yBottom, x0, yBottom);
  g.poly(pts);
}

export interface GroundBuild {
  root: Container;
  geom: StreetGeom;
}

export function buildGround(tex: Textures): GroundBuild {
  const root = new Container();
  const sideTex = tex.scenery('sidewalk');
  const geom = streetGeom(Math.round(sideTex.height));
  const x0 = -EXTENT;
  const x1 = LOT_PX + EXTENT;
  const W = x1 - x0;

  // ───────── soil: tiled earth texture, strata bands, darkening with depth ─────────
  // The art's soil tile carries buried services, so it is used once for the shallow strip; below it the plain procedural
  // earth tiles (repeating pipes every 192 px would look like a pipe farm).
  const artSoil = tex.sceneryArt('soil');
  const SHALLOW = artSoil ? tex.scenery('soil').height : 0;
  const soil = new TilingSprite({ texture: artSoil ? tex.sceneryProc('soil') : tex.scenery('soil'), width: W, height: SOIL_BOTTOM });
  soil.position.set(x0, 0);
  if (artSoil) soil.tint = 0xcdb394;
  root.addChild(soil);
  if (artSoil) {
    const top = new TilingSprite({ texture: tex.scenery('soil'), width: W, height: SHALLOW });
    top.position.set(x0, 0);
    root.addChild(top);
  }

  const g = new Graphics();
  const layers: Layer[] = [
    ...(artSoil ? [{ y0: SHALLOW - 8, y1: SHALLOW + 46, color: 0x2e2118, alpha: 0.55, seed: 0.7 }] : [{ y0: 0, y1: 120, color: 0x3a2a1c, alpha: 0.38, seed: 1.3 }]), // loam / seam under the art strip
    { y0: 120, y1: 430, color: 0xc08a54, alpha: 0.2, seed: 2.9 }, // clay
    { y0: 430, y1: 720, color: 0xd9c08a, alpha: 0.22, seed: 4.2 }, // sandy gravel
    { y0: 720, y1: 1010, color: 0x6a5a4a, alpha: 0.34, seed: 5.5 }, // compact subsoil
    { y0: 1010, y1: SOIL_BOTTOM, color: 0x59585f, alpha: 0.46, seed: 6.8 }, // weathered rock
  ];
  for (const l of layers) {
    band(g, x0, x1, l.y0, l.y1 + (l.y0 === 0 ? 0 : 30), l.y0 === 0 ? 0 : 16, l.seed);
    g.fill({ color: l.color, alpha: l.alpha });
    if (l.y0 > 0) {
      // darker seam line along each boundary
      const pts: number[] = [];
      for (let x = x0; x <= x1 + 24; x += 24) {
        const w = Math.sin(x * 0.0021 + l.seed) * 16 + Math.sin(x * 0.0067 + l.seed * 2.3) * 7.2 + Math.sin(x * 0.017 + l.seed * 4.1) * 2.4;
        pts.push(x, l.y0 + w);
      }
      g.poly(pts, false).stroke({ width: 2.5, color: 0x1f160f, alpha: 0.22 });
    }
  }
  // pebbles and cobbles per layer; bigger and greyer with depth
  for (let i = 0; i < 520; i++) {
    const x = x0 + hash01(i, 31) * W;
    const y = Math.max(SHALLOW + 30, 18 + hash01(i, 32) * (SOIL_BOTTOM - 40));
    const d = y / SOIL_BOTTOM;
    const r = 3 + hash01(i, 33) * (6 + d * 16);
    const grey = d > 0.62;
    g.ellipse(x + 1.5, y + 2, r * 1.15, r * 0.85).fill({ color: 0x120c08, alpha: 0.28 });
    g.ellipse(x, y, r * 1.15, r * 0.85).fill({ color: grey ? 0x77767e : hash01(i, 34) < 0.5 ? 0x9b8466 : 0xb59c76, alpha: 0.7 });
    g.ellipse(x - r * 0.3, y - r * 0.3, r * 0.5, r * 0.3).fill({ color: 0xffffff, alpha: 0.18 });
  }
  // roots hanging from the topsoil
  for (let i = 0; i < 70; i++) {
    const x = x0 + hash01(i, 41) * W;
    const len = 30 + hash01(i, 42) * 80;
    const dx = (hash01(i, 43) - 0.5) * 60;
    g.moveTo(x, 2).bezierCurveTo(x + dx * 0.2, len * 0.3, x - dx * 0.6, len * 0.7, x + dx, len)
      .stroke({ width: 2 + hash01(i, 44) * 2, color: 0x5a3e24, alpha: 0.55 });
  }
  // buried services: cable duct, water main, old drain
  const pipe = (y: number, h: number, c1: number, c2: number): void => {
    g.rect(x0, y, W, h).fill({ color: 0x120c08, alpha: 0.25 });
    g.rect(x0, y - h / 2, W, h).fill(c1);
    g.rect(x0, y - h / 2, W, h * 0.3).fill({ color: 0xffffff, alpha: 0.25 });
    for (let x = x0; x < x1; x += 190) g.rect(x, y - h / 2 - 2, 7, h + 4).fill(c2);
  };
  if (!artSoil) {
    pipe(150, 16, 0x5f646b, 0x44484f);
    pipe(214, 22, 0x477680, 0x335a63);
    pipe(168, 4, 0xb8743a, 0xb8743a);
  }
  // boulders and fossils in the deep layers
  for (let i = 0; i < 18; i++) {
    const x = x0 + hash01(i, 51) * W;
    const y = 1040 + hash01(i, 52) * (SOIL_BOTTOM - 1080);
    const r = 24 + hash01(i, 53) * 40;
    g.ellipse(x + 3, y + 5, r * 1.2, r * 0.8).fill({ color: 0x0d0b10, alpha: 0.35 });
    g.ellipse(x, y, r * 1.2, r * 0.8).fill(0x6b6a73);
    g.ellipse(x - r * 0.3, y - r * 0.28, r * 0.6, r * 0.3).fill({ color: 0xffffff, alpha: 0.14 });
  }
  for (let i = 0; i < 6; i++) {
    const x = x0 + hash01(i, 61) * W;
    const y = 560 + hash01(i, 62) * 380;
    for (let k = 0; k < 4; k++) g.circle(x, y, 7 + k * 6).stroke({ width: 2, color: 0xe8dcc0, alpha: 0.18 });
  }
  // depth shading: one smooth veil that thickens toward the bottom (the lit basements read against it)
  root.addChild(g);
  const vc = document.createElement('canvas');
  vc.width = 4;
  vc.height = 128;
  const vg = vc.getContext('2d')!;
  const grd = vg.createLinearGradient(0, 0, 0, 128);
  for (let i = 0; i <= 12; i++) { const u = i / 12; grd.addColorStop(u, `rgba(9,6,16,${(0.66 * Math.pow(u, 1.3)).toFixed(3)})`); }
  vg.fillStyle = grd;
  vg.fillRect(0, 0, 4, 128);
  const veilTex = Texture.from(vc, true);
  veilTex.source.scaleMode = 'linear';
  const veil = new Sprite(veilTex);
  veil.position.set(x0, 0);
  veil.width = W;
  veil.height = SOIL_BOTTOM;
  root.addChild(veil);
  const g2 = new Graphics();
  // bedrock under the deepest level
  g2.rect(x0, SOIL_BOTTOM, W, 500).fill(0x34323c);
  for (let i = 0; i < 46; i++) {
    const x = x0 + hash01(i, 71) * W;
    g2.poly([x, SOIL_BOTTOM, x + 60 + hash01(i, 72) * 100, SOIL_BOTTOM + 30, x + 20, SOIL_BOTTOM + 90 + hash01(i, 73) * 110]).fill({ color: 0x25232d, alpha: 0.7 });
  }
  root.addChild(g2);

  // ───────── road ─────────
  const r = new Graphics();
  const { roadBottom, roadTop, kerbY, sw } = geom;
  // far verge: low planter wall and hedge behind the road
  r.rect(x0, roadTop - 12, W, 12).fill(0x9c9382);
  r.rect(x0, roadTop - 12, W, 3).fill(0xcfc7b4);
  r.rect(x0, roadTop - 1, W, 2).fill({ color: 0x3d3431, alpha: 0.5 });
  for (let x = x0; x < x1; x += 46) {
    const hgt = 18 + hash01(x | 0, 81) * 14;
    r.ellipse(x + 23, roadTop - 14 - hgt * 0.4, 30, hgt).fill(hash01(x | 0, 82) < 0.5 ? 0x4f8f4e : 0x5fa15a);
    r.ellipse(x + 17, roadTop - 18 - hgt * 0.5, 14, hgt * 0.45).fill({ color: 0xbfe6a0, alpha: 0.35 });
  }
  // asphalt
  r.rect(x0, roadTop, W, roadBottom - roadTop).fill(0x5d5c63);
  r.rect(x0, roadTop, W, 14).fill({ color: 0x000000, alpha: 0.14 });
  for (let i = 0; i < 160; i++) {
    r.rect(x0 + hash01(i, 91) * W, roadTop + 6 + hash01(i, 92) * (roadBottom - roadTop - 10), 6 + hash01(i, 93) * 26, 1.5)
      .fill({ color: hash01(i, 94) < 0.5 ? 0x4a4950 : 0x75747c, alpha: 0.5 });
  }
  const mid = (roadTop + roadBottom) / 2 - 4;
  for (let x = x0; x < x1; x += 120) r.rect(x, mid - 2, 62, 4).fill({ color: 0xf2e6a8, alpha: 0.8 });
  // zebra crossings just outside the lot
  for (const cx of [-5 * TILE_PX, LOT_PX + 5 * TILE_PX]) for (let k = 0; k < 7; k++) r.rect(cx - 52 + k * 16, roadTop + 6, 9, roadBottom - roadTop - 10).fill({ color: 0xf3efe4, alpha: 0.72 });
  // kerb stone face + gutter
  r.rect(x0, roadBottom - 3, W, 3).fill({ color: 0x2d2a30, alpha: 0.55 });
  r.rect(x0, kerbY - 7, W, 7).fill(0xb6ac98);
  r.rect(x0, kerbY - 7, W, 2).fill(0xe4dccb);
  r.rect(x0, kerbY - 1, W, 1.5).fill({ color: 0x3d3431, alpha: 0.4 });
  // manholes and drains
  for (const mx of [-9, 24, 71, LOT_W + 8]) {
    r.ellipse(mx * TILE_PX, roadBottom - 12, 24, 5).fill(0x3d3b42);
    r.ellipse(mx * TILE_PX, roadBottom - 13, 21, 3.4).fill(0x6d6a72);
  }
  for (let x = x0 + 130; x < x1; x += 380) r.rect(x, roadBottom - 9, 34, 5).fill({ color: 0x1d1b21, alpha: 0.8 });
  root.addChild(r);

  // ───────── sidewalk (tiled sprite) ─────────
  const side = new TilingSprite({ texture: sideTex, width: W, height: sw });
  side.position.set(x0, -sw);
  root.addChild(side);

  // ───────── lot boundary ─────────
  const b = new Graphics();
  const top = -(MAX_FLOOR + 2) * FLOOR_PX;
  for (const lx of [0, LOT_PX]) {
    for (let y = -sw - 8; y > top; y -= 96) b.rect(lx - 1.5, y - 48, 3, 48).fill({ color: 0xffffff, alpha: 0.1 });
    b.rect(lx - 4, -sw - 44, 8, 44).fill(0xe8a33d);
    b.rect(lx - 4, -sw - 44, 8, 8).fill(0xfff1c2);
    b.rect(lx - 4, -sw - 4, 8, 4).fill({ color: 0x3d3431, alpha: 0.6 });
  }
  for (let t = 0; t <= LOT_W; t += 10) b.rect(t * TILE_PX - 1.5, -sw, 3, 8).fill({ color: 0xe8a33d, alpha: 0.9 });
  root.addChild(b);

  return { root, geom };
}

/** Bottom of the soil block in world px (basement depth plus margin). */
export const GROUND_BOTTOM = SOIL_BOTTOM;
export { SCENE_MARGIN_TILES };
