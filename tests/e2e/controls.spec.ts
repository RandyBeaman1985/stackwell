// Controls, driven with real mouse, wheel, keyboard and touch events on the real renderer.
// The first two tests reproduce the reported bugs: "scrolling is difficult" (a trackpad scroll zoomed
// instead of moving the view) and "dragging lobbies doesn't work" (a drag on the tutorial outline panned).
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { newGameViaUi } from './helpers';

type Cam = { cx: number; cy: number; zoom: number; viewW: number; viewH: number };
type Dbg = { debug: { tileToScreen(f: number, x: number): { x: number; y: number }; camera(): Cam; inputMode(): string; canvas(): HTMLCanvasElement }; centerOn(f: number, x: number, o?: { zoom?: number; instant?: boolean }): void };

const cam = (page: Page): Promise<Cam> => page.evaluate(() => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.camera());
const scr = (page: Page, floor: number, x: number): Promise<{ x: number; y: number }> =>
  page.evaluate(([f, t]) => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.tileToScreen(f!, t!), [floor, x]);
const look = (page: Page, floor: number, x: number, zoom = 0.45): Promise<void> =>
  page.evaluate(([f, t, z]) => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.centerOn(f!, t!, { zoom: z!, instant: true }), [floor, x, zoom]);
const view = (page: Page) => page.evaluate(() => { const v = window.__stackwell!.app.view; return { tool: v.tool, paused: v.paused, guide: v.guide ?? null, selection: v.selection, panHold: v.panHold ?? null }; });
const rooms = (page: Page) => page.evaluate(() => window.__stackwell!.app.sim.state.rooms.map((r) => ({ id: r.id, kind: r.kind, floor: r.floor, x: r.x, w: r.w })));
const shafts = (page: Page) => page.evaluate(() => window.__stackwell!.app.sim.state.shafts.map((s) => ({ x: s.x, bottom: s.bottom, top: s.top })));

/** Wait until the camera stops easing (tutorial framing, fits). */
async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(400);
  let prev = '';
  let same = 0;
  for (let i = 0; i < 60; i++) {
    const c = JSON.stringify(await cam(page));
    same = c === prev ? same + 1 : 0;
    if (same >= 2) return;
    prev = c;
    await page.waitForTimeout(120);
  }
}

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall|ReadPixels/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function lobbyGame(page: Page): Promise<void> {
  await page.goto('/');
  await newGameViaUi(page, { seed: '9' });
  await page.evaluate(() => {
    const app = window.__stackwell!.app;
    app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 }, 'ui');
    app.setView({ paused: true });
  });
}

test('bug: a two-finger trackpad scroll moves the view (it used to zoom); pinch, Cmd/Ctrl and the mouse wheel zoom at the pointer', async ({ page }) => {
  const errors = watchConsole(page);
  await lobbyGame(page);
  await look(page, 3, 60, 0.45);
  await page.mouse.move(700, 380);
  // trackpad: small, fractional, two-axis deltas, then a momentum tail
  const c0 = await cam(page);
  for (const [dx, dy] of [[1.5, -6.25], [2, -12.5], [3.5, -18.75], [2, -12.5], [1, -6.5], [0.5, -2.25]]) await page.mouse.wheel(dx!, dy!);
  await page.waitForTimeout(100);
  const c1 = await cam(page);
  expect(c1.zoom).toBeCloseTo(c0.zoom, 6); // no zoom at all
  expect(c1.cy).toBeCloseTo(c0.cy - 58.75 / c0.zoom, 0); // moved up the tower, 1:1 with the fingers
  expect(c1.cx).toBeCloseTo(c0.cx + 10.5 / c0.zoom, 0);

  // a notched mouse wheel zooms at the cursor: the tile under the pointer stays under it
  await page.waitForTimeout(400); // a new wheel burst
  const before = await page.evaluate(() => { const c = (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.camera(); return { x: (700 - c.viewW / 2) / c.zoom + c.cx, y: (380 - c.viewH / 2) / c.zoom + c.cy }; });
  await page.mouse.wheel(0, -100);
  await page.waitForTimeout(600);
  const c2 = await cam(page);
  expect(c2.zoom).toBeGreaterThan(c1.zoom * 1.1);
  const after = { x: (700 - c2.viewW / 2) / c2.zoom + c2.cx, y: (380 - c2.viewH / 2) / c2.zoom + c2.cy };
  expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  expect(Math.abs(after.y - before.y)).toBeLessThan(2);

  // pinch (the browser sends ctrl + wheel) zooms out
  await page.waitForTimeout(400);
  await page.keyboard.down('Control');
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 4.5);
  await page.keyboard.up('Control');
  await page.waitForTimeout(100);
  expect((await cam(page)).zoom).toBeLessThan(c2.zoom * 0.85);

  // Shift + mouse wheel moves sideways
  await page.waitForTimeout(400);
  const c3 = await cam(page);
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 100);
  await page.keyboard.up('Shift');
  await page.waitForTimeout(100);
  const c4 = await cam(page);
  expect(c4.cx).toBeGreaterThan(c3.cx + 10);
  expect(c4.zoom).toBeCloseTo(c3.zoom, 3);

  // the setting can make the wheel always pan
  await page.evaluate(() => window.__stackwell!.app.setSettings({ wheelMode: 'pan' }));
  await page.waitForTimeout(400);
  await page.mouse.wheel(0, -100);
  await page.waitForTimeout(100);
  const c5 = await cam(page);
  expect(c5.zoom).toBeCloseTo(c4.zoom, 3);
  expect(c5.cy).toBeLessThan(c4.cy - 10);
  expect(errors).toEqual([]);
});

