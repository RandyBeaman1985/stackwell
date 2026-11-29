// Performance benchmark: `npm run bench`. Skipped in the default test run.
import { describe, expect, it } from 'vitest';
import { TICKS_PER_DAY, TICKS_PER_HOUR, loadSim } from '../../src/sim';
import { newSim, run } from './helpers';
import { fullTower } from './towers';

const enabled = !!process.env['BENCH'];

describe.skipIf(!enabled)('benchmark', () => {
  it('steps a full tower with ~10,000 people in ≤ 3 ms on average', () => {
    const sim = newSim(99);
    const tb = performance.now();
    fullTower(sim);
    const buildMs = performance.now() - tb;
    // warm up: one day so schedules, visitors and caches settle
    run(sim, TICKS_PER_DAY);
    const s = sim.state;
    // top up with a visitor crowd so ≥ 10k people are simulated at once during the measured day
    const base = s.people.length;
    sim.apply({ type: 'cheat', cheat: 'crowd', amount: Math.max(0, 10_300 - base) });
    run(sim, 2 * TICKS_PER_HOUR);
    let peak = 0, inTower = 0;
    const times: number[] = [];
    const t0 = performance.now();
    for (let i = 0; i < TICKS_PER_DAY; i++) {
      if (i % (TICKS_PER_HOUR * 2) === 0 && s.people.length < 10_000) sim.apply({ type: 'cheat', cheat: 'crowd', amount: 10_200 - s.people.length });
      const a = performance.now();
      sim.step();
      times.push(performance.now() - a);
      peak = Math.max(peak, s.people.length);
      if (i % 60 === 0) inTower = Math.max(inTower, s.people.filter((p) => p.loc !== 'offsite').length);
    }
    const total = performance.now() - t0;
    times.sort((x, y) => x - y);
    const avg = times.reduce((x, y) => x + y, 0) / times.length;
    const p99 = times[Math.floor(times.length * 0.99)]!;
    const max = times[times.length - 1]!;
    console.log(JSON.stringify({
      buildMs: Math.round(buildMs), rooms: s.rooms.length, shafts: s.shafts.length, cars: s.shafts.reduce((n, sh) => n + sh.cars.length, 0),
      peoplePeak: peak, peopleInTowerPeak: inTower, population: s.stats.population, avgStepMs: +avg.toFixed(3), p99StepMs: +p99.toFixed(2), maxStepMs: +max.toFixed(2),
      dayMs: Math.round(total), avgMood: s.stats.avgMood, waitEma: +s.stats.waitEma.toFixed(1),
    }, null, 1));
    expect(peak).toBeGreaterThanOrEqual(10_000);
    expect(avg).toBeLessThanOrEqual(3);
    // a full-tower save loads (with every field validated) in well under a second
    const ts = performance.now();
    const save = sim.serialize();
    const serializeMs = performance.now() - ts;
    const tl = performance.now();
    const again = loadSim(save);
    const loadMs = performance.now() - tl;
    console.log(JSON.stringify({ saveMB: +(save.length / 1e6).toFixed(1), people: again.state.people.length, serializeMs: Math.round(serializeMs), loadMs: Math.round(loadMs) }));
    expect(loadMs).toBeLessThan(2000);
  });

  it('demolishing the busiest shaft at rush hour keeps the worst step under 8 ms (10k people)', () => {
    const sim = newSim(99);
    fullTower(sim);
    run(sim, TICKS_PER_DAY); // Monday 06:00 -> Tuesday 06:00
    const s = sim.state;
    // keep topping the tower up with visitors so ≥ 10k people are simulated when the shaft goes
    for (let i = 0; i < 4; i++) {
      sim.apply({ type: 'cheat', cheat: 'crowd', amount: Math.max(0, 10_300 - s.people.length) });
      run(sim, TICKS_PER_HOUR / 2);
    }
    sim.apply({ type: 'cheat', cheat: 'crowd', amount: Math.max(0, 10_600 - s.people.length) });
    run(sim, 10); // about 08:00: morning rush
    expect(s.people.length).toBeGreaterThanOrEqual(10_000);
    const load = (sh: (typeof s.shafts)[number]): number =>
      sh.queues.reduce((n, q) => n + q.up.length + q.down.length, 0) + sh.cars.reduce((n, c) => n + c.riders.length, 0);
    const busiest = s.shafts.filter((sh) => sh.kind !== 'lift_service').sort((a, b) => load(b) - load(a))[0]!;
    const affected = load(busiest);
    const times: number[] = [];
    const res = sim.apply({ type: 'demolishShaft', shaftId: busiest.id });
    expect(res.ok).toBe(true);
    for (let i = 0; i < 240; i++) {
      const a = performance.now();
      sim.step();
      times.push(performance.now() - a);
    }
    const worst = Math.max(...times);
    const avg = times.reduce((x, y) => x + y, 0) / times.length;
    console.log(JSON.stringify({ demolished: busiest.id, kind: busiest.kind, peopleAffected: affected, people: s.people.length, worstStepMs: +worst.toFixed(2), avgStepMs: +avg.toFixed(3), first5: times.slice(0, 5).map((x) => +x.toFixed(2)) }));
    expect(affected).toBeGreaterThan(20);
    expect(worst).toBeLessThan(8);
  });
});
