import { expect, test } from '@playwright/test';
import { advance, buildTower, newGameViaUi } from './helpers';

test('full session: new game, build, time, panels, save, reload, continue, settings persist', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await expect(page.getByTestId('new-game')).toBeVisible();
  await expect(page.getByTestId('continue')).toBeHidden(); // nothing saved yet
  await newGameViaUi(page, { name: 'E2E Tower', difficulty: 'relaxed', seed: '42' });

  // UI present
  for (const sel of ['.hud', '.palette', '.statusbar', '.minimap']) await expect(page.locator(sel)).toBeVisible();
  await expect(page.locator('.hud-name-text')).toHaveText('E2E Tower');
  await expect(page.locator('.stat-cash .stat-val')).toHaveText('$1.2M');

  // palette: select a build tool by click, then by hotkey path (category + number key)
  await page.locator('.card[data-build="concourse"]').click();
  expect(await page.evaluate(() => window.__stackwell!.app.view.tool)).toEqual({ kind: 'build', id: 'concourse' });
  await expect(page.locator('.sb-tool')).toHaveText('Building Concourse');
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => window.__stackwell!.app.view.tool.kind)).toBe('inspect');
  await page.keyboard.press('Shift+Digit2'); // Work category
  await expect(page.locator('.tab[data-cat="work"]')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('b');
  await page.keyboard.press('1'); // inside the palette, digits pick rooms
  expect(await page.evaluate(() => (window.__stackwell!.app.view.tool as { id?: string }).id)).toBe('office_s');
  await page.keyboard.press('x');
  expect(await page.evaluate(() => window.__stackwell!.app.view.tool.kind)).toBe('demolish');
  await page.keyboard.press('i');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // build through the app and watch cash change
  const before = await page.evaluate(() => window.__stackwell!.app.sim.state.cash);
  expect(await buildTower(page)).toBeGreaterThan(15);
  await expect(page.locator('.stat-cash .stat-val')).not.toHaveText('$1.2M');
  expect(await page.evaluate(() => window.__stackwell!.app.sim.state.cash)).toBeLessThan(before);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.tool-btn[aria-label="Redo"]')).toBeEnabled();

  // pause / speed
  await page.keyboard.press('Space');
  expect(await page.evaluate(() => window.__stackwell!.app.view.paused)).toBe(true);
  await expect(page.locator('.paused-tag')).toBeVisible();
  const t0 = await page.evaluate(() => window.__stackwell!.app.sim.state.tick);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.__stackwell!.app.sim.state.tick)).toBe(t0);
  await page.keyboard.press('3');
  expect(await page.evaluate(() => ({ s: window.__stackwell!.app.view.speed, p: window.__stackwell!.app.view.paused }))).toEqual({ s: 4, p: false });
  await expect.poll(() => page.evaluate(() => window.__stackwell!.app.sim.state.tick)).toBeGreaterThan(t0 + 20);
  await page.keyboard.press('1');
  await advance(page, 5760 * 2);

  // every panel opens and closes
  for (const [key, title] of [['f', 'Ledger'], ['c', 'City charters'], ['t', 'Tower overview'], ['l', 'Notification log']] as const) {
    await page.keyboard.press(key);
    await expect(page.locator('.sheet-title')).toHaveText(title);
    await page.keyboard.press('Escape');
    await expect(page.locator('.sheet')).toBeHidden();
  }
  await page.keyboard.press('o');
  await expect(page.locator('.ov-legend')).toBeVisible();
  await page.keyboard.press('o'); await page.keyboard.press('o'); await page.keyboard.press('o'); await page.keyboard.press('o'); await page.keyboard.press('o'); await page.keyboard.press('o');
  await expect(page.locator('.ov-legend')).toBeHidden();
  await page.keyboard.press('Shift+Slash');
  await expect(page.locator('.dialog.help')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const a = window.__stackwell!.app; a.setView({ selection: { kind: 'shaft', id: a.sim.state.shafts[0]!.id } }); });
  await expect(page.locator('.inspector')).toBeVisible();
  // lift mode editor changes the sim
  await page.locator('select[data-period="morning"]').selectOption('lunch');
  expect(await page.evaluate(() => window.__stackwell!.app.sim.state.shafts[0]!.modes.morning)).toBe('lunch');
  await page.evaluate(() => window.__stackwell!.app.setView({ selection: null }));

  // settings persist across reload
  await page.keyboard.press('Escape'); // opens the pause menu
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.locator('label[for="set-cb"]').click();
  await page.locator('label[for="set-rm"]').click();
  await page.locator('#set-vm').fill('0.3');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  // save to slot 2, then reload and continue
  await page.keyboard.press('Control+s');
  await page.locator('.slot', { hasText: 'Slot 2' }).getByRole('button', { name: 'Save here' }).click();
  await page.keyboard.press('Escape');
  const name = await page.evaluate(() => window.__stackwell!.app.sim.state.name);
  const rooms = await page.evaluate(() => window.__stackwell!.app.sim.state.rooms.length);
  await page.reload();
  await expect(page.getByTestId('continue')).toBeVisible();
  await page.getByTestId('continue').click();
  await page.waitForFunction(() => window.__stackwell!.app.view.screen === 'game');
  expect(await page.evaluate(() => window.__stackwell!.app.sim.state.name)).toBe(name);
  expect(await page.evaluate(() => window.__stackwell!.app.sim.state.rooms.length)).toBe(rooms);
  expect(await page.evaluate(() => window.__stackwell!.app.view.paused)).toBe(true);
  const st = await page.evaluate(() => window.__stackwell!.app.view.settings);
  expect(st.colorBlindMood).toBe(true);
  expect(st.reducedMotion).toBe(true);
  expect(st.volumes.master).toBeCloseTo(0.3);
  await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true');

  expect(errors).toEqual([]);
});

