// HUD and layout fixes (QA 2026-11-29 items 2, 3, 7, 8, 19 and the game-over HUD): every HUD control stays
// reachable without overlap from 900x600 to 4K at Interface size 80%-150%, toasts never cover an open
// inspector, the palette fits at 150%, renaming with Enter hands the keyboard back, and the overlay tooltip
// does not linger. Screenshots for review go to test-results/fix-hud/.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { newGameViaUi } from './helpers';

const SHOTS = 'test-results/fix-hud';
const SIZES: [number, number][] = [[900, 600], [1024, 768], [1280, 720], [1920, 1080], [3840, 2160]];
const SCALES = [0.8, 1, 1.2, 1.5];

async function setScale(page: Page, uiScale: number): Promise<void> {
  await page.evaluate((uiScale) => window.__stackwell!.app.setSettings({ uiScale }), uiScale);
  await page.mouse.move(1, 1); // park the pointer off every control so no hover tooltip hides the layout
  await frames(page);
}

/** The HUD refits on the next frame; software GL frames can be slow, so wait for real frames, not a time. */
async function frames(page: Page, n = 3): Promise<void> {
  await page.evaluate(async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r)); }, n);
}

interface Box { name: string; l: number; r: number; t: number; b: number; visible: boolean }

/** Every HUD control a player can reach, plus the stats; hidden controls must be in the More menu. */
async function hudBoxes(page: Page): Promise<{ boxes: Box[]; vw: number; vh: number; moreItems: string[] }> {
  return page.evaluate(() => {
    const vis = (e: Element): boolean => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden'; };
    const boxes = [...document.querySelectorAll('.hud-name, .hud-charter, .hud-stats .stat, .hud-right button.btn')].map((e) => {
      const r = e.getBoundingClientRect();
      return { name: e.getAttribute('aria-label') ?? e.className, l: r.left, r: r.right, t: r.top, b: r.bottom, visible: vis(e) };
    });
    const moreItems = [...document.querySelectorAll('.hud-more-menu .menu-item')].filter((e) => !(e as HTMLElement).hidden).map((e) => e.textContent ?? '');
    return { boxes, vw: window.innerWidth, vh: window.innerHeight, moreItems };
  });
}

const PANEL_LABELS = ['Ledger', 'Tower overview', 'Improvements', 'Notification log', 'Save game'];

