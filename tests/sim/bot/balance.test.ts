// Balance runs. The long runs are behind BALANCE=1 (`npm run balance`, ~15 minutes on 12+ cores: the
// 8-seed matrix fans out to child processes, see matrix.ts).
import { describe, expect, it } from 'vitest';
import { runCompetent, runNaive } from './bot';
import type { BotResult } from './bot';
import { rollup, runMatrix, table } from './matrix';
import type { Job, Profile, RunSummary } from './matrix';
import type { Difficulty } from '../../../src/sim';

const long = !!process.env['BALANCE'];

function print(r: BotResult, every = 1): void {
  console.log(`== ${r.kind} seed ${r.seed} ${r.difficulty}: charters at day ${JSON.stringify(r.charterDays)} ${r.gameOver ?? ''}`);
  for (const [i, d] of r.samples.entries()) {
    if (i % every !== 0 && i !== r.samples.length - 1) continue;
    console.log(`${d.label.padEnd(20)} cash ${String(d.cash).padStart(9)} pop ${String(d.population).padStart(5)} mood ${d.avgMood} rep ${d.reputation} ch ${d.charter} floors ${d.floors} tenants ${d.tenants}/${d.tenants + d.vacant} people ${d.people} wait ${d.waitMin}m out ${d.moveOuts}`);
  }
}

describe('balance (quick)', () => {
  it('competent bot reaches charter 2 within two weeks on Standard (3 seeds)', () => {
    for (const seed of [1, 2, 3]) {
      const r = runCompetent(seed, 'standard', 16, 3);
      if (process.env['BOTLOG']) { print(r); console.log(r.log.join('\n')); }
      console.log(`seed ${seed}: charter 2 on day ${r.charterDays[2]}`);
      expect(r.gameOver).toBeNull();
      expect(r.charterDays[2]).toBeDefined();
      expect(r.charterDays[2]!).toBeGreaterThanOrEqual(4);
      expect(r.charterDays[2]!).toBeLessThanOrEqual(14);
      // money is tight early: the bot never sits on a big pile in week 1
      expect(Math.min(...r.samples.slice(0, 6).map((d) => d.cash))).toBeLessThan(200_000);
    }
  });

  it('Tight is demanding but charter 2 lands around day 12-16 for the competent bot (3 seeds)', () => {
    for (const seed of [1, 2, 3]) {
      const r = runCompetent(seed, 'tight', 20, 3);
      console.log(`tight seed ${seed}: charter 2 on day ${r.charterDays[2]}, lowest cash ${Math.min(...r.samples.map((d) => d.cash))}`);
      expect(r.gameOver).toBeNull();
      expect(r.charterDays[2]).toBeDefined();
      expect(r.charterDays[2]!).toBeGreaterThanOrEqual(11);
      expect(r.charterDays[2]!).toBeLessThanOrEqual(16);
      // slower than Standard on the same seed
      expect(r.charterDays[2]!).toBeGreaterThan(runCompetent(seed, 'standard', 12, 3).charterDays[2]! + 3);
    }
  });

  it('naive lift planning hurts within a month (quick)', () => {
    const r = runNaive(1, 'standard', 27);
    const worst = Math.min(...r.samples.map((d) => d.avgMood));
    expect(worst).toBeLessThan(35);
    expect(r.samples[r.samples.length - 1]!.moveOuts).toBeGreaterThan(0);
  });

  it('careless building can fail: the naive bot goes bankrupt on Standard, but Relaxed forgives it (quick)', () => {
    const std = runNaive(1, 'standard', 70);
    expect(std.gameOver).not.toBeNull();
    const relaxed = runNaive(1, 'relaxed', 70);
    expect(relaxed.gameOver).toBeNull();
  });
});

// Ad-hoc matrix for tuning: MATRIX=competent:standard:120,careless:standard:70 SEEDS=1-8 npx vitest run tests/sim/bot/balance.test.ts --silent=false
describe.skipIf(!process.env['MATRIX'])('balance matrix (ad hoc)', () => {
  it('runs the requested profiles', async () => {
    const [a, b] = (process.env['SEEDS'] ?? '1-8').split('-').map(Number);
    const seeds = Array.from({ length: (b ?? a!) - a! + 1 }, (_, i) => a! + i);
    const jobs: Job[] = [];
    for (const spec of process.env['MATRIX']!.split(',')) {
      const [profile, difficulty, days] = spec.split(':');
      for (const seed of seeds) jobs.push({ profile: profile as Profile, difficulty: difficulty as Difficulty, seed, days: Number(days) });
    }
    const rows = await runMatrix(jobs);
    console.log(table(rows));
    console.log(rollup(rows));
  }, 7_200_000);
});

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const median = (xs: number[]): number => { const a = [...xs].sort((p, q) => p - q); return a[Math.floor(a.length / 2)]!; };

