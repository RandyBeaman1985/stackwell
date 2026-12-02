// QA bug hunt (2026-11-29): reproductions of confirmed defects, played through the real UI where possible.
// Every test here describes the CORRECT behaviour and is marked test.fail() because the game gets it wrong today,
// so the suite stays green. When a fix lands, its test starts passing, Playwright reports "expected to fail but
// passed", and the test.fail() line (with its QA number) should be deleted.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { newGameViaUi } from './helpers';

/** Set QA_SHOW_FAILURES=1 to run these as ordinary tests and read the real failure of each one. */
const KNOWN = !process.env['QA_SHOW_FAILURES'];

type Cmd = Record<string, unknown>;
const run = (page: Page, cmds: Cmd[]): Promise<(string | number)[]> =>
  page.evaluate((cmds) => cmds.map((c) => { const r = window.__stackwell!.app.run(c as never, 'ui'); return r.ok ? r.id : r.text; }), cmds);

/** Lobby split by a local lift, two studio offices on floor 1, a café on the ground floor. */
const SMALL: Cmd[] = [
  { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 40 },
  { type: 'placeShaft', kind: 'lift_local', x: 58, bottom: 0, top: 4, cars: 1 },
  { type: 'placeRoom', kind: 'office_s', floor: 1, x: 46 },
  { type: 'placeRoom', kind: 'office_s', floor: 1, x: 52 },
  { type: 'placeRoom', kind: 'cafe', floor: 1, x: 60 },
];