test('corrupt autosave is reported, not fatal; import rejects garbage; export round-trips', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.setItem('stackwell.v1.data.auto', '{"oops":');
    localStorage.setItem('stackwell.v1.meta.auto', JSON.stringify({ name: 'Broken', clockLabel: 'Week 1', charter: 1, population: 0, savedAt: Date.now() }));
  });
  await page.reload();
  await page.getByTestId('continue').click();
  await expect(page.locator('.toast.bad')).toContainText(/could not be loaded/);
  expect(await page.evaluate(() => window.__stackwell!.app.view.screen)).toBe('title');

  await newGameViaUi(page, { name: 'Roundtrip' });
  await buildTower(page);
  const json = await page.evaluate(() => window.__stackwell!.app.exportSave());
  const rooms = await page.evaluate(() => window.__stackwell!.app.sim.state.rooms.length);
  await page.evaluate(() => window.__stackwell!.app.quitToTitle());
  await page.getByTestId('import-file').click().catch(() => undefined);
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('import-file').click();
  (await chooser).setFiles({ name: 'garbage.json', mimeType: 'application/json', buffer: Buffer.from('nope') });
  await expect(page.locator('.toast.bad')).toContainText(/Import failed/);
  const chooser2 = page.waitForEvent('filechooser');
  await page.getByTestId('import-file').click();
  (await chooser2).setFiles({ name: 'tower.json', mimeType: 'application/json', buffer: Buffer.from(json) });
  await page.waitForFunction(() => window.__stackwell!.app.view.screen === 'game');
  expect(await page.evaluate(() => window.__stackwell!.app.sim.state.rooms.length)).toBe(rooms);
  expect(errors).toEqual([]);
});

test('tutorial advances from real builds and can be skipped', async ({ page }) => {
  await page.goto('/');
  await newGameViaUi(page, { tutorial: true });
  await expect(page.locator('.coach-title')).toHaveText('Lay the lobby');
  // the step puts Concourse in hand, and the palette shows it as the real tool (no separate fake highlight)
  await expect(page.locator('.card[data-build="concourse"]')).toHaveClass(/\bon\b/);
  expect(await page.evaluate(() => window.__stackwell!.app.view.tool)).toEqual({ kind: 'build', id: 'concourse' });
  await page.evaluate(() => window.__stackwell!.app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 }, 'ui'));
  await expect(page.locator('.coach-title')).toHaveText('Connect the floors');
  await page.getByRole('button', { name: 'Skip the tutorial' }).click();
  await page.locator('.confirm .primary').click();
  await expect(page.locator('.coach')).toBeHidden();
});

test('backgrounded tab does not spiral: huge frame gap runs a bounded number of ticks', async ({ page }) => {
  await page.goto('/');
  await newGameViaUi(page);
  const delta = await page.evaluate(() => { const a = window.__stackwell!.app; a.setView({ speed: 4 }); const t = a.sim.state.tick; a.frame(900_000); return a.sim.state.tick - t; });
  expect(delta).toBeLessThanOrEqual(32);
});
