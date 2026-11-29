// No requirement or penalty may bite before the room that fixes it is unlocked; money text has a currency sign.
import { describe, expect, it } from 'vitest';
import { ROOM_DEFS } from '../../src/sim';
import { must, newSim, runDays } from './helpers';

describe('locked fixes are never held against the tower', () => {
  it('a charter-1 tall-first tower gets no power cuts, no advice about plants, and no parking/clinic/grocer complaints', () => {
    const sim = newSim(4, 'standard', true);
    must(sim, { type: 'cheat', cheat: 'money', amount: 2_000_000 });
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 30, w: 50 });
    must(sim, { type: 'placeShaft', kind: 'lift_local', x: 54, bottom: 0, top: 15, cars: 3 });
    for (let f = 1; f <= 15; f++) {
      for (const x of [30, 36, 42, 48]) must(sim, { type: 'placeRoom', kind: 'office_s', floor: f, x });
      must(sim, { type: 'placeRoom', kind: 'apartment', floor: f, x: 56 });
    }
    must(sim, { type: 'cheat', cheat: 'fillTenants' });
    const kinds = new Set<string>();
    for (let d = 0; d < 21; d++) {
      runDays(sim, 1);
      if (sim.state.charter.level > 1) break; // from charter 2 the plant room is available and the warnings are fair
      expect(sim.state.incidents.some((i) => i.kind === 'outage')).toBe(false);
      expect(sim.query.advice(50).some((a) => a.code === 'unpowered')).toBe(false);
      for (const p of sim.state.people) for (const m of p.moods) kinds.add(m.text);
    }
    expect([...kinds].filter((t) => /parking|clinic|power cut/i.test(t))).toEqual([]);
    for (const r of sim.state.rooms) {
      const rep = sim.query.roomReport(r.id);
      if (!rep) continue;
      for (const p of rep.problems.filter((x) => x.code === 'missingAmenity')) expect(p.text).not.toMatch(/grocer|parking|gym|diner/);
    }
  });

  it('each amenity is only wanted once the room that provides it is unlocked', () => {
    const provider = { parking: 'parking', grocer: 'grocer', garden: 'garden', gym: 'gym', restaurant: 'diner' } as const;
    const sim = newSim(1);
    must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 30, w: 40 });
    for (let level = 1; level <= 4; level++) {
      for (const r of sim.state.rooms) {
        const def = ROOM_DEFS[r.kind];
        const rep = sim.query.roomReport(r.id)!;
        for (const [a, kind] of Object.entries(provider)) {
          if (ROOM_DEFS[kind].charter > level && def.wants.includes(a as never)) expect(rep.problems.some((p) => p.code === 'missingAmenity' && p.text.includes(a === 'restaurant' ? 'diner' : a === 'garden' ? 'garden' : a))).toBe(false);
        }
      }
      must(sim, { type: 'cheat', cheat: 'charter' });
    }
  });

  it('money in sim-authored text carries a $', () => {
    const sim = newSim(1);
    const r = must(sim, { type: 'placeRoom', kind: 'concourse', floor: 0, x: 30, w: 20 });
    expect(r.text).toMatch(/\$[\d,]+/);
    expect(sim.undo()).toMatchObject({ ok: true, text: expect.stringMatching(/refunded \$[\d,]+/) });
  });
});
