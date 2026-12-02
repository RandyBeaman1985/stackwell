// Maps sim events and commands to sound cues, and builds the audio scene description.
import type { AudioEngine, PlayOpts, SceneInfo, SoundCue } from '../audio';
import type { Command, CommandResult, Sim, SimEvent } from '../sim';
import { ROOM_DEFS } from '../sim';
import type { Renderer, ViewState } from './contract';

export interface Cue { cue: SoundCue; opts?: PlayOpts }
type Viewport = ReturnType<Renderer['viewport']>;

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** Stereo pan from a tile x relative to what is on screen; null viewport = centre. */
export function panFor(x: number, vp: Viewport | null): number {
  if (!vp || vp.x1 <= vp.x0) return 0;
  return clamp(((x - vp.x0) / (vp.x1 - vp.x0)) * 2 - 1, -0.9, 0.9);
}

/** Quieter when the source is off screen. */
export function gainFor(floor: number, x: number, vp: Viewport | null): number {
  if (!vp) return 1;
  const on = x >= vp.x0 && x <= vp.x1 && floor >= vp.floor0 - 1 && floor <= vp.floor1 + 1;
  return on ? 1 : 0.45;
}

export function cueForCommand(cmd: Command, res: CommandResult, source: string): Cue | null {
  if (!res.ok) {
    const build = cmd.type === 'placeRoom' || cmd.type === 'placeShaft' || cmd.type === 'resizeShaft' || cmd.type === 'addCar';
    return { cue: build ? 'build.invalid' : 'ui.error' };
  }
  switch (cmd.type) {
    case 'placeRoom': {
      const d = ROOM_DEFS[cmd.kind];
      return { cue: d.cost >= 100_000 || d.w >= 12 ? 'build.placeBig' : 'build.place' };
    }
    case 'placeShaft': case 'resizeShaft': case 'addCar': return { cue: 'build.place' };
    case 'demolishRoom': case 'demolishShaft': case 'removeCar': return { cue: 'build.demolish' };
    case 'setRent': case 'setLiftServed': case 'setLiftMode': case 'setLiftHome': case 'setPolicy':
      return source === 'canvas' ? { cue: 'ui.click' } : { cue: 'ui.toggle' };
    case 'rename': case 'tutorialFlag': case 'cheat': return null;
    // refits, lift upgrades and commissions are voiced by their events (roomRefitted, shaftUpgraded, commissioned),
    // which say exactly how much changed: one cue for a bulk refit instead of one per room
    default: return null;
  }
}

/**
 * Sound cues for one frame of sim events. Bounded: at most `max` cues, and noisy events
 * (doors, dings) are thinned so a rush hour does not become a wall of beeps.
 */
export function cuesForEvents(events: readonly SimEvent[], sim: Sim, vp: Viewport | null, max = 6): Cue[] {
  const out: Cue[] = [];
  const seen = new Set<string>();
  const push = (cue: SoundCue, floor?: number, x?: number, key?: string): void => {
    const k = key ?? cue;
    if (seen.has(k) || out.length >= max) return;
    seen.add(k);
    const opts: PlayOpts = {};
    if (x !== undefined) { opts.pan = panFor(x, vp); if (floor !== undefined) opts.gain = gainFor(floor, x, vp); }
    out.push(opts.pan === undefined ? { cue } : { cue, opts });
  };
  const hasIncident = events.some((e) => e.type === 'incidentStart');
  for (const e of events) {
    switch (e.type) {
      case 'tenantIn': {
        const r = sim.query.room(e.roomId);
        push('tenant.moveIn', r?.floor, r ? r.x + r.w / 2 : undefined, 'in');
        break;
      }
      case 'tenantNotice': {
        // a tenant warning they may leave: a low grumble from their room
        const r = sim.query.room(e.roomId);
        push('people.grumble', r?.floor, r ? r.x + r.w / 2 : undefined, 'grumble');
        break;
      }
      case 'guestCheckIn': {
        // a hotel guest arriving: a soft hello, only heard from guests on screen and close up (governor)
        const r = sim.query.room(e.roomId);
        if (r) push('people.hello', r.floor, r.x + r.w / 2, 'hello');
        break;
      }
      case 'tenantOut': {
        const r = sim.query.room(e.roomId);
        push('tenant.moveOut', r?.floor, r ? r.x + r.w / 2 : undefined, 'out');
        break;
      }
      case 'liftArrived': {
        const sh = sim.query.shaft(e.shaftId);
        if (sh) push('lift.ding', e.floor, sh.x + sh.w / 2, `ding${e.shaftId}`);
        break;
      }
      case 'liftDoors': {
        const sh = sim.query.shaft(e.shaftId);
        if (sh) push(e.open ? 'lift.doorsOpen' : 'lift.doorsClose', e.floor, sh.x + sh.w / 2, `door${e.open ? 1 : 0}${e.shaftId}`);
        break;
      }
      case 'charter': push(e.level >= 6 ? 'charter.final' : 'charter.earned'); break;
      case 'incidentStart': {
        const cue: SoundCue = e.kind === 'fire' ? 'incident.fire' : e.kind === 'outage' ? 'incident.outage'
          : e.kind === 'breakdown' ? 'lift.breakdown' : e.kind === 'pipe' ? 'alert.warning' : 'alert.info';
        push(cue, e.floor, 60, 'incident');
        break;
      }
      case 'incidentEnd': push('incident.resolved'); break;
      case 'day': push('time.newDay'); break;
      case 'week': push('money.rentDay'); break;
      case 'notification': {
        if (hasIncident && e.note.severity !== 'good') break;
        if (e.note.severity === 'bad') push('alert.danger', undefined, undefined, 'note-bad');
        else if (e.note.severity === 'warn') push('alert.warning', undefined, undefined, 'note-warn');
        else if (e.note.severity === 'good') push('alert.info', undefined, undefined, 'note-good');
        break;
      }
      case 'roomRefitted': {
        const r = sim.query.room(e.roomId);
        push('build.place', r?.floor, r ? r.x + r.w / 2 : undefined, 'refit');
        break;
      }
      case 'shaftUpgraded': {
        const sh = sim.query.shaft(e.shaftId);
        push('build.placeBig', sh ? Math.round((sh.bottom + sh.top) / 2) : undefined, sh ? sh.x + sh.w / 2 : undefined, 'upgrade');
        break;
      }
      case 'commissioned': push('build.placeBig', undefined, undefined, 'commission'); break;
      case 'lantern': {
        if (e.phase === 'scheduled') push('alert.info', undefined, undefined, 'lantern-booked');
        else if (e.phase === 'started') push('alert.info', undefined, undefined, 'lantern-start');
        else if (e.phase === 'ended') {
          // a passing night also raises the final charter, which has its own fanfare
          const passed = e.grade === 'silver' || e.grade === 'gold';
          if (passed && !events.some((x) => x.type === 'charter')) push('charter.earned', undefined, undefined, 'lantern-end');
          else if (!passed) push(e.grade === 'bronze' ? 'alert.warning' : 'alert.info', undefined, undefined, 'lantern-end');
        }
        break;
      }
      case 'gameOver': push('alert.danger', undefined, undefined, 'over'); break;
      default: break;
    }
  }
  return out;
}

