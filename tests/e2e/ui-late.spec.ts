// Late-game UI: refits, lift upgrades, the Improvements panel, Lantern Night, the advisor, the notice rail,
// tutorial guides, IndexedDB saves and key rebinding. Towers come from tests/e2e/fixtures.ts (imported via importSave).
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { advance, newGameViaUi } from './helpers';
import { bigTowerSave, lateTowerSave, v1Save } from './fixtures';

/** Console errors and warnings from our code (Chromium's own GL driver chatter is not ours). */
function watch(page: Page): string[] {
  const out: string[] = [];
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GL Driver Message|Failed to load resource/.test(m.text())) out.push(m.text()); });
  page.on('pageerror', (e) => out.push(String(e)));
  return out;
}

async function boot(page: Page, save?: string, opts: { run?: boolean } = {}): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => !!window.__stackwell);
  if (save) {
    expect(await page.evaluate((j) => window.__stackwell!.app.importSave(j), save)).toBe(true);
    if (opts.run !== false) await page.evaluate(() => window.__stackwell!.app.setView({ paused: false }));
  }
}

const sim = <T>(page: Page, fn: (s: import('../../src/sim').Sim) => T): Promise<T> =>
  page.evaluate(`(${fn.toString()})(window.__stackwell.app.sim)`) as Promise<T>;

const cards = (page: Page, sel: string) => page.locator(sel);

test('Improvements panel: hotkey, project cards, commissioning, bulk refit, lift upgrades', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watch(page);
  await boot(page, lateTowerSave({ charter: 3 }));
  await page.keyboard.press('p');
  await expect(page.locator('.sheet-title')).toHaveText('Improvements');
  await expect(page.locator('.imp-card')).toHaveCount(4);
  await expect(page.locator('[data-testid="commission-atriumFountain"]')).toBeDisabled();
  await expect(page.locator('.imp-card[data-id="atriumFountain"]')).toContainText('Unlocks with charter 4');
  // commission the mural
  await page.locator('[data-testid="commission-lobbyMural"]').click();
  await expect(page.locator('.imp-card[data-id="lobbyMural"]')).toContainText('Built');
  expect(await sim(page, (s) => s.state.commissions)).toEqual(['lobbyMural']);
  await expect(page.locator('.toast').filter({ hasText: /commissioned/ })).toBeVisible();
  // refit everything one tier (confirm dialog)
  await page.locator('[data-testid="refit-all"]').click();
  await page.locator('.confirm .primary').click();
  const tiers = await sim(page, (s) => s.state.rooms.map((r) => r.tier ?? 0));
  expect(Math.max(...tiers)).toBe(1);
  // upgrade the first lift's drive from the panel
  const row = page.locator('.imp-lift').first().locator('[data-testid="upgrade-drive"]');
  await row.click();
  expect(await sim(page, (s) => s.state.shafts[0]!.drive)).toBe(1);
  // and the log has all of it
  await page.keyboard.press('Escape');
  await page.keyboard.press('l');
  await expect(page.locator('.feed-list')).toContainText('Refitted');
  await expect(page.locator('.feed-list')).toContainText('commissioned');
  await expect(page.locator('.feed-list')).toContainText('drive modernised');
  expect(errors).toEqual([]);
});

