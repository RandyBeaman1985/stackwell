// Objective readability checks on the rendered game view (canvas pixels, no UI): lit rooms stay readable at night
// and read brighter than vacant ones, the selection outline is there, lift cars stand out from their shafts, far
// zoom shows rooms in their family colours, rain does not fall inside the building, the floor ruler is drawn, and a
// loaded tower opens at a readable zoom with the lobby clear of the HUD and the build palette.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createSim } from '../../src/sim';
import { must, run, smallTower } from '../sim/helpers';

type Cam = { cx: number; cy: number; zoom: number; viewW: number; viewH: number };
type Rnd = {
  debug: {
    setTimeOfDay(h: number | null): void; setWeather(k: string | null): void; camera(): Cam;
    carPos(s: number, c: number): number | null; stats(): { floorLabels: number; plan: number };
  };
  centerOn(f: number, x: number, o?: { zoom?: number; instant?: boolean }): void;
  screenshot(): string;
};

const TILE = 64;
const FLOOR = 192;

/** Six let floors of offices and flats (tenants in, a working morning), plus one brand-new office nobody rents yet. */
function save(): string {
  const sim = createSim({ seed: 5, difficulty: 'relaxed', name: 'Readable Tower', debug: true });
  smallTower(sim, 6, 2);
  must(sim, { type: 'cheat', cheat: 'money', amount: 2_000_000 });
  must(sim, { type: 'cheat', cheat: 'fillTenants' });
  run(sim, 240 * 5); // into the working morning
  must(sim, { type: 'placeRoom', kind: 'office_s', floor: 1, x: 70 });
  return sim.serialize();
}

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => !!window.__stackwell && !!(window as unknown as { __stackwellRender?: unknown }).__stackwellRender);
  expect(await page.evaluate((j) => window.__stackwell!.app.importSave(j), save())).toBe(true);
  await page.waitForFunction(() => window.__stackwell?.app.view.screen === 'game');
  await page.evaluate(() => window.__stackwell!.app.setView({ paused: true }));
  // let the renderer upload the night and vacant art (it does so in the background over the first frames)
  await page.waitForFunction(() => (window as unknown as { __stackwellRender: { debug: { stats(): { frames: number } } } }).__stackwellRender.debug.stats().frames > 60);
  await page.waitForTimeout(500);
}

async function look(page: Page, o: { hour: number; zoom: number; floor: number; x: number; weather?: string }): Promise<void> {
  await page.evaluate((o) => {
    const r = (window as unknown as { __stackwellRender: Rnd }).__stackwellRender;
    r.debug.setTimeOfDay(o.hour);
    r.debug.setWeather(o.weather ?? 'clear');
    r.centerOn(o.floor, o.x, { zoom: o.zoom, instant: true });
  }, o);
  await page.waitForTimeout(300);
}

interface Px { mean: number; std: number; r: number; g: number; b: number; bright: number; n: number }

/** Luminance (0..255) mean and spread, mean colour and count of bright pixels (Y > 200) in a canvas rect (CSS px). */
async function region(page: Page, x: number, y: number, w: number, h: number): Promise<Px> {
  return page.evaluate(async ([x, y, w, h]) => {
    const r = (window as unknown as { __stackwellRender: Rnd }).__stackwellRender;
    const url = r.screenshot();
    const img = new Image();
    await new Promise((res) => { img.onload = res; img.src = url; });
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const k = img.width / (r.debug.camera().viewW || img.width);
    const d = g.getImageData(Math.round(x! * k), Math.round(y! * k), Math.max(1, Math.round(w! * k)), Math.max(1, Math.round(h! * k))).data;
    let s = 0, s2 = 0, n = 0, sr = 0, sg = 0, sb = 0, bright = 0;
    for (let i = 0; i < d.length; i += 4) {
      const Y = 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
      s += Y; s2 += Y * Y; n++; sr += d[i]!; sg += d[i + 1]!; sb += d[i + 2]!;
      if (Y > 200) bright++;
    }
    const mean = s / n;
    return { mean, std: Math.sqrt(Math.max(0, s2 / n - mean * mean)), r: sr / n, g: sg / n, b: sb / n, bright, n };
  }, [x, y, w, h]);
}

