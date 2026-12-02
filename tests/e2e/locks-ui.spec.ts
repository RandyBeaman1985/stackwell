// Charter locks through the real UI: every locked palette card, its number-key shortcut, the canvas, the
// eyedropper and the improvement buttons. Nothing locked goes in hand or into the tower; unlocked rooms still build.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { newGameViaUi } from './helpers';
import { lateTowerSave } from './fixtures';

type Dbg = { debug: { tileToScreen(f: number, x: number): { x: number; y: number } }; centerOn(f: number, x: number, o?: { zoom?: number; instant?: boolean }): void };
const scr = (page: Page, floor: number, x: number): Promise<{ x: number; y: number }> =>
  page.evaluate(([f, t]) => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.debug.tileToScreen(f!, t!), [floor, x]);
const look = (page: Page, floor: number, x: number): Promise<void> =>
  page.evaluate(([f, t]) => (window as unknown as { __stackwellRender: Dbg }).__stackwellRender.centerOn(f!, t!, { zoom: 0.45, instant: true }), [floor, x]);
const tool = (page: Page) => page.evaluate(() => window.__stackwell!.app.view.tool);
const built = (page: Page) => page.evaluate(() => { const s = window.__stackwell!.app.sim.state; return [...s.rooms.map((r) => r.kind), ...s.shafts.map((x) => x.kind)].sort().join(','); });

function watch(page: Page): string[] {
  const out: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/GL Driver Message|GPU stall|ReadPixels|Failed to load resource/.test(m.text())) out.push(m.text()); });
  page.on('pageerror', (e) => out.push(String(e)));
  return out;
}

test('a new game: no locked card, shortcut, script or canvas press builds anything locked', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = watch(page);
  await page.goto('/');
  await newGameViaUi(page, { seed: '9', difficulty: 'standard' });
  await page.evaluate(() => { const app = window.__stackwell!.app; app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 30, w: 60 }, 'ui'); app.setView({ paused: true }); });
  const locked = await page.evaluate(() => window.__stackwell!.app.sim.query.buildable().filter((b) => b.locked).map((b) => ({ id: b.id, charter: b.charter, name: b.name, family: b.family })));
  expect(locked.length).toBe(22);
  const start = await built(page);

  for (const b of locked) {
    await page.locator(`.tab[data-cat="${b.family}"]`).click();
    const card = page.locator(`.card[data-build="${b.id}"]`);
    // the card says it is locked and what unlocks it
    await expect(card).toHaveClass(/\blocked\b/);
    await expect(card).toContainText(`Unlocks at charter ${b.charter}`);
    // a click (force: the card is aria-disabled, but a real mouse still clicks it) refuses with a short message
    await card.click({ force: true });
    expect(await tool(page)).toEqual({ kind: 'inspect' });
    await expect(page.locator(`.toast[data-text^="${b.name} is locked until charter ${b.charter}"]`)).toBeVisible();
    // its number key inside the list does the same
    const idx = await page.$$eval('.card:not([hidden])', (els, id) => els.findIndex((e) => (e as HTMLElement).dataset['build'] === id), b.id);
    if (idx >= 0 && idx < 9) {
      await page.locator('.card:not([hidden])').first().focus();
      await page.keyboard.press(String(idx + 1));
      expect(await tool(page)).toEqual({ kind: 'inspect' });
    }
    // a script (or any other route) that puts it in hand is put down at once, so a press on the lot builds nothing
    await page.evaluate((id) => window.__stackwell!.app.setView({ tool: { kind: 'build', id: id as never } }), b.id);
    expect(await tool(page)).toEqual({ kind: 'inspect' });
    // and the command itself is refused
    const res = await page.evaluate((id) => {
      const app = window.__stackwell!.app;
      const r = id.startsWith('lift_') ? app.run({ type: 'placeShaft', kind: id as never, x: 40, bottom: 0, top: 3 }, 'ui') : app.run({ type: 'placeRoom', kind: id as never, floor: 1, x: 40 }, 'ui');
      return r.ok ? 'ok' : (r as { reason: string }).reason;
    }, b.id);
    expect(res, b.id).toBe('locked');
  }
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // the canvas: press and drag on the lot with the hotel tool forced; nothing appears
  await look(page, 1, 60);
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__stackwell!.app.setView({ tool: { kind: 'build', id: 'hotel_room' } }));
  let p = await scr(page, 1, 50);
  await page.mouse.click(p.x, p.y);
  expect(await built(page)).toBe(start);

  // control: an unlocked room still builds from its card with a real click on the lot
  await page.locator('.tab[data-cat="work"]').click();
  await page.locator('.card[data-build="office_s"]').click();
  expect(await tool(page)).toEqual({ kind: 'build', id: 'office_s' });
  p = await scr(page, 1, 50);
  await page.mouse.click(p.x, p.y);
  await expect.poll(() => built(page)).toContain('office_s');
  // undo and redo of it still work
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await expect.poll(() => built(page)).toBe(start);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => built(page)).toContain('office_s');
  expect(errors).toEqual([]);
});

test('the eyedropper cannot copy a room that is locked at this charter; improvements stay shut', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watch(page);
  await page.goto('/');
  await page.waitForFunction(() => !!window.__stackwell);
  // a charter-2 tower (debug save) with a guest room, then the level is set back to 1: the room is now "locked"
  expect(await page.evaluate((j) => window.__stackwell!.app.importSave(j), lateTowerSave({ charter: 2, days: 1 }))).toBe(true);
  const room = await page.evaluate(() => {
    const app = window.__stackwell!.app;
    const r = app.run({ type: 'placeRoom', kind: 'hotel_room', floor: 1, x: 70 }, 'ui');
    (app.sim.state.charter as { level: number }).level = 1;
    app.setView({ paused: true });
    return r.ok ? (r as { id: number }).id : -1;
  });
  expect(room).toBeGreaterThan(0);
  await look(page, 1, 72);
  await page.waitForTimeout(300);
  await page.keyboard.press('e');
  expect(await tool(page)).toEqual({ kind: 'eyedropper' });
  const p = await scr(page, 1, 72);
  await page.mouse.click(p.x, p.y);
  expect(await tool(page)).toEqual({ kind: 'inspect' });
  await expect(page.locator('.toast[data-text^="Guest room is locked until charter 2"]')).toBeVisible();
  // an unlocked room still copies
  await page.keyboard.press('e');
  const q = await scr(page, 1, 66); // the studio office at 64-69
  await page.mouse.click(q.x, q.y);
  expect(await tool(page)).toEqual({ kind: 'build', id: 'office_s' });
  await page.keyboard.press('Escape');

  // improvements: everything is charter 3+, so every buy button is disabled and says why
  await page.keyboard.press('p');
  await expect(page.locator('.sheet-title')).toHaveText('Improvements');
  for (const id of ['lobbyMural', 'atriumFountain', 'lightSculpture', 'skyTelescope']) {
    await expect(page.locator(`[data-testid="commission-${id}"]`)).toBeDisabled();
  }
  await expect(page.locator('[data-testid="refit-all"]')).toBeDisabled();
  for (const b of await page.locator('[data-testid^="upgrade-"]').all()) await expect(b).toBeDisabled();
  const cash = await page.evaluate(() => window.__stackwell!.app.sim.state.cash);
  await page.locator('[data-testid="commission-lobbyMural"]').click({ force: true });
  expect(await page.evaluate(() => window.__stackwell!.app.sim.state.commissions.length)).toBe(0);
  expect(await page.evaluate(() => window.__stackwell!.app.sim.state.cash)).toBe(cash);
  expect(errors).toEqual([]);
});
