// Screen-space backdrop: sky gradient, stars, sun/moon, clouds and three parallax skyline layers (lit windows at night).
import { Container, Graphics, Sprite, Texture, TilingSprite } from 'pixi.js';
import { hash01 } from './geom';
import type { RGB } from './logic';
import { bodyArc, daylight, mix, nightAmount, rgbToInt, skyColors, twilight } from './logic';
import { overcast } from './weather';
import type { Lightning, WeatherState } from './weather';

function canvas(w: number, h: number): { c: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) throw new Error('2d canvas unavailable');
  return { c, g };
}

interface SkylineLayer {
  base: TilingSprite;
  lit: TilingSprite;
  texH: number;
  /** horizontal parallax factor relative to the world, vertical follow factor, scale relative to camera zoom */
  px: number;
  py: number;
  k: number;
  haze: number;
  textures: Texture[];
}

const TEX_W = 2048;

function makeSkyline(seed: number, scale: number, minH: number, maxH: number, texH: number): { base: Texture; lit: Texture } {
  const a = canvas(TEX_W, texH);
  const b = canvas(TEX_W, texH);
  const g = a.g;
  const l = b.g;
  let x = 0;
  let i = 0;
  while (x < TEX_W) {
    const r1 = hash01(seed, i, 1), r2 = hash01(seed, i, 2), r3 = hash01(seed, i, 3), r4 = hash01(seed, i, 4);
    let w = Math.round((60 + r1 * 120) * scale);
    if (x + w > TEX_W || TEX_W - (x + w) < 40 * scale) w = TEX_W - x;
    const h = Math.round(minH + (maxH - minH) * (r2 * r2 * 0.4 + r3 * 0.6));
    const y = texH - h;
    const tone = 200 + Math.round(r4 * 40);
    g.fillStyle = `rgb(${tone - 10},${tone},${tone + 12})`;
    g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(255,255,255,0.18)';
    g.fillRect(x, y, Math.max(2, w * 0.12), h);
    g.fillStyle = 'rgba(30,40,70,0.12)';
    g.fillRect(x + w - Math.max(2, w * 0.15), y, Math.max(2, w * 0.15), h);
    const roof = hash01(seed, i, 5);
    g.fillStyle = `rgb(${tone - 30},${tone - 22},${tone - 8})`;
    if (roof < 0.25) g.fillRect(x + w * 0.4, y - 10 * scale, 3 * scale, 10 * scale);
    else if (roof < 0.5) g.fillRect(x + w * 0.15, y - 8 * scale, w * 0.3, 8 * scale);
    else if (roof < 0.6) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + w / 2, y - 22 * scale); g.lineTo(x + w, y); g.fill(); }
    const cw = Math.max(5, Math.round(9 * scale));
    const ch = Math.max(6, Math.round(12 * scale));
    const gx = cw + Math.round(5 * scale);
    const gy = ch + Math.round(7 * scale);
    for (let wy = y + gy * 0.6; wy < texH - gy * 0.8; wy += gy) {
      for (let wx = x + gx * 0.5; wx + cw < x + w - 2; wx += gx) {
        const on = hash01(seed, Math.floor(wx), Math.floor(wy)) < 0.42;
        g.fillStyle = on ? 'rgba(120,150,190,0.55)' : 'rgba(110,140,180,0.38)';
        g.fillRect(wx, wy, cw, ch);
        if (on) {
          l.fillStyle = hash01(seed, Math.floor(wx), 9) < 0.7 ? 'rgb(255,214,130)' : 'rgb(255,236,190)';
          l.fillRect(wx, wy, cw, ch);
        }
      }
    }
    x += w + Math.round((hash01(seed, i, 6) * 10 - 3) * scale);
    i++;
  }
  const tb = Texture.from(a.c, true);
  const tl = Texture.from(b.c, true);
  tb.source.scaleMode = 'linear';
  tl.source.scaleMode = 'linear';
  tb.source.addressMode = 'repeat';
  tl.source.addressMode = 'repeat';
  return { base: tb, lit: tl };
}