describe.skipIf(!long)('balance matrix (8 seeds per profile)', () => {
  it('careless building fails, competent play reaches High-Rise without a death spiral, Relaxed forgives, Tight is tighter', async () => {
    const plan: [Profile, Difficulty, number][] = [
      ['competent', 'standard', 200], ['hoarder', 'standard', 200], ['careless', 'standard', 100], ['naive', 'standard', 100],
      ['competent', 'tight', 200], ['careless', 'tight', 100], ['naive', 'tight', 100],
      ['competent', 'relaxed', 160], ['careless', 'relaxed', 100],
    ];
    const jobs: Job[] = plan.flatMap(([profile, difficulty, days]) => SEEDS.map((seed) => ({ profile, difficulty, seed, days })));
    const rows = await runMatrix(jobs);
    console.log(table(rows));
    console.log(rollup(rows));
    const pick = (p: Profile, d: Difficulty): RunSummary[] => rows.filter((r) => r.profile === p && r.difficulty === d);
    const failed = (r: RunSummary): boolean => r.bankruptDay !== null || r.charter < 3;
    const ch4Day = (g: RunSummary[]): number => median(g.map((r) => r.charterDays[4] ?? Infinity));

    // Standard: careless and naive towers go bankrupt or stall short of Mid-Rise
    expect(pick('careless', 'standard').filter(failed).length).toBeGreaterThanOrEqual(6);
    expect(pick('naive', 'standard').filter(failed).length).toBeGreaterThanOrEqual(6);
    // ...while the competent bot reaches High-Rise, never sees a red day end twice in a row, never goes under
    const comp = pick('competent', 'standard');
    expect(comp.filter((r) => r.charter >= 4).length).toBeGreaterThanOrEqual(6);
    for (const r of comp) {
      expect(r.bankruptDay).toBeNull();
      expect(r.maxDaysInRed).toBeLessThanOrEqual(1);
    }
    // late game: money is still short at Landmark, and the surplus after it goes into improvements
    for (const r of comp) {
      if (r.cashAtCharter[5] !== undefined) expect(r.cashAtCharter[5]).toBeLessThan(5_000_000);
      expect(r.spent).toBeGreaterThan(10_000_000);
    }
    // a tower that never spends piles up money far more slowly than before (day 182 used to be $72-78M)
    const hoard = pick('hoarder', 'standard');
    expect(median(hoard.map((r) => r.endCash))).toBeLessThan(55_000_000);
    expect(median(hoard.map((r) => r.opProfit))).toBeLessThan(6_000_000);

    // Relaxed forgives: the competent bot is faster, the careless one survives and still makes Mid-Rise
    const relaxed = pick('competent', 'relaxed');
    for (const r of relaxed) { expect(r.bankruptDay).toBeNull(); expect(r.charter).toBeGreaterThanOrEqual(4); }
    expect(ch4Day(relaxed)).toBeLessThan(ch4Day(comp));
    const carelessRelaxed = pick('careless', 'relaxed');
    for (const r of carelessRelaxed) expect(r.bankruptDay).toBeNull();
    expect(carelessRelaxed.filter((r) => r.charter >= 3).length).toBeGreaterThanOrEqual(6);

    // Tight is clearly tighter, but still fair to a competent player
    const tight = pick('competent', 'tight');
    expect(tight.filter((r) => r.charter >= 4).length).toBeGreaterThanOrEqual(6);
    for (const r of tight) { expect(r.bankruptDay).toBeNull(); expect(r.maxDaysInRed).toBeLessThanOrEqual(1); }
    expect(ch4Day(tight)).toBeGreaterThanOrEqual(ch4Day(comp) + 10);
    expect(pick('careless', 'tight').filter(failed).length).toBeGreaterThanOrEqual(6);
    expect(pick('naive', 'tight').filter(failed).length).toBeGreaterThanOrEqual(6);
  }, 3_600_000);
});

describe.skipIf(!long)('balance (long)', () => {
  it('competent bot long game on Standard', () => {
    const r = runCompetent(Number(process.env['SEED'] ?? 1), 'standard', Number(process.env['DAYS'] ?? 280));
    print(r, 3);
    console.log(r.log.join('\n'));
  }, 3_600_000);
  it('single-room strategies do not beat a mixed tower', () => {
    const days = Number(process.env['STRAT_DAYS'] ?? 120);
    const variants: [string, Parameters<typeof runCompetent>[4]][] = [
      ['mixed', null],
      ['studio offices only', ['office_s', 'office_s', 'office_s', 'office_s', 'office_s', 'office_s']],
      ['apartments only', ['apartment', 'apartment', 'apartment', 'apartment', 'housekeeping']],
      ['shops only', ['shop', 'shop', 'shop', 'cafe', 'cafe']],
    ];
    // weekly operating profit (customer income and rent less upkeep and damage) over the last two full weeks
    const opProfit = (r: BotResult): number => {
      const wks = r.sim.state.ledger.weeks.slice(-3, -1);
      return wks.reduce((n, w) => n + w.byCategory.rent + w.byCategory.hotel + w.byCategory.sales + w.byCategory.gym + w.byCategory.tickets + w.byCategory.parking + w.byCategory.clinic + w.byCategory.upkeep + w.byCategory.damage, 0) / Math.max(1, wks.length);
    };
    const profits: Record<string, number> = {};
    for (const [name, force] of variants) {
      const r = runCompetent(3, 'standard', days, 7, force);
      const last = r.samples[r.samples.length - 1]!;
      const st = r.sim.state.stats;
      profits[name] = opProfit(r);
      console.log(`${name.padEnd(22)} day ${last.day}: pop ${last.population} (workers ${st.workers}, residents ${st.residents}, guests ${st.guests}, visitors ${last.visitors}) cash ${last.cash} operating profit/week ${Math.round(profits[name]!)} mood ${last.avgMood} charter ${last.charter} charters ${JSON.stringify(r.charterDays)}`);
    }
    // the mixed tower is the best economy as well as the best progression
    for (const name of Object.keys(profits)) if (name !== 'mixed') expect(profits['mixed']!).toBeGreaterThan(profits[name]! * 1.3);
  }, 3_600_000);
  it('naive bot: bad lifts hurt, fixing them recovers', () => {
    const r = runNaive(1, 'standard', 49, 28);
    print(r);
    console.log(r.log.join('\n'));
  }, 600_000);
});