test('bug: dragging on the tutorial outline lays the lobby (it used to pan); the palette shows the tool really in hand', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto('/');
  await newGameViaUi(page, { tutorial: true, seed: '7' });
  await expect(page.locator('.coach-title')).toHaveText('Lay the lobby');
  await settle(page);
  // the step put Concourse in hand, and the palette says so (no fake highlight while Inspect is in hand)
  expect((await view(page)).tool).toEqual({ kind: 'build', id: 'concourse' });
  await expect(page.locator('.card[data-build="concourse"]')).toHaveClass(/\bon\b/);
  await expect(page.locator('.sb-tool')).toHaveText('Building Concourse');

  // even with the tool put down (Esc), a drag that starts inside the outline builds the lobby
  await page.keyboard.press('Escape');
  expect((await view(page)).tool.kind).toBe('inspect');
  await expect(page.locator('.card[data-build="concourse"]')).not.toHaveClass(/\bon\b/);
  await expect(page.locator('.card[data-build="concourse"]')).toHaveClass(/tut-point/);
  const g = (await view(page)).guide!;
  expect(g.builds).toContain('concourse');
  const cam0 = await cam(page);
  const a = await scr(page, g.floor, g.x + 2.5);
  const b = await scr(page, g.floor, g.x + g.w - 2.5);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 12 });
  await page.mouse.up();
  const lobby = (await rooms(page)).filter((r) => r.kind === 'concourse');
  expect(lobby.reduce((s, r) => s + r.w, 0)).toBe(g.w - 4);
  expect(lobby[0]).toMatchObject({ floor: 0, x: g.x + 2 });
  const cam1 = await cam(page);
  expect(Math.abs(cam1.cx - cam0.cx)).toBeLessThan(1); // the view did not move
  await expect(page.locator('.coach-title')).toHaveText('Connect the floors');

  // the lift step arrives with the lift in hand; a drag up from the outline builds it
  expect((await view(page)).tool).toEqual({ kind: 'build', id: 'lift_local' });
  await settle(page);
  const lg = (await view(page)).guide!;
  const p = await scr(page, 0, lg.x + 1);
  const q = await scr(page, 3, lg.x + 1);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(q.x, q.y, { steps: 8 });
  await page.mouse.up();
  expect(await shafts(page)).toEqual([{ x: lg.x, bottom: 0, top: 3 }]);
  await expect(page.locator('.coach-title')).toHaveText('Open for business');

  // offices: in hand; two plain clicks inside the outline
  expect((await view(page)).tool).toEqual({ kind: 'build', id: 'office_s' });
  await settle(page);
  let og = (await view(page)).guide!;
  let c = await scr(page, og.floor, og.x + 1.5);
  await page.mouse.click(c.x, c.y);
  og = (await view(page)).guide!;
  c = await scr(page, og.floor, og.x + 1.5);
  await page.mouse.click(c.x, c.y);
  expect((await rooms(page)).filter((r) => r.kind === 'office_s')).toHaveLength(2);
  await expect(page.locator('.coach-title')).toHaveText('Feed your workers');

  // café: in hand; one click inside the outline
  expect((await view(page)).tool).toEqual({ kind: 'build', id: 'cafe' });
  await settle(page);
  const cg = (await view(page)).guide!;
  c = await scr(page, cg.floor, cg.x + 2.5);
  await page.mouse.click(c.x, c.y);
  expect((await rooms(page)).filter((r) => r.kind === 'cafe')).toHaveLength(1);
  await expect(page.locator('.coach-title')).toHaveText('Watch the first rush');
  expect((await view(page)).tool.kind).toBe('inspect'); // ready to click people
  expect(errors).toEqual([]);
});

