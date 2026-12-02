// Real-browser verification of the audio engine via the demo page.
// Run: node tests/audio/verify-browser.mjs   (starts and stops its own Vite server)
import { createServer } from 'vite';
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const port = 5400 + Math.floor(Math.random() * 500);
const server = await createServer({ root, server: { port, strictPort: false }, logLevel: 'error' });
await server.listen();
const url = `http://localhost:${server.config.server.port ?? port}/audio-demo.html`;

const errors = [];
const results = [];
let failed = false;
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  if (!ok) failed = true;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
};

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
try {
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(url);
  await page.waitForFunction(() => window.__audio !== undefined);
  await page.click('#start');
  await page.waitForFunction(() => window.__audio.engine.debug.context?.state === 'running', null, { timeout: 5000 });
  check('context running after Start click', true);

  const sample = (ms) => page.evaluate(async (dur) => {
    const a = window.__audio;
    let peak = 0, sumSq = 0, n = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < dur) {
      peak = Math.max(peak, a.peak());
      const r = a.rms(); sumSq += r * r; n++;
      await new Promise((r2) => setTimeout(r2, 15));
    }
    return { peak, rms: Math.sqrt(sumSq / Math.max(1, n)) };
  }, ms);
  const setVol = (v) => page.evaluate((x) => window.__audio.engine.setVolumes(x), v);
  const clockAdvances = await page.evaluate(async () => {
    const c = window.__audio.engine.debug.context; const a = c.currentTime;
    await new Promise((r) => setTimeout(r, 300)); return c.currentTime > a;
  });
  check('audio clock advances', clockAdvances);

  // --- every cue, alone (music + ambience muted) ---
  await setVol({ music: 0, ambience: 0, sfx: 1, master: 1 });
  await page.waitForTimeout(600);
  const cues = await page.$$eval('#cues button', (bs) => bs.map((b) => b.dataset.cue));
  check('33 cue buttons present', cues.length === 33, String(cues.length));
  for (const cue of cues) {
    // wait for silence (reverb tail of previous cue)
    for (let i = 0; i < 80; i++) {
      const s = await sample(60);
      if (s.peak < 0.0005) break;
    }
    await page.click(`button[data-cue="${cue}"]`);
    const s = await sample(cue === 'charter.final' ? 2500 : 1100);
    const played = await page.evaluate((c) => window.__audio.engine.debug.played[c] ?? 0, cue);
    check(`cue ${cue}`, s.peak > 0.004 && played === 1, `peak=${s.peak.toFixed(3)} rms=${s.rms.toFixed(4)}`);
    if (s.peak > 0.99) check(`cue ${cue} not clipping`, false, `peak=${s.peak}`);
  }

  // --- flood: 50 lift dings should stay limited and below 1.0 ---
  await page.evaluate(() => { for (let i = 0; i < 50; i++) window.__audio.engine.play('lift.ding'); });
  const flood = await page.evaluate(() => ({ played: window.__audio.engine.debug.played['lift.ding'], voices: window.__audio.engine.debug.activeVoices('lift.ding') }));
  check('lift.ding flood limited', flood.voices <= 3, JSON.stringify(flood));
  await page.waitForTimeout(1500);

  // --- worst-case stack: the ten loudest cues at once, rules bypassed; the limiter and soft clip must hold ---
  await page.evaluate(() => {
    const e = window.__audio.engine;
    for (const c of ['charter.final', 'alert.danger', 'incident.outage', 'lift.breakdown', 'build.placeBig', 'build.demolish',
      'alert.warning', 'incident.fire', 'charter.earned', 'money.rentDay']) e.play(c, { force: true, gain: 2 });
  });
  const stack = await sample(1200);
  check('worst-case stack stays under full scale', stack.peak <= 1.0, `peak=${stack.peak.toFixed(3)} rms=${stack.rms.toFixed(4)}`);
  await page.waitForTimeout(3500);

  // --- music alone ---
  await setVol({ music: 0.6, ambience: 0, sfx: 0, master: 1 });
  await page.evaluate(() => { window.__audio.scene.period = 'morning'; window.__audio.scene.hour = 8; window.__audio.push(); });
  await page.waitForTimeout(1500);
  const musicLevels = {};
  for (const [name, patch] of Object.entries({
    morning: { period: 'morning', hour: 8, incidentActive: false },
    midday: { period: 'midday', hour: 12 },
    afternoon: { period: 'afternoon', hour: 16 },
    evening: { period: 'evening', hour: 19.5 },
    night: { period: 'night', hour: 2 },
    incident: { incidentActive: true },
  })) {
    await page.evaluate((p) => { Object.assign(window.__audio.scene, p); window.__audio.push(); }, patch);
    await page.waitForTimeout(2500);
    const s = await sample(4000);
    const m = await page.evaluate(() => window.__audio.engine.debug.music());
    musicLevels[name] = s;
    check(`music ${name}`, s.rms > 0.002, `rms=${s.rms.toFixed(4)} peak=${s.peak.toFixed(3)} mood=${m.mood} prog=${m.progression} bpm=${m.bpm.toFixed(0)}`);
  }
  await page.evaluate(() => { window.__audio.scene.incidentActive = false; window.__audio.push(); });

  // --- ambience alone ---
  await setVol({ music: 0, ambience: 1, sfx: 0, master: 1 });
  for (const [name, patch] of Object.entries({
    'street (low floor, day)': { period: 'midday', hour: 12, visibleFloorMid: 2, visiblePeople: 5, visibleBusyFood: 0, zoom: 0.9 },
    'wind (high floor)': { visibleFloorMid: 50, visiblePeople: 0 },
    'crowd + food': { visibleFloorMid: 3, visiblePeople: 60, visibleBusyFood: 4 },
    'night crickets': { period: 'night', hour: 1.5, visiblePeople: 0, visibleBusyFood: 0, visibleFloorMid: 2 },
  })) {
    await page.evaluate((p) => { Object.assign(window.__audio.scene, p); window.__audio.push(); }, patch);
    await page.waitForTimeout(3500);
    const s = await sample(2500);
    check(`ambience ${name}`, s.rms > 0.0008, `rms=${s.rms.toFixed(4)} peak=${s.peak.toFixed(3)}`);
  }
  // the synthesised clinks stand in only while the recorded café bed (people.ts) is not playing
  const { clinks, cafe } = await page.evaluate(() => ({ clinks: window.__audio.engine.debug.ambienceClinks(), cafe: window.__audio.engine.debug.people()?.states.cafe }));
  check('food clinks scheduled (or the recorded café playing)', clinks > 0 || cafe === 'ready', `clinks=${clinks} cafe=${cafe}`);

  // paused fades ambience
  await page.evaluate(() => { Object.assign(window.__audio.scene, { period: 'midday', hour: 12, visiblePeople: 40, visibleFloorMid: 2 }); window.__audio.push(); });
  await page.waitForTimeout(3000);
  const live = await sample(1500);
  await page.evaluate(() => { window.__audio.scene.paused = true; window.__audio.push(); });
  await page.waitForTimeout(3500);
  const paused = await sample(1500);
  check('pause fades ambience', paused.rms < live.rms * 0.7, `live=${live.rms.toFixed(4)} paused=${paused.rms.toFixed(4)}`);
  await page.evaluate(() => { window.__audio.scene.paused = false; window.__audio.push(); });

  // --- full mix, move every slider, mute ---
  await setVol({ music: 0.5, ambience: 0.6, sfx: 0.8, master: 0.8 });
  const sliders = await page.$$('input[type=range]');
  for (const s of sliders) {
    for (const f of [0, 1, 0.5]) {
      await s.evaluate((el, f2) => {
        const min = Number(el.min), max = Number(el.max);
        el.value = String(min + (max - min) * f2);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }, f);
    }
  }
  for (const id of ['c-incident-active', 'c-paused', 'c-incident-active', 'c-paused']) await page.click('#' + id);
  await page.waitForTimeout(500);
  for (const cue of cues) await page.click(`button[data-cue="${cue}"]`);
  await page.waitForTimeout(1500);
  const mix = await sample(1500);
  check('full mix audible and limited', mix.peak > 0.01 && mix.peak <= 1, `peak=${mix.peak.toFixed(3)} rms=${mix.rms.toFixed(4)}`);
  await page.click('#mute');
  await page.waitForTimeout(800);
  const m2 = await sample(800);
  check('mute silences output', m2.peak < 0.002, `peak=${m2.peak.toFixed(5)}`);
  await page.click('#mute');

  check('no console or page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  failed = true;
  console.log('FAIL  exception: ' + (e && e.stack ? e.stack : e));
} finally {
  await browser.close();
  await server.close();
}
const pass = results.filter((r) => r.ok).length;
console.log(`\nBROWSER VERIFY: ${pass}/${results.length} checks passed${failed ? ' (FAILURES)' : ''}`);
process.exit(failed ? 1 : 0);