/** Screen rect (CSS px) of a room, shrunk by `inset` (fraction) on every side. */
async function roomRect(page: Page, id: number, inset = 0.12): Promise<{ x: number; y: number; w: number; h: number }> {
  return page.evaluate(([id, inset]) => {
    const app = window.__stackwell!.app;
    const r = app.sim.state.rooms.find((q) => q.id === id)!;
    const c = (window as unknown as { __stackwellRender: Rnd }).__stackwellRender.debug.camera();
    const sx = (wx: number): number => (wx - c.cx) * c.zoom + c.viewW / 2;
    const sy = (wy: number): number => (wy - c.cy) * c.zoom + c.viewH / 2;
    const x0 = sx(r.x * 64), x1 = sx((r.x + r.w) * 64);
    const y0 = sy(-(r.floor + r.h) * 192), y1 = sy(-r.floor * 192);
    const w = x1 - x0, h = y1 - y0;
    return { x: x0 + w * inset!, y: y0 + h * inset!, w: w * (1 - 2 * inset!), h: h * (1 - 2 * inset!) };
  }, [id, inset]);
}

const roomId = (page: Page, kind: string, floor: number, x: number): Promise<number> =>
  page.evaluate(([k, f, x]) => window.__stackwell!.app.sim.state.rooms.find((r) => r.kind === k && r.floor === f && r.x === x)!.id, [kind, floor, x] as const);

test('night: lit rooms stay readable and read brighter than vacant ones', async ({ page }) => {
  await boot(page);
  const let_ = await roomId(page, 'office_s', 2, 36);
  const vacant = await roomId(page, 'office_s', 1, 70);
  expect(await page.evaluate((id) => window.__stackwell!.app.sim.state.rooms.find((r) => r.id === id)!.tenant, vacant)).toBeNull();
  await look(page, { hour: 22.5, zoom: 0.5, floor: 3, x: 54 });
  const lit = await region(page, ...Object.values(await roomRect(page, let_)) as [number, number, number, number]);
  const dark = await region(page, ...Object.values(await roomRect(page, vacant)) as [number, number, number, number]);
  // an occupied office at night: bright enough to read and with real contrast inside it
  expect(lit.mean).toBeGreaterThan(110);
  expect(lit.std).toBeGreaterThan(35);
  // at a glance, lit = in use: a vacant room (lights off) is clearly darker than a let one
  expect(lit.mean).toBeGreaterThan(dark.mean * 1.5);
});

test('selection outline is drawn round the selected room', async ({ page }) => {
  await boot(page);
  const id = await roomId(page, 'office_s', 2, 36);
  for (const hour of [12.5, 22.5]) {
    await look(page, { hour, zoom: 0.34, floor: 3, x: 54 });
    const r = await roomRect(page, id, 0);
    // the frame band just inside the room's edges (left and right sides)
    const before = (await region(page, r.x - 3, r.y, 8, r.h)).bright + (await region(page, r.x + r.w - 5, r.y, 8, r.h)).bright;
    await page.evaluate((id) => window.__stackwell!.app.setView({ selection: { kind: 'room', id } }), id);
    await page.waitForTimeout(250);
    const after = (await region(page, r.x - 3, r.y, 8, r.h)).bright + (await region(page, r.x + r.w - 5, r.y, 8, r.h)).bright;
    await page.evaluate(() => window.__stackwell!.app.setView({ selection: null }));
    expect(after - before, `selection at ${hour}h`).toBeGreaterThan(40);
  }
});

