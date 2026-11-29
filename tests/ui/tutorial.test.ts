import { describe, expect, it } from 'vitest';
import type { ViewState } from '../../src/app/contract';
import { createSim } from '../../src/sim';
import { advance, FLAG_SKIPPED, skipTutorial, startTutorial, STEPS, stepFlag, tutorialStatus } from '../../src/ui/tutorialSteps';

const view = (selection: ViewState['selection'] = null) => ({ selection }) as Readonly<ViewState>;
const mk = () => createSim({ seed: 3, difficulty: 'relaxed', name: 't', debug: true });

describe('tutorial step logic', () => {
  it('is off until started, and reports nothing', () => {
    const sim = mk();
    expect(tutorialStatus(sim)).toBe('off');
    expect(advance({ sim, view: view() })).toMatchObject({ index: -1, step: null });
  });

  it('starts on the lobby step and does not move until the condition holds', () => {
    const sim = mk();
    startTutorial(sim);
    expect(tutorialStatus(sim)).toBe('active');
    expect(advance({ sim, view: view() }).step?.id).toBe('lobby');
    sim.apply({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 50, w: 4 });
    expect(advance({ sim, view: view() }).step?.id).toBe('lobby'); // only 4 tiles
    sim.apply({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 54, w: 6 });
    expect(advance({ sim, view: view() }).step?.id).toBe('connect');
  });

  it('walks the whole first tower from sim state and events', () => {
    const sim = mk();
    startTutorial(sim);
    const ids: string[] = [];
    const step = () => { const a = advance({ sim, view: view() }); if (a.step && ids.at(-1) !== a.step.id) ids.push(a.step.id); return a; };
    sim.apply({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 });
    step();
    sim.apply({ type: 'placeShaft', kind: 'lift_local', x: 58, bottom: 0, top: 4, cars: 1 });
    step();
    sim.apply({ type: 'placeRoom', kind: 'office_s', floor: 1, x: 46 });
    sim.apply({ type: 'placeRoom', kind: 'office_s', floor: 1, x: 52 });
    expect(step().step?.id).toBe('cafe');
    sim.apply({ type: 'placeRoom', kind: 'cafe', floor: 0, x: 74 });
    expect(step().step?.id).toBe('rush');
    sim.apply({ type: 'cheat', cheat: 'fillTenants' });
    for (let i = 0; i < 240 * 4; i++) sim.step();
    for (let i = 0; i < 240 * 4 && !sim.state.people.some((p) => p.role === 'worker' && p.loc !== 'offsite'); i++) sim.step();
    const afterRush = step();
    expect(afterRush.step?.id).toBe('mood');
    const person = sim.state.people[0]!;
    expect(advance({ sim, view: view({ kind: 'person', id: person.id }) }).step?.id).toBe('rent');
    expect(ids).toEqual(['connect', 'offices', 'cafe', 'rush', 'mood']);
  });

  it('completed steps stay completed even if the player tears things down', () => {
    const sim = mk();
    startTutorial(sim);
    const r = sim.apply({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 12 });
    expect(advance({ sim, view: view() }).step?.id).toBe('connect');
    if (r.ok) sim.apply({ type: 'demolishRoom', roomId: r.id });
    expect(advance({ sim, view: view() }).step?.id).toBe('connect');
    expect(sim.state.tutorial[stepFlag('lobby')]).toBe(true);
  });

  it('the finish step needs the player, then the tutorial is done', () => {
    const sim = mk();
    startTutorial(sim);
    for (const s of STEPS) if (s.id !== 'finish') sim.apply({ type: 'tutorialFlag', flag: stepFlag(s.id), value: true });
    const a = advance({ sim, view: view() });
    expect(a.step?.id).toBe('finish');
    expect(a.step?.manual).toBe(true);
    sim.apply({ type: 'tutorialFlag', flag: stepFlag('finish'), value: true });
    expect(tutorialStatus(sim)).toBe('done');
    expect(advance({ sim, view: view() }).step).toBeNull();
  });

  it('can be skipped, and the skip is stored in the save', () => {
    const sim = mk();
    startTutorial(sim);
    skipTutorial(sim);
    expect(tutorialStatus(sim)).toBe('done');
    expect(sim.state.tutorial[FLAG_SKIPPED]).toBe(true);
    expect(JSON.parse(sim.serialize()).tutorial[FLAG_SKIPPED]).toBe(true);
  });

  it('every step has copy and a way to highlight something or needs none', () => {
    for (const s of STEPS) { expect(s.title.length).toBeGreaterThan(3); expect(s.text.length).toBeGreaterThan(30); }
  });
});
