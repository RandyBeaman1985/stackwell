import { describe, expect, it } from 'vitest';
import { cueForCommand, cuesForEvents } from '../../src/app/audioGlue';
import { createSim } from '../../src/sim';
import type { SimEvent } from '../../src/sim';

const sim = () => {
  const s = createSim({ seed: 1, difficulty: 'relaxed', name: 't', debug: true });
  s.apply({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 });
  s.apply({ type: 'placeShaft', kind: 'lift_local', x: 70, bottom: 0, top: 3, cars: 1 });
  s.apply({ type: 'placeRoom', kind: 'office_s', floor: 1, x: 46 });
  return s;
};
const cues = (events: SimEvent[]) => cuesForEvents(events, sim(), null).map((c) => c.cue);

describe('late-game sound', () => {
  it('refits, lift upgrades and commissions are voiced by their events, not twice', () => {
    const ok = { ok: true as const, cost: 1, id: 1, text: '' };
    expect(cueForCommand({ type: 'refitRooms', roomIds: [1] }, ok, 'ui')).toBeNull();
    expect(cueForCommand({ type: 'upgradeShaft', shaftId: 1, part: 'drive' }, ok, 'ui')).toBeNull();
    expect(cueForCommand({ type: 'commission', project: 'lobbyMural' }, ok, 'ui')).toBeNull();
    // a refused purchase still sounds like an error
    expect(cueForCommand({ type: 'refitRooms', roomIds: [1] }, { ok: false, reason: 'cash', text: '' }, 'ui')?.cue).toBe('ui.error');
  });

  it('a bulk refit is one sound, an upgrade and a commission sound bigger', () => {
    const many: SimEvent[] = Array.from({ length: 40 }, (_, i) => ({ type: 'roomRefitted', roomId: 1 + (i % 2), tier: 1 }));
    expect(cues(many)).toEqual(['build.place']);
    expect(cues([{ type: 'shaftUpgraded', shaftId: 1, part: 'cabin', level: 2 }])).toEqual(['build.placeBig']);
    expect(cues([{ type: 'commissioned', project: 'lobbyMural', name: 'Lobby mural' }])).toEqual(['build.placeBig']);
  });

  it('Lantern Night: booking and start are announced; silver and gold celebrate, bronze and worse do not', () => {
    expect(cues([{ type: 'lantern', phase: 'scheduled', score: 50, grade: 'none' }])).toEqual(['alert.info']);
    expect(cues([{ type: 'lantern', phase: 'sample', score: 50, grade: 'none' }])).toEqual([]);
    expect(cues([{ type: 'lantern', phase: 'ended', score: 90, grade: 'gold' }])).toEqual(['charter.earned']);
    expect(cues([{ type: 'lantern', phase: 'ended', score: 60, grade: 'bronze' }])).toEqual(['alert.warning']);
    expect(cues([{ type: 'lantern', phase: 'ended', score: 20, grade: 'none' }])).toEqual(['alert.info']);
    // the final charter has its own fanfare: no second one for the same moment
    expect(cues([{ type: 'lantern', phase: 'ended', score: 90, grade: 'gold' }, { type: 'charter', level: 6, name: 'Beacon' }])).toEqual(['charter.final']);
  });
});
