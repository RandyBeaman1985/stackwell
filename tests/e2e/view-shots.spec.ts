// Readability tour of the game view: the same states at several zooms, times of day, weathers, overlays and
// screen sizes, written to test-results/view/<VIEW_SHOTS>/ for a person to look at (before/after comparisons of
// render changes). Opt-in: VIEW_SHOTS=after npx playwright test view-shots
import { test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createSim } from '../../src/sim';
import { must, run, smallTower } from '../sim/helpers';
import { fullTower } from '../sim/towers';
import { TOWER_PLAN } from './helpers';

const TAG = process.env['VIEW_SHOTS'];
test.skip(!TAG, 'screenshot tour: set VIEW_SHOTS=<folder> to run');
const OUT = `test-results/view/${TAG}`;

type Rnd = {
  debug: { setTimeOfDay(h: number | null): void; setWeather(k: string | null): void; camera(): { zoom: number } };
  centerOn(f: number, x: number, o?: { zoom?: number; instant?: boolean }): void;
};

/** A large mixed tower: 60 floors, every room family, lifts, tenants in and people about (late morning). */
function bigSave(): string {
  const sim = createSim({ seed: 11, difficulty: 'relaxed', name: 'Big Tower', debug: true });
  fullTower(sim);
  run(sim, 240 * 5); // the clock starts at dawn: run into the working morning so offices are busy
  return sim.serialize();
}

/** A mid tower with some rooms vacant (no tenant cheat) and some let. */
function midSave(): string {
  const sim = createSim({ seed: 5, difficulty: 'relaxed', name: 'Mid Tower', debug: true });
  smallTower(sim, 10, 3);
  must(sim, { type: 'cheat', cheat: 'money', amount: 5_000_000 });
  for (const [k, f, x] of [['hotel_room', 3, 72], ['hotel_room', 4, 72], ['shop', 1, 72], ['hall', 11, 30], ['gym', 11, 54], ['garden', 12, 30]] as const) sim.apply({ type: 'placeRoom', kind: k, floor: f, x });
  run(sim, 240 * 30);
  return sim.serialize();
}

const HOURS: [string, number][] = [['morning', 7.4], ['midday', 12.5], ['dusk', 18.8], ['night', 22.5]];

async function boot(page: Page, save: string | null): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => !!window.__stackwell && !!(window as unknown as { __stackwellRender?: unknown }).__stackwellRender);
  if (save) await page.evaluate((j) => window.__stackwell!.app.importSave(j), save);
  else {
    await page.getByTestId('new-game').click();
    const tut = page.getByTestId('ng-tut');
    if (await tut.isChecked()) await tut.setChecked(false, { force: true });
    await page.getByTestId('ng-start').click();
  }
  await page.waitForFunction(() => window.__stackwell?.app.view.screen === 'game');
  await page.evaluate(() => {
    window.__stackwell!.app.setView({ paused: true });
    for (const t of document.querySelectorAll('.toast')) (t as HTMLElement).style.display = 'none';
  });
}

interface Look { hour?: number; zoom?: number; floor?: number; x?: number; weather?: string | null; overlay?: string | null }
async function look(page: Page, o: Look): Promise<void> {
  await page.evaluate((o) => {
    const r = (window as unknown as { __stackwellRender: Rnd }).__stackwellRender;
    const app = window.__stackwell!.app;
    r.debug.setTimeOfDay(o.hour ?? 12.5);
    r.debug.setWeather(o.weather ?? 'clear');
    if (o.zoom !== undefined) r.centerOn(o.floor ?? 3, o.x ?? 60, { zoom: o.zoom, instant: true });
    app.setView({ overlay: (o.overlay ?? null) as never });
    for (const t of document.querySelectorAll('.toast')) (t as HTMLElement).style.display = 'none';
  }, o);
  await page.waitForTimeout(450);
}
/** Move the mouse over a tile (the input controller then shows the hover / build ghost there). */
async function pointAt(page: Page, floor: number, x: number): Promise<void> {
  const p = await page.evaluate(([f, t]) => {
    const r = (window as unknown as { __stackwellRender: { debug: { tileToScreen(f: number, x: number): { x: number; y: number }; canvas(): HTMLCanvasElement } } }).__stackwellRender.debug;
    const c = r.canvas().getBoundingClientRect();
    const s = r.tileToScreen(f!, t! + 0.5);
    return { x: c.left + s.x, y: c.top + s.y };
  }, [floor, x]);
  await page.mouse.move(p.x, p.y);
  await page.mouse.move(p.x + 1, p.y);
  await page.waitForTimeout(400);
}
const shot = (page: Page, name: string): Promise<Buffer> => page.screenshot({ path: `${OUT}/${name}.png` });

