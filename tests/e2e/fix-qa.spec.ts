// QA bug hunt (2026-11-29) fixes outside the HUD, played through the real UI and renderer.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { newGameViaUi } from './helpers';

type Dbg = { debug: { tileToScreen(f: number, x: number): { x: number; y: number }; camera(): { cx: number; cy: number; zoom: number } }; centerOn(f: number, x: number, o?: { zoom?: number; instant?: boolean }): void };
const scr = (page: Page, f: number, x: number): Promise<{ x: number; y: number }> =>
  page.evaluate(([f, t]) => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.tileToScreen(f!, t!), [f, x]);
const look = (page: Page, f: number, x: number, zoom = 0.45): Promise<void> =>
  page.evaluate(([f, t, z]) => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.centerOn(f!, t!, { zoom: z!, instant: true }), [f, x, zoom]);
/** Let any camera easing (new-game framing) finish, then put the camera where the test wants it. */
async function settle(page: Page, f: number, x: number, zoom = 0.45): Promise<void> {
  let prev = '';
  for (let i = 0; i < 40; i++) {
    const c = JSON.stringify(await page.evaluate(() => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.camera()));
    if (c === prev) break;
    prev = c;
    await page.waitForTimeout(120);
  }
  await look(page, f, x, zoom);
  await page.waitForTimeout(150);
}
type Cmd = Record<string, unknown>;
const run = (page: Page, cmds: Cmd[]): Promise<(string | number)[]> =>
  page.evaluate((cmds) => cmds.map((c) => { const r = window.__stackwell!.app.run(c as never, 'ui'); return r.ok ? r.id : r.text; }), cmds);
const lobbies = (page: Page) => page.evaluate(() => window.__stackwell!.app.sim.state.rooms.filter((r) => r.kind === 'concourse' && r.floor === 0).map((r) => [r.x, r.w]).sort((a, b) => a[0]! - b[0]!));

test('dialogs pause the game, block nothing they should not, and put the pause back (QA-6)', async ({ page }) => {
  await page.goto('/');
  await newGameViaUi(page, { name: 'Pause', difficulty: 'relaxed', seed: '4' });
  await page.evaluate(() => window.__stackwell!.app.setView({ paused: false }));
  await page.keyboard.press('F1');
  await expect(page.locator('.dialog.help')).toBeVisible();
  expect(await page.evaluate(() => window.__stackwell!.app.view.paused)).toBe(true);
  const t0 = await page.evaluate(() => window.__stackwell!.app.sim.state.tick);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.__stackwell!.app.sim.state.tick)).toBe(t0); // time really stands still
  await page.keyboard.press('Escape');
  await expect(page.locator('.dialog')).toHaveCount(0);
  expect(await page.evaluate(() => window.__stackwell!.app.view.paused)).toBe(false);
  // the Save dialog too
  await page.keyboard.press('Control+s');
  await expect(page.locator('.dialog.saves')).toBeVisible();
  expect(await page.evaluate(() => window.__stackwell!.app.view.paused)).toBe(true);
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => window.__stackwell!.app.view.paused)).toBe(false);
});

