// QA follow-ups for the tutorial: locked lessons wait for their charter instead of being lost, and the
// first-income step pays off without waiting a game week for Monday's rent.
import { describe, expect, it } from 'vitest';
import type { ViewState } from '../../src/app/contract';
import { createSim } from '../../src/sim';
import { advance, CHAPTERS, laterFlag, lessonLocked, startChapters, startTutorial, STEPS, stepFlag, waitingLessons } from '../../src/ui/tutorialSteps';

const view = (over: Partial<ViewState> = {}) => ({ selection: null, overlay: null, ...over }) as Readonly<ViewState>;
const mk = () => createSim({ seed: 3, difficulty: 'relaxed', name: 't', debug: true });
const at = (sim: ReturnType<typeof mk>, sheet: string | null = null): string | undefined => advance({ sim, view: view(), sheet }).step?.id;

function toLessons(sim: ReturnType<typeof mk>): void {
  startTutorial(sim);
  for (const s of STEPS) sim.apply({ type: 'tutorialFlag', flag: stepFlag(s.id), value: true });
  startChapters(sim);
  for (const id of ['ch-mood', 'ch-wait', 'ch-rent', 'ch-charter2']) sim.apply({ type: 'tutorialFlag', flag: stepFlag(id), value: true });
}

describe('locked lessons (QA-9)', () => {
  it('at charter 1 the hotel lesson says plainly what unlocks it and how to carry on', () => {
    const sim = mk();
    toLessons(sim);
    expect(at(sim)).toBe('ch-hotel');
    const hotel = CHAPTERS.find((c) => c.id === 'ch-hotel')!;
    expect(lessonLocked(sim, hotel)).toBe(true);
    const text = hotel.liveText!({ sim, view: view() });
    expect(text).toMatch(/Guest rooms unlock with charter 2, Corner Block/);
    expect(text).toMatch(/comes back here as soon as they unlock/);
  });

  it('putting a locked lesson aside moves on, and it comes back once the charter is earned', () => {
    const sim = mk();
    toLessons(sim);
    sim.apply({ type: 'tutorialFlag', flag: laterFlag('ch-hotel'), value: true });
    expect(at(sim)).toBe('ch-linen');
    sim.apply({ type: 'tutorialFlag', flag: laterFlag('ch-linen'), value: true });
    expect(at(sim)).toBe('chdone');
    expect(waitingLessons(sim).map((s) => s.id)).toEqual(['ch-hotel', 'ch-linen']);
    const end = CHAPTERS.find((c) => c.id === 'chdone')!.liveText!({ sim, view: view() });
    expect(end).toMatch(/2 lessons are waiting for charter 2/);
    sim.apply({ type: 'cheat', cheat: 'charter' });
    expect(at(sim)).toBe('ch-hotel'); // back, now that guest rooms can be built
    expect(waitingLessons(sim)).toEqual([]);
  });

  it('an unlocked lesson is not "locked" (the skip button skips it for good)', () => {
    const sim = mk();
    toLessons(sim);
    sim.apply({ type: 'cheat', cheat: 'charter' });
    expect(lessonLocked(sim, CHAPTERS.find((c) => c.id === 'ch-hotel')!)).toBe(false);
  });
});

describe('first income (suspicion: a week-long wait for rent day)', () => {
  it('completes once money is coming in and the player opens the Ledger, long before Monday', () => {
    const sim = mk();
    startTutorial(sim);
    for (const s of STEPS) if (s.id !== 'rent' && s.id !== 'finish') sim.apply({ type: 'tutorialFlag', flag: stepFlag(s.id), value: true });
    expect(at(sim)).toBe('rent');
    sim.apply({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 });
    sim.apply({ type: 'placeShaft', kind: 'lift_local', x: 58, bottom: 0, top: 3, cars: 1 });
    sim.apply({ type: 'placeRoom', kind: 'office_s', floor: 1, x: 52 }); // beside the lift, so it is reachable
    sim.apply({ type: 'cheat', cheat: 'fillTenants' });
    expect(sim.state.rooms.some((r) => r.tenant)).toBe(true);
    expect(at(sim, 'ledger')).toBe('rent'); // nothing owed yet
    // by the next day the tenant owes its first day of rent (collected on Monday)
    for (let i = 0; i < 2 * 5760 && !sim.state.rooms.some((r) => r.accrued > 0); i++) sim.step();
    expect(sim.state.ledger.lifetime.rent).toBe(0);
    const rent = STEPS.find((s) => s.id === 'rent')!;
    expect(rent.liveText!({ sim, view: view() })).toMatch(/of rent owed, collected on Monday at 06:00/);
    expect(at(sim)).toBe('rent'); // still waiting for the Ledger
    expect(at(sim, 'ledger')).toBe('finish');
  });
});
