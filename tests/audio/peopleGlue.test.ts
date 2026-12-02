// The app glue's side of the people bed: the counts buildScene adds, and the sim events that voice people cues.
import { describe, expect, it } from 'vitest';
import { buildScene, cuesForEvents } from '../../src/app/audioGlue';
import type { ViewState } from '../../src/app/contract';
import type { Person, Room, Sim, SimEvent } from '../../src/sim';

const room = (id: number, kind: Room['kind'], floor: number, x: number, w: number, occupants = 0): Room =>
  ({ id, kind, floor, x, w, h: 1, occupants } as unknown as Room);
const person = (id: number, loc: Person['loc'], floor: number, x: number): Person => ({ id, loc, floor, x } as unknown as Person);

function fakeSim(rooms: Room[], people: Person[]): Sim {
  return {
    state: { rooms, people, stats: { population: people.length }, incidents: [] },
    query: {
      clock: () => ({ hour: 12, minute: 0, period: 'midday' }),
      room: (id: number) => rooms.find((r) => r.id === id) ?? null,
      shaft: () => null,
    },
  } as unknown as Sim;
}
const view = { screen: 'game', paused: false, speed: 1 } as unknown as ViewState;
const vp = { x0: 0, x1: 60, floor0: -1, floor1: 8, zoom: 0.8 };

describe('buildScene: people counts for the recorded bed', () => {
  const rooms = [
    room(1, 'concourse', 0, 10, 20), room(2, 'concourse', 0, 30, 10),
    room(3, 'office_s', 2, 0, 8, 3), room(4, 'office_l', 3, 0, 16, 0), room(5, 'office_s', 4, 200, 8, 5),
    room(6, 'cafe', 1, 20, 6, 4), room(7, 'diner', 5, 30, 10, 1), room(8, 'diner', 6, 40, 10, 0),
  ];
  const people = [
    person(1, 'walk', 0, 15), person(2, 'idle', 0, 25), person(3, 'queue', 0, 38), // in the lobby
    person(4, 'walk', 0, 5), // street level, outside the concourse
    person(5, 'room', 0, 20), // inside a room: not in lobby space
    person(6, 'walk', 3, 20), person(7, 'flight', 4, 22), // walking upstairs
    person(8, 'walk', 0, 500), // off screen
    person(9, 'offsite', 0, 15),
  ];
  it('counts the lobby, walkers, occupied offices and food rooms on screen', () => {
    const s = buildScene(fakeSim(rooms, people), view, vp);
    expect(s.lobbyPeople).toBe(3);
    expect(s.walkingPeople).toBe(4);
    expect(s.busyOffices).toBe(1); // the occupied one off screen and the empty one do not count
    expect(s.busyFoodRooms).toBe(2);
    expect(s.visibleBusyFood).toBe(5); // unchanged meaning: occupants of food rooms on screen
  });

  it('no lobby when the street level is out of view or there is no concourse', () => {
    expect(buildScene(fakeSim(rooms, people), view, { ...vp, floor0: 4, floor1: 12 }).lobbyPeople).toBe(0);
    expect(buildScene(fakeSim(rooms.filter((r) => r.kind !== 'concourse'), people), view, vp).lobbyPeople).toBe(0);
  });
});

describe('cuesForEvents: people sounds from existing sim events', () => {
  const sim = fakeSim([room(3, 'hotel_room', 2, 20, 4), room(4, 'office_s', 3, 10, 8)], []);
  const cues = (events: SimEvent[]): string[] => cuesForEvents(events, sim, vp).map((c) => c.cue);
  it('a tenant warning grumbles and a guest checking in says hello (charter applause comes from the engine)', () => {
    expect(cues([{ type: 'tenantNotice', roomId: 4, tenant: 'A', reason: 'mood', text: '' } as SimEvent])).toEqual(['people.grumble']);
    expect(cues([{ type: 'guestCheckIn', roomId: 3 }])).toEqual(['people.hello']);
    expect(cues([{ type: 'charter', level: 2, name: 'x' }])).toEqual(['charter.earned']);
  });
  it('the hello carries its position, so the governor can keep it to guests on screen', () => {
    const [c] = cuesForEvents([{ type: 'guestCheckIn', roomId: 3 }], sim, vp);
    expect(c?.opts?.gain).toBe(1);
    expect(c?.opts?.pan).toBeCloseTo((22 / 60) * 2 - 1, 5);
  });
});