test.describe('HUD fits every window and interface size', () => {
  for (const [w, hgt] of SIZES) {
    test(`HUD at ${w}x${hgt}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: hgt });
      await page.goto('/');
      await newGameViaUi(page, { name: 'Marigold Tower Heights', difficulty: 'standard', seed: '31' });
      await page.evaluate(() => window.__stackwell!.app.setView({ paused: true }));
      await frames(page, 2);
      for (const sc of SCALES) {
        await setScale(page, sc);
        const { boxes, vw, moreItems } = await hudBoxes(page);
        const tag = `${w}x${hgt}@${Math.round(sc * 100)}%`;
        const shown = boxes.filter((b) => b.visible);
        for (const b of shown) {
          expect(b.l, `${tag}: ${b.name} starts off screen`).toBeGreaterThanOrEqual(0);
          expect(b.r, `${tag}: ${b.name} runs off screen`).toBeLessThanOrEqual(vw);
        }
        // no two visible HUD items overlap
        for (let i = 0; i < shown.length; i++) {
          for (let j = i + 1; j < shown.length; j++) {
            const a = shown[i]!, c = shown[j]!;
            const ov = Math.min(a.r, c.r) - Math.max(a.l, c.l) > 1 && Math.min(a.b, c.b) - Math.max(a.t, c.t) > 1;
            expect(ov, `${tag}: ${a.name} overlaps ${c.name}`).toBe(false);
          }
        }
        // every panel button is either on screen or in the More menu, and the Menu button is always on screen
        for (const label of PANEL_LABELS) {
          const onBar = shown.some((b) => b.name.startsWith(label));
          expect(onBar || moreItems.some((t) => t.startsWith(label)), `${tag}: ${label} unreachable`).toBe(true);
        }
        expect(shown.some((b) => b.name === 'Menu'), `${tag}: Menu button`).toBe(true);
        for (const s of ['Pause', 'Normal speed', 'Double speed', 'Quadruple speed']) expect(shown.some((b) => b.name === s), `${tag}: ${s}`).toBe(true);
        // the palette and the right rail start below the HUD
        const below = await page.evaluate(() => {
          const hud = document.querySelector('.hud')!.getBoundingClientRect();
          const pal = document.querySelector('.palette')!.getBoundingClientRect();
          const rail = document.querySelector('.rail')!.getBoundingClientRect();
          return { hud: hud.bottom, pal: pal.top, rail: rail.top };
        });
        expect(below.pal, `${tag}: palette under the HUD`).toBeGreaterThanOrEqual(below.hud);
        expect(below.rail, `${tag}: rail under the HUD`).toBeGreaterThanOrEqual(below.hud);
        if (w <= 1920) await page.screenshot({ path: `${SHOTS}/hud-${w}x${hgt}-${Math.round(sc * 100)}.png` });
      }
    });
  }

  test('the More menu opens by keyboard and runs its items', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 600 });
    await page.goto('/');
    await newGameViaUi(page, { name: 'Keys', difficulty: 'relaxed', seed: '3' });
    await setScale(page, 1.2);
    const more = page.locator('.hud-more-btn');
    await expect(more).toBeVisible();
    await more.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.hud-more-menu')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('.hud-more-menu') !== null)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('.hud-more-menu')).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains('hud-more-btn'))).toBe(true);
    await page.keyboard.press('Enter');
    // walk to the Notification log item and open it
    const items = page.locator('.hud-more-menu .menu-item:not([hidden])');
    const texts = await items.allTextContents();
    const idx = texts.findIndex((t) => t.startsWith('Notification log'));
    expect(idx).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < idx; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.locator('.sheet-title')).toHaveText('Notification log');
    await expect(page.locator('.hud-more-menu')).toBeHidden();
  });
});

test('toasts never cover the inspector at 1280x720', async ({ page }) => {
  await page.goto('/');
  await newGameViaUi(page, { name: 'Toasty', difficulty: 'relaxed', seed: '12' });
  await page.evaluate(() => {
    const app = window.__stackwell!.app;
    app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 40 } as never, 'ui');
    app.run({ type: 'placeShaft', kind: 'lift_local', x: 58, bottom: 0, top: 4, cars: 1 } as never, 'ui');
    const id = app.run({ type: 'placeRoom', kind: 'cafe', floor: 1, x: 60 } as never, 'ui');
    app.setView({ selection: { kind: 'room', id: (id as { id: number }).id }, paused: true });
    for (let i = 0; i < 3; i++) app.emit({ type: 'toast', text: `A fairly long notification number ${i} that wraps onto a second line in the rail.`, severity: 'warn' });
  });
  await expect(page.locator('.toast')).toHaveCount(3);
  await page.waitForTimeout(400); // let the toasts finish sliding in
  await page.screenshot({ path: `${SHOTS}/toasts-inspector-1280x720.png` });
  const r = await page.evaluate(() => {
    const insp = document.querySelector('.inspector')!.getBoundingClientRect();
    const toasts = [...document.querySelectorAll('.toast')].map((t) => t.getBoundingClientRect());
    return { inspBottom: insp.bottom, toastTop: Math.min(...toasts.map((t) => t.top)) };
  });
  expect(r.toastTop).toBeGreaterThanOrEqual(r.inspBottom);
});

for (const [w, hgt] of [[1280, 720], [900, 600]] as const) test(`palette tabs and cards fit at Interface size 150% in ${w}x${hgt}`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: hgt });
  await page.goto('/');
  await newGameViaUi(page, { name: 'Big', difficulty: 'relaxed', seed: '12' });
  await setScale(page, 1.5);
  await page.waitForTimeout(400); // the palette eases to its new width
  await page.screenshot({ path: `${SHOTS}/palette-${w}x${hgt}-150.png` });
  const clipped = await page.evaluate((minCards) => {
    const out: string[] = [];
    for (const e of document.querySelectorAll<HTMLElement>('.palette .tab, .palette .card-name, .palette .card-cost, .palette .tool-btn')) {
      if (e.offsetParent === null) continue;
      if (e.scrollWidth > e.clientWidth + 1) out.push(`${e.className}: ${e.textContent}`);
    }
    const pal = document.querySelector('.palette')!.getBoundingClientRect();
    for (const e of document.querySelectorAll<HTMLElement>('.palette .tab, .palette .card')) {
      const r = e.getBoundingClientRect();
      if (r.width && (r.right > pal.right + 0.5 || r.left < pal.left - 0.5)) out.push(`outside: ${e.textContent}`);
    }
    // the room list keeps room for whole cards (two at 720 px, one in a 600 px window at 150%)
    const list = document.querySelector<HTMLElement>('.palette .build-list')!;
    const card = list.querySelector<HTMLElement>('.card')!;
    if (list.clientHeight < card.offsetHeight * minCards) out.push(`room list too short: ${list.clientHeight} for cards of ${card.offsetHeight}`);
    return out;
  }, hgt < 700 ? 1 : 2);
  expect(clipped).toEqual([]);
});

test('renaming with Enter keeps shortcuts working', async ({ page }) => {
  await page.goto('/');
  await newGameViaUi(page, { name: 'Old Name', difficulty: 'relaxed', seed: '3' });
  await page.locator('.hud-name').click();
  await page.locator('.hud-name-input').fill('New Name');
  await page.keyboard.press('Enter');
  await expect(page.locator('.hud-name-input')).toHaveCount(0);
  await expect(page.locator('.hud-name-text')).toHaveText('New Name');
  await page.keyboard.press('t');
  await expect(page.locator('.sheet-title')).toHaveText('Tower overview');
  // Escape cancels without renaming and also returns the keyboard
  await page.keyboard.press('Escape');
  await page.locator('.hud-name').click();
  await page.locator('.hud-name-input').fill('Never');
  await page.keyboard.press('Escape');
  await expect(page.locator('.hud-name-input')).toHaveCount(0);
  expect(await page.evaluate(() => window.__stackwell!.app.sim.state.name)).toBe('New Name');
});

test('choosing an overlay does not leave its tooltip over the speed buttons', async ({ page }) => {
  await page.goto('/');
  await newGameViaUi(page, { name: 'Tips', difficulty: 'relaxed', seed: '3' });
  await page.locator('.ov-btn').click();
  await page.locator('.ov-menu .menu-item[data-ov="mood"]').click();
  await page.mouse.move(640, 400);
  await page.waitForTimeout(150);
  await expect(page.locator('.tooltip.show')).toHaveCount(0);
  // by keyboard: focus returns to the overlay button, still without a tooltip over the HUD
  await page.locator('.ov-btn').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  await expect(page.locator('.tooltip.show')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains('ov-btn'))).toBe(true);
});

test('after game over the HUD shows that time has stopped', async ({ page }) => {
  await page.goto('/');
  await newGameViaUi(page, { name: 'Over', difficulty: 'relaxed', seed: '3' });
  await page.evaluate(() => {
    const app = window.__stackwell!.app as unknown as { sim: { state: { gameOver: unknown } }; setView(v: object): void };
    app.sim.state.gameOver = { tick: 0, reason: 'Test' };
    app.setView({ paused: false, speed: 1 });
  });
  await page.waitForTimeout(400);
  await expect(page.locator('.paused-tag')).toHaveText('Game over');
  await expect(page.locator('.speed-btn[aria-pressed="true"]')).toHaveCount(0);
  await expect(page.locator('.speed-btn').first()).toBeDisabled();
});