test('hold Space and drag pans with a build tool in hand; a Space tap still pauses; right-drag pans too', async ({ page }) => {
  const errors = watchConsole(page);
  await lobbyGame(page);
  await page.evaluate(() => window.__stackwell!.app.setView({ paused: false }));
  await look(page, 2, 60, 0.45);
  await page.evaluate(() => window.__stackwell!.app.setView({ tool: { kind: 'build', id: 'office_s' } }));
  await page.mouse.move(700, 300);
  const n0 = (await rooms(page)).length;
  await page.waitForTimeout(300);
  const c0 = await cam(page);
  await page.keyboard.down('Space');
  expect((await view(page)).panHold).toBe('held');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.canvas().style.cursor)).toBe('grab');
  await page.mouse.down();
  await page.mouse.move(600, 420, { steps: 6 });
  expect(await page.evaluate(() => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.inputMode())).toBe('pan');
  await page.mouse.up();
  await page.keyboard.up('Space');
  const c1 = await cam(page);
  // the view followed the hand (a quick release may add a little glide on top)
  expect(c1.cx).toBeGreaterThan(c0.cx + 100 / c0.zoom - 1);
  expect(c1.cy).toBeLessThan(c0.cy - 120 / c0.zoom + 1);
  expect((await rooms(page)).length).toBe(n0); // nothing built
  expect((await view(page)).paused).toBe(false); // and the drag did not pause the game
  expect((await view(page)).tool).toEqual({ kind: 'build', id: 'office_s' });
  // a quick tap pauses, another resumes
  await page.keyboard.press('Space');
  expect((await view(page)).paused).toBe(true);
  await page.keyboard.press('Space');
  expect((await view(page)).paused).toBe(false);
  // right-drag pans with the tool still in hand; a plain right-click puts the tool down
  await page.mouse.move(700, 300);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(640, 300, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  await page.waitForTimeout(600);
  expect((await cam(page)).cx).toBeGreaterThan(c1.cx + 60 / c1.zoom - 1);
  expect((await view(page)).tool).toEqual({ kind: 'build', id: 'office_s' });
  await page.mouse.click(700, 300, { button: 'right' });
  expect((await view(page)).tool.kind).toBe('inspect');
  expect(errors).toEqual([]);
});

