// Difficulty spread (BALANCE=1): how fast the competent bot reaches charter 2/3 per difficulty.
import { describe, it } from 'vitest';
import { runCompetent } from './bot';

describe.skipIf(!process.env['BALANCE'])('difficulty spread', () => {
  it('charter timing by difficulty', () => {
    for (const d of ['relaxed', 'standard', 'tight'] as const) {
      const r = runCompetent(5, d, 60, 4);
      const last = r.samples[r.samples.length - 1]!;
      console.log(`${d.padEnd(9)} charters ${JSON.stringify(r.charterDays)} day ${last.day} pop ${last.population} cash ${last.cash} minCash ${Math.min(...r.samples.map((x) => x.cash))} ${r.gameOver ?? ''}`);
    }
  }, 600_000);
});
