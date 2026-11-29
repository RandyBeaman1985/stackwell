import { expect, test } from '@playwright/test';

test('boots to the title screen', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await expect(page.locator('.title')).toBeVisible();
  await page.screenshot({ path: 'test-results/shots/00-title.jpg', type: 'jpeg', quality: 60 });
  expect(errors).toEqual([]);
});
