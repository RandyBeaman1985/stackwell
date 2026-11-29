import { describe, expect, it } from 'vitest';
import { buildScene, cueForCommand, cuesForEvents, gainFor, panFor } from '../../src/app/audioGlue';
import { createSim } from '../../src/sim';
import type { SimEvent } from '../../src/sim';

const vp = { x0: 40, x1: 80, floor0: 0, floor1: 10, zoom: 1 };
const sim = () => {
  const s = createSim({ seed: 1, difficulty: 'relaxed', name: 't', debug: true });
  s.apply({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 });
  s.apply({ type: 'placeShaft', kind: 'lift_local', x: 70, bottom: 0, top: 3, cars: 1 });
  s.apply({ type: 'placeRoom', kind: 'office_s', floor: 1, x: 46 });
  return s;
};

describe('pan and gain', () => {
  it('maps tile x to -1..1 across the viewport', () => {
    expect(panFor(40, vp)).toBeCloseTo(-0.9);
    expect(panFor(60, vp)).toBeCloseTo(0);
    expect(panFor(80, vp)).toBeCloseTo(0.9);
    expect(panFor(5, vp)).toBe(-0.9);
    expect(panFor(60, null)).toBe(0);
  });
  it('is quieter off screen', () => {
    expect(gainFor(3, 60, vp)).toBe(1);
    expect(gainFor(3, 110, vp)).toBeLessThan(1);
    expect(gainFor(30, 60, vp)).toBeLessThan(1);
  });
});

describe('command cues', () => {
  it('chooses by command type and outcome', () => {
    const ok = { ok: true as const, cost: 1, id: 1, text: '' };
    const no = { ok: false as const, reason: 'cash' as const, text: '' };
    expect(cueForCommand({ type: 'placeRoom', kind: 'cafe', floor: 0, x: 0 }, ok, 'ui')?.cue).toBe('build.place');
    expect(cueForCommand({ type: 'placeRoom', kind: 'hall', floor: 1, x: 0 }, ok, 'ui')?.cue).toBe('build.placeBig');
    expect(cueForCommand({ type: 'demolishRoom', roomId: 1 }, ok, 'ui')?.cue).toBe('build.demolish');
    expect(cueForCommand({ type: 'placeRoom', kind: 'cafe', floor: 0, x: 0 }, no, 'canvas')?.cue).toBe('build.invalid');
    expect(cueForCommand({ type: 'setRent', roomIds: [1], level: 'fair' }, no, 'ui')?.cue).toBe('ui.error');
    expect(cueForCommand({ type: 'setLiftMode', shaftId: 1, period: 'night', mode: 'off' }, ok, 'ui')?.cue).toBe('ui.toggle');
    expect(cueForCommand({ type: 'rename', target: 'tower', id: 0, name: 'x' }, ok, 'ui')).toBeNull();
  });
});

describe('event cues', () => {
  it('maps sim events to cues with pan from the room position', () => {
    const s = sim();
    const room = s.state.rooms.find((r) => r.kind === 'office_s')!;
    const shaft = s.state.shafts[0]!;
    const events: SimEvent[] = [
      { type: 'tenantIn', roomId: room.id, tenant: 'A' },
      { type: 'liftArrived', shaftId: shaft.id, carId: 1, floor: 1 },
      { type: 'charter', level: 2, name: 'Corner Block' },
      { type: 'day', day: 1, weekday: 'Tue' },
      { type: 'week', week: 2 },
    ];
    const cues = cuesForEvents(events, s, vp);
    expect(cues.map((c) => c.cue)).toEqual(['tenant.moveIn', 'lift.ding', 'charter.earned', 'time.newDay', 'money.rentDay']);
    expect(cues[0]!.opts!.pan!).toBeLessThan(0); // office at x=46..52, left of centre (60)
    expect(cues[1]!.opts!.pan!).toBeGreaterThan(0.5); // shaft at x=70
  });

  it('plays the final fanfare for the last charter and maps incidents', () => {
    const s = sim();
    const cues = cuesForEvents([
      { type: 'charter', level: 6, name: 'Beacon of the City' },
      { type: 'incidentStart', incidentId: 1, kind: 'fire', floor: 2, text: 'fire' },
      { type: 'incidentEnd', incidentId: 1, kind: 'fire', floor: 2, outcome: 'ok' },
    ], s, null);
    expect(cues.map((c) => c.cue)).toEqual(['charter.final', 'incident.fire', 'incident.resolved']);
  });

  it('thins repeated noisy events and caps the total', () => {
    const s = sim();
    const shaft = s.state.shafts[0]!;
    const events: SimEvent[] = [];
    for (let i = 0; i < 50; i++) events.push({ type: 'liftArrived', shaftId: shaft.id, carId: 1, floor: i % 3 });
    for (let i = 0; i < 50; i++) events.push({ type: 'tenantIn', roomId: 1, tenant: 'x' });
    const cues = cuesForEvents(events, s, vp, 6);
    expect(cues.filter((c) => c.cue === 'lift.ding')).toHaveLength(1);
    expect(cues.filter((c) => c.cue === 'tenant.moveIn')).toHaveLength(1);
  });

  it('notifications map by severity, and do not double up with incident starts', () => {
    const s = sim();
    const note = (severity: 'info' | 'good' | 'warn' | 'bad') => ({ type: 'notification' as const, note: { id: 1, tick: 0, severity, text: '', floor: null, x: null, roomId: -1, shaftId: -1 } });
    expect(cuesForEvents([note('bad')], s, null).map((c) => c.cue)).toEqual(['alert.danger']);
    expect(cuesForEvents([note('warn')], s, null).map((c) => c.cue)).toEqual(['alert.warning']);
    expect(cuesForEvents([note('info')], s, null)).toEqual([]);
    const both = cuesForEvents([{ type: 'incidentStart', incidentId: 1, kind: 'outage', floor: 3, text: '' }, note('bad')], s, null);
    expect(both.map((c) => c.cue)).toEqual(['incident.outage']);
  });
});

describe('audio scene', () => {
  it('describes the clock, speed, pause and visibility', () => {
    const s = sim();
    const view = { paused: true, speed: 2, screen: 'game' } as never;
    const scene = buildScene(s, view, vp);
    expect(scene).toMatchObject({ period: 'morning', paused: true, speed: 2, zoom: 1, incidentActive: false, visibleFloorMid: 5 });
    expect(buildScene(s, { ...(view as object), screen: 'title', paused: false } as never, null).paused).toBe(true);
  });
});
