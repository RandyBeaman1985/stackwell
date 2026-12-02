// Build drags line up: the tile under the pointer is the tile the ghost shows and the tile that gets built,
// at several zooms and device pixel ratios, and while the view moves under a held drag.
// Reported as "dragging doesn't line up (the concourse for example)". What was wrong:
//  - a lobby's hover/click preview was centred on the pointer (pointer on its 3rd tile) but a drag started at
//    the pressed tile, so the preview's left edge jumped two tiles on the first move, and jumped back to the
//    4-wide preview whenever the drag returned to the pressed tile;
//  - when the view moved under a held drag (arrow keys, a glide, zoom settling) the ghost stayed where it was
//    until the mouse moved again, and the release then built something other than the ghost on screen.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { newGameViaUi } from './helpers';

type Cam = { cx: number; cy: number; zoom: number; viewW: number; viewH: number };
type Rnd = {
  debug: { camera(): Cam; canvas(): HTMLCanvasElement };
  centerOn(f: number, x: number, o?: { zoom?: number; instant?: boolean }): void;
  screenshot(): string;
};
type Ghost = { x: number; floor: number; w: number; h: number; ok: boolean };

const TILE = 64;
const FLOOR = 192;

const cam = (page: Page): Promise<Cam> => page.evaluate(() => (window as unknown as { __stackwellRender: Rnd }).__stackwellRender.debug.camera());
const ghost = (page: Page): Promise<Ghost | null> => page.evaluate(() => {
  const g = window.__stackwell!.app.view.ghost;
  return g ? { x: g.x, floor: g.floor, w: g.w, h: g.h, ok: g.ok } : null;
});
const rooms = (page: Page) => page.evaluate(() => window.__stackwell!.app.sim.state.rooms.map((r) => ({ kind: r.kind, floor: r.floor, x: r.x, w: r.w })));
const shafts = (page: Page) => page.evaluate(() => window.__stackwell!.app.sim.state.shafts.map((s) => ({ x: s.x, w: s.w, bottom: s.bottom, top: s.top })));

/** Canvas px of a tile's left edge (fraction `fx` into the tile) and of a floor's cell (fraction `fy` up from its bottom). */
async function at(page: Page, floor: number, tile: number, fx = 0.5, fy = 0.5): Promise<{ x: number; y: number }> {
  const c = await cam(page);
  return { x: ((tile + fx) * TILE - c.cx) * c.zoom + c.viewW / 2, y: (-(floor + fy) * FLOOR - c.cy) * c.zoom + c.viewH / 2 };
}
/** The tile under a canvas point, by the camera's own model (floor rounding, like the game). */
async function tileAt(page: Page, sx: number, sy: number): Promise<{ x: number; floor: number }> {
  const c = await cam(page);
  return { x: Math.floor(((sx - c.viewW / 2) / c.zoom + c.cx) / TILE), floor: Math.floor(-((sy - c.viewH / 2) / c.zoom + c.cy) / FLOOR) };
}
/** Tile under a canvas point and the ghost, read in one go (the view may be moving between two separate reads). */
async function probe(page: Page, sx: number, sy: number): Promise<{ tile: { x: number; floor: number }; ghost: Ghost | null }> {
  return page.evaluate(([x, y]) => {
    const c = (window as unknown as { __stackwellRender: Rnd }).__stackwellRender.debug.camera();
    const g = window.__stackwell!.app.view.ghost;
    return {
      tile: { x: Math.floor(((x! - c.viewW / 2) / c.zoom + c.cx) / 64), floor: Math.floor(-((y! - c.viewH / 2) / c.zoom + c.cy) / 192) },
      ghost: g ? { x: g.x, floor: g.floor, w: g.w, h: g.h, ok: g.ok } : null,
    };
  }, [sx, sy]);
}
async function look(page: Page, floor: number, tile: number, zoom: number): Promise<void> {
  await page.evaluate(([f, t, z]) => (window as unknown as { __stackwellRender: Rnd }).__stackwellRender.centerOn(f!, t!, { zoom: z!, instant: true }), [floor, tile, zoom]);
  await page.waitForTimeout(120);
  expect((await cam(page)).zoom).toBeCloseTo(zoom, 4);
}
async function tool(page: Page, id: string): Promise<void> {
  await page.evaluate((k) => window.__stackwell!.app.setView({ tool: { kind: 'build', id: k as 'concourse' } }), id);
}
async function clearLot(page: Page): Promise<void> {
  await page.evaluate(() => {
    const app = window.__stackwell!.app;
    for (const s of [...app.sim.state.shafts]) app.run({ type: 'demolishShaft', shaftId: s.id }, 'ui');
    for (const r of [...app.sim.state.rooms]) app.run({ type: 'demolishRoom', roomId: r.id }, 'ui');
  });
}
async function freshGame(page: Page): Promise<void> {
  await page.goto('/');
  await newGameViaUi(page, { seed: '9', difficulty: 'relaxed' });
  await page.evaluate(() => window.__stackwell!.app.setView({ paused: true }));
}

