import { describe, expect, it } from 'vitest';
import type { Advice } from '../../src/sim';
import { createSim } from '../../src/sim';
import { adviceTarget, pickAdvice } from '../../src/ui/advisor';
import { minimapLayout } from '../../src/ui/minimap';

const mk = () => createSim({ seed: 9, difficulty: 'standard', name: 't', debug: true });

const adv = (over: Partial<Advice> & { key: string }): Advice => ({
  code: 'longWaits', severity: 'warn', impact: 10, text: 'x', target: { roomId: -1, shaftId: -1, floor: null, x: null }, ...over,
});

describe('advisor (sim.query.advice)', () => {
  it('the sim says nothing about a healthy new tower, so the chip stays quiet', () => {
    const sim = mk();
    sim.apply({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 20 });
    expect(pickAdvice(sim.query.advice(8), new Map(), 0)).toEqual([]);
  });

  it('shows a cut-off room as the top problem, with a target to jump to', () => {
    const sim = mk();
    sim.apply({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 20 });
    sim.apply({ type: 'placeRoom', kind: 'office_s', floor: 1, x: 46 }); // no lift or stairs
    const list = pickAdvice(sim.query.advice(8), new Map(), 0);
    expect(list[0]?.code).toBe('unreachable');
    expect(adviceTarget(list[0]!)).toMatchObject({ kind: 'room' });
  });

  it('keeps only warnings and problems, worst first, capped at five', () => {
    const many = [adv({ key: 'a', severity: 'info' }), adv({ key: 'b', severity: 'bad' }), adv({ key: 'c' }), adv({ key: 'd' }), adv({ key: 'e' }), adv({ key: 'f' }), adv({ key: 'g' }), adv({ key: 'h', severity: 'good' })];
    const picked = pickAdvice(many, new Map(), 0);
    expect(picked.map((a) => a.key)).toEqual(['b', 'c', 'd', 'e', 'f']);
  });

  it('hides a dismissed item until its timer runs out', () => {
    const list = [adv({ key: 'a' }), adv({ key: 'b' })];
    const dismissed = new Map([['a', 5000]]);
    expect(pickAdvice(list, dismissed, 1000).map((a) => a.key)).toEqual(['b']);
    expect(pickAdvice(list, dismissed, 5000).map((a) => a.key)).toEqual(['a', 'b']);
  });

  it('targets a room before a shaft before a tile, and nothing when there is no place', () => {
    expect(adviceTarget(adv({ key: 'a', target: { roomId: 4, shaftId: 2, floor: 3, x: 9 } }))).toEqual({ kind: 'room', id: 4 });
    expect(adviceTarget(adv({ key: 'a', target: { roomId: -1, shaftId: 2, floor: 3, x: 9 } }))).toEqual({ kind: 'shaft', id: 2, floor: 3 });
    expect(adviceTarget(adv({ key: 'a', target: { roomId: -1, shaftId: -1, floor: 3, x: null } }))).toEqual({ kind: 'tile', floor: 3, x: 60 });
    expect(adviceTarget(adv({ key: 'a' }))).toBeNull();
  });
});

describe('minimap layout', () => {
  it('crops to the built height and round-trips pixels', () => {
    const sim = mk();
    sim.apply({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 });
    const empty = minimapLayout(sim.state, 200, 150);
    expect(empty.hi - empty.lo).toBeGreaterThanOrEqual(15);
    for (let f = 1; f <= 20; f++) { sim.apply({ type: 'placeShaft', kind: 'lift_local', x: 58, bottom: 0, top: Math.min(20, f), cars: 1 }); }
    const l = minimapLayout({ rooms: [{ floor: 40, h: 1 }] as never, shafts: [] }, 200, 150);
    expect(l.hi).toBeGreaterThanOrEqual(45);
    const p = l.at(l.px(60), l.py(10) + 1);
    expect(Math.round(p.x)).toBe(60);
    expect(Math.round(p.floor)).toBeGreaterThanOrEqual(9);
  });
});
