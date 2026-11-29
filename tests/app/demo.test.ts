import { describe, expect, it } from 'vitest';
import { createSim } from '../../src/sim';
import { buildDemoTower, DEMO_PLAN_LENGTH } from '../../src/app/demo';

describe('demo tower', () => {
  it('builds every planned piece', () => {
    const sim = createSim({ seed: 1, difficulty: 'relaxed', name: 'd', debug: true });
    const ok = buildDemoTower(sim);
    expect(sim.state.rooms.length).toBeGreaterThan(12);
    expect(ok).toBe(DEMO_PLAN_LENGTH);
  });
});
