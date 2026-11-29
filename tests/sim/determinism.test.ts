import { describe, expect, it } from 'vitest';
import { loadSim, SAVE_VERSION, SaveError, TICKS_PER_DAY } from '../../src/sim';
import type { SimWithEvents } from '../../src/sim';
import { must, newSim, run, smallTower } from './helpers';
import { checkInvariants } from './invariants';

function scripted(seed: number): SimWithEvents {
  const sim = newSim(seed);
  smallTower(sim, 6, 2);
  return sim;
}

/** A command script interleaved with ticks: [tickOffset, action]. */
function play(sim: SimWithEvents, days: number): void {
  for (let d = 0; d < days; d++) {
    run(sim, TICKS_PER_DAY / 2);
    if (d === 1) must(sim, { type: 'addCar', shaftId: sim.state.shafts[0]!.id });
    if (d === 2) sim.apply({ type: 'cheat', cheat: 'charter' });
    if (d === 3) sim.apply({ type: 'placeRoom', kind: 'shop', floor: 7, x: 30 });
    if (d === 4) sim.apply({ type: 'setLiftMode', shaftId: sim.state.shafts[0]!.id, period: 'midday', mode: 'lunch' });
    if (d === 5) sim.apply({ type: 'cheat', cheat: 'incident', incident: 'breakdown' });
    run(sim, TICKS_PER_DAY / 2);
  }
}

describe('determinism', () => {
  it('same seed + same commands => identical state after many days', () => {
    const a = scripted(1234);
    const b = scripted(1234);
    play(a, 10);
    play(b, 10);
    expect(a.serialize()).toEqual(b.serialize());
    expect(a.state.people.length).toBeGreaterThan(50);
  });

  it('different seeds diverge', () => {
    const a = scripted(1);
    const b = scripted(2);
    play(a, 3);
    play(b, 3);
    expect(a.serialize()).not.toEqual(b.serialize());
  });

  it('save/load mid-simulation continues identically', () => {
    const a = scripted(77);
    play(a, 3);
    run(a, 1234); // stop at an odd tick, mid-trip for many people
    const save = a.serialize();
    const b = loadSim(save);
    expect(b.serialize()).toEqual(save);
    expect(checkInvariants(b)).toEqual([]);
    play(a, 4);
    play(b, 4);
    expect(b.serialize()).toEqual(a.serialize());
  });

  it('round trip through JSON is lossless (no NaN/undefined, ids intact)', () => {
    const a = scripted(5);
    play(a, 2);
    const parsed = JSON.parse(a.serialize());
    expect(parsed.version).toBe(SAVE_VERSION);
    expect(JSON.stringify(parsed)).toEqual(a.serialize());
  });

  it('runs the migration hook for older save versions', async () => {
    const { MIGRATIONS } = await import('../../src/sim/save');
    const old = JSON.parse(scripted(8).serialize());
    old.version = 0;
    delete old.policies;
    MIGRATIONS[0] = (raw) => ({ ...raw, policies: { quietHours: false, staffOvertime: false, lobbyMusic: false } });
    try {
      const sim = loadSim(JSON.stringify(old));
      expect(sim.state.version).toBe(SAVE_VERSION);
      expect(sim.state.policies.quietHours).toBe(false);
      run(sim, 100);
    } finally {
      delete MIGRATIONS[0];
    }
  });

  it('loads a version 1 save (before commissions and Lantern grades) and upgrades it', () => {
    const old = JSON.parse(scripted(9).serialize());
    old.version = 1;
    delete old.commissions;
    delete old.charter.festivalGrade;
    delete old.charter.festivalTries;
    const sim = loadSim(JSON.stringify(old));
    expect(sim.state.version).toBe(SAVE_VERSION);
    expect(sim.state.commissions).toEqual([]);
    expect(sim.state.charter.festivalGrade).toBe('none');
    run(sim, 200);
    expect(checkInvariants(sim)).toEqual([]);
  });

  it('loadSim rejects bad saves with SaveError', () => {
    expect(() => loadSim('not json')).toThrow(SaveError);
    expect(() => loadSim('[]')).toThrow(SaveError);
    expect(() => loadSim('{"version": 99}')).toThrow(SaveError);
    const good = JSON.parse(scripted(3).serialize());
    good.slab = [];
    expect(() => loadSim(JSON.stringify(good))).toThrow(SaveError);
    const noVersion = JSON.parse(scripted(3).serialize());
    delete noVersion.version;
    expect(() => loadSim(JSON.stringify(noVersion))).toThrow(SaveError);
  });
});

describe('determinism at scale (bot-built tower)', () => {
  it('a bot game replays identically and survives save/load mid-run', async () => {
    const { CompetentBot } = await import('./bot/bot');
    const { createSim } = await import('../../src/sim');
    const play = (): SimWithEvents => {
      const sim = createSim({ seed: 4242, difficulty: 'standard', name: 'Det' });
      const bot = new CompetentBot(sim);
      bot.start();
      for (let t = 0; t < 21 * TICKS_PER_DAY; t++) {
        sim.step();
        if (sim.state.tick % 240 === 0) bot.think();
      }
      return sim;
    };
    const a = play();
    const b = play();
    expect(a.state.people.length).toBeGreaterThan(200);
    expect(b.serialize()).toEqual(a.serialize());
    const c = loadSim(a.serialize());
    run(a, 3 * TICKS_PER_DAY + 77);
    run(c, 3 * TICKS_PER_DAY + 77);
    expect(c.serialize()).toEqual(a.serialize());
    expect(checkInvariants(c)).toEqual([]);
  });
});