/** How often the audio scene is refreshed. */
export const SCENE_INTERVAL_MS = 250;

export function buildScene(sim: Sim, view: Readonly<ViewState>, vp: Viewport | null): SceneInfo {
  const s = sim.state;
  const clock = sim.query.clock();
  const x0 = vp?.x0 ?? 0, x1 = vp?.x1 ?? 120, f0 = vp?.floor0 ?? -6, f1 = vp?.floor1 ?? 60;
  let busyFood = 0, foodRooms = 0, offices = 0;
  // street-level lobby: the span of the floor-0 concourse tiles
  let lobbyA = Infinity, lobbyB = -Infinity;
  for (const r of s.rooms) {
    if (r.kind === 'concourse' && r.floor === 0) { if (r.x < lobbyA) lobbyA = r.x; if (r.x + r.w > lobbyB) lobbyB = r.x + r.w; }
    if (r.occupants <= 0 || r.floor < f0 - 1 || r.floor > f1 + 1 || r.x >= x1 || r.x + r.w <= x0) continue;
    if (r.kind === 'cafe' || r.kind === 'diner') { busyFood += r.occupants; foodRooms++; }
    else if (r.kind === 'office_s' || r.kind === 'office_l') offices++;
  }
  const lobbyOn = f0 - 1 <= 0 && f1 + 1 >= 0;
  let visible = 0, lobby = 0, walking = 0;
  for (const p of s.people) {
    if (p.loc === 'offsite') continue;
    if (p.floor >= f0 - 1 && p.floor <= f1 + 1 && p.x >= x0 && p.x <= x1) {
      visible++;
      if (p.loc === 'walk' || p.loc === 'flight') walking++;
      if (lobbyOn && p.floor === 0 && p.x >= lobbyA && p.x <= lobbyB && (p.loc === 'walk' || p.loc === 'idle' || p.loc === 'queue')) lobby++;
    }
  }
  return {
    period: clock.period,
    hour: clock.hour + clock.minute / 60,
    paused: view.paused || view.screen === 'title',
    speed: view.speed,
    population: s.stats.population,
    visiblePeople: visible,
    visibleBusyFood: busyFood,
    visibleFloorMid: (f0 + f1) / 2,
    zoom: vp?.zoom ?? 1,
    screen: view.screen,
    incidentActive: s.incidents.some((i) => i.kind === 'fire' || i.kind === 'outage' || i.kind === 'breakdown' || i.kind === 'pipe'),
    lobbyPeople: lobby,
    walkingPeople: walking,
    busyOffices: offices,
    busyFoodRooms: foodRooms,
  };
}

export function playCues(audio: AudioEngine, cues: readonly Cue[]): void {
  for (const c of cues) {
    try { audio.play(c.cue, c.opts); } catch { /* audio must never break the game */ }
  }
}