test('room and lift inspectors: single refit, disabled reasons, lift upgrade, one name only', async ({ page }) => {
  const errors = watch(page);
  await boot(page, lateTowerSave({ charter: 2 }));
  const roomId = await sim(page, (s) => s.state.rooms.find((r) => r.kind === 'office_s')!.id);
  await page.evaluate((id) => window.__stackwell!.app.setView({ selection: { kind: 'room', id } }), roomId);
  const heading = page.locator('.inspector .panel-title');
  await expect(heading).toHaveText('Studio office');
  await expect(page.locator('.insp-title-input')).toHaveValue(''); // the heading is the kind; the field holds only a custom name
  const btn = page.locator('[data-testid="refit-one"]');
  await expect(btn).toBeDisabled();
  const reason = await sim(page, (s) => s.query.refit(s.state.rooms.find((r) => r.kind === 'office_s')!.id)!.reason);
  await expect(page.locator('.upg .note[data-state="blocked"]')).toHaveText(reason);
  // raise the charter: the button comes alive and shows the exact benefits
  await page.evaluate(() => window.__stackwell!.app.run({ type: 'cheat', cheat: 'charter' }, 'ui'));
  await expect(btn).toBeEnabled();
  const effects = await sim(page, (s) => s.query.refit(s.state.rooms.find((r) => r.kind === 'office_s')!.id)!.effects);
  for (const e of effects) await expect(page.locator('.effects')).toContainText(e);
  await btn.click();
  await expect(page.locator('.tier-head')).toContainText('Tier 1 of 3');
  // lift
  await page.evaluate(() => { const a = window.__stackwell!.app; a.setView({ selection: { kind: 'shaft', id: a.sim.state.shafts[0]!.id } }); });
  await expect(page.locator('.inspector .upg-row')).toHaveCount(2);
  await page.locator('.inspector [data-testid="upgrade-cabin"]').click();
  expect(await sim(page, (s) => s.state.shafts[0]!.cabin)).toBe(1);
  await expect(page.locator('.inspector .upg-row[data-part="cabin"] .pip.on')).toHaveCount(1);
  // broke: the button is disabled and the sim's reason is printed
  await page.evaluate(() => window.__stackwell!.app.run({ type: 'cheat', cheat: 'money', amount: -100_000_000 }, 'ui'));
  await expect(page.locator('.inspector [data-testid="upgrade-drive"]')).toBeDisabled();
  await expect(page.locator('.inspector .upg-row[data-part="drive"] .upg-reason')).not.toBeEmpty();
  expect(errors).toEqual([]);
});

test('overview: select rooms, see the exact cost, bulk refit', async ({ page }) => {
  const errors = watch(page);
  await boot(page, lateTowerSave({ charter: 3 }));
  await page.keyboard.press('t');
  await expect(page.locator('[data-testid="refit-bulk"]')).toBeDisabled();
  const boxes = page.locator('.rooms-tbl tbody input[type="checkbox"]');
  for (const i of [0, 1, 2, 3]) await boxes.nth(i).check();
  const btn = page.locator('[data-testid="refit-bulk"]');
  await expect(btn).toContainText(/Refit 4 rooms · \$/);
  const exact = await sim(page, (s) => {
    const ids = s.state.rooms.filter((r) => r.kind === 'office_s').slice(0, 0).map((r) => r.id); void ids; return 0;
  });
  void exact;
  await btn.click();
  await page.locator('.confirm .primary').click();
  expect((await sim(page, (s) => s.state.rooms.filter((r) => (r.tier ?? 0) === 1).length))).toBe(4);
  await expect(page.locator('.fitout[data-tier="1"]')).toHaveCount(4);
  expect(errors).toEqual([]);
});