test('lift cars stand out from their shafts by day and by night', async ({ page }) => {
  await boot(page);
  for (const hour of [12.5, 22.5]) {
    await look(page, { hour, zoom: 0.5, floor: 3, x: 54 });
    const m = await page.evaluate(() => {
      const r = (window as unknown as { __stackwellRender: Rnd }).__stackwellRender;
      const sh = window.__stackwell!.app.sim.state.shafts[0]!;
      const car = sh.cars[0]!;
      const pos = r.debug.carPos(sh.id, car.id)!;
      const c = r.debug.camera();
      const sx = (wx: number): number => (wx - c.cx) * c.zoom + c.viewW / 2;
      const sy = (wy: number): number => (wy - c.cy) * c.zoom + c.viewH / 2;
      // car box (world): 11 px in from the shaft sides, 42..184 px down its floor cell
      return { x0: sx(sh.x * 64 + 11), x1: sx((sh.x + sh.w) * 64 - 11), y0: sy(-(pos + 1) * 192 + 42), y1: sy(-(pos + 1) * 192 + 184), shaftX: sx(sh.x * 64), zoom: c.zoom };
    });
    // the rim: a thin column hugging the car's left edge, against the shaft wall well above the car
    const rim = await region(page, m.x0 - 2, m.y0 + 10, 2, m.y1 - m.y0 - 20);
    const wall = await region(page, m.x0 - 2, m.y0 - 80 * m.zoom * 2, 2, 40);
    expect(Math.abs(rim.mean - wall.mean), `rim vs shaft at ${hour}h`).toBeGreaterThan(35);
  }
});

test('far zoom: rooms read as family colours, vacant tiles darker than let ones', async ({ page }) => {
  await boot(page);
  await look(page, { hour: 12.5, zoom: 0.09, floor: 3, x: 54 });
  const st = await page.evaluate(() => (window as unknown as { __stackwellRender: Rnd }).__stackwellRender.debug.stats());
  expect(st.plan).toBeGreaterThan(0.99);
  // sample the left third of each tile (the family glyph sits in the middle)
  const tile = async (id: number): Promise<Px> => { const r = await roomRect(page, id, 0.15); return region(page, r.x, r.y, r.w * 0.25, r.h); };
  const office = await tile(await roomId(page, 'office_s', 2, 36));
  const flat = await tile(await roomId(page, 'apartment', 2, 56));
  const vacant = await tile(await roomId(page, 'office_s', 1, 70));
  const near = (p: Px, hex: number): number => Math.hypot(p.r - ((hex >> 16) & 255), p.g - ((hex >> 8) & 255), p.b - (hex & 255));
  expect(near(office, 0x7f9bb8)).toBeLessThan(40); // --fam-work
  expect(near(flat, 0xf0b04a)).toBeLessThan(40); // --fam-live
  expect(Math.hypot(office.r - flat.r, office.g - flat.g, office.b - flat.b)).toBeGreaterThan(80);
  expect(vacant.mean).toBeLessThan(office.mean * 0.7);
});

test('rain falls outside the building, not over the rooms', async ({ page }) => {
  await boot(page);
  const id = await roomId(page, 'office_s', 2, 36);
  await look(page, { hour: 12.5, zoom: 0.34, floor: 3, x: 54, weather: 'clear' });
  const r = await roomRect(page, id);
  const clear = await region(page, r.x, r.y, r.w, r.h);
  await look(page, { hour: 12.5, zoom: 0.34, floor: 3, x: 54, weather: 'storm' });
  const storm = await region(page, r.x, r.y, r.w, r.h);
  expect(Math.abs(storm.mean - clear.mean)).toBeLessThan(4);
});

test('a loaded tower opens at a readable zoom, lobby on screen and clear of the chrome; floor numbers shown', async ({ page }) => {
  await boot(page);
  await page.waitForTimeout(300);
  const m = await page.evaluate(() => {
    const r = (window as unknown as { __stackwellRender: Rnd }).__stackwellRender;
    const c = r.debug.camera();
    const box = (s: string): DOMRect => document.querySelector(s)!.getBoundingClientRect();
    return {
      zoom: c.zoom, viewW: c.viewW,
      groundY: (0 - c.cy) * c.zoom + c.viewH / 2,
      lobbyX: (60 * 64 - c.cx) * c.zoom + c.viewW / 2,
      hudBottom: box('.hud').bottom, palRight: box('.palette').right, barTop: box('.statusbar').top,
      labels: r.debug.stats().floorLabels,
    };
  });
  expect(m.zoom).toBeGreaterThanOrEqual(0.2);
  expect(m.groundY).toBeGreaterThan(m.hudBottom);
  expect(m.groundY).toBeLessThan(m.barTop);
  expect(m.lobbyX).toBeGreaterThan(m.palRight);
  expect(m.lobbyX).toBeLessThan(m.viewW);
  expect(m.labels).toBeGreaterThan(3);
});