test.describe('view tour 1280x720', () => {
  test('empty lot and early tower', async ({ page }) => {
    test.setTimeout(240_000);
    await boot(page, null);
    await page.waitForTimeout(500);
    await shot(page, 'empty-default');
    for (const [n, h] of HOURS) { await look(page, { hour: h }); await shot(page, `empty-${n}`); }
    // early tower: build the small plan, a little time passes
    await page.evaluate((plan) => { const a = window.__stackwell!.app; for (const c of plan) a.run(c as never, 'ui'); }, TOWER_PLAN);
    await page.evaluate(() => { const a = window.__stackwell!.app; a.setView({ paused: false, speed: 4 }); for (let i = 0; i < 300; i++) a.frame(100); a.setView({ paused: true }); });
    for (const z of [0.25, 0.34, 0.6, 1]) for (const [n, h] of HOURS) {
      await look(page, { hour: h, zoom: z, floor: 3, x: 58 });
      await shot(page, `early-z${Math.round(z * 100)}-${n}`);
    }
    // ghost (valid and invalid) over the tower at the default-ish zoom, day and night
    for (const [n, h] of [['midday', 12.5], ['night', 22.5]] as const) {
      await look(page, { hour: h, zoom: 0.34, floor: 3, x: 58 });
      await page.evaluate(() => window.__stackwell!.app.setView({ tool: { kind: 'build', id: 'office_s' } } as never));
      await pointAt(page, 7, 50);
      await shot(page, `early-ghost-ok-${n}`);
      await pointAt(page, 3, 50);
      await shot(page, `early-ghost-bad-${n}`);
      await page.mouse.move(5, 400);
      await page.evaluate(() => window.__stackwell!.app.setView({ tool: { kind: 'inspect' }, ghost: null } as never));
    }
    // selection: a room and a lift
    await page.evaluate(() => { const a = window.__stackwell!.app; const r = a.sim.state.rooms.find((x) => x.kind === 'office_s')!; a.setView({ selection: { kind: 'room', id: r.id } }); });
    for (const [n, h] of [['midday', 12.5], ['night', 22.5]] as const) { await look(page, { hour: h, zoom: 0.34, floor: 3, x: 58 }); await shot(page, `early-select-room-${n}`); }
    await page.evaluate(() => { const a = window.__stackwell!.app; a.setView({ selection: { kind: 'shaft', id: a.sim.state.shafts[0]!.id } }); });
    await look(page, { hour: 12.5, zoom: 0.34, floor: 3, x: 58 }); await shot(page, 'early-select-shaft');
    await page.evaluate(() => { const a = window.__stackwell!.app; const p = a.sim.state.people.find((x) => x.loc === 'room' || x.loc === 'walk'); if (p) a.setView({ selection: { kind: 'person', id: p.id } }); });
    await look(page, { hour: 12.5, zoom: 0.6, floor: 3, x: 58 }); await shot(page, 'early-select-person');
    await page.evaluate(() => window.__stackwell!.app.setView({ selection: null }));
  });

  test('mid tower: vacancies, overlays, weather', async ({ page }) => {
    test.setTimeout(240_000);
    await boot(page, midSave());
    await page.waitForTimeout(500);
    await shot(page, 'mid-default');
    for (const z of [0.25, 0.34, 0.6]) for (const [n, h] of HOURS) { await look(page, { hour: h, zoom: z, floor: 6, x: 58 }); await shot(page, `mid-z${Math.round(z * 100)}-${n}`); }
    for (const ov of ['mood', 'wait', 'satisfaction', 'noise', 'reachability', 'income']) { await look(page, { hour: 12.5, zoom: 0.34, floor: 6, x: 58, overlay: ov }); await shot(page, `mid-overlay-${ov}`); }
    await look(page, { hour: 22.5, zoom: 0.34, floor: 6, x: 58, overlay: 'mood' }); await shot(page, 'mid-overlay-mood-night');
    for (const w of ['rain', 'storm']) for (const [n, h] of [['midday', 12.5], ['night', 22.5]] as const) { await look(page, { hour: h, zoom: 0.34, floor: 6, x: 58, weather: w }); await shot(page, `mid-${w}-${n}`); }
    await look(page, { hour: 12.5, zoom: 1, floor: 3, x: 50 }); await shot(page, 'mid-z100-midday');
    await look(page, { hour: 22.5, zoom: 1, floor: 3, x: 50 }); await shot(page, 'mid-z100-night');
  });

  test('big tower', async ({ page }) => {
    test.setTimeout(300_000);
    await boot(page, bigSave());
    await page.waitForTimeout(800);
    await shot(page, 'big-default');
    for (const z of [0.25, 0.34, 0.6, 1]) for (const [n, h] of HOURS) { await look(page, { hour: h, zoom: z, floor: 8, x: 58 }); await shot(page, `big-z${Math.round(z * 100)}-${n}`); }
    for (const [n, h] of [['midday', 12.5], ['night', 22.5]] as const) { await look(page, { hour: h, zoom: 0.25, floor: 30, x: 60 }); await shot(page, `big-z25-upper-${n}`); }
    // far zooms (the whole tower on screen)
    for (const z of [0.06, 0.09, 0.13, 0.16]) for (const [n, h] of [['midday', 12.5], ['night', 22.5]] as const) { await look(page, { hour: h, zoom: z, floor: 24, x: 60 }); await shot(page, `big-far${Math.round(z * 100)}-${n}`); }
    await page.evaluate(() => { const a = window.__stackwell!.app; const r = a.sim.state.rooms.find((x) => x.kind === 'office_l' && x.floor === 20)!; a.setView({ selection: { kind: 'room', id: r.id } }); });
    await look(page, { hour: 12.5, zoom: 0.09, floor: 24, x: 60 }); await shot(page, 'big-far9-select');
    await page.evaluate(() => window.__stackwell!.app.setView({ selection: null }));
    await look(page, { hour: 12.5, zoom: 0.34, floor: -2, x: 40 }); await shot(page, 'big-basement-midday');
    for (const [n, h] of HOURS) { await look(page, { hour: h, zoom: 0.34, floor: 3, x: 14 }); await shot(page, `big-hall-${n}`); }
    await look(page, { hour: 12.5, zoom: 0.34, floor: 8, x: 58, overlay: 'mood' }); await shot(page, 'big-overlay-mood');
  });
});

test.describe('view tour 1920x1080', () => {
  test.use({ viewport: { width: 1920, height: 1080 } });
  test('big tower 1080p', async ({ page }) => {
    test.setTimeout(240_000);
    await boot(page, bigSave());
    await page.waitForTimeout(800);
    await shot(page, '1080-big-default');
    for (const z of [0.25, 0.34, 0.6]) for (const [n, h] of [['midday', 12.5], ['night', 22.5]] as const) { await look(page, { hour: h, zoom: z, floor: 8, x: 58 }); await shot(page, `1080-big-z${Math.round(z * 100)}-${n}`); }
  });
});

test.describe('view tour dpr2', () => {
  test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
  test('mid tower at devicePixelRatio 2', async ({ page }) => {
    test.setTimeout(240_000);
    await boot(page, midSave());
    await page.waitForTimeout(800);
    await shot(page, 'dpr2-mid-default');
    for (const z of [0.34, 0.6, 1, 2]) for (const [n, h] of [['midday', 12.5], ['night', 22.5]] as const) { await look(page, { hour: h, zoom: z, floor: 4, x: 54 }); await shot(page, `dpr2-mid-z${Math.round(z * 100)}-${n}`); }
  });
});