test('a build drag past the edge of the screen scrolls the view: a tall lift and a long lobby in one drag', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto('/');
  await newGameViaUi(page, { seed: '4' });
  await page.evaluate(() => window.__stackwell!.app.setView({ paused: true }));
  await look(page, 0, 60, 0.6);
  // long lobby: start right of centre, drag into the build palette on the left and hold there
  await page.evaluate(() => window.__stackwell!.app.setView({ tool: { kind: 'build', id: 'concourse' } }));
  const a = await scr(page, 0, 66.5);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(150, a.y, { steps: 10 });
  await page.waitForTimeout(1500); // the auto-scroll eases in over about a third of a second
  await page.mouse.up();
  const lobby = (await rooms(page)).filter((r) => r.kind === 'concourse');
  expect(lobby).toHaveLength(1);
  const visibleTiles = 1280 / (0.6 * 64);
  expect(lobby[0]!.w).toBeGreaterThan(visibleTiles * 0.6); // longer than the open part of the screen allowed
  expect(lobby[0]!.x + lobby[0]!.w).toBe(67);

  // tall lift: press on the lobby, drag up into the HUD and hold
  await look(page, 1, 60, 0.6);
  await page.evaluate(() => window.__stackwell!.app.setView({ tool: { kind: 'build', id: 'lift_local' } }));
  const p = await scr(page, 0, 60.5);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x, 20, { steps: 10 });
  await page.waitForTimeout(2000); // the auto-scroll eases in over about a third of a second
  await page.mouse.up();
  const s = await shafts(page);
  expect(s).toHaveLength(1);
  const floorsOnScreen = 720 / (0.6 * 192);
  expect(s[0]!.top - s[0]!.bottom).toBeGreaterThan(floorsOnScreen);
  expect(errors).toEqual([]);
});

test('clicks forgive a shaky hand; Escape and right-click cancel a drag; demolish, undo, eyedropper and inspect by mouse', async ({ page }) => {
  const errors = watchConsole(page);
  await lobbyGame(page);
  await look(page, 2, 58, 0.5);
  // a 4 px wobble during a click with a build tool still places exactly one room
  await page.evaluate(() => window.__stackwell!.app.setView({ tool: { kind: 'build', id: 'office_s' } }));
  const p = await scr(page, 1, 50.5);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 4, p.y + 2, { steps: 2 });
  await page.mouse.up();
  let offs = (await rooms(page)).filter((r) => r.kind === 'office_s');
  expect(offs).toHaveLength(1);
  expect(offs[0]).toMatchObject({ floor: 1, x: 47 });
  const q = await scr(page, 1, 56.5);
  await page.mouse.click(q.x, q.y);
  offs = (await rooms(page)).filter((r) => r.kind === 'office_s');
  expect(offs).toHaveLength(2);

  // Escape mid-drag cancels the drag and keeps the tool; a right-click mid-drag does the same
  const r0 = (await rooms(page)).length;
  const a = await scr(page, 2, 47.5);
  const b = await scr(page, 2, 60.5);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect((await rooms(page)).length).toBe(r0);
  expect((await view(page)).tool).toEqual({ kind: 'build', id: 'office_s' });
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'right' });
  await page.mouse.up();
  expect((await rooms(page)).length).toBe(r0);

  // demolish: a shaky click removes only the room under the press, then undo brings it back
  await page.keyboard.press('x');
  const d = await scr(page, 1, 52.5);
  await page.mouse.move(d.x, d.y);
  await page.mouse.down();
  await page.mouse.move(d.x + 5, d.y, { steps: 2 });
  await page.mouse.up();
  expect((await rooms(page)).filter((r) => r.kind === 'office_s')).toHaveLength(1);
  await page.keyboard.press('Control+z');
  expect((await rooms(page)).filter((r) => r.kind === 'office_s')).toHaveLength(2);

  // eyedropper picks the office type; inspect selects by click
  await page.keyboard.press('e');
  await page.mouse.click(d.x, d.y);
  expect((await view(page)).tool).toEqual({ kind: 'build', id: 'office_s' });
  await page.keyboard.press('Escape');
  await page.mouse.click(d.x, d.y);
  expect((await view(page)).selection?.kind).toBe('room');
  await expect(page.locator('.inspector')).toBeVisible();
  expect(errors).toEqual([]);
});

