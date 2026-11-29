// Canvas flows driven with real pointer and keyboard events on the real renderer.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { advance, newGameViaUi } from './helpers';

type Dbg = { debug: { tileToScreen(f: number, x: number): { x: number; y: number }; camera(): { cx: number; cy: number; zoom: number }; stats(): { overlayLabels: number; queueBadges: number } }; centerOn(f: number, x: number, o?: { zoom?: number; instant?: boolean }): void };

async function scr(page: Page, floor: number, x: number): Promise<{ x: number; y: number }> {
  return page.evaluate(([f, t]) => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.tileToScreen(f!, t!), [floor, x]);
}
async function look(page: Page, floor: number, x: number, zoom = 0.45): Promise<void> {
  await page.evaluate(([f, t, z]) => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.centerOn(f!, t!, { zoom: z!, instant: true }), [floor, x, zoom]);
}
/** Wait for any camera easing (tutorial framing, jumps) to finish, then put the camera where the test wants it. */
async function settle(page: Page, floor: number, x: number, zoom = 0.45): Promise<void> {
  let prev = '';
  for (let i = 0; i < 40; i++) {
    const c = JSON.stringify(await page.evaluate(() => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.camera()));
    if (c === prev) break;
    prev = c;
    await page.waitForTimeout(120);
  }
  await look(page, floor, x, zoom);
}
async function drag(page: Page, a: [number, number], b: [number, number]): Promise<void> {
  const p = await scr(page, a[0], a[1]);
  const q = await scr(page, b[0], b[1]);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(q.x, q.y, { steps: 8 });
  await page.mouse.up();
}
async function click(page: Page, floor: number, x: number): Promise<void> {
  const p = await scr(page, floor, x);
  await page.mouse.click(p.x, p.y);
}
const state = (page: Page) => page.evaluate(() => {
  const s = window.__stackwell!.app.sim.state;
  return { rooms: s.rooms.map((r) => ({ id: r.id, kind: r.kind, floor: r.floor, x: r.x, w: r.w, rent: r.rent })), shafts: s.shafts.map((x) => ({ id: x.id, bottom: x.bottom, top: x.top, cars: x.cars.length })) };
});
const view = (page: Page) => page.evaluate(() => { const v = window.__stackwell!.app.view; return { tool: v.tool, selection: v.selection, follow: v.follow, paused: v.paused, hint: v.hint }; });

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall|ReadPixels/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

