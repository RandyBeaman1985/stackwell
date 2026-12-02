// Frame-pacing harness: per-frame timings for an empty lot and a 60-floor, ~12,000-person tower, idle at 1x/4x,
// panning, zooming, build-dragging, recovering from a stall, and autosaving.
//
// What it records per scenario (all CPU-side, main thread):
//   raf      intervals between requestAnimationFrame callbacks (frame pacing as the player sees it)
//   frame    app.frame total, split into sim ticks, renderer.frame, ui.frame and "other" (events, audio cues)
//   phases   renderer.frame split by subsystem (renderer debug hook)
//   long     Long Tasks API entries (> 50 ms tasks)
//   gc       V8 MinorGC / MajorGC events from a Chromium trace
//
// The test browser renders with SwiftShader (software GL), so absolute fps and the GPU side are pessimistic and
// noisy; compare CPU timings and before/after runs on the same machine, not absolute frame rates.
//
// Run:  PERF_LABEL=before npx playwright test --config tests/perf/perf.config.ts
// Output: test-results/perf-reports/<label>.json and a table on stdout.
import { mkdirSync, writeFileSync } from 'node:fs';
import { test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { bigTowerSave } from '../e2e/fixtures';

const SECONDS = Number(process.env['PERF_SECONDS'] ?? 6);
const LABEL = process.env['PERF_LABEL'] ?? 'run';

interface FrameRec { dt: number; total: number; sim: number; ticks: number; maxTick: number; render: number; ui: number; mt: number; speed: number }

/**
 * Motion smoothness: how far each frame's drawn sim time (people/lifts) strays from where steady motion would
 * put it, in ticks. 0 = perfectly even motion; 1 = a whole tick of stutter. Frames after a stall are skipped.
 */
function jitter(fr: FrameRec[]): { rms: number; max: number; over025: number } {
  const errs: number[] = [];
  for (let i = 1; i < fr.length; i++) {
    const a = fr[i - 1]!, b = fr[i]!;
    if (!b.speed || a.speed !== b.speed || b.dt > 100 || b.dt <= 0) continue;
    errs.push((b.mt - a.mt) - (b.dt * b.speed * 30) / 1000);
  }
  if (!errs.length) return { rms: 0, max: 0, over025: 0 };
  const rms = Math.sqrt(errs.reduce((s, e) => s + e * e, 0) / errs.length);
  return { rms: Math.round(rms * 1000) / 1000, max: Math.round(Math.max(...errs.map(Math.abs)) * 1000) / 1000, over025: errs.filter((e) => Math.abs(e) > 0.25).length };
}

/** Installed in the page once the app is up: wraps app.frame / sim.step / renderer.frame / ui.frame. */
function install(): void {
  type W = Window & { __stackwell: { app: any; ui: any; renderer: any }; __perf: any };
  const w = window as unknown as W;
  const { app, ui, renderer } = w.__stackwell;
  const st = { rec: false, frames: [] as any[], raf: [] as number[], long: [] as number[], saves: [] as any[], slow: [] as any[], cadence: null as number[] | null, ci: 0 };
  let cur: any = null;
  let wrapped: any = null;
  const wrapSim = (): void => {
    const s = app.sim;
    if (s === wrapped) return;
    wrapped = s;
    const step = s.step.bind(s);
    s.step = () => {
      const t = performance.now();
      const ev = step();
      if (cur) { const d = performance.now() - t; cur.sim += d; cur.ticks++; if (d > cur.maxTick) cur.maxTick = d; }
      return ev;
    };
  };
  const appFrame = app.frame.bind(app);
  app.frame = (dt: number) => {
    if (st.cadence) dt = st.cadence[st.ci++ % st.cadence.length]!;
    wrapSim();
    const t = performance.now();
    cur = { dt, total: 0, sim: 0, ticks: 0, maxTick: 0, render: 0, ui: 0 };
    appFrame(dt);
    cur.total = performance.now() - t;
    cur.mt = renderer.debug.motionTick();
    cur.speed = app.view.paused ? 0 : app.view.speed;
    if (st.rec) st.frames.push(cur);
    cur = null;
  };
  const rFrame = renderer.frame.bind(renderer);
  renderer.frame = (dt: number, a: number) => { const t = performance.now(); rFrame(dt, a); if (cur) cur.render += performance.now() - t; };
  const uFrame = ui.frame.bind(ui);
  ui.frame = (dt: number) => { const t = performance.now(); uFrame(dt); if (cur) cur.ui += performance.now() - t; };
  const autosave = app.autosave.bind(app);
  app.autosave = () => { const t = performance.now(); autosave(); st.saves.push({ slot: 'auto', ms: performance.now() - t }); };
  const shot = renderer.screenshot.bind(renderer);
  renderer.screenshot = () => { const t = performance.now(); const out = shot(); st.saves.push({ slot: 'screenshot', ms: performance.now() - t }); return out; };
  let last = 0;
  const raf = (t: number): void => {
    if (st.rec && last) { st.raf.push(t - last); if (t - last > 34) st.slow.push({ gap: t - last, prev: st.frames[st.frames.length - 1] ?? null }); }
    last = t;
    requestAnimationFrame(raf);
  };
  requestAnimationFrame(raf);
  try {
    new PerformanceObserver((l) => { if (st.rec) for (const e of l.getEntries()) st.long.push(e.duration); }).observe({ type: 'longtask', buffered: false });
  } catch { /* no long task API */ }
  w.__perf = {
    /** feed app.frame these frame lengths instead of the real ones: a display at another refresh rate */
    cadence(c: number[] | null) { st.cadence = c; st.ci = 0; },
    start() { st.frames = []; st.raf = []; st.long = []; st.saves = []; st.slow = []; last = 0; renderer.debug.phases(); st.rec = true; },
    stop() {
      st.rec = false;
      const s = renderer.debug.stats();
      return { frames: st.frames, raf: st.raf, long: st.long, saves: st.saves, slow: st.slow, phases: renderer.debug.phases(),
        stats: { people: s.people, rooms: s.rooms, roomsVisible: s.roomsVisible, zoom: s.zoom, fx: s.fxParticles } };
    },
  };
}

const pct = (a: number[], p: number): number => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))]!;
};
const mean = (a: number[]): number => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const r2 = (v: number): number => Math.round(v * 100) / 100;
const dist = (a: number[]) => ({ mean: r2(mean(a)), p50: r2(pct(a, 0.5)), p95: r2(pct(a, 0.95)), p99: r2(pct(a, 0.99)), max: r2(pct(a, 1)) });