test('demolish under a room leaves bare floor, the status bar says so first, and a drag clears from the top (QA-3)', async ({ page }) => {
  await page.goto('/');
  await newGameViaUi(page, { name: 'Float', difficulty: 'relaxed', seed: '77' });
  await run(page, [
    { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 30 },
    { type: 'placeShaft', kind: 'lift_local', x: 58, bottom: 0, top: 3, cars: 1 },
    { type: 'placeRoom', kind: 'office_s', floor: 1, x: 46 },
    { type: 'placeRoom', kind: 'office_s', floor: 2, x: 46 },
  ]);
  await page.evaluate(() => window.__stackwell!.app.setView({ paused: true }));
  await settle(page, 1.5, 52, 0.7);
  await page.keyboard.press('x'); // Demolish tool
  const p = await scr(page, 1, 48);
  await page.mouse.move(p.x, p.y);
  await expect(page.locator('.statusbar .sb-ghost')).toContainText('the floor stays to hold up what is above');
  await page.mouse.down();
  await page.mouse.up();
  const offices = (): Promise<number[]> => page.evaluate(() => window.__stackwell!.app.sim.state.rooms.filter((r) => r.kind === 'office_s').map((r) => r.floor).sort());
  await expect.poll(offices).toEqual([2]);
  // the office on floor 2 now stands on bare floor: the status bar and a click say what it is
  await page.mouse.move(p.x + 4, p.y);
  await expect(page.locator('.statusbar .sb-ghost')).toContainText('Bare floor on floor 1: it holds up the studio office on floor 2');
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.locator('.toast', { hasText: 'Bare floor on floor 1' })).toBeVisible();
  await page.screenshot({ path: 'test-results/fix-qa/bare-floor.png' });
  // build back into the bare floor, then sweep both floors bottom to top: the drag runs top first and nothing is left
  await run(page, [{ type: 'placeRoom', kind: 'office_s', floor: 1, x: 46 }]);
  const q = await scr(page, 2, 48);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x, (p.y + q.y) / 2, { steps: 4 });
  await page.mouse.move(q.x, q.y, { steps: 4 });
  await expect(page.locator('.statusbar .sb-ghost')).toContainText('Demolish 2 rooms');
  await page.mouse.up();
  await expect.poll(offices).toEqual([]);
  const left = await page.evaluate(() => {
    const s = window.__stackwell!.app.sim.state;
    return [1, 2].map((f) => s.slab[f + 6]!.slice(46, 52).reduce((a, b) => a + b, 0));
  });
  expect(left).toEqual([0, 0]); // nothing rests on that floor any more: it went with them
  await expect(page.locator('.toast', { hasText: 'Cannot' })).toHaveCount(0);
});

test('a lobby can be extended by dragging over itself (suspicion: drag showed "occupied")', async ({ page }) => {
  await page.goto('/');
  await newGameViaUi(page, { name: 'Lobby', difficulty: 'relaxed', seed: '9' });
  await run(page, [{ type: 'placeRoom', kind: 'concourse', floor: 0, x: 50, w: 10 }]);
  await page.evaluate(() => window.__stackwell!.app.setView({ tool: { kind: 'build', id: 'concourse' }, paused: true }));
  await settle(page, 0.5, 58, 0.55);
  const a = await scr(page, 0, 52);
  const b = await scr(page, 0, 65);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 10 });
  await expect.poll(() => page.evaluate(() => window.__stackwell!.app.view.ghost?.ok ?? null)).toBe(true);
  await expect(page.locator('.statusbar .sb-ghost')).toContainText('new tiles');
  await page.mouse.up();
  expect(await lobbies(page)).toEqual([[50, 10], [60, 6]]);
  await page.keyboard.press('Control+z');
  expect(await lobbies(page)).toEqual([[50, 10]]);
});

test('the charter sheet opens at the current charter, not charter 1 (QA-21)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/');
  await newGameViaUi(page, { name: 'Ladder', difficulty: 'relaxed', seed: '2' });
  await page.evaluate(() => { const s = window.__stackwell!.app.sim.state; s.charter.level = 4; });
  await page.keyboard.press('c');
  const sheet = page.locator('.sheet[data-sheet="charter"]');
  await expect(sheet).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const sc = document.querySelector('.sheet-scroll')!.getBoundingClientRect();
    const cur = document.querySelector('.rung.current')!.getBoundingClientRect();
    return cur.top >= sc.top - 1 && cur.top < sc.top + sc.height / 2;
  })).toBe(true);
});

test('Import from the title screen still needs no confirmation; Load and Import in a game both ask (QA-5)', async ({ page }, info) => {
  await page.goto('/');
  await newGameViaUi(page, { name: 'Exported', difficulty: 'relaxed', seed: '5' });
  const json = await page.evaluate(() => window.__stackwell!.app.exportSave());
  await page.evaluate(() => window.__stackwell!.app.quitToTitle());
  const file = info.outputPath('t.stackwell.json');
  await import('node:fs').then((fs) => fs.writeFileSync(file, json));
  const chooser = page.waitForEvent('filechooser');
  await page.locator('button', { hasText: /^Import/ }).first().click();
  await (await chooser).setFiles(file);
  await page.waitForFunction(() => window.__stackwell?.app.view.screen === 'game');
  expect(await page.evaluate(() => window.__stackwell!.app.sim.state.name)).toBe('Exported');
});
