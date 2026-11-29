// A small deterministic tower used as the live backdrop of the title screen.
import type { Command, SimWithEvents } from '../sim';

const PLAN: Command[] = [
  { type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 },
  { type: 'placeRoom', kind: 'cafe', floor: 0, x: 74 },
  { type: 'placeShaft', kind: 'lift_local', x: 58, bottom: 0, top: 6, cars: 2 },
];
for (let f = 1; f <= 6; f++) {
  PLAN.push({ type: 'placeRoom', kind: f === 1 || f === 4 ? 'cafe' : 'office_s', floor: f, x: 46 });
  PLAN.push({ type: 'placeRoom', kind: 'office_s', floor: f, x: 52 });
  PLAN.push({ type: 'placeRoom', kind: 'apartment', floor: f, x: 60 });
}

/** Builds the demo tower and fills it with tenants. Returns how many commands succeeded. */
export function buildDemoTower(sim: SimWithEvents): number {
  let ok = 0;
  for (const cmd of PLAN) {
    if (sim.apply(cmd).ok) ok++;
  }
  sim.apply({ type: 'cheat', cheat: 'fillTenants' });
  sim.drainEvents();
  return ok;
}
export const DEMO_PLAN_LENGTH = PLAN.length;