/**
 * Where the ghost is actually drawn: the left- and right-most columns of its bright green outline along one
 * canvas row (CSS px), read back from the rendered frame. Proves the picture matches the tiles, at any DPR.
 */
async function drawnGhostSpan(page: Page, y: number, x0: number, x1: number): Promise<{ min: number; max: number } | null> {
  return page.evaluate(async ([yy, a, b]) => {
    const r = (window as unknown as { __stackwellRender: Rnd }).__stackwellRender;
    const img = new Image();
    img.src = r.screenshot();
    await img.decode();
    const k = img.width / r.debug.canvas().clientWidth; // device px per CSS px
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, Math.round(yy! * k), img.width, 1).data;
    let min = Infinity;
    let max = -Infinity;
    for (let x = Math.max(0, Math.floor(a! * k)); x < Math.min(img.width, Math.ceil(b! * k)); x++) {
      const R = d[x * 4]!, G = d[x * 4 + 1]!, B = d[x * 4 + 2]!;
      if (G > 170 && G - R > 80 && G - B > 40) { min = Math.min(min, x); max = Math.max(max, x); }
    }
    return min === Infinity ? null : { min: min / k, max: (max + 1) / k };
  }, [y, x0, x1]);
}

/** Half the ghost outline's stroke in CSS px (cursor.ts: 1.6 * max(3, 2.2 / zoom) world px) plus 2 px of slack. */
const strokeTol = (zoom: number): number => (1.6 * Math.max(3, 2.2 / zoom) * zoom) / 2 + 2;

/** Open middle of the screen (clear of the palette, HUD, minimap and the auto-scroll margins), CSS px. */
const OPEN = { x0: 450, x1: 980 };