async function boot(page: Page, save?: string): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).__stackwell?.realRenderer);
  await page.evaluate(install);
  if (save) {
    const ok = await page.evaluate((j) => (window as any).__stackwell.app.importSave(j), save);
    if (!ok) throw new Error('import failed');
  } else {
    await page.evaluate(() => (window as any).__stackwell.app.newGame({ name: 'Empty Lot', difficulty: 'standard', seed: 1 }));
  }
  // autosave off (its own scenario measures it); unpause
  await page.evaluate(() => (window as any).__stackwell.app.setSettings({ autosaveMinutes: 0 }));
  await page.evaluate(() => (window as any).__stackwell.app.setView({ paused: false, speed: 1 }));
  await page.waitForTimeout(1500); // first sight of every sprite, JIT warm-up
}

type Driver = (page: Page, until: number) => Promise<void>;
const idle: Driver = async (page, until) => { await page.waitForTimeout(Math.max(0, until - Date.now())); };

async function measure(browser: Browser, page: Page, name: string, drive: Driver, seconds = SECONDS) {
  await browser.startTracing(page, { categories: ['toplevel', 'devtools.timeline', 'v8', 'v8.gc', 'disabled-by-default-v8.gc', 'blink.user_timing'] });
  await page.evaluate(() => (window as any).__perf.start());
  await drive(page, Date.now() + seconds * 1000);
  const raw = await page.evaluate(() => (window as any).__perf.stop());
  type Ev = { name: string; ph: string; dur?: number; ts: number; pid: number; tid: number; args?: any };
  const trace = JSON.parse((await browser.stopTracing()).toString('utf8')) as { traceEvents: Ev[] };
  const ev = trace.traceEvents;
  const gc = ev.filter((e) => (e.name === 'MinorGC' || e.name === 'MajorGC') && e.ph === 'X' && e.dur).map((e) => e.dur! / 1000);
  // long tasks on the page's main thread: what ran inside them (direct children by name, ms)
  const mainTid = ev.find((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain')?.tid;
  const longTasks = ev.filter((e) => e.tid === mainTid && e.ph === 'X' && (e.name === 'ThreadControllerImpl::RunTask' || e.name === 'RunTask') && (e.dur ?? 0) > 34_000)
    .map((t) => {
      const inner: Record<string, number> = {};
      for (const e of ev) {
        if (e.tid !== mainTid || e.ph !== 'X' || e === t || !e.dur || e.ts < t.ts || e.ts + e.dur > t.ts + t.dur!) continue;
        if (e.name === 'ThreadControllerImpl::RunTask' || e.name === 'RunTask') continue;
        const k = e.name === 'FunctionCall' || e.name === 'EventDispatch' || e.name === 'TimerFire' ? `${e.name}:${e.args?.data?.type ?? e.args?.data?.functionName ?? ''}` : e.name;
        inner[k] = Math.max(inner[k] ?? 0, e.dur / 1000);
      }
      const top = Object.entries(inner).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ${r2(v)}`);
      return { ms: r2(t.dur! / 1000), top };
    });
  const fr: FrameRec[] = raw.frames;
  const other = fr.map((f) => Math.max(0, f.total - f.sim - f.render - f.ui));
  const ph = raw.phases as { frames: number; sum: Record<string, number>; max: Record<string, number> };
  const phases: Record<string, { avg: number; max: number }> = {};
  for (const k of Object.keys(ph.sum)) phases[k] = { avg: r2(ph.sum[k]! / Math.max(1, ph.frames)), max: r2(ph.max[k]!) };
  const res = {
    name,
    rafFrames: raw.raf.length,
    fps: r2(raw.raf.length / seconds),
    raf: dist(raw.raf),
    over20ms: raw.raf.filter((v: number) => v > 20).length,
    over34ms: raw.raf.filter((v: number) => v > 34).length,
    over50ms: raw.raf.filter((v: number) => v > 50).length,
    frame: dist(fr.map((f) => f.total)),
    sim: dist(fr.map((f) => f.sim)),
    ticksPerFrame: { mean: r2(mean(fr.map((f) => f.ticks))), max: Math.max(0, ...fr.map((f) => f.ticks)) },
    worstTick: r2(Math.max(0, ...fr.map((f) => f.maxTick))),
    render: dist(fr.map((f) => f.render)),
    ui: dist(fr.map((f) => f.ui)),
    other: dist(other),
    phases,
    motion: jitter(fr),
    long: { n: raw.long.length, total: r2(raw.long.reduce((s: number, v: number) => s + v, 0)), max: r2(Math.max(0, ...raw.long)) },
    gc: { n: gc.length, total: r2(gc.reduce((s, v) => s + v, 0)), max: r2(Math.max(0, ...gc)) },
    saves: raw.saves,
    longTasks,
    slow: raw.slow.slice(0, 6).map((s: any) => ({ gap: r2(s.gap), prev: s.prev && { total: r2(s.prev.total), sim: r2(s.prev.sim), ticks: s.prev.ticks, render: r2(s.prev.render), ui: r2(s.prev.ui), dt: r2(s.prev.dt) } })),
    stats: raw.stats,
  };
  return res;
}

function report(results: any[]): void {
  // not under test-results/perf: Playwright empties its outputDir at the start of every run
  mkdirSync('test-results/perf-reports', { recursive: true });
  writeFileSync(`test-results/perf-reports/${LABEL}.json`, JSON.stringify(results, null, 2));
  const rows = results.map((r) => ({
    scenario: r.name, fps: r.fps, 'raf p95': r.raf.p95, 'raf max': r.raf.max, '>34ms': r.over34ms, '>50ms': r.over50ms,
    'frame avg': r.frame.mean, 'frame p95': r.frame.p95, 'frame max': r.frame.max,
    'sim avg': r.sim.mean, 'sim max': r.sim.max, 'ticks max': r.ticksPerFrame.max,
    'rend avg': r.render.mean, 'rend max': r.render.max, 'ui avg': r.ui.mean, 'ui max': r.ui.max, 'oth max': r.other.max,
    'jit rms/max': `${r.motion.rms}/${r.motion.max}`,
    'long n/max': `${r.long.n}/${r.long.max}`, 'gc n/tot/max': `${r.gc.n}/${r.gc.total}/${r.gc.max}`,
  }));
  console.log(`\n=== frame pacing (${LABEL}) ===`);
  console.table(rows);
  for (const r of results) {
    const top = Object.entries(r.phases as Record<string, { avg: number; max: number }>).sort((a, b) => b[1].max - a[1].max).slice(0, 6)
      .map(([k, v]) => `${k} ${v.avg}/${v.max}`).join('  ');
    console.log(`${r.name.padEnd(22)} phases avg/max ms: ${top}${r.saves.length ? `  saves: ${r.saves.map((s: any) => `${s.slot} ${r2(s.ms)}`).join(', ')} ms` : ''}`);
    for (const t of r.longTasks.slice(0, 4)) console.log(`    long task ${t.ms} ms: ${t.top.join(' | ')}`);
  }
}

test('frame pacing: empty lot and late-game tower', async ({ page, browser }) => {
  const results: any[] = [];
  const canvas = async () => (await page.locator('#stage canvas').boundingBox())!;

  // ── empty lot ──
  await boot(page);
  results.push(await measure(browser, page, 'empty 1x', idle));
  await page.evaluate(() => (window as any).__stackwell.app.setView({ speed: 4 }));
  results.push(await measure(browser, page, 'empty 4x', idle));

  // ── late-game tower: 60 floors, ~12,000 people ──
  const big = bigTowerSave();
  // first sight: import it while the game runs (room views built, every room texture seen for the first time)
  results.push(await measure(browser, page, 'big import+first 1x', async (p, until) => {
    await p.evaluate((j) => { const app = (window as any).__stackwell.app; app.importSave(j); app.setView({ paused: false }); }, big);
    await idle(p, until);
  }));
  // first night: jump the clock to evening (night art and window glow seen for the first time)
  await page.evaluate(() => (window as any).__stackwell.renderer.debug.setTimeOfDay(13));
  await page.waitForTimeout(1000);
  results.push(await measure(browser, page, 'big first-dusk 1x', async (p, until) => {
    await p.evaluate(() => (window as any).__stackwell.renderer.debug.setTimeOfDay(21.5));
    await idle(p, until);
  }, 3));
  await page.evaluate(() => (window as any).__stackwell.renderer.debug.setTimeOfDay(null));

  await boot(page, big);
  results.push(await measure(browser, page, 'big fit 1x', idle));
  await page.evaluate(() => (window as any).__stackwell.app.setView({ speed: 2 }));
  results.push(await measure(browser, page, 'big fit 2x', idle));
  await page.evaluate(() => (window as any).__stackwell.app.setView({ speed: 4 }));
  results.push(await measure(browser, page, 'big fit 4x', idle));

  // close up (people drawn as full sprites), mid tower
  await page.evaluate(() => { const sw = (window as any).__stackwell; sw.renderer.centerOn(30, 60, { zoom: 1, instant: true }); });
  await page.waitForTimeout(800);
  results.push(await measure(browser, page, 'big close 4x', idle));

  // continuous pan: middle-button drag back and forth over the canvas at mid zoom
  await page.evaluate(() => { const sw = (window as any).__stackwell; sw.renderer.centerOn(30, 60, { zoom: 0.4, instant: true }); });
  await page.waitForTimeout(500);
  const box = await canvas();
  results.push(await measure(browser, page, 'big pan 4x', async (p, until) => {
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await p.mouse.move(cx, cy);
    await p.mouse.down({ button: 'middle' });
    let k = 0;
    while (Date.now() < until) {
      const t = k++ / 40;
      await p.mouse.move(cx + Math.sin(t) * 380, cy + Math.cos(t * 0.7) * 220);
      await p.waitForTimeout(8);
    }
    await p.mouse.up({ button: 'middle' });
  }));

  // continuous zoom: wheel notches at the cursor, in and out
  await page.evaluate(() => (window as any).__stackwell.app.setSettings({ wheelMode: 'zoom' }));
  results.push(await measure(browser, page, 'big zoom 4x', async (p, until) => {
    await p.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.45);
    let k = 0;
    while (Date.now() < until) {
      await p.mouse.wheel(0, Math.floor(k++ / 12) % 2 === 0 ? -120 : 120);
      await p.waitForTimeout(40);
    }
  }));
  await page.evaluate(() => (window as any).__stackwell.app.setSettings({ wheelMode: 'auto' }));

  // build drag: office tool, drag a long run along floor 30 and back
  await page.evaluate(() => { const sw = (window as any).__stackwell; sw.renderer.centerOn(30, 60, { zoom: 0.5, instant: true }); sw.app.setView({ tool: { kind: 'build', id: 'office_s' } }); });
  await page.waitForTimeout(500);
  results.push(await measure(browser, page, 'big build-drag 4x', async (p, until) => {
    const cy = box.y + box.height / 2;
    while (Date.now() < until) {
      await p.mouse.move(box.x + 120, cy);
      await p.mouse.down();
      for (let i = 0; i <= 60 && Date.now() < until; i++) { await p.mouse.move(box.x + 120 + i * ((box.width - 240) / 60), cy + (i % 3)); await p.waitForTimeout(10); }
      // cancel instead of building: right button during the drag
      await p.mouse.down({ button: 'right' });
      await p.mouse.up({ button: 'right' });
      await p.mouse.up();
    }
  }));
  await page.evaluate(() => { const sw = (window as any).__stackwell; sw.app.setView({ tool: { kind: 'inspect' }, paused: false }); sw.renderer.centerOn(30, 60, { zoom: 0.4, instant: true }); });

  // stall recovery at 4x: block the main thread for 400 ms twice (a tab switch / long GC), watch the frames after
  results.push(await measure(browser, page, 'big stall 4x', async (p, until) => {
    await p.waitForTimeout(500);
    await p.evaluate(() => { const t = performance.now(); while (performance.now() - t < 400) { /* stall */ } });
    await p.waitForTimeout(2000);
    await p.evaluate(() => { const t = performance.now(); while (performance.now() - t < 400) { /* stall */ } });
    await idle(p, until);
  }));

  // autosave at 1x: three saves a second apart
  await page.evaluate(() => { const app = (window as any).__stackwell.app; app.setView({ speed: 1 }); app.setSettings({ autosaveMinutes: 60 }); });
  results.push(await measure(browser, page, 'big autosave 1x', async (p, until) => {
    for (let i = 0; i < 3; i++) { await p.waitForTimeout(1200); await p.evaluate(() => (window as any).__stackwell.app.autosave()); }
    await idle(p, until);
  }));

  // motion smoothness at other display cadences (frame lengths fed to the loop; real frames still at 60 Hz)
  await page.evaluate(() => { const sw = (window as any).__stackwell; sw.app.setSettings({ autosaveMinutes: 0 }); sw.renderer.centerOn(30, 60, { zoom: 0.6, instant: true }); });
  const cadences: [string, 1 | 2 | 4, number[]][] = [
    ['cad 144Hz 4x', 4, [6.8, 7.1, 6.9, 7.0, 6.95, 6.85, 7.05]],
    ['cad 120Hz 2x', 2, [8.3, 8.4, 8.2, 8.35, 8.3, 8.4]],
    ['cad 60Hz jitter 2x', 2, [16.6, 16.7, 16.8, 16.7, 16.6, 16.8]],
    ['cad 60Hz drops 4x', 4, [16.7, 16.6, 16.7, 16.8, 16.7, 33.4, 16.7, 16.6, 16.7, 16.7, 16.8, 16.6, 33.3]],
  ];
  for (const [name, speed, c] of cadences) {
    await page.evaluate(({ speed, c }) => { const sw = (window as any).__stackwell; sw.app.setView({ speed, paused: false }); (window as any).__perf.cadence(c); }, { speed, c });
    results.push(await measure(browser, page, name, idle, 3));
  }
  await page.evaluate(() => (window as any).__perf.cadence(null));

  // a Retina laptop: 1512 x 945 CSS px at 2x (a 3024 x 1890 canvas)
  const ctx = await browser.newContext({ viewport: { width: 1512, height: 945 }, deviceScaleFactor: 2 });
  const rp = await ctx.newPage();
  await boot(rp, big);
  await rp.evaluate(() => (window as any).__stackwell.app.setView({ speed: 4 }));
  results.push(await measure(browser, rp, 'retina fit 4x', idle));
  await rp.evaluate(() => { const sw = (window as any).__stackwell; sw.renderer.centerOn(30, 60, { zoom: 1, instant: true }); });
  await rp.waitForTimeout(800);
  results.push(await measure(browser, rp, 'retina close 4x', idle));
  await rp.evaluate(() => { const app = (window as any).__stackwell.app; app.setView({ speed: 1 }); app.setSettings({ autosaveMinutes: 60 }); });
  results.push(await measure(browser, rp, 'retina autosave 1x', async (p, until) => {
    for (let i = 0; i < 3; i++) { await p.waitForTimeout(1200); await p.evaluate(() => (window as any).__stackwell.app.autosave()); }
    await idle(p, until);
  }));
  await ctx.close();

  report(results);
});
