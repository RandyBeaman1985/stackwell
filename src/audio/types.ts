export type SoundCue =
  | 'ui.click' | 'ui.hover' | 'ui.open' | 'ui.close' | 'ui.error' | 'ui.toggle'
  | 'build.place' | 'build.placeBig' | 'build.demolish' | 'build.invalid' | 'build.undo'
  | 'money.income' | 'money.expense' | 'money.rentDay'
  | 'lift.ding' | 'lift.doorsOpen' | 'lift.doorsClose' | 'lift.breakdown'
  | 'tenant.moveIn' | 'tenant.moveOut'
  | 'alert.info' | 'alert.warning' | 'alert.danger'
  | 'incident.fire' | 'incident.outage' | 'incident.resolved'
  | 'charter.earned' | 'charter.final' | 'time.newDay' | 'time.speedChange'
  | 'people.hello' | 'people.grumble' | 'people.applause';

export const ALL_CUES: readonly SoundCue[] = [
  'ui.click', 'ui.hover', 'ui.open', 'ui.close', 'ui.error', 'ui.toggle',
  'build.place', 'build.placeBig', 'build.demolish', 'build.invalid', 'build.undo',
  'money.income', 'money.expense', 'money.rentDay',
  'lift.ding', 'lift.doorsOpen', 'lift.doorsClose', 'lift.breakdown',
  'tenant.moveIn', 'tenant.moveOut',
  'alert.info', 'alert.warning', 'alert.danger',
  'incident.fire', 'incident.outage', 'incident.resolved',
  'charter.earned', 'charter.final', 'time.newDay', 'time.speedChange',
  'people.hello', 'people.grumble', 'people.applause',
];

export interface SceneInfo {
  period: 'night' | 'morning' | 'midday' | 'afternoon' | 'evening';
  hour: number;
  paused: boolean;
  speed: 1 | 2 | 4;
  population: number;
  visiblePeople: number;
  visibleBusyFood: number;
  visibleFloorMid: number;
  zoom: number;
  incidentActive: boolean;
  /** which screen the player is on; the recorded score plays the title track on 'title'. Omitted = 'game'. */
  screen?: 'title' | 'game';
  // What the recorded people bed (people.ts) follows. All counts are of what is on screen; omitted = 0.
  /** people standing, walking or queueing in the street-level lobby (floor 0 concourse) */
  lobbyPeople?: number;
  /** people walking along a floor or taking the stairs */
  walkingPeople?: number;
  /** offices with someone inside */
  busyOffices?: number;
  /** cafés and diners with someone inside */
  busyFoodRooms?: number;
}

export interface Volumes { master: number; music: number; sfx: number; ambience: number }

export interface PlayOpts {
  pan?: number;
  /** 0..2; the app passes ~0.45 for sources off screen */
  gain?: number;
  pitch?: number;
  /** audition: skip the scheduling rules except the global voice cap (demo page only, never the game) */
  force?: boolean;
}

export interface AudioEngine {
  unlock(): Promise<void>;
  play(cue: SoundCue, opts?: PlayOpts): void;
  setScene(scene: SceneInfo): void;
  setVolumes(v: Partial<Volumes>): void;
  getVolumes(): Volumes;
  setMuted(muted: boolean): void;
  dispose(): void;
}