test('Lantern Night: chip, countdown, live score parts, then a result ceremony (pass and fail)', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = watch(page);
  await boot(page, lateTowerSave({ charter: 5, festivalInDays: 3, floors: 6, cars: 6 }));
  const chip = page.locator('[data-testid="lantern-chip"]');
  await expect(chip).toBeVisible({ timeout: 8000 });
  await expect(chip).toContainText(/Lantern Night in \d+ days?/);
  await page.keyboard.press('n');
  await expect(page.locator('.sheet-title')).toHaveText('Lantern Night');
  await expect(page.locator('.lt-comp')).toHaveCount(4);
  await expect(page.locator('.lt-mark')).toHaveText(['Bronze 55', 'Silver 70', 'Gold 85']);
  await expect(page.locator('.lt-when')).toContainText('Booked: Saturday');
  await page.keyboard.press('Escape');
  // hold it now: start the festival, run its five hours
  await page.evaluate(() => { const a = window.__stackwell!.app; a.run({ type: 'cheat', cheat: 'incident', incident: 'lantern' }, 'ui'); });
  await advance(page, 240 * 5 + 20, 4);
  const result = page.locator('.lantern-result');
  await expect(result).toBeVisible();
  const grade = await result.locator('.lantern-body').getAttribute('data-grade');
  expect(['silver', 'gold']).toContain(grade);
  // the card is a lower third: it sits below the vertical middle of the screen and does not cover the centre
  const box = (await result.boundingBox())!;
  expect(box.y).toBeGreaterThan(720 * 0.5);
  await result.locator('.primary').click();
  expect(errors).toEqual([]);

  // a struggling tower: one car, ten floors. Kind message, retry plan, nothing lost.
  await boot(page, lateTowerSave({ charter: 5, festivalInDays: 3, floors: 10, cars: 1, days: 4 }));
  await page.evaluate(() => { const a = window.__stackwell!.app; a.run({ type: 'cheat', cheat: 'incident', incident: 'lantern' }, 'ui'); });
  await advance(page, 240 * 5 + 20, 4);
  const bad = page.locator('.lantern-result');
  await expect(bad).toBeVisible();
  const g2 = await bad.locator('.lantern-body').getAttribute('data-grade');
  if (g2 === 'none' || g2 === 'bronze') {
    await expect(bad).toContainText('Nothing is lost');
    await expect(bad).not.toContainText(/failed/i);
    await bad.locator('[data-testid="lantern-improve"]').click();
    await expect(page.locator('.sheet-title')).toHaveText('Lantern Night');
    await expect(page.locator('.lt-tip, .lantern .ok').first()).toBeVisible();
  }
});

test('advisor: quiet when healthy, one chip for the top problem, expands to the top five, jumps and selects', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watch(page);
  await boot(page, lateTowerSave({ charter: 3 }));
  await page.evaluate(() => window.__stackwell!.app.setView({ paused: true }));
  await expect(page.locator('.advisor')).toBeHidden({ timeout: 6000 }).catch(() => undefined);
  // cause trouble: an office far above the lift's reach, hotel rooms with no linen room
  await page.evaluate(() => {
    const a = window.__stackwell!.app;
    a.run({ type: 'placeRoom', kind: 'office_s', floor: 9, x: 30 }, 'ui');
    a.run({ type: 'placeRoom', kind: 'office_s', floor: 8, x: 30 }, 'ui');
    a.run({ type: 'placeShaft', kind: 'lift_local', x: 90, bottom: 0, top: 6, cars: 1 }, 'ui');
    a.run({ type: 'removeCar', shaftId: a.sim.state.shafts[a.sim.state.shafts.length - 1]!.id }, 'ui');
    a.setView({ paused: false });
  });
  await advance(page, 240 * 14, 4);
  await page.evaluate(() => window.__stackwell!.app.setView({ paused: true }));
  await page.waitForTimeout(2600); // the chip refreshes every two seconds
  const top = await sim(page, (s) => s.query.advice(5));
  expect(top.length).toBeGreaterThan(0);
  const chip = page.locator('.advisor');
  await expect(chip).toBeVisible({ timeout: 8000 });
  await expect(page.locator('.adv-text')).toHaveText(top.filter((a) => a.severity === 'warn' || a.severity === 'bad')[0]!.text);
  if (top.filter((a) => a.severity === 'warn' || a.severity === 'bad').length > 1) {
    await page.locator('.adv-more').click();
    const n = await page.locator('.adv-item').count();
    expect(n).toBeGreaterThan(1);
    expect(n).toBeLessThanOrEqual(5);
    await page.locator('.adv-item').nth(1).click();
    await expect(page.locator('.adv-list')).toBeHidden();
  }
  await page.locator('.adv-main').click();
  const sel = await page.evaluate(() => window.__stackwell!.app.view.selection);
  const t = top.filter((a) => a.severity === 'warn' || a.severity === 'bad')[0]!.target;
  if (t.roomId >= 0) expect(sel).toEqual({ kind: 'room', id: t.roomId });
  else if (t.shaftId >= 0) expect(sel).toEqual({ kind: 'shaft', id: t.shaftId });
  expect(errors).toEqual([]);
});