for (const dpr of [1, 2]) {
  // max zoom is 1 at DPR 1 and 2 at DPR 2 (sprites never magnified past their texels)
  const zooms = dpr === 1 ? [0.34, 0.6, 1] : [0.34, 0.6, 1, 2];

  test.describe(`device pixel ratio ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr });

    test(`lobby: hover, every drag step and the release all match the tiles under the pointer (zoom ${zooms.join(', ')})`, async ({ page }) => {
      await freshGame(page);
      await tool(page, 'concourse');
      for (const z of zooms) {
        for (const dir of [1, -1] as const) {
          await clearLot(page);
          await look(page, 0.5, 60, z);
          const tilePx = TILE * z;
          // start just inside a tile edge (a floor/round mix-up shows up here), near one side of the open area
          const s0 = await tileAt(page, dir > 0 ? OPEN.x0 : OPEN.x1 - tilePx, 0);
          const start = s0.x;
          const p0 = await at(page, 0, start, dir > 0 ? 0.12 : 0.88, 0.3);
          // hover: the click preview starts on the tile under the pointer (a drag from here keeps that edge)
          await page.mouse.move(p0.x, p0.y);
          const hover = await ghost(page);
          expect(hover, `hover z=${z}`).toMatchObject({ floor: 0, w: 4, x: start });
          await page.mouse.down();
          // walk the far end across tiles, a fraction into each, then back over the start and one past it
          const span = Math.max(2, Math.min(9, Math.floor((OPEN.x1 - OPEN.x0) / tilePx) - 1));
          const path: number[] = [];
          for (let i = 1; i <= span; i++) path.push(i);
          path.push(1, 0, -1);
          for (const i of path) {
            const p = await at(page, 0, start + dir * i, dir > 0 ? 0.2 + 0.07 * (i % 9) : 0.8 - 0.07 * (Math.abs(i) % 9), 0.6);
            await page.mouse.move(p.x, p.y);
            const t = await tileAt(page, p.x, p.y);
            expect(t.x, `pointer z=${z} step ${i}`).toBe(start + dir * i);
            const g = await ghost(page);
            const lo = Math.min(start, t.x);
            const hi = Math.max(start, t.x);
            // the pressed tile stays fixed, the far end is the tile under the pointer, nothing else
            expect(g, `ghost z=${z} dir=${dir} step ${i}`).toMatchObject({ floor: 0, x: lo, w: hi - lo + 1 });
            if (i === span) {
              // the picture agrees: the ghost outline is drawn on those tiles, in screen pixels
              const left = await at(page, 0, lo, 0);
              const right = await at(page, 0, hi, 1);
              const drawn = await drawnGhostSpan(page, p.y, left.x - 2 * tilePx, right.x + 2 * tilePx);
              expect(drawn, `drawn ghost z=${z}`).not.toBeNull();
              expect(Math.abs(drawn!.min - left.x), `drawn left edge z=${z}`).toBeLessThanOrEqual(strokeTol(z));
              expect(Math.abs(drawn!.max - right.x), `drawn right edge z=${z}`).toBeLessThanOrEqual(strokeTol(z));
            }
          }
          const last = (await ghost(page))!;
          await page.mouse.up();
          const built = (await rooms(page)).filter((r) => r.kind === 'concourse');
          expect(built, `built z=${z} dir=${dir}`).toEqual([{ kind: 'concourse', floor: 0, x: last.x, w: last.w }]);
          expect(built[0]).toMatchObject({ x: Math.min(start, start - dir), w: 2 }); // released one tile past the start
        }
        // a single click builds exactly the preview that was under the pointer
        await clearLot(page);
        const c = await at(page, 0, 58, 0.93, 0.5);
        await page.mouse.move(c.x, c.y);
        const pre = await ghost(page);
        await page.mouse.click(c.x, c.y);
        expect(await rooms(page), `click z=${z}`).toEqual([{ kind: 'concourse', floor: 0, x: pre!.x, w: pre!.w }]);
        expect(pre).toMatchObject({ x: 58, w: 4 });
      }
    });

    test(`lifts and room runs: the start stays put, the far end follows the pointer, the build is the ghost (zoom ${zooms.join(', ')})`, async ({ page }) => {
      await freshGame(page);
      for (const z of zooms) {
        await clearLot(page);
        await page.evaluate(() => window.__stackwell!.app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 20, w: 80 }, 'ui'));
        await look(page, 0.5, 60, z);

        // lift: press on floor 0, drag up as far as the screen shows, then back down one floor
        await tool(page, 'lift_local');
        const lt = (await tileAt(page, (OPEN.x0 + OPEN.x1) / 2, 0)).x;
        const p0 = await at(page, 0, lt, 0.85, 0.2);
        await page.mouse.move(p0.x, p0.y);
        // the lift's right-hand column is the one under the pointer, before and during the drag
        expect(await ghost(page), `lift hover z=${z}`).toMatchObject({ x: lt - 1, w: 2, floor: 0, h: 2 });
        await page.mouse.down();
        let topF = 0;
        while ((await at(page, topF + 1, lt, 0.5, 0.5)).y > 110 && topF < 8) topF++;
        topF = Math.max(1, topF);
        for (const f of [...Array.from({ length: topF }, (_, i) => i + 1), Math.max(1, topF - 1)]) {
          const p = await at(page, f, lt, 0.85, f % 2 ? 0.8 : 0.2);
          await page.mouse.move(p.x, p.y);
          const t = await tileAt(page, p.x, p.y);
          expect(t, `lift pointer z=${z} f=${f}`).toEqual({ x: lt, floor: f });
          expect(await ghost(page), `lift ghost z=${z} f=${f}`).toMatchObject({ x: lt - 1, w: 2, floor: 0, h: Math.max(2, f + 1) });
        }
        const lg = (await ghost(page))!;
        await page.mouse.up();
        expect(await shafts(page), `lift built z=${z}`).toEqual([{ x: lg.x, w: 2, bottom: 0, top: lg.h - 1 }]);
        await page.evaluate(() => {
          const app = window.__stackwell!.app;
          for (const s of [...app.sim.state.shafts]) app.run({ type: 'demolishShaft', shaftId: s.id }, 'ui');
          // the lift carved its doorway out of the lobby and its floor went with it (nothing rests on it): drag the lobby
          // over itself to close the gap, as a player would, so the offices below have floor under every tile
          app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 20, w: 80 }, 'ui');
        });

        // studio offices on floor 1: a click, then a run as long as the screen allows
        await tool(page, 'office_s');
        const ot = (await tileAt(page, OPEN.x0 + 3 * TILE * z, 0)).x;
        const c = await at(page, 1, ot, 0.1, 0.5);
        await page.mouse.move(c.x, c.y);
        const pre = (await ghost(page))!;
        expect(pre.x <= ot && ot < pre.x + 6, `office hover contains the pointer tile z=${z}`).toBe(true);
        await page.mouse.click(c.x, c.y);
        let offices = (await rooms(page)).filter((r) => r.kind === 'office_s');
        expect(offices, `office click z=${z}`).toEqual([{ kind: 'office_s', floor: 1, x: pre.x, w: 6 }]);
        await page.evaluate(() => { const app = window.__stackwell!.app; for (const r of [...app.sim.state.rooms]) if (r.kind === 'office_s') app.run({ type: 'demolishRoom', roomId: r.id }, 'ui'); });
        const pieces = Math.floor((OPEN.x1 - OPEN.x0) / (6 * TILE * z));
        if (pieces >= 2) {
          const a = await at(page, 1, ot, 0.5, 0.4);
          await page.mouse.move(a.x, a.y);
          await page.mouse.down();
          let endTile = ot;
          for (let i = 1; i <= (pieces - 1) * 6; i++) {
            const p = await at(page, 1, ot + i, 0.4, 0.6);
            await page.mouse.move(p.x, p.y);
            endTile = (await tileAt(page, p.x, p.y)).x;
            const g = (await ghost(page))!;
            // the last piece of the run is the one under the pointer
            expect(g.x <= endTile && endTile < g.x + 6, `run end z=${z} i=${i}: ${JSON.stringify(g)} vs ${endTile}`).toBe(true);
          }
          const lastG = (await ghost(page))!;
          await page.mouse.up();
          offices = (await rooms(page)).filter((r) => r.kind === 'office_s').sort((p, q) => p.x - q.x);
          expect(offices.length, `office run z=${z}`).toBe(pieces);
          expect(offices[0]!.x).toBe(pre.x); // the first piece is the one previewed under the press
          expect(offices[offices.length - 1]).toMatchObject({ x: lastG.x, floor: 1 });
          for (let i = 1; i < offices.length; i++) expect(offices[i]!.x).toBe(offices[i - 1]!.x + 6);
        }
      }
    });
  });
}

test('the ghost keeps to the tile under the pointer while the view moves under a held drag', async ({ page }) => {
  await freshGame(page);
  await tool(page, 'concourse');
  await look(page, 0.5, 60, 0.6);
  const start = 56;
  const a = await at(page, 0, start, 0.3, 0.5);
  const b = await at(page, 0, 62, 0.5, 0.5);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  expect(await ghost(page)).toMatchObject({ x: start, w: 7 });
  // arrow keys pan the view while the mouse is held still: the far end must follow the tile under the pointer
  await page.keyboard.down('ArrowRight');
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(80);
    const m = await probe(page, b.x, b.y);
    expect(m.ghost, `while the view moves (${i})`).toMatchObject({ x: start, w: m.tile.x - start + 1 });
  }
  const mid = await probe(page, b.x, b.y);
  expect(mid.tile.x).toBeGreaterThan(64); // the view really moved
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(400); // the key glide stops
  const end = await probe(page, b.x, b.y);
  const g = end.ghost!;
  expect(g).toMatchObject({ x: start, w: end.tile.x - start + 1 });
  await page.mouse.up();
  // what is built is what was on screen at the release
  expect(await rooms(page)).toEqual([{ kind: 'concourse', floor: 0, x: g.x, w: g.w }]);
});

test('edge auto-scroll eases in, and the dragged end stays on the tile under the pointer as the view scrolls', async ({ page }) => {
  await freshGame(page);
  await tool(page, 'concourse');
  await look(page, 0.5, 60, 0.6);
  const start = 66;
  const a = await at(page, 0, start, 0.5, 0.5);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(600, a.y, { steps: 6 });
  // start sampling the camera every frame, then move onto the build palette (the view scrolls left)
  await page.evaluate(() => {
    const r = (window as unknown as { __stackwellRender: Rnd; __samples: { t: number; cx: number; z: number }[] });
    r.__samples = [];
    const tick = (t: number): void => {
      const c = r.__stackwellRender.debug.camera();
      r.__samples.push({ t, cx: c.cx, z: c.zoom });
      if (r.__samples.length < 90) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const cx0 = (await cam(page)).cx;
  await page.mouse.move(150, a.y, { steps: 2 });
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(200);
    // while the view scrolls, the far end is the tile under the pointer (the start stays put)
    const m = await probe(page, 150, a.y);
    expect(m.ghost, `scrolling (${i})`).toMatchObject({ floor: 0, x: m.tile.x, w: start - m.tile.x + 1 });
  }
  // back onto the open tower: the scroll stops promptly, and the release builds what is shown
  await page.mouse.move(420, a.y, { steps: 2 });
  await page.waitForTimeout(400);
  const still = await probe(page, 420, a.y);
  await page.waitForTimeout(100);
  expect((await probe(page, 420, a.y)).tile).toEqual(still.tile); // stopped
  const g = still.ghost!;
  expect(g).toMatchObject({ floor: 0, x: still.tile.x, w: start - still.tile.x + 1 });
  await page.mouse.up();
  const built = await rooms(page);
  expect(built).toEqual([{ kind: 'concourse', floor: 0, x: g.x, w: g.w }]);
  expect(cx0 - (await cam(page)).cx).toBeGreaterThan(4 * TILE); // it really scrolled (more than 4 tiles)
  // speed (screen px / s) frame by frame: it starts slowly and builds up, no lurch to full speed
  const s = await page.evaluate(() => (window as unknown as { __samples: { t: number; cx: number; z: number }[] }).__samples);
  const speeds: number[] = [];
  for (let i = 1; i < s.length; i++) {
    const dt = (s[i]!.t - s[i - 1]!.t) / 1000;
    if (dt > 0) speeds.push(((s[i - 1]!.cx - s[i]!.cx) * s[i]!.z) / dt);
  }
  const moving = speeds.filter((v) => v > 1);
  expect(moving.length).toBeGreaterThan(5);
  const top = Math.max(...moving);
  expect(top).toBeGreaterThan(150); // (headless frames can be slow: the per-frame step is capped)
  expect(moving[0]!).toBeLessThan(top * 0.35);
});