function cloudTexture(seed: number): Texture {
  const { c, g } = canvas(256, 96);
  for (let i = 0; i < 9; i++) {
    const x = 40 + hash01(seed, i, 1) * 176;
    const y = 52 + (hash01(seed, i, 2) - 0.5) * 22 - Math.sin((x / 256) * Math.PI) * 14;
    const r = 18 + hash01(seed, i, 3) * 22;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(255,255,255,0.95)');
    gr.addColorStop(0.7, 'rgba(255,255,255,0.7)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  }
  const t = Texture.from(c, true);
  t.source.scaleMode = 'linear';
  return t;
}

function discTexture(kind: 'sun' | 'moon' | 'halo'): Texture {
  const s = kind === 'halo' ? 256 : 96;
  const { c, g } = canvas(s, s);
  if (kind === 'halo') {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,0.7)');
    gr.addColorStop(0.25, 'rgba(255,255,255,0.22)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  } else if (kind === 'sun') {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, '#fffbe0'); gr.addColorStop(0.55, '#ffe9a0'); gr.addColorStop(0.62, 'rgba(255,225,140,0.85)'); gr.addColorStop(1, 'rgba(255,225,140,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  } else {
    g.beginPath(); g.arc(s / 2, s / 2, s * 0.34, 0, 7); g.fillStyle = '#eef0f6'; g.fill();
    g.fillStyle = 'rgba(150,160,185,0.35)';
    for (const [cx, cy, r] of [[0.42, 0.42, 0.08], [0.6, 0.55, 0.06], [0.48, 0.64, 0.05], [0.58, 0.36, 0.04]] as const) { g.beginPath(); g.arc(s * cx, s * cy, s * r, 0, 7); g.fill(); }
  }
  const t = Texture.from(c, true);
  t.source.scaleMode = 'linear';
  return t;
}

function birdTexture(): Texture {
  const { c, g } = canvas(22, 10);
  g.strokeStyle = '#2d3140'; g.lineWidth = 1.8; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(1, 3); g.quadraticCurveTo(6, 0, 11, 6); g.quadraticCurveTo(16, 0, 21, 3); g.stroke();
  const t = Texture.from(c, true);
  t.source.scaleMode = 'linear';
  return t;
}

function planeTexture(): Texture {
  const { c, g } = canvas(34, 12);
  g.fillStyle = '#e9edf5';
  g.beginPath(); g.ellipse(17, 6, 14, 2.4, 0, 0, 7); g.fill();
  g.beginPath(); g.moveTo(15, 6); g.lineTo(21, 1); g.lineTo(23, 1); g.lineTo(20, 6); g.lineTo(23, 11); g.lineTo(21, 11); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(3, 6); g.lineTo(2, 1.5); g.lineTo(5, 1.5); g.lineTo(8, 6); g.closePath(); g.fill();
  g.fillStyle = 'rgba(40,50,80,0.5)'; g.fillRect(24, 5, 5, 1.2);
  const t = Texture.from(c, true);
  t.source.scaleMode = 'linear';
  return t;
}

function trailTexture(): Texture {
  const { c, g } = canvas(160, 4);
  const gr = g.createLinearGradient(0, 0, 160, 0);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(255,255,255,0.85)');
  g.fillStyle = gr; g.fillRect(0, 0, 160, 4);
  const t = Texture.from(c, true);
  t.source.scaleMode = 'linear';
  return t;
}

type Star = Sprite & { sx: number; sy: number; ph: number };

export class SkyView {
  readonly root = new Container();
  private gradCanvas: HTMLCanvasElement;
  private gradCtx: CanvasRenderingContext2D;
  private gradTex: Texture;
  private gradSprite: Sprite;
  private stars: Star[] = [];
  private starsC = new Container();
  private clouds: { s: Sprite; x: number; y: number; v: number }[] = [];
  private cloudC = new Container();
  private layers: SkylineLayer[] = [];
  private skylineC = new Container();
  private sun: Sprite;
  private moon: Sprite;
  private halo: Sprite;
  private discs: Texture[] = [];
  private cloudTex: Texture[] = [];
  private stormClouds: { s: Sprite; x: number; y: number; v: number }[] = [];
  private flashRect: Sprite;
  private bolt = new Graphics();
  private boltId = -1;
  private birds: { flock: Container; birds: Sprite[]; ph: number; per: number; y: number; dir: number }[] = [];
  private plane: Sprite;
  private planeTrail: Sprite;
  private extraTex: Texture[] = [];
  private lastKey = '';
  /** how much the sky has been dimmed by weather and fireworks (0..1), for the owner's information */
  private w = 1;
  private h = 1;
  /** current sky horizon colour */
  horizon: RGB = [180, 220, 245];
  ambientTint = 0xffffff;

  constructor() {
    const g = canvas(2, 64);
    this.gradCanvas = g.c;
    this.gradCtx = g.g;
    this.gradTex = Texture.from(this.gradCanvas, true);
    this.gradTex.source.scaleMode = 'linear';
    this.gradSprite = new Sprite(this.gradTex);
    this.root.addChild(this.gradSprite);
    const haloTex = discTexture('halo');
    this.discs.push(haloTex);
    for (let i = 0; i < 170; i++) {
      const s = new Sprite(haloTex) as Star;
      s.anchor.set(0.5);
      s.scale.set(0.018 + hash01(i, 3) * 0.03);
      s.alpha = 0;
      s.sx = hash01(i, 1);
      s.sy = Math.pow(hash01(i, 2), 1.3) * 0.8;
      s.ph = hash01(i, 4) * 6.28;
      this.stars.push(s);
      this.starsC.addChild(s);
    }
    this.root.addChild(this.starsC);
    this.halo = new Sprite(haloTex);
    this.halo.anchor.set(0.5);
    this.halo.blendMode = 'add';
    this.sun = new Sprite(discTexture('sun'));
    this.moon = new Sprite(discTexture('moon'));
    this.sun.anchor.set(0.5);
    this.moon.anchor.set(0.5);
    this.discs.push(this.sun.texture, this.moon.texture);
    this.root.addChild(this.halo, this.sun, this.moon);
    for (let k = 0; k < 3; k++) this.cloudTex.push(cloudTexture(k + 11));
    for (let i = 0; i < 9; i++) {
      const s = new Sprite(this.cloudTex[i % 3]);
      s.anchor.set(0.5);
      s.scale.set(0.9 + hash01(i, 8) * 1.2);
      this.clouds.push({ s, x: hash01(i, 5), y: 0.08 + hash01(i, 6) * 0.38, v: 0.004 + hash01(i, 7) * 0.006 });
      this.cloudC.addChild(s);
    }
    this.root.addChild(this.cloudC);
    // low dark storm cloud bank, shown with the weather
    for (let i = 0; i < 8; i++) {
      const s = new Sprite(this.cloudTex[i % 3]);
      s.anchor.set(0.5);
      s.scale.set(2.2 + hash01(i, 18) * 1.6);
      this.stormClouds.push({ s, x: hash01(i, 15), y: -0.02 + hash01(i, 16) * 0.28, v: 0.003 + hash01(i, 17) * 0.004 });
      this.cloudC.addChild(s);
    }
    this.flashRect = new Sprite(Texture.WHITE);
    this.flashRect.blendMode = 'add';
    this.flashRect.tint = 0xb8c4ff;
    this.flashRect.alpha = 0;
    this.root.addChild(this.bolt, this.flashRect);
    // birds and a plane in the far sky (daytime), a blinking plane at night
    const bt = birdTexture();
    const pt = planeTexture();
    const tt = trailTexture();
    this.extraTex.push(bt, pt, tt);
    for (let f = 0; f < 3; f++) {
      const flock = new Container();
      const birds: Sprite[] = [];
      for (let i = 0; i < 5; i++) {
        const b = new Sprite(bt);
        b.anchor.set(0.5);
        b.x = Math.abs(i - 2) * 16 * (i % 2 ? -1 : 1) - 8 * (i === 0 ? 0 : 1);
        b.y = Math.abs(i - 2) * 7;
        b.scale.set(0.7 + hash01(f, i, 2) * 0.5);
        flock.addChild(b);
        birds.push(b);
      }
      flock.visible = false;
      this.birds.push({ flock, birds, ph: hash01(f, 21), per: 38 + f * 17, y: 0.14 + hash01(f, 22) * 0.2, dir: f % 2 ? -1 : 1 });
      this.root.addChild(flock);
    }
    this.planeTrail = new Sprite(tt);
    this.planeTrail.anchor.set(1, 0.5);
    this.plane = new Sprite(pt);
    this.plane.anchor.set(0.5);
    this.plane.visible = this.planeTrail.visible = false;
    this.root.addChild(this.planeTrail, this.plane);
    const defs = [
      { seed: 3, scale: 0.7, minH: 160, maxH: 380, texH: 420, px: 0.18, py: 0.35, k: 0.5, haze: 0.62 },
      { seed: 7, scale: 1.0, minH: 220, maxH: 560, texH: 600, px: 0.3, py: 0.5, k: 0.62, haze: 0.4 },
      { seed: 13, scale: 1.4, minH: 280, maxH: 720, texH: 760, px: 0.5, py: 0.7, k: 0.8, haze: 0.18 },
    ];
    for (const d of defs) {
      const t = makeSkyline(d.seed, d.scale, d.minH, d.maxH, d.texH);
      const base = new TilingSprite({ texture: t.base, width: 10, height: d.texH });
      const lit = new TilingSprite({ texture: t.lit, width: 10, height: d.texH });
      lit.blendMode = 'add';
      this.skylineC.addChild(base, lit);
      this.layers.push({ base, lit, texH: d.texH, px: d.px, py: d.py, k: d.k, haze: d.haze, textures: [t.base, t.lit] });
    }
    this.root.addChild(this.skylineC);
    this.resize(1, 1);
  }

  resize(w: number, h: number): void {
    this.w = w;
    this.h = h;
    this.gradSprite.width = w;
    this.gradSprite.height = h;
    for (const l of this.layers) { l.base.width = w; l.lit.width = w; }
    for (const s of this.stars) { s.x = s.sx * w; s.y = s.sy * h; }
    this.lastKey = '';
  }

  /** hour: fractional hour of day. */
  update(
    hour: number, nowMs: number, cam: { cx: number; cy: number; zoom: number }, reducedMotion: boolean, dtMs: number,
    wx: WeatherState = { kind: 'clear', cloud: 0, rain: 0, storm: 0, wet: 0 }, lightning: Lightning = { flash: 0, x: 0.5, id: 0 }, dim = 0,
  ): void {
    const night = nightAmount(hour);
    const tw = twilight(hour);
    const skyRaw = skyColors(hour);
    // weather: overcast greys the sky and dims the light; the fireworks dim it a little more; lightning flashes it
    const oc = overcast(wx);
    const greyTop: RGB = mix([128, 138, 156], [26, 30, 52], night);
    const greyBot: RGB = mix([168, 176, 188], [44, 50, 78], night);
    const fl = lightning.flash;
    const k = oc * 0.8;
    const sky = {
      top: mix(mix(mix(skyRaw.top, greyTop, k), [4, 6, 18], dim * 0.55), [170, 180, 255], fl * 0.55),
      bottom: mix(mix(mix(skyRaw.bottom, greyBot, k), [10, 12, 30], dim * 0.5), [190, 198, 255], fl * 0.5),
    };
    const key = `${hour.toFixed(3)}:${oc.toFixed(2)}:${dim.toFixed(2)}:${fl.toFixed(2)}`;
    if (key !== this.lastKey) {
      this.lastKey = key;
      const g = this.gradCtx;
      const gr = g.createLinearGradient(0, 0, 0, 64);
      gr.addColorStop(0, `rgb(${sky.top.map(Math.round).join(',')})`);
      gr.addColorStop(1, `rgb(${sky.bottom.map(Math.round).join(',')})`);
      g.fillStyle = gr;
      g.fillRect(0, 0, 2, 64);
      this.gradTex.source.update();
    }
    this.horizon = sky.bottom;
    let amb = mix(mix([255, 255, 255], [92, 104, 168], night), [255, 214, 186], tw * (1 - night) * 0.8);
    amb = mix(amb, [150, 160, 182], oc * 0.34 * (1 - night * 0.6));
    amb = mix(amb, [30, 34, 60], dim * 0.4);
    amb = mix(amb, [225, 230, 255], fl * 0.5);
    this.ambientTint = rgbToInt(amb);

    const W = this.w, H = this.h;
    const starA = Math.max(0, night * 1.2 - 0.2) * (1 - 0.85 * wx.cloud);
    this.starsC.visible = starA > 0.01;
    if (this.starsC.visible) {
      for (const s of this.stars) s.alpha = starA * (reducedMotion ? 0.8 : 0.55 + 0.45 * Math.sin(nowMs / 700 + s.ph));
    }
    const arc = bodyArc(hour);
    const place = (spr: Sprite, p: { x: number; y: number } | null, size: number): void => {
      spr.visible = !!p;
      if (!p) return;
      spr.x = W * (0.08 + 0.84 * p.x);
      spr.y = H * 0.72 - p.y * H * 0.6;
      spr.scale.set((size * Math.min(1.3, Math.max(0.6, H / 700))) / 96);
    };
    place(this.sun, arc.sun, 96);
    place(this.moon, arc.moon, 80);
    this.moon.alpha = Math.min(1, night * 1.4) * (1 - 0.85 * wx.cloud);
    this.sun.alpha = Math.min(1, daylight(hour) * 1.3 + 0.2) * (1 - 0.9 * oc);
    if (this.sun.visible && (daylight(hour) > 0.05 || tw > 0.1)) {
      this.halo.visible = true;
      this.halo.x = this.sun.x; this.halo.y = this.sun.y; this.halo.scale.set(this.sun.scale.x * 3.4);
      this.halo.tint = rgbToInt(mix([255, 230, 170], [255, 150, 90], tw));
      this.halo.alpha = (0.35 + tw * 0.5) * (1 - 0.85 * oc);
    } else if (this.moon.visible && night > 0.2) {
      this.halo.visible = true;
      this.halo.x = this.moon.x; this.halo.y = this.moon.y; this.halo.scale.set(this.moon.scale.x * 2.6);
      this.halo.tint = 0x9fb4ff; this.halo.alpha = 0.22 * night * (1 - 0.8 * oc);
    } else this.halo.visible = false;
    const cloudTint = rgbToInt(mix(mix(mix(mix([255, 255, 255], [70, 80, 130], night), [255, 188, 150], tw * (1 - night) * 0.6), [128, 134, 150], oc * 0.6), [235, 240, 255], fl * 0.7));
    const dt = Math.min(0.1, dtMs / 1000);
    for (const c of this.clouds) {
      if (!reducedMotion) c.x += c.v * dt;
      if (c.x > 1.25) c.x = -0.25;
      c.s.x = c.x * W - cam.cx * 0.02 * cam.zoom;
      c.s.y = c.y * H;
      c.s.tint = cloudTint;
      c.s.alpha = Math.min(1, (0.55 + 0.4 * (1 - night * 0.5)) * (0.55 + 0.9 * wx.cloud));
    }
    const stormTint = rgbToInt(mix(mix([120, 126, 142], [38, 42, 66], night), [225, 230, 255], fl * 0.8));
    for (const c of this.stormClouds) {
      c.s.visible = oc > 0.08;
      if (!c.s.visible) continue;
      if (!reducedMotion) c.x += c.v * dt * (1 + wx.storm);
      if (c.x > 1.3) c.x = -0.3;
      c.s.x = c.x * W - cam.cx * 0.02 * cam.zoom;
      c.s.y = c.y * H + 40;
      c.s.tint = stormTint;
      c.s.alpha = Math.min(0.95, oc * 1.05);
    }
    // lightning flash: a pale wash plus a distant bolt behind the skyline
    this.flashRect.width = W;
    this.flashRect.height = H;
    this.flashRect.alpha = reducedMotion ? 0 : fl * 0.28;
    if (fl > 0.15 && !reducedMotion) {
      if (lightning.id !== this.boltId) {
        this.boltId = lightning.id;
        const g = this.bolt;
        g.clear();
        let x = W * lightning.x;
        let y = -10;
        const pts: number[] = [x, y];
        for (let i = 0; i < 9; i++) { x += (hash01(lightning.id, i, 3) - 0.5) * 70; y += H * 0.07 + hash01(lightning.id, i, 4) * 26; pts.push(x, y); }
        g.poly(pts, false).stroke({ width: 7, color: 0xaab8ff, alpha: 0.35 });
        g.poly(pts, false).stroke({ width: 2.4, color: 0xffffff, alpha: 0.95 });
      }
      this.bolt.visible = true;
      this.bolt.alpha = Math.min(1, fl * 1.3);
    } else this.bolt.visible = false;
    this.updateFlyers(nowMs, hour, night, oc, cam, reducedMotion);
    const nightLayer: RGB = [38, 44, 86];
    for (const l of this.layers) {
      const sc = Math.max(0.3, Math.min(cam.zoom, 1)) * l.k;
      const baseY = H / 2 + (0 - cam.cy) * cam.zoom * l.py + 6;
      l.base.tileScale.set(sc);
      l.lit.tileScale.set(sc);
      l.base.height = l.texH * sc;
      l.lit.height = l.texH * sc;
      l.base.y = l.lit.y = baseY - l.texH * sc;
      const tx = -cam.cx * cam.zoom * l.px;
      l.base.tilePosition.x = tx / sc;
      l.lit.tilePosition.x = tx / sc;
      let col = mix([255, 255, 255], nightLayer, night);
      col = mix(col, [255, 206, 176], tw * (1 - night) * 0.5);
      col = mix(col, sky.bottom, l.haze * (0.55 + 0.45 * (1 - night)));
      l.base.tint = rgbToInt(col);
      const on = Math.max(0, night * 1.3 - 0.25);
      const hidden = l.base.y > H + 4;
      l.base.visible = !hidden;
      l.lit.visible = on > 0.01 && !hidden;
      l.lit.alpha = on * 0.9;
    }
  }

  /** Distant birds and a plane crossing the far sky: daytime birds, a contrail by day, blinking lights at night. */
  private updateFlyers(nowMs: number, hour: number, night: number, oc: number, cam: { cx: number; zoom: number }, reduced: boolean): void {
    const t = nowMs / 1000;
    const W = this.w, H = this.h;
    const dayOk = !reduced && daylight(hour) > 0.35 && oc < 0.6;
    for (const f of this.birds) {
      if (!dayOk) { f.flock.visible = false; continue; }
      const u = ((t / f.per + f.ph) % 1.6) / 1.6; // 0..1 crossing, then a pause
      const x = f.dir > 0 ? -0.1 + u * 1.2 : 1.1 - u * 1.2;
      f.flock.visible = u < 0.999 && x > -0.1 && x < 1.1;
      if (!f.flock.visible) continue;
      f.flock.x = x * W - cam.cx * 0.015 * cam.zoom;
      f.flock.y = f.y * H + Math.sin(t * 0.7 + f.ph * 9) * 8;
      f.flock.scale.set(f.dir * Math.max(0.8, Math.min(1.6, H / 640)), Math.max(0.8, Math.min(1.6, H / 640)));
      for (let i = 0; i < f.birds.length; i++) f.birds[i]!.scale.y = (0.7 + hash01(i, 5) * 0.4) * (0.35 + 0.65 * Math.abs(Math.sin(t * 7 + i * 1.3 + f.ph * 20)));
    }
    // plane: every ~110 s, left to right, high up
    const pu = ((t / 110 + 0.37) % 1) * 1.9;
    const showPlane = !reduced && pu < 1 && oc < 0.7;
    this.plane.visible = showPlane;
    this.planeTrail.visible = showPlane && night < 0.4;
    if (showPlane) {
      const x = -0.05 + pu * 1.1;
      const px = x * W - cam.cx * 0.008 * cam.zoom;
      const py = H * (0.08 + 0.05 * Math.sin(pu * 2)) ;
      const sc = Math.max(0.8, Math.min(1.4, H / 700));
      this.plane.position.set(px, py);
      this.plane.scale.set(sc);
      this.planeTrail.position.set(px - 14 * sc, py + 0.5);
      this.planeTrail.scale.set(sc * 1.6, sc);
      this.planeTrail.alpha = 0.55 * (1 - night);
      if (night > 0.4) {
        // at night only a blinking strobe shows
        this.plane.tint = 0x3a3f58;
        this.plane.alpha = 0.55 + 0.45 * (Math.sin(t * 5) > 0.7 ? 1 : 0);
      } else { this.plane.tint = 0xffffff; this.plane.alpha = 1; }
    }
  }

  destroy(): void {
    this.root.destroy({ children: true });
    for (const t of this.extraTex) t.destroy(true);
    this.gradTex.destroy(true);
    for (const t of this.discs) t.destroy(true);
    for (const t of this.cloudTex) t.destroy(true);
    for (const l of this.layers) for (const t of l.textures) t.destroy(true);
  }
}
