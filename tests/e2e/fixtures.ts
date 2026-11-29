// Saves for the late-game e2e specs, built in Node with the sim's debug cheats and imported through the app's
// importSave route (the same route the file import uses). The sim is deterministic, so these are stable.
import { createSim } from '../../src/sim';
import type { SimWithEvents } from '../../src/sim';
import { nextLanternStart } from '../../src/sim/lantern';
import { must, run, runDays, smallTower } from '../sim/helpers';
import { fullTower } from '../sim/towers';

export interface LateOpts {
  charter?: number; // 1..6 (debug cheats raise it)
  floors?: number;
  days?: number;
  /** book Lantern Night for the first Saturday 18:00 at least this many game days ahead (state.charter.festivalAt) */
  festivalInDays?: number;
  cars?: number;
  cash?: number;
  name?: string;
}

/** A small mixed tower, tenants in, a few days old, charter raised by cheat. */
export function lateTower(o: LateOpts = {}): SimWithEvents {
  const sim = createSim({ seed: 5, difficulty: 'relaxed', name: o.name ?? 'Late Tower', debug: true });
  smallTower(sim, o.floors ?? 6, o.cars ?? 3);
  for (let i = 1; i < (o.charter ?? 3); i++) must(sim, { type: 'cheat', cheat: 'charter' });
  must(sim, { type: 'cheat', cheat: 'money', amount: o.cash ?? 20_000_000 });
  must(sim, { type: 'cheat', cheat: 'fillTenants' });
  runDays(sim, o.days ?? 3);
  if (o.festivalInDays !== undefined) {
    const t = nextLanternStart(sim.state.tick + Math.max(0, Math.round(o.festivalInDays * 5760) - 3 * 5760));
    (sim.state as { charter: { festivalAt: number } }).charter.festivalAt = t;
  }
  return sim;
}

export const lateTowerSave = (o: LateOpts = {}): string => lateTower(o).serialize();

/** The 60-floor benchmark tower (about 5 MB of JSON): the size that overflowed localStorage. */
export function bigTowerSave(): string {
  const sim = createSim({ seed: 11, difficulty: 'relaxed', name: 'Big Tower', debug: true });
  fullTower(sim);
  for (let i = 0; i < 3; i++) must(sim, { type: 'cheat', cheat: 'crowd', amount: 4000 }); // ~12,000 people: about 5 MB of JSON
  run(sim, 200);
  return sim.serialize();
}

/** A version 1 save (before commissions and festival grades existed): drop what v2 added and stamp version 1. */
export function v1Save(): string {
  const sim = lateTower({ charter: 2, days: 1, name: 'Old Tower' });
  const raw = JSON.parse(sim.serialize()) as Record<string, unknown>;
  raw['version'] = 1;
  delete raw['commissions'];
  const ch = raw['charter'] as Record<string, unknown>;
  delete ch['festivalGrade'];
  delete ch['festivalTries'];
  return JSON.stringify(raw);
}