test('Space right after "Break ground" pauses the game instead of reopening the dialog', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto('/');
  await newGameViaUi(page);
  await page.keyboard.press('Space');
  expect((await view(page)).paused).toBe(true);
  await expect(page.locator('.dialog.newgame')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('build a first tower by mouse: tutorial lobby, lift drag, lift stretch, offices, eyedropper, rent brush, demolish + undo', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchConsole(page);
  await page.goto('/');
  await newGameViaUi(page, { tutorial: true, seed: '7' });
  await page.keyboard.press('Space');
  await expect(page.locator('.coach-title')).toHaveText('Lay the lobby');
  // the tutorial frames the street level for the player, zoomed so the whole lobby outline sits between the
  // build palette and the right rail (not half under the palette)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.camera().zoom), { timeout: 5000 }).toBeLessThan(0.45);
  await page.waitForTimeout(1200);
  const g = await page.evaluate(() => window.__stackwell!.app.view.guide!);
  const gl = await scr(page, 0, g.x);
  const gr = await scr(page, 0, g.x + g.w);
  const pal = (await page.locator('.palette').boundingBox())!;
  const rail = (await page.locator('.coach').boundingBox())!;
  expect(gl.x).toBeGreaterThan(pal.x + pal.width);
  expect(gr.x).toBeLessThan(rail.x);

  await look(page, 1, 60);
  await page.locator('.card[data-build="concourse"]').click();
  await drag(page, [0, 48.5], [0, 71.5]);
  let s = await state(page);
  expect(s.rooms.filter((r) => r.kind === 'concourse').reduce((a, r) => a + r.w, 0)).toBeGreaterThanOrEqual(20);
  await expect(page.locator('.coach-title')).toHaveText('Connect the floors');

  // lift: press on the lobby and drag straight up
  await settle(page, 2, 60);
  await page.locator('.card[data-build="lift_local"]').click();
  await drag(page, [0, 58.5], [4, 58.5]);
  s = await state(page);
  expect(s.shafts).toHaveLength(1);
  expect(s.shafts[0]).toMatchObject({ bottom: 0, top: 4 });
  await expect(page.locator('.coach-title')).toHaveText('Open for business');
  await settle(page, 3, 60);

  // stretch it by its top end: the status bar explains the gesture and the price
  // (the offices step put Studio offices in hand, so the palette is on the Work tab now)
  expect((await view(page)).tool).toEqual({ kind: 'build', id: 'office_s' });
  await page.locator('.tab[data-cat="transit"]').click();
  await page.locator('.card[data-build="lift_local"]').click();
  const top = await scr(page, 4, 58.5);
  await page.mouse.move(top.x, top.y, { steps: 3 });
  await expect.poll(async () => (await view(page)).hint ?? '').toMatch(/Drag the top of Local lift/);
  await page.mouse.down();
  const to = await scr(page, 6, 58.5);
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await expect(page.locator('.sb-ghost-text')).toContainText('Stretch Local lift to Ground–F6');
  await page.mouse.up();
  expect((await state(page)).shafts[0]).toMatchObject({ bottom: 0, top: 6 });
  await page.keyboard.press('Escape');

  // offices beside the lift
  const lx = s.shafts[0] ? (await page.evaluate(() => window.__stackwell!.app.sim.state.shafts[0]!.x)) : 57;
  await page.locator('.tab[data-cat="work"]').click();
  await page.locator('.card[data-build="office_s"]').click();
  await settle(page, 2, 60);
  await click(page, 1, lx - 2.5); // tile centres: an exact tile edge can round either way
  await click(page, 1, lx + 5.5);
  await page.keyboard.press('Escape');
  s = await state(page);
  const offices = s.rooms.filter((r) => r.kind === 'office_s');
  expect(offices).toHaveLength(2);
  await expect(page.locator('.coach-title')).toHaveText('Feed your workers');
  await settle(page, 2, 60);

  // eyedropper: pick the office, then place another on floor 2
  await page.keyboard.press('e');
  await click(page, 1, offices[0]!.x + 2.5);
  expect((await view(page)).tool).toEqual({ kind: 'build', id: 'office_s' });
  await click(page, 2, offices[0]!.x + 3.5);
  await page.keyboard.press('Escape');
  expect((await state(page)).rooms.filter((r) => r.kind === 'office_s')).toHaveLength(3);

  // rent brush: sweep across floor 1
  await page.keyboard.press('r');
  await page.locator('.chip[data-rent="premium"]').click();
  await drag(page, [1, offices[0]!.x + 1], [1, offices[1]!.x + 4]);
  expect((await state(page)).rooms.filter((r) => r.floor === 1 && r.kind === 'office_s').map((r) => r.rent)).toEqual(['premium', 'premium']);
  await expect(page.locator('.toast', { hasText: 'Rent set to Premium on 2 rooms' })).toBeVisible();
  await page.keyboard.press('Escape');

  // demolish by click, then undo with the keyboard
  await page.keyboard.press('x');
  const before = (await state(page)).rooms.length;
  await click(page, 2, offices[0]!.x + 3.5);
  expect((await state(page)).rooms.length).toBe(before - 1);
  await page.keyboard.press('Control+z');
  expect((await state(page)).rooms.length).toBe(before);
  await page.keyboard.press('Escape');
  expect((await view(page)).tool.kind).toBe('inspect');
  expect(errors).toEqual([]);
});

test('one owner per key: Escape mid-drag, Escape on a dialog, arrows in the palette, Space', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto('/');
  await newGameViaUi(page);
  await page.keyboard.press('Space');
  await look(page, 1, 60);
  await page.locator('.card[data-build="concourse"]').click();
  const a = await scr(page, 0, 54.5);
  const b = await scr(page, 0, 66.5);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  // first Escape only cancels the drag; the tool stays for another try
  await page.keyboard.press('Escape');
  expect((await view(page)).tool).toEqual({ kind: 'build', id: 'concourse' });
  await page.mouse.up();
  expect((await state(page)).rooms).toHaveLength(0);
  await page.keyboard.press('Escape');
  expect((await view(page)).tool.kind).toBe('inspect');

  // a selection survives closing the help dialog with Escape
  await page.evaluate(() => window.__stackwell!.app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 }, 'ui'));
  await click(page, 0, 50.5);
  expect((await view(page)).selection?.kind).toBe('room');
  await page.keyboard.press('Shift+Slash');
  await expect(page.locator('.dialog.help')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.dialog.help')).toHaveCount(0);
  expect((await view(page)).selection?.kind).toBe('room');

  // arrow keys inside the palette move through the list, not the camera
  const cam0 = await page.evaluate(() => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.camera());
  await page.keyboard.press('b');
  await page.keyboard.down('ArrowDown'); await page.waitForTimeout(250); await page.keyboard.up('ArrowDown');
  expect(await page.evaluate(() => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.camera())).toEqual(cam0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  // …and on the tower they pan
  await page.keyboard.down('ArrowUp'); await page.waitForTimeout(300); await page.keyboard.up('ArrowUp');
  expect((await page.evaluate(() => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.camera())).cy).toBeLessThan(cam0.cy);
  // Space toggles pause and nothing else
  const p0 = (await view(page)).paused;
  await page.keyboard.press('Space');
  expect((await view(page)).paused).toBe(!p0);
  expect(errors).toEqual([]);
});