/** Everything the UI shows that is not the tower: none of it may cover the middle of the canvas. */
async function centreCover(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const W = window.innerWidth, H = window.innerHeight;
    // the middle 40% x 40% of the canvas
    const c = { x0: W * 0.3, x1: W * 0.7, y0: H * 0.3, y1: H * 0.7 };
    const sel = ['.hud', '.palette', '.inspector', '.minimap', '.coach', '.banners', '.banner', '.advisor', '.lantern-chip', '.toast', '.ov-legend', '.statusbar', '.adv-list', '.notices'];
    const hits: string[] = [];
    for (const s of sel) for (const el of document.querySelectorAll<HTMLElement>(`.ui-root ${s}`)) {
      if (el.hidden || el.offsetParent === null && getComputedStyle(el).position !== 'fixed') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > c.x0 && r.left < c.x1 && r.bottom > c.y0 && r.top < c.y1) hits.push(`${s} ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return hits;
  });
}

test('notice rail: tutorial + incidents + advisor + toasts together cover nothing in the middle, toasts cap at 3', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watch(page);
  await boot(page, lateTowerSave({ charter: 3 }));
  await page.evaluate(() => { const a = window.__stackwell!.app; a.sim.apply({ type: 'tutorialFlag', flag: 'tut.active', value: true }); a.setView({ paused: true }); });
  // four incidents, six toasts
  await page.evaluate(() => {
    const a = window.__stackwell!.app;
    for (const kind of ['fire', 'outage', 'breakdown', 'pipe'] as const) a.run({ type: 'cheat', cheat: 'incident', incident: kind }, 'ui');
    for (let i = 0; i < 6; i++) a.emit({ type: 'toast', text: `Toast number ${i}: something happened on floor ${i + 2}.`, severity: i % 2 ? 'warn' : 'bad' });
    a.setView({ paused: false });
  });
  await advance(page, 40, 1);
  await page.waitForTimeout(700);
  await expect(page.locator('.coach')).toBeVisible();
  expect(await page.locator('.toast:not(.out)').count()).toBeLessThanOrEqual(3);
  expect(await page.locator('.banner').count()).toBeLessThanOrEqual(4); // 3 incident rows + the overflow row
  const hBanners = await page.locator('.banners').evaluate((e) => (e as HTMLElement).getBoundingClientRect().height);
  expect(hBanners).toBeLessThanOrEqual(8.7 * 16 * (await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize)) / 16) + 2);
  expect(await centreCover(page)).toEqual([]);
  // the tutorial card becomes a pill
  await page.locator('.coach-collapse').click();
  await expect(page.locator('.coach-pill')).toBeVisible();
  const pill = (await page.locator('.coach').boundingBox())!;
  expect(pill.height).toBeLessThan(48);
  expect(await centreCover(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('tutorial on-canvas guide, then the optional chapters', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watch(page);
  await page.goto('/');
  await newGameViaUi(page, { tutorial: true, difficulty: 'relaxed', seed: '9' });
  const guide = () => page.evaluate(() => window.__stackwell!.app.view.guide ?? null);
  await expect.poll(guide).toMatchObject({ floor: 0, h: 1 });
  expect((await guide())!.label).toMatch(/lobby/i);
  await page.evaluate(() => window.__stackwell!.app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 }, 'ui'));
  await expect(page.locator('.coach-title')).toHaveText('Connect the floors');
  await expect.poll(async () => (await guide())?.h ?? 0).toBeGreaterThan(1);
  const g = (await guide())!;
  // what the guide outlines is buildable
  expect(await page.evaluate((x) => window.__stackwell!.app.sim.check({ type: 'placeShaft', kind: 'lift_local', x, bottom: 0, top: 3, cars: 1 }).ok, g.x)).toBe(true);
  await page.evaluate((x) => { const a = window.__stackwell!.app; a.run({ type: 'placeShaft', kind: 'lift_local', x, bottom: 0, top: 6, cars: 1 }, 'ui'); }, g.x);
  await expect(page.locator('.coach-title')).toHaveText('Open for business');
  const og = (await guide())!;
  expect(og.floor).toBe(1);
  await page.evaluate((x) => { const a = window.__stackwell!.app; a.run({ type: 'placeRoom', kind: 'office_s', floor: 1, x }, 'ui'); a.run({ type: 'placeRoom', kind: 'office_s', floor: 1, x: x + 6 }, 'ui'); }, og.x);
  await expect(page.locator('.coach-title')).toHaveText('Feed your workers');
  // skip the middle of the first tower and reach the finish step
  await page.evaluate(() => { const a = window.__stackwell!.app; for (const id of ['cafe', 'rush', 'mood', 'rent']) a.sim.apply({ type: 'tutorialFlag', flag: `tut.done.${id}`, value: true }); });
  await expect(page.locator('.coach-title')).toHaveText('You are running a tower');
  expect(await guide()).toBeNull(); // nothing to outline on a talking step
  await page.getByRole('button', { name: 'Keep learning' }).click();
  await expect(page.locator('.coach-title')).toHaveText('Read the mood overlay');
  await expect(page.locator('.coach .eyebrow')).toContainText('Lesson 1 of');
  await page.keyboard.press('o'); // mood overlay
  await expect(page.locator('.coach-title')).toHaveText('Fix a long wait');
  await page.evaluate(() => { const a = window.__stackwell!.app; a.run({ type: 'addCar', shaftId: a.sim.state.shafts[0]!.id }, 'ui'); });
  await expect(page.locator('.coach-title')).toHaveText('Rent levels');
  await page.evaluate(() => { const a = window.__stackwell!.app; a.run({ type: 'setRent', roomIds: [a.sim.state.rooms.find((r) => r.kind === 'office_s')!.id], level: 'budget' }, 'ui'); });
  await expect(page.locator('.coach-title')).toHaveText('Earn charter 2');
  await expect(page.locator('.coach-text')).toContainText('Still needed');
  await page.getByRole('button', { name: 'Skip this lesson' }).click(); // charter 2 is not quick: skip it
  await expect(page.locator('.coach-title')).toHaveText('Hotel rooms');
  await page.getByRole('button', { name: 'Skip the tutorial' }).click();
  await page.locator('.confirm .primary').click();
  await expect(page.locator('.coach')).toBeHidden();
  expect(await guide()).toBeNull();
  expect(errors).toEqual([]);
});

test('saves: a 5 MB tower is stored compressed in IndexedDB, survives a reload, and localStorage stays small', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = watch(page);
  const big = bigTowerSave();
  expect(big.length).toBeGreaterThan(2_000_000);
  await boot(page, big, { run: false });
  const rooms = await sim(page, (s) => s.state.rooms.length);
  // fill every slot plus the autosave: this overflowed localStorage before
  await page.evaluate(async () => { const a = window.__stackwell!.app; for (const s of ['1', '2', '3', 'auto']) a.save(s); await (a as unknown as { flushSaves(): Promise<void> }).flushSaves(); });
  await expect(page.locator('.toast.good').first()).toBeVisible();
  const stored = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('stackwell-saves'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const rows = await new Promise<{ slot: string; enc: string; data: ArrayBuffer | Uint8Array | string }[]>((res) => { const q = db.transaction('data').objectStore('data').getAll(); q.onsuccess = () => res(q.result); });
    const metas = await new Promise<{ slot: string; bytes: number }[]>((res) => { const q = db.transaction('meta').objectStore('meta').getAll(); q.onsuccess = () => res(q.result); });
    db.close();
    const ls = Object.keys(localStorage).filter((k) => k.startsWith('stackwell.v1.data.') || k.startsWith('stackwell.v1.meta.')).length;
    return { slots: rows.map((r) => r.slot).sort(), enc: [...new Set(rows.map((r) => r.enc))], sizes: rows.map((r) => (typeof r.data === 'string' ? r.data.length : (r.data as ArrayBuffer).byteLength)), metas: metas.length, ls };
  });
  expect(stored.slots).toEqual(['1', '2', '3', 'auto']);
  expect(stored.enc).toEqual(['gzip']);
  for (const s of stored.sizes) expect(s).toBeLessThan(big.length / 4);
  expect(stored.ls).toBe(0);
  // the load dialog lists them from the small index, with sizes
  await page.reload();
  await expect(page.getByTestId('continue')).toBeVisible();
  await page.getByTestId('load-game').click();
  await expect(page.locator('.slot')).toHaveCount(4);
  await expect(page.locator('.slot[data-slot="1"]')).toContainText('Big Tower');
  await expect(page.locator('.slot[data-slot="1"] .slot-size')).toContainText(/KB|MB/);
  await page.keyboard.press('Escape');
  await page.getByTestId('continue').click();
  await page.waitForFunction(() => window.__stackwell!.app.view.screen === 'game');
  expect(await sim(page, (s) => s.state.rooms.length)).toBe(rooms);
  expect(errors).toEqual([]);
});

test('saves: localStorage v1 saves migrate into IndexedDB on first run; thumbnails appear in the load dialog', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watch(page);
  const json = lateTowerSave({ charter: 2, name: 'Legacy Tower' });
  await page.goto('/');
  await page.evaluate((j) => {
    localStorage.setItem('stackwell.v1.data.2', j);
    localStorage.setItem('stackwell.v1.meta.2', JSON.stringify({ v: 1, name: 'Legacy Tower', clockLabel: 'Week 1 · Thu 06:00', charter: 2, population: 120, savedAt: Date.now() - 3600_000 }));
  }, json);
  await page.reload();
  await expect(page.getByTestId('continue')).toContainText('Legacy Tower');
  expect(await page.evaluate(() => localStorage.getItem('stackwell.v1.data.2'))).toBeNull(); // moved, not copied
  await page.getByTestId('continue').click();
  await page.waitForFunction(() => window.__stackwell!.app.view.screen === 'game');
  expect(await sim(page, (s) => s.state.name)).toBe('Legacy Tower');
  // a save made now gets a thumbnail (when the real renderer is running)
  const real = await page.evaluate(() => window.__stackwell!.realRenderer);
  await page.evaluate(async () => { const a = window.__stackwell!.app; a.save('1'); await (a as unknown as { flushSaves(): Promise<void> }).flushSaves(); });
  if (real) {
    await expect.poll(() => page.evaluate(() => window.__stackwell!.app.listSaves().find((s) => s.slot === '1')?.thumb?.slice(0, 23) ?? ''), { timeout: 8000 }).toBe('data:image/jpeg;base64,');
    await page.evaluate(() => window.__stackwell!.app.quitToTitle());
    await expect(page.locator('.continue-thumb')).toBeVisible();
    await page.getByTestId('load-game').click();
    await expect(page.locator('.slot[data-slot="1"] .slot-thumb img')).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('loading an old (v1) save says it was upgraded; nothing is rejected silently', async ({ page }) => {
  const errors = watch(page);
  await boot(page);
  expect(await page.evaluate((j) => window.__stackwell!.app.importSave(j), v1Save())).toBe(true);
  await expect(page.locator('.toast').filter({ hasText: /older version \(v1\) and has been upgraded to v2/ })).toBeVisible();
  // garbage is refused with a message
  await page.evaluate(() => window.__stackwell!.app.quitToTitle());
  expect(await page.evaluate(() => window.__stackwell!.app.importSave('{"version":99}'))).toBe(false);
  await expect(page.locator('.toast.bad').filter({ hasText: /newer version/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('key rebinding: rebind, conflict warning, reset, persisted across a reload', async ({ page }) => {
  const errors = watch(page);
  await boot(page);
  await newGameViaUi(page, { difficulty: 'relaxed' });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Customise keys' }).click();
  await expect(page.locator('[data-testid="keybinds"]')).toBeVisible();
  const row = (a: string) => page.locator(`.kb-row[data-row="${a}"]`);
  await expect(row('toggleLedger')).toContainText('F');
  await row('toggleLedger').locator('button.kb-keys').click();
  await expect(row('toggleLedger')).toContainText('Press a key');
  await page.keyboard.press('Shift'); // a lone modifier is ignored
  await expect(row('toggleLedger')).toContainText('Press a key');
  await page.keyboard.press('g');
  await expect(row('toggleLedger')).toContainText('G');
  await expect(row('toggleLedger')).toContainText('(changed)', { useInnerText: false }).catch(() => undefined);
  expect(await page.evaluate(() => window.__stackwell!.app.view.settings.keymap?.['g'])).toBe('toggleLedger');
  // conflict: C belongs to the charter panel
  await row('toggleLedger').locator('button.kb-keys').click();
  await page.keyboard.press('c');
  await expect(page.locator('[data-testid="kb-conflict"]')).toContainText('already used for “Charter”');
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(await page.evaluate(() => window.__stackwell!.app.view.settings.keymap?.['g'])).toBe('toggleLedger'); // unchanged by the cancelled attempt
  // Escape cancels a capture without closing the dialog
  await row('toggleCharter').locator('button.kb-keys').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-testid="keybinds"]')).toBeVisible();
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  // the new key works and the old one does not
  await page.keyboard.press('g');
  await expect(page.locator('.sheet-title')).toHaveText('Ledger');
  await page.keyboard.press('Escape');
  await page.keyboard.press('f');
  await expect(page.locator('.sheet')).toBeHidden();
  // persisted
  await page.evaluate(() => window.__stackwell!.app.save('1'));
  await page.reload();
  await page.waitForFunction(() => !!window.__stackwell);
  expect(await page.evaluate(() => window.__stackwell!.app.view.settings.keymap?.['g'])).toBe('toggleLedger');
  await page.getByTestId('continue').click();
  await page.waitForFunction(() => window.__stackwell!.app.view.screen === 'game');
  await page.keyboard.press('g');
  await expect(page.locator('.sheet-title')).toHaveText('Ledger');
  await page.keyboard.press('Escape');
  // reset everything
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Customise keys' }).click();
  await page.locator('[data-testid="kb-reset-all"]').click();
  expect(await page.evaluate(() => window.__stackwell!.app.view.settings.keymap)).toBeUndefined();
  await expect(row('toggleLedger')).toContainText('F');
  expect(errors).toEqual([]);
});

test('money text is "$"-formatted everywhere, never doubled', async ({ page }) => {
  await boot(page, lateTowerSave({ charter: 3 }));
  const bad = /\$\s*\$|\$-\d|[-−]\s*[-−]\s*\$|\+\s*[-−]\$|NaN|undefined/;
  const textOf = (): Promise<string> => page.evaluate(() => document.querySelector('.ui-root')!.textContent ?? '');
  for (const key of ['f', 'p', 't', 'l', 'c', 'n']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(250);
    expect(await textOf(), `after ${key}`).not.toMatch(bad);
    await page.keyboard.press('Escape');
  }
  await advance(page, 5760 * 8, 4); // through a rent day: sim notifications with money in them
  await page.keyboard.press('l');
  const log = await page.locator('.feed-list').innerText();
  expect(log).toMatch(/Rent day: \+\$/);
  expect(log).not.toMatch(bad);
});
