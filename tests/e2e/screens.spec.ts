// Screenshot tour of every screen and panel, at two resolutions. Output: test-results/shots/<size>/NN-name.jpg
import { expect, test } from '@playwright/test';
import { advance, buildTower, newGameViaUi } from './helpers';

const SIZES = [{ w: 1280, h: 720, dir: '720p' }, { w: 2560, h: 1440, dir: '1440p' }];

for (const size of SIZES) {
  test(`screenshot tour ${size.dir}`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: size.w, height: size.h });
    const errors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    const shot = async (n: string): Promise<void> => { await page.waitForTimeout(350); await page.screenshot({ path: `test-results/shots/${size.dir}/${n}.jpg`, type: 'jpeg', quality: 60 }); };

    await page.goto('/');
    await expect(page.locator('.title')).toBeVisible();
    await shot('01-title');
    await page.getByTestId('new-game').click();
    await shot('02-new-game');
    await page.keyboard.press('Escape');
    await page.getByTestId('settings').click();
    await shot('03-settings');
    await page.keyboard.press('Escape');
    await page.getByTestId('about').click();
    await shot('04-about');
    await page.keyboard.press('Escape');
    await page.getByTestId('load-game').click();
    await shot('05-load');
    await page.keyboard.press('Escape');

    await newGameViaUi(page, { name: 'Marigold Tower', tutorial: true });
    await shot('06-game-start-tutorial');
    expect(await buildTower(page)).toBeGreaterThan(15);
    await page.evaluate(() => window.__stackwell!.app.setView({ tool: { kind: 'build', id: 'cafe' } }));
    await page.evaluate(() => window.__stackwell!.app.setView({ ghost: { x: 70, floor: 3, w: 6, h: 1, ok: true, reason: null, text: 'ok', cost: 25000, runningCost: 50000 }, hover: { floor: 3, x: 70 } }));
    await shot('07-build-tool-ghost');
    await page.evaluate(() => window.__stackwell!.app.setView({ ghost: { x: 70, floor: 9, w: 6, h: 1, ok: false, reason: 'overhang', text: 'Would overhang: floor 9 has no floor under tile 70. Above ground, a floor cannot stick out past the floor below.', cost: 0, runningCost: 0 } }));
    await shot('08-ghost-invalid');
    await page.evaluate(() => window.__stackwell!.app.setView({ tool: { kind: 'inspect' }, ghost: null }));
    await advance(page, 5760 * 1.4);
    await shot('09-after-a-day');
    // room inspector
    await page.evaluate(() => { const a = window.__stackwell!.app; const r = a.sim.state.rooms.find((x) => x.kind === 'office_s' && x.tenant) ?? a.sim.state.rooms.find((x) => x.kind === 'office_s')!; a.setView({ selection: { kind: 'room', id: r.id } }); });
    await shot('10-inspect-room');
    // lift inspector
    await page.evaluate(() => { const a = window.__stackwell!.app; a.setView({ selection: { kind: 'shaft', id: a.sim.state.shafts[0]!.id } }); });
    await shot('11-inspect-lift');
    // person inspector
    await page.evaluate(() => { const a = window.__stackwell!.app; const p = a.sim.state.people.find((x) => x.loc !== 'offsite') ?? a.sim.state.people[0]; if (p) a.setView({ selection: { kind: 'person', id: p.id } }); });
    await shot('12-inspect-person');
    await page.evaluate(() => window.__stackwell!.app.setView({ overlay: 'mood' }));
    await shot('13-overlay-legend');
    await page.evaluate(() => window.__stackwell!.app.setView({ overlay: null, selection: null }));
    for (const [i, key] of [['14-ledger', 'f'], ['15-charter', 'c'], ['16-overview-rooms', 't'], ['17-feed', 'l']] as const) {
      await page.keyboard.press(key);
      await shot(i);
      await page.keyboard.press('Escape');
    }
    await page.keyboard.press('t');
    await page.getByRole('radio', { name: 'Lifts' }).click();
    await shot('18-overview-lifts');
    await page.getByRole('radio', { name: 'Policies' }).click();
    await shot('19-overview-policies');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+Slash');
    await shot('20-help');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await shot('21-pause-menu');
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.__stackwell!.app.emit({ type: 'simEvents', events: [{ type: 'charter', level: 2, name: 'Corner Block' }] }));
    await shot('22-ceremony');
    await page.keyboard.press('Enter');
    await page.evaluate(() => window.__stackwell!.app.emit({ type: 'toast', text: 'Lift A: a car broke down on floor 4. Security can help.', severity: 'bad' }));
    await page.evaluate(() => window.__stackwell!.app.emit({ type: 'toast', text: 'Rent day: +$41.2k rent, -$9.1k upkeep.', severity: 'good' }));
    await shot('23-toasts');
    await page.evaluate(() => window.__stackwell!.app.emit({ type: 'simEvents', events: [{ type: 'gameOver', reason: 'Cash stayed below zero for 7 days. The city has taken over the tower.' }] }));
    await shot('24-game-over');
    expect(errors).toEqual([]);
  });
}
