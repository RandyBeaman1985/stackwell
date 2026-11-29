// Procedural street scenery in the diorama style (warm, soft, dark-brown poche outline). Used whenever the manifest
// has no `scenery/*` sprite for a name; when the art lands the sprite is used instead (same names, same orientation).
import { Texture } from 'pixi.js';

export type SceneryName = 'sidewalk' | 'streetlamp' | 'tree.a' | 'tree.b' | 'bench' | 'busstop' | 'car.a' | 'car.b' | 'car.c' | 'car.d' | 'car.e' | 'car.f' | 'car.g' | 'car.h' | 'soil';
export const SCENERY_NAMES: readonly SceneryName[] = ['sidewalk', 'streetlamp', 'tree.a', 'tree.b', 'bench', 'busstop', 'car.a', 'car.b', 'car.c', 'car.d', 'car.e', 'car.f', 'car.g', 'car.h', 'soil'];

/** Fallback sizes in world px (1 px = 1 world px at native resolution). */
export const FALLBACK_SIZE: Record<SceneryName, [number, number]> = {
  sidewalk: [256, 40], streetlamp: [64, 236], 'tree.a': [230, 280], 'tree.b': [170, 300], bench: [112, 54], busstop: [270, 210],
  'car.a': [190, 70], 'car.b': [200, 66], 'car.c': [176, 76], 'car.d': [192, 72], 'car.e': [320, 112], 'car.f': [208, 88], 'car.g': [200, 72], 'car.h': [160, 64], soil: [256, 256],
};

const POCHE = '#3d3431';

function cv(w: number, h: number): { c: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) throw new Error('2d canvas unavailable');
  return { c, g };
}

function tex(c: HTMLCanvasElement, repeat = false): Texture {
  const t = Texture.from(c, true);
  if (repeat) t.source.addressMode = 'repeat';
  t.source.autoGenerateMipmaps = true;
  t.source.scaleMode = 'linear';
  return t;
}

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

function vgrad(g: CanvasRenderingContext2D, y0: number, y1: number, a: string, b: string): CanvasGradient {
  const gr = g.createLinearGradient(0, y0, 0, y1);
  gr.addColorStop(0, a);
  gr.addColorStop(1, b);
  return gr;
}