test('zoom keys, zoom buttons, fit-the-tower and the pan limit keep the tower in reach', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto('/');
  await newGameViaUi(page, { seed: '12', difficulty: 'relaxed' });
  await page.evaluate(() => {
    const app = window.__stackwell!.app;
    app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 }, 'ui');
    app.run({ type: 'placeShaft', kind: 'lift_local', x: 58, bottom: 0, top: 12 }, 'ui');
    for (let f = 1; f <= 12; f++) app.run({ type: 'placeRoom', kind: 'office_s', floor: f, x: 52 }, 'ui');
    app.setView({ paused: true });
  });
  await page.mouse.move(700, 380);
  await page.keyboard.press('h');
  await settle(page);
  const fit = await cam(page);
  // everything from the street to the roof of floor 12 is in view
  const top = await scr(page, 12, 55);
  const street = await scr(page, 0, 55);
  expect(top.y).toBeGreaterThan(40);
  expect(street.y).toBeLessThan(700);
  // + / - step the zoom
  await page.keyboard.press('Equal');
  await settle(page);
  const z1 = (await cam(page)).zoom;
  expect(z1 / fit.zoom).toBeCloseTo(1.25, 1);
  await page.keyboard.press('Minus');
  await settle(page);
  expect((await cam(page)).zoom).toBeCloseTo(fit.zoom, 2);
  // the buttons above the map do the same, and show the level
  await page.locator('.zoomctl [data-zoom="zoomIn"]').click();
  await settle(page);
  expect((await cam(page)).zoom).toBeGreaterThan(fit.zoom * 1.2);
  await expect(page.getByTestId('zoom-level')).toHaveText(`${Math.round((await cam(page)).zoom * 100)}%`);
  await page.locator('.zoomctl [data-zoom="fit"]').click();
  await settle(page);
  expect((await cam(page)).zoom).toBeCloseTo(fit.zoom, 2);
  // scroll a long way up: the view stops a little above the roof instead of drifting into empty sky
  await page.mouse.move(700, 380);
  await page.evaluate(() => window.__stackwell!.app.setView({ tool: { kind: 'inspect' } }));
  await look(page, 6, 55, 0.45);
  for (let i = 0; i < 60; i++) await page.mouse.wheel(0, -55.5);
  await page.waitForTimeout(200);
  const roof = await scr(page, 12, 55);
  expect(roof.y).toBeGreaterThan(0); // the top floor is still on screen
  // keyboard panning moves the view while held and settles after release
  await look(page, 6, 55, 0.45);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const k0 = await cam(page);
  await page.keyboard.down('d');
  await page.waitForTimeout(400);
  await page.keyboard.up('d');
  await page.waitForTimeout(700);
  const k1 = await cam(page);
  await page.waitForTimeout(200);
  expect(k1.cx).toBeGreaterThan(k0.cx + 100);
  expect((await cam(page)).cx).toBeCloseTo(k1.cx, 0); // stopped
  expect(errors).toEqual([]);
});

test.describe('touch', () => {
  test.use({ hasTouch: true });

  test('one finger builds with a tool (or pans in Inspect); two fingers pan and pinch without building', async ({ page }) => {
    const errors = watchConsole(page);
    await lobbyGame(page);
    await look(page, 2, 58, 0.45);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: string, pts: [number, number][]): Promise<unknown> => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    // one finger in Inspect: pan
    let c0 = await cam(page);
    await touch('touchStart', [[700, 400]]);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [[700 - i * 20, 400]]);
    await touch('touchEnd', []);
    expect((await cam(page)).cx).toBeCloseTo(c0.cx + 120 / c0.zoom, 0);
    await page.waitForTimeout(700); // let any fling finish
    // one finger with a build tool: a (slightly wobbly) tap places one room
    await page.evaluate(() => window.__stackwell!.app.setView({ tool: { kind: 'build', id: 'office_s' } }));
    const p = await scr(page, 1, 56.5);
    await touch('touchStart', [[p.x, p.y]]);
    await touch('touchMove', [[p.x + 6, p.y + 4]]);
    await touch('touchEnd', []);
    expect((await rooms(page)).filter((r) => r.kind === 'office_s')).toHaveLength(1);
    // two fingers with the tool in hand: pan and pinch, nothing built
    const n = (await rooms(page)).length;
    c0 = await cam(page);
    await touch('touchStart', [[600, 300], [700, 300]]);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [[600 - i * 10, 300 + i * 15], [700 + i * 10, 300 + i * 15]]);
    await touch('touchEnd', []);
    const c1 = await cam(page);
    expect(c1.zoom).toBeGreaterThan(c0.zoom * 1.1);
    expect((await rooms(page)).length).toBe(n);
    expect(errors).toEqual([]);
  });
});