test('inspect by mouse: lift inspector shape pickers, overlay labels, queue badge, follow, minimap, feed jump, edge pan', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchConsole(page);
  await page.goto('/');
  await newGameViaUi(page, { difficulty: 'relaxed', seed: '3' });
  await page.evaluate(() => {
    const app = window.__stackwell!.app;
    app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 }, 'ui');
    app.run({ type: 'placeShaft', kind: 'lift_local', x: 57, bottom: 0, top: 5 }, 'ui');
    for (let f = 1; f <= 5; f++) { app.run({ type: 'placeRoom', kind: 'office_s', floor: f, x: 51 }, 'ui'); app.run({ type: 'placeRoom', kind: f === 1 ? 'cafe' : 'office_s', floor: f, x: 59 }, 'ui'); }
  });
  await advance(page, 5760 + 600);
  await page.evaluate(() => window.__stackwell!.app.setView({ paused: true }));

  // click the shaft between cars: lift inspector with direct floor pickers
  await look(page, 3, 58, 0.5);
  await click(page, 3, 58.1);
  expect((await view(page)).selection?.kind).toBe('shaft');
  await expect(page.locator('.insp-sub')).toContainText('riders each');
  await page.locator('#lift-top').selectOption('8');
  expect((await state(page)).shafts[0]).toMatchObject({ top: 8 });
  await expect(page.locator('#lift-top option:checked')).toHaveText('F8 (now)');
  await page.keyboard.press('Escape');

  // overlays write each room's value on it when zoomed in
  await page.keyboard.press('o');
  await expect(page.locator('.ov-legend')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.stats().overlayLabels)).toBeGreaterThan(3);
  await page.evaluate(() => window.__stackwell!.app.setView({ overlay: null }));

  // a long queue gets a ×N badge (queue padded in place while paused)
  await page.evaluate(() => { const q = window.__stackwell!.app.sim.state.shafts[0]!.queues[0]!; q.up.push(...Array.from({ length: 8 }, (_, i) => 990000 + i)); });
  await look(page, 1, 56, 0.5);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.stats().queueBadges)).toBe(1);
  await page.evaluate(() => { window.__stackwell!.app.sim.state.shafts[0]!.queues[0]!.up.splice(-8); });

  // follow a person from the inspector; the minimap takes the camera back
  const pid = await page.evaluate(() => window.__stackwell!.app.sim.state.people.find((p) => p.loc === 'room')?.id ?? -1);
  expect(pid).toBeGreaterThanOrEqual(0);
  await page.evaluate((id) => window.__stackwell!.app.setView({ selection: { kind: 'person', id } }), pid);
  await page.locator('.inspector').getByRole('button', { name: /Follow with camera/ }).click();
  expect((await view(page)).follow).toBe(pid);
  const mm = (await page.locator('.minimap-canvas').boundingBox())!;
  const cam0 = await page.evaluate(() => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.camera());
  await page.mouse.click(mm.x + mm.width * 0.15, mm.y + mm.height * 0.5);
  expect((await view(page)).follow).toBeNull();
  expect((await page.evaluate(() => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.camera())).cx).toBeLessThan(cam0.cx - 500);

  // notification log: click a message, the camera jumps and the room is selected
  await page.keyboard.press('l');
  const row = page.locator('.sheet .feed-row').first();
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.locator('.sheet')).toBeHidden();
  expect((await view(page)).selection).not.toBeNull();

  // edge pan: pushing the pointer to the left edge (over the palette) still pans
  await page.keyboard.press('Escape');
  await look(page, 10, 60, 0.4);
  await page.mouse.move(640, 400);
  const c0 = await page.evaluate(() => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.camera());
  await page.mouse.move(2, 400);
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.camera())).cx).toBeLessThan(c0.cx - 100);
  await page.mouse.move(640, 400);
  expect(errors).toEqual([]);
});