const hash = (a: number, b = 0): number => {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function sidewalk(): Texture {
  const [w, h] = FALLBACK_SIZE.sidewalk;
  const { c, g } = cv(w, h);
  // paving surface (back to front): kerb lip, slabs, front edge
  g.fillStyle = vgrad(g, 0, h, '#d8cfbd', '#bdb29f');
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#e9e1d0';
  g.fillRect(0, 0, w, 5); // kerb stone catches light
  g.fillStyle = 'rgba(61,52,49,0.35)';
  g.fillRect(0, 5, w, 2);
  // slab joints, staggered
  g.fillStyle = 'rgba(110,98,84,0.35)';
  for (let row = 0; row < 2; row++) {
    const y = 8 + row * 13;
    g.fillRect(0, y + 12, w, 1.5);
    for (let x = (row % 2) * 32; x < w; x += 64) g.fillRect(x, y, 1.5, 13);
  }
  // subtle wear
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(${hash(i, 1) < 0.5 ? '120,106,90' : '255,250,240'},${0.05 + hash(i, 2) * 0.06})`;
    g.fillRect(hash(i, 3) * w, 7 + hash(i, 4) * (h - 14), 6 + hash(i, 5) * 22, 2);
  }
  g.fillStyle = '#9d927f';
  g.fillRect(0, h - 6, w, 6);
  g.fillStyle = 'rgba(61,52,49,0.5)';
  g.fillRect(0, h - 2, w, 2);
  return tex(c, true);
}

function soil(): Texture {
  const [w, h] = FALLBACK_SIZE.soil;
  const { c, g } = cv(w, h);
  g.fillStyle = '#7a5a3d';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 90; i++) {
    const x = hash(i, 1) * w, y = hash(i, 2) * h, r = 4 + hash(i, 3) * 14;
    for (const [ox, oy] of [[0, 0], [-w, 0], [w, 0], [0, -h], [0, h]] as const) {
      g.fillStyle = hash(i, 4) < 0.5 ? 'rgba(60,42,28,0.25)' : 'rgba(170,134,96,0.22)';
      g.beginPath();
      g.ellipse(x + ox, y + oy, r * 1.3, r, hash(i, 5) * 3, 0, 7);
      g.fill();
    }
  }
  for (let i = 0; i < 26; i++) {
    const x = hash(i, 9) * w, y = hash(i, 10) * h, r = 3 + hash(i, 11) * 7;
    g.fillStyle = 'rgba(40,30,22,0.5)';
    g.beginPath(); g.ellipse(x + 1, y + 2, r, r * 0.8, 0, 0, 7); g.fill();
    g.fillStyle = hash(i, 12) < 0.5 ? '#9b9186' : '#b0a08a';
    g.beginPath(); g.ellipse(x, y, r, r * 0.8, 0, 0, 7); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.25)';
    g.beginPath(); g.ellipse(x - r * 0.3, y - r * 0.3, r * 0.4, r * 0.25, 0, 0, 7); g.fill();
  }
  return tex(c, true);
}

function streetlamp(): Texture {
  const [w, h] = FALLBACK_SIZE.streetlamp;
  const { c, g } = cv(w, h);
  const cx = w / 2;
  g.lineJoin = 'round';
  // base, pole, collar
  g.fillStyle = '#3f4a4a';
  rr(g, cx - 13, h - 22, 26, 22, 4); g.fill();
  rr(g, cx - 8, h - 36, 16, 18, 3); g.fill();
  const pole = g.createLinearGradient(cx - 5, 0, cx + 5, 0);
  pole.addColorStop(0, '#5a6868'); pole.addColorStop(0.5, '#7b8a88'); pole.addColorStop(1, '#4a5656');
  g.fillStyle = pole;
  rr(g, cx - 4.5, 24, 9, h - 54, 3); g.fill();
  // head: flared lantern with glass
  g.fillStyle = '#3f4a4a';
  rr(g, cx - 20, 8, 40, 9, 4); g.fill();
  g.beginPath(); g.moveTo(cx - 17, 17); g.lineTo(cx + 17, 17); g.lineTo(cx + 12, 36); g.lineTo(cx - 12, 36); g.closePath();
  g.fillStyle = vgrad(g, 17, 36, '#fff3c8', '#ffd98a'); g.fill();
  g.strokeStyle = '#3f4a4a'; g.lineWidth = 2.5; g.stroke();
  g.fillStyle = '#3f4a4a';
  g.beginPath(); g.moveTo(cx - 22, 10); g.lineTo(cx, 0); g.lineTo(cx + 22, 10); g.closePath(); g.fill();
  rr(g, cx - 8, 34, 16, 6, 3); g.fill();
  return tex(c);
}

function treeBlob(g: CanvasRenderingContext2D, x: number, y: number, r: number, light: string, dark: string): void {
  const gr = g.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
  gr.addColorStop(0, light);
  gr.addColorStop(1, dark);
  g.fillStyle = gr;
  g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
}

function tree(kind: 'a' | 'b'): Texture {
  const [w, h] = FALLBACK_SIZE[kind === 'a' ? 'tree.a' : 'tree.b'];
  const { c, g } = cv(w, h);
  const cx = w / 2;
  // trunk
  const tr = g.createLinearGradient(cx - 9, 0, cx + 9, 0);
  tr.addColorStop(0, '#6e4c30'); tr.addColorStop(0.6, '#8a6340'); tr.addColorStop(1, '#5a3d27');
  g.fillStyle = tr;
  g.beginPath();
  g.moveTo(cx - 11, h); g.quadraticCurveTo(cx - 5, h - 70, cx - 6, h - 130); g.lineTo(cx + 6, h - 130); g.quadraticCurveTo(cx + 6, h - 70, cx + 11, h); g.closePath(); g.fill();
  g.fillStyle = 'rgba(40,28,20,0.3)';
  g.beginPath(); g.ellipse(cx, h - 2, 38, 6, 0, 0, 7); g.fill();
  if (kind === 'a') {
    const blobs: [number, number, number][] = [[-52, -150, 52], [50, -154, 50], [0, -178, 66], [-30, -214, 48], [32, -212, 46], [0, -138, 58]];
    for (const [dx, dy, r] of blobs) treeBlob(g, cx + dx, h + dy, r, '#8fd078', '#3f8f4a');
    for (let i = 0; i < 26; i++) {
      g.fillStyle = `rgba(210,245,170,${0.18 + hash(i, 1) * 0.2})`;
      g.beginPath(); g.arc(cx + (hash(i, 2) - 0.5) * 150, h - 130 - hash(i, 3) * 110, 3 + hash(i, 4) * 6, 0, 7); g.fill();
    }
  } else {
    const blobs: [number, number, number][] = [[0, -230, 38], [0, -190, 50], [0, -146, 58], [-6, -102, 52]];
    for (const [dx, dy, r] of blobs) treeBlob(g, cx + dx, h + dy, r, '#6fc08a', '#2f7a54');
  }
  return tex(c);
}

function bench(): Texture {
  const [w, h] = FALLBACK_SIZE.bench;
  const { c, g } = cv(w, h);
  g.fillStyle = '#4b5252';
  rr(g, 8, h - 28, 7, 28, 2); g.fill();
  rr(g, w - 15, h - 28, 7, 28, 2); g.fill();
  const wood = (y: number, hh: number): void => {
    g.fillStyle = vgrad(g, y, y + hh, '#b98852', '#8e6236');
    rr(g, 2, y, w - 4, hh, 3); g.fill();
    g.strokeStyle = POCHE; g.globalAlpha = 0.5; g.lineWidth = 1.5; g.stroke(); g.globalAlpha = 1;
  };
  wood(h - 34, 8);
  wood(h - 22, 7);
  wood(6, 7);
  wood(17, 7);
  g.fillStyle = '#4b5252';
  g.fillRect(10, 8, 5, h - 30); g.fillRect(w - 15, 8, 5, h - 30);
  g.fillStyle = 'rgba(40,28,20,0.3)';
  g.beginPath(); g.ellipse(w / 2, h - 1, w * 0.46, 4, 0, 0, 7); g.fill();
  return tex(c);
}

function busstop(): Texture {
  const [w, h] = FALLBACK_SIZE.busstop;
  const { c, g } = cv(w, h);
  // shelter: back glass, roof slab, side posts, sign pole
  g.fillStyle = 'rgba(170,215,230,0.45)';
  g.fillRect(22, 56, 196, h - 70);
  g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 2;
  for (const x of [88, 154]) { g.beginPath(); g.moveTo(x, 58); g.lineTo(x, h - 16); g.stroke(); }
  g.fillStyle = '#36403f';
  g.fillRect(20, 54, 6, h - 66); g.fillRect(214, 54, 6, h - 66);
  const roof = vgrad(g, 36, 56, '#4a8f7c', '#2f6657');
  g.fillStyle = roof;
  rr(g, 8, 36, 224, 20, 5); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(12, 38, 216, 3);
  // timetable board + bench
  g.fillStyle = '#f4efe2'; rr(g, 168, 80, 40, 56, 3); g.fill();
  g.fillStyle = '#4a8f7c'; g.fillRect(168, 80, 40, 10);
  g.fillStyle = '#9aa';
  for (let i = 0; i < 5; i++) g.fillRect(173, 96 + i * 7, 30, 2);
  g.fillStyle = '#8e6236'; rr(g, 36, h - 60, 110, 8, 3); g.fill();
  g.fillStyle = '#36403f'; g.fillRect(44, h - 52, 5, 36); g.fillRect(132, h - 52, 5, 36);
  // sign pole
  g.fillStyle = '#4b5252'; g.fillRect(246, 24, 6, h - 24);
  g.fillStyle = '#e8a33d'; g.beginPath(); g.arc(249, 28, 20, 0, 7); g.fill();
  g.strokeStyle = POCHE; g.lineWidth = 3; g.stroke();
  g.fillStyle = '#3d3431'; g.font = '800 22px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('B', 249, 29);
  g.fillStyle = 'rgba(40,28,20,0.3)';
  g.beginPath(); g.ellipse(w / 2, h - 1, w * 0.44, 5, 0, 0, 7); g.fill();
  return tex(c);
}

function car(kind: 'a' | 'b' | 'c'): Texture {
  const name = `car.${kind}` as SceneryName;
  const [w, h] = FALLBACK_SIZE[name];
  const { c, g } = cv(w, h);
  const col: [string, string] = { a: ['#e0674f', '#b3452f'], b: ['#5f93c9', '#3d6aa0'], c: ['#e8c25a', '#c1962c'] }[kind] as [string, string];
  const wheelR = 15;
  g.lineJoin = 'round';
  // body
  const body = (): void => {
    g.beginPath();
    if (kind === 'c') { // hatch / van-like
      g.moveTo(6, h - 20); g.lineTo(6, h - 40); g.quadraticCurveTo(10, h - 48, 30, h - 50); g.lineTo(46, h - 66); g.lineTo(w - 54, h - 66); g.lineTo(w - 30, h - 46); g.quadraticCurveTo(w - 6, h - 42, w - 6, h - 28); g.lineTo(w - 6, h - 20);
    } else {
      g.moveTo(6, h - 20); g.lineTo(6, h - 34); g.quadraticCurveTo(8, h - 42, 30, h - 44); g.lineTo(56, h - 60); g.quadraticCurveTo(62, h - 64, 76, h - 64); g.lineTo(w - 70, h - 64); g.quadraticCurveTo(w - 56, h - 62, w - 46, h - 48); g.lineTo(w - 20, h - 42); g.quadraticCurveTo(w - 4, h - 38, w - 5, h - 28); g.lineTo(w - 5, h - 20);
    }
    g.closePath();
  };
  body();
  g.fillStyle = vgrad(g, h - 66, h - 18, col[0], col[1]); g.fill();
  g.strokeStyle = POCHE; g.lineWidth = 3; g.stroke();
  // glass
  g.save(); body(); g.clip();
  g.fillStyle = 'rgba(195,226,240,0.92)';
  g.beginPath();
  if (kind === 'c') { g.moveTo(52, h - 50); g.lineTo(60, h - 62); g.lineTo(w - 62, h - 62); g.lineTo(w - 42, h - 50); }
  else { g.moveTo(60, h - 48); g.lineTo(72, h - 60); g.lineTo(w - 74, h - 60); g.lineTo(w - 54, h - 48); }
  g.closePath(); g.fill();
  g.fillStyle = 'rgba(61,52,49,0.55)';
  g.fillRect(w * 0.5 - 2, h - 64, 4, 18);
  // shine + lower shade
  g.fillStyle = 'rgba(255,255,255,0.22)'; g.fillRect(0, h - 46, w, 3);
  g.fillStyle = 'rgba(30,20,20,0.28)'; g.fillRect(0, h - 26, w, 8);
  g.restore();
  // lamps
  g.fillStyle = '#fff1b8'; rr(g, w - 14, h - 38, 9, 7, 2); g.fill();
  g.fillStyle = '#d23b3b'; rr(g, 5, h - 38, 7, 7, 2); g.fill();
  // wheels
  for (const wx of [44, w - 46]) {
    g.fillStyle = '#2a2528'; g.beginPath(); g.arc(wx, h - wheelR + 1, wheelR, 0, 7); g.fill();
    g.fillStyle = '#b9bcc2'; g.beginPath(); g.arc(wx, h - wheelR + 1, wheelR * 0.52, 0, 7); g.fill();
    g.fillStyle = '#6b6f78'; g.beginPath(); g.arc(wx, h - wheelR + 1, wheelR * 0.18, 0, 7); g.fill();
  }
  return tex(c);
}

export function makeScenery(name: SceneryName): Texture {
  switch (name) {
    case 'sidewalk': return sidewalk();
    case 'soil': return soil();
    case 'streetlamp': return streetlamp();
    case 'tree.a': return tree('a');
    case 'tree.b': return tree('b');
    case 'bench': return bench();
    case 'busstop': return busstop();
    case 'car.c': case 'car.h': return car('c');
    case 'car.a': case 'car.d': case 'car.g': return car('a');
    case 'car.b': case 'car.e': case 'car.f': return car('b');
  }
}