test.describe('QA defects (expected to fail until fixed)', () => {
  test('QA-01 HUD: every HUD button stays on screen in a 1024x768 window', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto('/');
    await newGameViaUi(page, { name: 'Marigold Tower', difficulty: 'standard', seed: '31' });
    for (const label of ['Ledger', 'Tower overview', 'Improvements', 'Notification log', 'Save game', 'Menu']) {
      const box = await page.locator(`.hud button[aria-label^="${label}"]`).boundingBox();
      expect(box, label).not.toBeNull();
      expect(box!.x + box!.width, `${label}: right edge must be inside the 1024 px window`).toBeLessThanOrEqual(1024);
    }
  });

  test('QA-01b HUD: Interface size 150% at 1280x720 keeps the HUD readable and reachable', async ({ page }) => {
    await page.goto('/');
    await newGameViaUi(page, { name: 'Marigold Tower', difficulty: 'standard', seed: '31' });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.locator('#set-scale').fill('1.5');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    const boxes = await page.evaluate(() => [...document.querySelectorAll('.hud-name, .hud-charter, .hud-stats .stat, .hud .hud-right .btn-group .icon-btn')]
      .map((e) => { const r = e.getBoundingClientRect(); return { label: e.getAttribute('aria-label') ?? e.className, l: r.left, r: r.right }; }));
    for (const b of boxes) expect(b.r, `${b.label} is off screen`).toBeLessThanOrEqual(1280);
    const stats = boxes.filter((b) => b.label.startsWith('stat'));
    for (let i = 1; i < stats.length; i++) expect(stats[i]!.l, `HUD stat ${i} overlaps the one before it`).toBeGreaterThanOrEqual(stats[i - 1]!.r - 1);
  });

  test('QA-02 HUD rename: Enter commits the name and gives the keyboard back to the game', async ({ page }) => {
    await page.goto('/');
    await newGameViaUi(page, { name: 'Old Name', difficulty: 'relaxed', seed: '3' });
    await page.locator('.hud-name').click();
    await page.locator('.hud-name-input').fill('New Name');
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => window.__stackwell!.app.sim.state.name)).toBe('New Name');
    await expect(page.locator('.hud-name-input')).toHaveCount(0);
    await page.keyboard.press('f');
    await expect(page.locator('.sheet-title')).toHaveText('Ledger');
  });

  test('QA-03 Demolish: nothing floats; the space below is bare floor or the demolish is refused', async ({ page }) => {
    await page.goto('/');
    await newGameViaUi(page, { name: 'Float', difficulty: 'relaxed', seed: '77' });
    await run(page, SMALL);
    const lobby = await page.evaluate(() => window.__stackwell!.app.sim.state.rooms.find((r) => r.kind === 'concourse' && r.x === 40)!.id);
    await page.evaluate((id) => window.__stackwell!.app.setView({ selection: { kind: 'room', id }, paused: true }), lobby);
    await page.locator('.inspector button', { hasText: 'Demolish' }).click();
    // the confirm says the floor stays to hold up the offices on it
    const dialog = page.locator('.dialog.confirm');
    await expect(dialog).toContainText('The floor stays to hold up what is above');
    await dialog.locator('button', { hasText: 'Demolish' }).click();
    await expect(dialog).toHaveCount(0);
    const after = await page.evaluate((id) => {
      const app = window.__stackwell!.app;
      const s = app.sim.state;
      const has = (f: number, x: number): boolean => s.slab[f + 6]?.[x] === 1;
      const floating: string[] = [];
      const check = (what: string, lo: number, hi: number, x0: number, w: number): void => {
        for (let f = lo; f <= hi; f++) for (let x = x0; x < x0 + w; x++) {
          if (f >= 1 && !has(f - 1, x)) floating.push(`${what} over air at ${f}/${x}`);
          if (f <= -1 && !has(f + 1, x)) floating.push(`${what} under air at ${f}/${x}`);
        }
      };
      for (const r of s.rooms) check(r.kind, r.floor, r.floor + r.h - 1, r.x, r.w);
      for (const sh of s.shafts) check(sh.kind, sh.bottom, sh.top, sh.x, sh.w);
      const offices = s.rooms.filter((r) => r.kind === 'office_s' && r.floor === 1 && r.x < 58);
      return {
        lobbyStanding: s.rooms.some((r) => r.id === id),
        offices: offices.length,
        bareUnderOffices: offices.every((o) => { for (let x = o.x; x < o.x + o.w; x++) if (!app.sim.query.bareFloor(0, x)) return false; return true; }),
        floating,
      };
    }, lobby);
    expect(after.floating).toEqual([]);
    // either the demolish was refused, or the offices now stand on bare floor where the lobby was
    expect(after.lobbyStanding || (after.offices === 2 && after.bareUnderOffices)).toBe(true);
  });

  test('QA-04 Café inspector shows and sets the price level that the rent brush paints', async ({ page }) => {
    await page.goto('/');
    await newGameViaUi(page, { name: 'Prices', difficulty: 'relaxed', seed: '12' });
    await run(page, SMALL);
    const cafe = await page.evaluate(() => window.__stackwell!.app.sim.state.rooms.find((r) => r.kind === 'cafe')!.id);
    await run(page, [{ type: 'setRent', roomIds: [cafe], level: 'luxe' }]); // what one click of the Rent brush does
    await page.evaluate((id) => window.__stackwell!.app.setView({ selection: { kind: 'room', id }, paused: true }), cafe);
    await expect(page.locator('.inspector')).toContainText('Luxe prices'); // the note talks about it...
    await expect(page.locator('.inspector [role="radio"][aria-checked="true"]', { hasText: 'Luxe' })).toBeVisible(); // ...but there is no control
  });

  test('QA-05 Import from a file during a game asks before replacing the tower', async ({ page }, info) => {
    await page.goto('/');
    await newGameViaUi(page, { name: 'From File', difficulty: 'relaxed', seed: '5' });
    const json = await page.evaluate(() => window.__stackwell!.app.exportSave());
    await page.evaluate(() => window.__stackwell!.app.quitToTitle());
    await newGameViaUi(page, { name: 'Unsaved Work', difficulty: 'relaxed', seed: '6' });
    await run(page, SMALL);
    await page.keyboard.press('Escape');
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.dialog.menu button', { hasText: 'Import from a file' }).click();
    const file = info.outputPath('other.stackwell.json');
    await import('node:fs').then((fs) => fs.writeFileSync(file, json));
    await (await chooser).setFiles(file);
    await expect(page.locator('.dialog.confirm')).toBeVisible();
    expect(await page.evaluate(() => window.__stackwell!.app.sim.state.name)).toBe('Unsaved Work');
  });

  test('QA-06 Save dialog: keyboard focus lands inside the dialog', async ({ page }) => {
    await page.goto('/');
    await newGameViaUi(page, { name: 'Focus', difficulty: 'relaxed', seed: '3' });
    await page.keyboard.press('Control+s');
    await expect(page.locator('.dialog.saves')).toBeVisible();
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.dialog'))).toBe(true);
  });

  test('QA-07 Tutorial: the last optional lesson is not numbered "Lesson 7 of 6"', async ({ page }) => {
    await page.goto('/');
    await newGameViaUi(page, { name: 'Lessons', difficulty: 'relaxed', seed: '5', tutorial: true });
    for (let i = 0; i < 20; i++) {
      const step = await page.locator('.coach').getAttribute('data-step');
      if (step === 'chdone') break;
      const more = page.locator('.coach button', { hasText: 'Keep learning' });
      if (await more.isVisible()) await more.click();
      else await page.locator('.coach button', { hasText: /Skip this (step|lesson)/ }).click();
    }
    await expect(page.locator('.coach')).toHaveAttribute('data-step', 'chdone');
    const eyebrow = (await page.locator('.coach .eyebrow').textContent()) ?? '';
    const m = /(\d+) of (\d+)/i.exec(eyebrow);
    expect(m, eyebrow).not.toBeNull();
    expect(Number(m![1])).toBeLessThanOrEqual(Number(m![2]));
  });
});
