// Balance runs. The long runs are behind BALANCE=1 (`npm run balance`, ~5 minutes).
import { describe, expect, it } from 'vitest';
import { runCompetent, runNaive } from './bot';
import type { BotResult } from './bot';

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
