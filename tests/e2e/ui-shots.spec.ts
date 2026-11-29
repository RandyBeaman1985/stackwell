// Screenshot tour of the late-game surfaces at two resolutions. Output: test-results/shots-ui/<size>/NN-name.jpg (JPEG, quality 60).
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { advance, newGameViaUi } from './helpers';
import { lateTowerSave } from './fixtures';

const SIZES = [{ w: 1280, h: 720, dir: '720p' }, { w: 2560, h: 1440, dir: '1440p' }];

for (const size of SIZES) {
  test(`late-game screenshot tour ${size.dir}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: size.w, height: size.h });
    const errors: string[] = [];
    page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GL Driver Message|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    let n = 0;
    const shot = async (name: string): Promise<void> => { await page.waitForTimeout(450); await page.screenshot({ path: `test-results/shots-ui/${size.dir}/${String(++n).padStart(2, '0')}-${name}.jpg`, type: 'jpeg', quality: 60 }); };
    const app = <T>(fn: string): Promise<T> => page.evaluate(`(function(){ const app = window.__stackwell.app; ${fn} })()`) as Promise<T>;
    const load = async (json: string, run = true): Promise<void> => {
      await page.evaluate((j) => window.__stackwell!.app.importSave(j), json);
      await page.evaluate((r) => window.__stackwell!.app.setView({ paused: !r }), run);
    };

    await page.goto('/');
    await page.waitForFunction(() => !!window.__stackwell);

    // ── tutorial: docked coach card with the on-canvas guide, collapsed pill, a chapter ──
    await newGameViaUi(page, { name: 'Marigold Tower', tutorial: true, difficulty: 'relaxed', seed: '9' });
    await shot('tutorial-lobby-step');
    await app('app.run({ type: "placeRoom", kind: "concourse", floor: 0, x: 44, w: 30 }, "ui");');
    await shot('tutorial-lift-step');
    await page.locator('.coach-collapse').click();
    await shot('tutorial-collapsed-pill');
    await page.locator('.coach-pill').click();

    // ── a charter-3 tower ──
    await load(lateTowerSave({ charter: 3, floors: 8, cars: 3 }));
    await advance(page, 300, 4);
    await app('app.setView({ paused: true });');
    await shot('hud-and-tower');
    await page.keyboard.press('p');
    await shot('improvements-top');
    await page.locator('.sheet-scroll').evaluate((e) => { e.scrollTop = 520; });
    await shot('improvements-refits');
    await page.locator('.sheet-scroll').evaluate((e) => { e.scrollTop = 99999; });
    await shot('improvements-lifts');
    await page.keyboard.press('Escape');

    // inspectors
    await app('const r = app.sim.state.rooms.find((x) => x.kind === "office_s" && x.tenant) || app.sim.state.rooms.find((x) => x.kind === "office_s"); app.setView({ selection: { kind: "room", id: r.id } });');
    await shot('inspect-room-refit');
    await app('app.setView({ selection: { kind: "shaft", id: app.sim.state.shafts[0].id } });');
    await page.locator('.insp-scroll').evaluate((e) => { e.scrollTop = 260; });
    await shot('inspect-lift-upgrades');
    await app('app.setView({ selection: null });');

    // overview with a bulk selection
    await page.keyboard.press('t');
    const boxes = page.locator('.rooms-tbl tbody input[type="checkbox"]');
    for (const i of [0, 1, 2, 3, 4]) await boxes.nth(i).check();
    await shot('overview-bulk-refit');
    await page.keyboard.press('Escape');

    // advisor chip, collapsed and expanded
    await app('app.run({ type: "placeRoom", kind: "office_s", floor: 9, x: 30 }, "ui"); app.run({ type: "placeRoom", kind: "office_s", floor: 10, x: 30 }, "ui"); app.setView({ paused: false });');
    await advance(page, 240 * 12, 4);
    await app('app.setView({ paused: true });');
    await page.waitForTimeout(2600);
    await shot('advisor-chip');
    if (await page.locator('.adv-more').isVisible()) { await page.locator('.adv-more').click(); await shot('advisor-expanded'); await page.locator('.adv-more').click(); }

    // everything at once: tutorial + four incidents + toasts
    await app('app.sim.apply({ type: "tutorialFlag", flag: "tut.active", value: true }); for (const k of ["fire","outage","breakdown","pipe"]) app.run({ type: "cheat", cheat: "incident", incident: k }, "ui"); for (let i = 0; i < 5; i++) app.emit({ type: "toast", text: "Toast " + i + ": a lift on floor " + (i + 3) + " has a long queue.", severity: i % 2 ? "warn" : "bad" }); app.setView({ paused: false });');
    await advance(page, 60, 1);
    await app('app.setView({ paused: true });');
    await shot('rail-incidents-tutorial-toasts');

    // ceremonies: charter lower third
    await app('app.emit({ type: "simEvents", events: [{ type: "charter", level: 4, name: "Skyline" }] });');
    await shot('ceremony-charter-lower-third');
    await page.keyboard.press('Enter');

    // ── Lantern Night ──
    await load(lateTowerSave({ charter: 5, festivalInDays: 3, floors: 6, cars: 6 }));
    await advance(page, 300, 4);
    await shot('lantern-chip');
    await page.keyboard.press('n');
    await shot('lantern-sheet');
    await page.keyboard.press('Escape');
    await app('app.setView({ paused: false }); app.run({ type: "cheat", cheat: "incident", incident: "lantern" }, "ui");');
    await advance(page, 240 * 2, 4);
    await page.keyboard.press('n');
    await shot('lantern-sheet-live');
    await page.keyboard.press('Escape');
    await advance(page, 240 * 3 + 20, 4);
    await expect(page.locator('.lantern-result')).toBeVisible();
    await shot('lantern-result-pass');
    await page.keyboard.press('Enter');

    await load(lateTowerSave({ charter: 5, festivalInDays: 3, floors: 10, cars: 1, days: 4 }));
    await app('app.run({ type: "cheat", cheat: "incident", incident: "lantern" }, "ui");');
    await advance(page, 240 * 5 + 20, 4);
    await expect(page.locator('.lantern-result')).toBeVisible();
    await shot('lantern-result-retry');
    await page.keyboard.press('Enter');

    // ── dialogs: settings, key bindings with a conflict, saves with thumbnails, title ──
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Settings' }).click();
    await shot('settings');
    await page.getByRole('button', { name: 'Customise keys' }).click();
    await page.locator('.kb-row[data-row="toggleLedger"] button.kb-keys').click();
    await page.keyboard.press('c');
    await shot('keybindings-conflict');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await app('app.save("1"); app.save("2"); return null;');
    await page.waitForTimeout(1200);
    await page.keyboard.press('Control+s');
    await shot('save-dialog-thumbs');
    await page.keyboard.press('Escape');
    await app('app.quitToTitle();');
    await page.waitForTimeout(1500);
    await shot('title-continue-thumb');
    expect(errors).toEqual([]);
  });
}
