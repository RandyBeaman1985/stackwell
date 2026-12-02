// Allocation profile: which functions allocate the most JS heap per second while the late-game tower runs
// (V8 sampling heap profiler over CDP). Garbage from the frame loop is what drives the minor GC pauses.
// Run: npx playwright test --config tests/perf/perf.config.ts alloc
import { test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { bigTowerSave } from '../e2e/fixtures';

interface Node { callFrame: { functionName: string; url: string; lineNumber: number }; selfSize: number; children: Node[] }

async function profile(page: Page, label: string, seconds: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  // includeObjectsCollectedBy*GC: count garbage too (that is the point)
  await cdp.send('HeapProfiler.startSampling', { samplingInterval: 8192, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  await page.waitForTimeout(seconds * 1000);
  const { profile: p } = await cdp.send('HeapProfiler.stopSampling') as { profile: { head: Node } };
  // charge library and builtin frames to the nearest caller in our own code (src/)
  const by = new Map<string, number>();
  let total = 0;
  const walk = (n: Node, owner: string): void => {
    const f = n.callFrame;
    const file = f.url.replace(/^.*\/(src|node_modules)\//, '$1/').replace(/\?.*$/, '');
    const own = file.startsWith('src/') ? `${f.functionName || '(anon)'} ${file}` : owner;
    const key = file.startsWith('src/') ? own : `${own}  > ${f.functionName || '(anon)'}${file ? ` ${file.replace(/^node_modules\/\.vite\/deps\//, '')}` : ''}`;
    by.set(key, (by.get(key) ?? 0) + n.selfSize);
    total += n.selfSize;
    for (const c of n.children) walk(c, own);
  };
  walk(p.head, '(root)');
  console.log(`\n── ${label}: ${(total / seconds / 1024).toFixed(0)} KB/s sampled allocation ──`);
  for (const [k, v] of [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24)) console.log(`${(v / seconds / 1024).toFixed(0).padStart(6)} KB/s  ${k}`);
  await cdp.detach();
}

test('allocation profile: late-game tower', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).__stackwell?.realRenderer);
  await page.evaluate((j) => { const app = (window as any).__stackwell.app; app.importSave(j); app.setSettings({ autosaveMinutes: 0 }); app.setView({ paused: false, speed: 4 }); }, bigTowerSave());
  await page.waitForTimeout(2000);
  await profile(page, 'big fit 4x', 6);
  await page.evaluate(() => (window as any).__stackwell.renderer.centerOn(30, 60, { zoom: 1, instant: true }));
  await page.waitForTimeout(1000);
  await profile(page, 'big close 4x', 6);
});
