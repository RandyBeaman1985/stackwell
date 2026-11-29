// Shared helpers for sim tests.
import { createSim, TICKS_PER_DAY, TICKS_PER_HOUR } from '../../src/sim';
import type { Command, CommandResult, Difficulty, SimEvent, SimWithEvents } from '../../src/sim';

export function newSim(seed = 1, difficulty: Difficulty = 'standard', debug = true): SimWithEvents {
  return createSim({ seed, difficulty, name: 'Test Tower', debug });
}

export function must(sim: SimWithEvents, cmd: Command): Extract<CommandResult, { ok: true }> {
  const r = sim.apply(cmd);
  if (!r.ok) throw new Error(`command failed: ${JSON.stringify(cmd)} -> ${r.reason}: ${r.text}`);
  return r;
}

export function run(sim: SimWithEvents, ticks: number, onEvent?: (e: SimEvent) => void): void {
  for (let i = 0; i < ticks; i++) {
    const ev = sim.step();
    if (onEvent) for (const e of ev) onEvent(e);
  }
}

export const runHours = (sim: SimWithEvents, h: number): void => run(sim, h * TICKS_PER_HOUR);
export const runDays = (sim: SimWithEvents, d: number): void => run(sim, d * TICKS_PER_DAY);

/** Lobby across the lot middle, stairs to floor 1, a lift 0..n with offices. */
export function smallTower(sim: SimWithEvents, floors = 4, cars = 2): { liftId: number } {
  if (floors > 4) must(sim, { type: 'cheat', cheat: 'money', amount: 200_000 * (floors - 4) });
  must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 30, w: 60 });
  const lift = must(sim, { type: 'placeShaft', kind: 'lift_local', x: 54, bottom: 0, top: floors, cars });
  for (let f = 1; f <= floors; f++) {
    for (const x of [30, 36, 42, 48]) must(sim, { type: 'placeRoom', kind: 'office_s', floor: f, x });
    must(sim, { type: 'placeRoom', kind: 'apartment', floor: f, x: 56 });
    must(sim, { type: 'placeRoom', kind: 'office_s', floor: f, x: 64 });
  }
  must(sim, { type: 'placeRoom', kind: 'cafe', floor: 0, x: 90 });
  return { liftId: lift.id };
}
