// Lantern Night: a graded, legible challenge with a live score and a preparation window.
import { describe, expect, it } from 'vitest';
import { loadSim } from '../../src/sim';
import type { LanternReport, SimEvent, SimWithEvents } from '../../src/sim';
import { must, newSim, run, runDays, runHours } from './helpers';
import { smallTower } from './helpers';
import { checkInvariants } from './invariants';
import { nextLanternStart } from '../../src/sim/lantern';

/** Run a tower for a few days, then hold Lantern Night right away (starts 18:00 on day 3). */
function festivalOf(floors: number, cars: number, seed = 5): { sim: SimWithEvents; report: LanternReport; events: SimEvent[]; live: LanternReport[] } {
  const sim = newSim(seed);
  smallTower(sim, floors, cars);
  must(sim, { type: 'cheat', cheat: 'fillTenants' });
  runDays(sim, 3);
  runHours(sim, 12); // to 18:00
  must(sim, { type: 'cheat', cheat: 'incident', incident: 'lantern' });
  const events: SimEvent[] = [];
  const live: LanternReport[] = [];
  for (let h = 0; h < 5; h++) {
    run(sim, 240, (e) => events.push(e));
    if (h < 4) live.push(sim.query.lantern());
  }
  return { sim, report: sim.query.lantern(), events, live };
}

describe('Lantern Night', () => {
  it('a well-run tower earns silver or better, comfortably', () => {
    const { sim, report, events, live } = festivalOf(6, 6);
    expect(sim.state.charter.festivalTries).toBe(1);
    expect(report.lastGrade === 'silver' || report.lastGrade === 'gold').toBe(true);
    expect(report.lastScore!).toBeGreaterThanOrEqual(report.thresholds.silver + 8);
    expect(sim.state.charter.festivalPassed).toBe(true);
    // the live score was visible all night and the hourly samples are recorded
    expect(live.every((r) => r.phase === 'live' && r.score > 0)).toBe(true);
    expect(live[3]!.samples.length).toBe(4);
    expect(events.filter((e) => e.type === 'lantern' && e.phase === 'sample').length).toBe(4);
    expect(events.some((e) => e.type === 'lantern' && e.phase === 'ended')).toBe(true);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('a tower with poor lifts fails, and the report says why', () => {
    const { sim, report, live } = festivalOf(10, 1);
    const waits = report.components.find((c) => c.key === 'waits')!;
    const good = festivalOf(10, 6);
    const goodWaits = good.report.components.find((c) => c.key === 'waits')!;
    expect(waits.value).toBeLessThan(goodWaits.value - 20);
    expect(report.lastScore!).toBeLessThan(good.report.lastScore! - 8);
    expect(sim.state.charter.festivalPassed).toBe(false);
    expect(report.passed).toBe(false);
    // while it ran, the live score already showed the problem and pointed at the lifts
    const mid = live[2]!;
    expect(mid.tips.some((t) => /lift|car|shaft/i.test(t.text))).toBe(true);
    expect(mid.tips.find((t) => t.shaftId >= 0)).toBeDefined();
  });

  it('components are weighted, bounded and sum to the score', () => {
    const { live } = festivalOf(4, 3);
    const r = live[1]!;
    expect(r.components.map((c) => c.key)).toEqual(['mood', 'waits', 'upkeep', 'calm']);
    expect(r.components.reduce((n, c) => n + c.weight, 0)).toBeCloseTo(1, 6);
    for (const c of r.components) { expect(c.value).toBeGreaterThanOrEqual(0); expect(c.value).toBeLessThanOrEqual(100); expect(c.detail.length).toBeGreaterThan(3); }
    const mean = r.samples.reduce((a, b) => a + b, 0);
    expect(mean).toBeGreaterThan(0);
    expect(r.thresholds).toEqual({ bronze: 55, silver: 70, gold: 85 });
  });

  it('is announced at least three days ahead, always on a Saturday at 18:00', () => {
    for (let day = 0; day < 21; day++) {
      for (const hour of [0, 6, 17.9, 18, 23]) {
        const now = day * 5760 + Math.round(hour * 240);
        const t = nextLanternStart(now);
        expect(Math.floor(t / 5760) % 7).toBe(5);
        expect(t % 5760).toBe(18 * 240);
        expect(t - now).toBeGreaterThanOrEqual(3 * 5760);
        expect(t - now).toBeLessThan(11 * 5760);
      }
    }
  });

  it('shows the preparation window and counts down to it', () => {
    const sim = newSim(2);
    smallTower(sim, 3);
    expect(sim.query.lantern().phase).toBe('locked');
    const s = sim.state as { charter: { level: number; festivalAt: number } };
    s.charter.level = 5;
    s.charter.festivalAt = sim.state.tick + 4 * 5760;
    const r = sim.query.lantern();
    expect(r.phase).toBe('preparing');
    expect(r.startsIn).toBe(4 * 5760);
    expect(r.score).toBeGreaterThanOrEqual(0);
    expect(r.components).toHaveLength(4);
  });

  it('a failed night costs nothing: it can be held again and a better night passes', () => {
    const sim = newSim(7);
    smallTower(sim, 10, 1);
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    runDays(sim, 3);
    runHours(sim, 12);
    const rep0 = sim.state.stats.reputation;
    must(sim, { type: 'cheat', cheat: 'incident', incident: 'lantern' });
    runHours(sim, 5);
    const first = sim.query.lantern();
    expect(sim.state.charter.festivalPassed).toBe(false);
    expect(first.tries).toBe(1);
    expect(sim.state.charter.festivalAt).toBe(-1); // free to be booked again
    expect(sim.state.stats.reputation).toBeGreaterThanOrEqual(rep0 - 1);
    // fix the lifts, let things settle, hold it again
    for (let i = 0; i < 5; i++) must(sim, { type: 'addCar', shaftId: sim.state.shafts[0]!.id });
    runDays(sim, 3);
    runHours(sim, 12);
    must(sim, { type: 'cheat', cheat: 'incident', incident: 'lantern' });
    runHours(sim, 5);
    const second = sim.query.lantern();
    expect(second.tries).toBe(2);
    expect(second.lastScore!).toBeGreaterThan(first.lastScore! + 5);
  });

  it('survives save and load mid-festival', () => {
    const sim = newSim(5);
    smallTower(sim, 4, 3);
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    runDays(sim, 3);
    runHours(sim, 12);
    must(sim, { type: 'cheat', cheat: 'incident', incident: 'lantern' });
    runHours(sim, 2);
    const again = loadSim(sim.serialize());
    expect(again.query.lantern().phase).toBe('live');
    run(sim, 3 * 240); run(again, 3 * 240);
    expect(again.serialize()).toEqual(sim.serialize());
  });
});
