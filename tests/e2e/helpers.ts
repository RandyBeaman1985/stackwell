import type { Page } from '@playwright/test';

/** Commands that build a small mixed tower. Mirrors src/app/demo.ts but kept local so the test owns its fixture. */
export const TOWER_PLAN = (() => {
  const plan: Record<string, unknown>[] = [
    { type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 },
    { type: 'placeRoom', kind: 'cafe', floor: 0, x: 74 },
    { type: 'placeShaft', kind: 'lift_local', x: 58, bottom: 0, top: 6, cars: 2 },
  ];
  for (let f = 1; f <= 6; f++) {
    plan.push({ type: 'placeRoom', kind: f === 1 || f === 4 ? 'cafe' : 'office_s', floor: f, x: 46 });
    plan.push({ type: 'placeRoom', kind: 'office_s', floor: f, x: 52 });
    plan.push({ type: 'placeRoom', kind: 'apartment', floor: f, x: 60 });
  }
  return plan;
})();

declare global {
  interface Window { __stackwell?: { app: import('../../src/app/contract').App & { frame(dt: number): void }; ui: { actions: import('../../src/app/uiActions').UIActions }; realRenderer: boolean } }
}

export async function newGameViaUi(page: Page, opts: { name?: string; tutorial?: boolean; difficulty?: 'relaxed' | 'standard' | 'tight'; seed?: string } = {}): Promise<void> {
  await page.getByTestId('new-game').click();
  if (opts.name) await page.getByTestId('ng-name').fill(opts.name);
  if (opts.difficulty) await page.locator(`#ng-${opts.difficulty}`).check({ force: true });
  if (opts.seed) await page.getByTestId('ng-seed').fill(opts.seed);
  const tut = page.getByTestId('ng-tut');
  if ((await tut.isChecked()) !== (opts.tutorial ?? false)) await tut.setChecked(opts.tutorial ?? false, { force: true });
  await page.getByTestId('ng-start').click();
  await page.waitForFunction(() => window.__stackwell?.app.view.screen === 'game');
}

export async function buildTower(page: Page): Promise<number> {
  return page.evaluate((plan) => {
    const app = window.__stackwell!.app;
    let ok = 0;
    for (const c of plan) if (app.run(c as never, 'ui').ok) ok++;
    return ok;
  }, TOWER_PLAN);
}

/** Fast-forward the sim by pushing frames through the app loop (as if time passed). */
export async function advance(page: Page, ticks: number, speed: 1 | 2 | 4 = 4): Promise<void> {
  await page.evaluate(({ ticks, speed }) => {
    const app = window.__stackwell!.app;
    app.setView({ speed, paused: false });
    const perFrame = speed * 3; // 100 ms at 30 ticks/s
    for (let i = 0; i < Math.ceil(ticks / perFrame); i++) app.frame(100);
  }, { ticks, speed });
}
