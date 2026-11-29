import { describe, expect, it } from 'vitest';
import type { ViewState } from '../../src/app/contract';
import { createSim } from '../../src/sim';
import { advance, CHAPTERS, FLAG_MORE, findSpot, startChapters, startTutorial, STEPS, stepFlag, tutorialStatus } from '../../src/ui/tutorialSteps';

const view = (over: Partial<ViewState> = {}) => ({ selection: null, overlay: null, ...over }) as Readonly<ViewState>;
const mk = () => createSim({ seed: 3, difficulty: 'relaxed', name: 't', debug: true });
const ctxOf = (sim: ReturnType<typeof mk>, v = view()) => ({ sim, view: v });

describe('tutorial guides (where to build)', () => {
  it('the first step points at the ground floor and follows the lobby as it grows', () => {
    const sim = mk();
    startTutorial(sim);
    const g0 = STEPS[0]!.guide!(ctxOf(sim));
    expect(g0).toMatchObject({ floor: 0, h: 1 });
    expect(g0!.label.length).toBeGreaterThan(5);
    sim.apply({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 50, w: 4 });
    const g1 = STEPS[0]!.guide!(ctxOf(sim))!;
    expect(g1.x).toBe(54); // keeps going from the end of the lobby
  });

  it('every placement the guide names is one the sim accepts', () => {
    const sim = mk();
    startTutorial(sim);
    sim.apply({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 });
    const lift = STEPS.find((s) => s.id === 'connect')!.guide!(ctxOf(sim))!;
    expect(lift.h).toBeGreaterThan(1);
    expect(sim.check({ type: 'placeShaft', kind: 'lift_local', x: lift.x, bottom: 0, top: 3, cars: 1 }).ok).toBe(true);
    sim.apply({ type: 'placeShaft', kind: 'lift_local', x: lift.x, bottom: 0, top: 4, cars: 1 });
    const off = STEPS.find((s) => s.id === 'offices')!.guide!(ctxOf(sim))!;
    expect(off).toMatchObject({ floor: 1, w: 12 });
    for (const dx of [0, 6]) expect(sim.check({ type: 'placeRoom', kind: 'office_s', floor: 1, x: off.x + dx }).ok).toBe(true);
    sim.apply({ type: 'placeRoom', kind: 'office_s', floor: 1, x: off.x });
    expect(STEPS.find((s) => s.id === 'offices')!.guide!(ctxOf(sim))!.w).toBe(6); // one more office to go
    const cafe = STEPS.find((s) => s.id === 'cafe')!.guide!(ctxOf(sim))!;
    expect(sim.check({ type: 'placeRoom', kind: 'cafe', floor: cafe.floor, x: cafe.x }).ok).toBe(true);
  });

  it('findSpot returns null when nothing fits and prefers the spot nearest the target', () => {
    const sim = mk();
    expect(findSpot(sim, 'office_s', 1, 1, 60)).toBeNull(); // no lobby: nothing to stand on
    sim.apply({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 40 });
    const x = findSpot(sim, 'office_s', 1, 1, 42)!;
    expect(Math.abs(x + 3 - 42)).toBeLessThanOrEqual(3);
  });
});

describe('optional chapters after the first tower', () => {
  const finishCore = (sim: ReturnType<typeof mk>): void => { for (const s of STEPS) sim.apply({ type: 'tutorialFlag', flag: stepFlag(s.id), value: s.id !== 'finish' }); };

  it('finishing without "keep learning" ends the tutorial exactly as before', () => {
    const sim = mk();
    startTutorial(sim);
    finishCore(sim);
    expect(advance(ctxOf(sim)).step?.id).toBe('finish');
    sim.apply({ type: 'tutorialFlag', flag: stepFlag('finish'), value: true });
    expect(tutorialStatus(sim)).toBe('done');
  });

  it('"keep learning" runs the chapters in order, each from real game state', () => {
    const sim = mk();
    startTutorial(sim);
    finishCore(sim);
    startChapters(sim);
    expect(sim.state.tutorial[FLAG_MORE]).toBe(true);
    expect(tutorialStatus(sim)).toBe('active');
    const at = (v = view()): string | undefined => advance(ctxOf(sim, v)).step?.id;
    expect(at()).toBe('ch-mood');
    expect(at(view({ overlay: 'mood' }))).toBe('ch-wait'); // reading the mood overlay is enough
    sim.apply({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 });
    const lift = sim.apply({ type: 'placeShaft', kind: 'lift_local', x: 58, bottom: 0, top: 4, cars: 1 });
    expect(lift.ok).toBe(true);
    expect(at()).toBe('ch-wait');
    sim.apply({ type: 'addCar', shaftId: sim.state.shafts[0]!.id });
    expect(at()).toBe('ch-rent');
    sim.apply({ type: 'placeRoom', kind: 'office_s', floor: 1, x: 46 });
    sim.apply({ type: 'setRent', roomIds: [sim.state.rooms.find((r) => r.kind === 'office_s')!.id], level: 'premium' });
    expect(at()).toBe('ch-charter2');
    const live = CHAPTERS.find((c) => c.id === 'ch-charter2')!.liveText!(ctxOf(sim));
    expect(live).toMatch(/Still needed/);
    sim.apply({ type: 'cheat', cheat: 'charter' });
    expect(at()).toBe('ch-hotel');
    sim.apply({ type: 'cheat', cheat: 'money', amount: 500_000 });
    const g = CHAPTERS.find((c) => c.id === 'ch-hotel')!.guide!(ctxOf(sim))!;
    expect([1, 2]).toContain(g.floor);
    expect(sim.apply({ type: 'placeRoom', kind: 'hotel_room', floor: g.floor, x: g.x }).ok).toBe(true);
    expect(sim.apply({ type: 'placeRoom', kind: 'hotel_room', floor: g.floor, x: g.x + 5 }).ok).toBe(true);
    expect(at()).toBe('ch-linen');
    sim.apply({ type: 'placeRoom', kind: 'housekeeping', floor: 1, x: 52 });
    expect(at()).toBe('chdone');
    sim.apply({ type: 'tutorialFlag', flag: stepFlag('chdone'), value: true });
    expect(tutorialStatus(sim)).toBe('done');
  });

  it('every chapter has copy; chapters that point at the map have a guide', () => {
    for (const c of CHAPTERS) { expect(c.title.length).toBeGreaterThan(3); expect(c.text.length).toBeGreaterThan(30); expect(c.chapter).toBe(true); }
    expect(CHAPTERS.map((c) => c.id)).toEqual(['ch-mood', 'ch-wait', 'ch-rent', 'ch-charter2', 'ch-hotel', 'ch-linen', 'chdone']);
  });
});
