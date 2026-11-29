// Tuning probe (not part of the suite): TUNE=1 npx vitest run tests/sim/bot/tune.test.ts --silent=false
import { describe, it } from 'vitest';
import { runCompetent, runNaive } from './bot';

describe.skipIf(!process.env['TUNE'])('tuning probe', () => {
  it('charter 2 day by difficulty and seed', () => {
    const diffs = (process.env['DIFFS'] ?? 'tight,standard').split(',') as ('tight' | 'standard' | 'relaxed')[];
    for (const d of diffs) {
      const days: string[] = [];
      for (const seed of [1, 2, 3, 5]) {
        const r = runCompetent(seed, d, Number(process.env['DAYS'] ?? 24), 3);
        days.push(`${seed}:${r.charterDays[2] ?? '-'}${r.gameOver ? ' GAMEOVER' : ''}(min ${Math.min(...r.samples.map((x) => x.cash))})`);
      }
      console.log(`${d} charter2 day by seed: ${days.join('  ')}`);
    }
  }, 600_000);
  it('naive bot by difficulty', () => {
    for (const d of ['tight', 'standard'] as const) {
      const out: string[] = [];
      for (const seed of [1, 2, 3]) {
        const r = runNaive(seed, d, Number(process.env['NDAYS'] ?? 60), -1, Number(process.env['RESERVE'] ?? 130_000));
        const last = r.samples[r.samples.length - 1]!;
        out.push(`${seed}:${r.gameOver ? 'BANKRUPT d' + last.day : 'alive'}(cash ${last.cash}, min ${Math.min(...r.samples.map((x) => x.cash))}, mood ${last.avgMood})`);
      }
      console.log(`naive ${d}: ${out.join('  ')}`);
    }
  }, 600_000);
});

describe.skipIf(!process.env['TUNE_NAIVE'])('naive timeline', () => {
  it('prints samples', () => {
    const r = runNaive(Number(process.env['SEED'] ?? 1), (process.env['DIFF'] ?? 'tight') as 'tight', Number(process.env['NDAYS'] ?? 60), Number(process.env['FIX'] ?? -1));
    for (const [i, d] of r.samples.entries()) if (i % 3 === 0) console.log(`day ${d.day} cash ${d.cash} pop ${d.population} mood ${d.avgMood} rep ${d.reputation} floors ${d.floors} tenants ${d.tenants}/${d.tenants + d.vacant} wait ${d.waitMin} out ${d.moveOuts}`);
    console.log(r.gameOver);
  });
});

describe.skipIf(!process.env['TUNE_STRAT'])('strategies', () => {
  it('mixed vs single-room towers', () => {
    const days = Number(process.env['DAYS'] ?? 100);
    const variants: [string, Parameters<typeof runCompetent>[4]][] = [
      ['mixed', null],
      ['offices only', ['office_s', 'office_s', 'office_s', 'office_s', 'office_s', 'office_s']],
      ['apartments only', ['apartment', 'apartment', 'apartment', 'apartment', 'housekeeping']],
      ['shops only', ['shop', 'shop', 'shop', 'cafe', 'cafe']],
    ];
    const only = process.env['ONLY'];
    for (const [name, force] of variants) {
      if (only && !name.startsWith(only)) continue;
      const t0 = Date.now();
      const r = runCompetent(Number(process.env['SEED'] ?? 3), 'standard', days, 7, force, { service: process.env['NOSERVICE'] ? false : true, improvements: process.env['NOIMP'] ? false : true });
      const last = r.samples[r.samples.length - 1]!;
      const st = r.sim.state.stats;
      const wks = r.sim.state.ledger.weeks.slice(-3, -1);
      const op = (w: (typeof wks)[number]): number => w.income - w.byCategory.refund - w.byCategory.cheat - (w.expense - -Math.min(0, w.byCategory.construction) * 0 - -w.byCategory.construction * 0) + 0;
      void op;
      const opProfit = wks.length ? Math.round(wks.reduce((n, w) => n + (w.byCategory.rent + w.byCategory.hotel + w.byCategory.sales + w.byCategory.gym + w.byCategory.tickets + w.byCategory.parking + w.byCategory.clinic + w.byCategory.upkeep + w.byCategory.damage), 0) / wks.length) : 0;
      const wk = wks[0];
      console.log(`${name.padEnd(16)} day ${last.day}: pop ${last.population} (w ${st.workers} r ${st.residents} g ${st.guests} v ${last.visitors}) cash ${last.cash} opProfit/wk ${opProfit} (lastWeek net ${wk?.net}) mood ${last.avgMood} wait ${last.waitMin}m (day-100 wait ${r.samples[100]?.waitMin}m, day-60 ${r.samples[60]?.waitMin}m) dirtyHotel ${r.sim.state.rooms.filter((x) => x.dirty).length} floors ${last.floors} charters ${JSON.stringify(r.charterDays)} (${Math.round((Date.now() - t0) / 1000)}s) spent ${JSON.stringify(r.spent)} lantern ${r.sim.state.charter.festivalGrade}/${r.sim.state.charter.festivalScore} tries ${r.sim.state.charter.festivalTries}`);
    }
  }, 3_600_000);
});

// Weekly books of one game by category: TUNE_LEDGER=1 SEED=1 DAYS=180 [CARELESS=1] npx vitest run tests/sim/bot/tune.test.ts -t ledger --silent=false
describe.skipIf(!process.env['TUNE_LEDGER'])('weekly ledger', () => {
  it('prints the books', () => {
    const r = runCompetent(Number(process.env['SEED'] ?? 1), (process.env['DIFF'] ?? 'standard') as 'standard', Number(process.env['DAYS'] ?? 180), 7, null, { careless: !!process.env['CARELESS'], improvements: !process.env['NOIMP'] });
    const k = (n: number): string => `${Math.round(n / 1000)}k`.padStart(7);
    for (const w of r.sim.state.ledger.weeks) {
      const c = w.byCategory;
      const sales = c.sales + c.gym + c.tickets + c.parking + c.clinic;
      console.log(`wk ${String(w.index).padStart(2)} cash ${k(w.cash)} rent ${k(c.rent)} hotel ${k(c.hotel)} sales ${k(sales)} upkeep ${k(c.upkeep)} damage ${k(c.damage)} build ${k(c.construction + c.refund)} net ${k(w.net)}`);
    }
    if (process.env['SAMPLES']) for (const d of r.samples) if (d.day % 3 === 0 || r.samples.length <= 30) console.log(`day ${d.day} cash ${d.cash} pop ${d.population} mood ${d.avgMood} rep ${d.reputation} ch ${d.charter} floors ${d.floors} tenants ${d.tenants}/${d.tenants + d.vacant} wait ${d.waitMin}m out ${d.moveOuts}`);
    console.log(`charters ${JSON.stringify(r.charterDays)} spent ${JSON.stringify(r.spent)} min ${r.minCash} red ${r.maxDaysInRed}`);
  }, 3_600_000);
});
