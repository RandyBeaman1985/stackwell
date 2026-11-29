export type SoundCue =
  | 'ui.click' | 'ui.hover' | 'ui.open' | 'ui.close' | 'ui.error' | 'ui.toggle'
  | 'build.place' | 'build.placeBig' | 'build.demolish' | 'build.invalid' | 'build.undo'
  | 'money.income' | 'money.expense' | 'money.rentDay'
  | 'lift.ding' | 'lift.doorsOpen' | 'lift.doorsClose' | 'lift.breakdown'
  | 'tenant.moveIn' | 'tenant.moveOut'
  | 'alert.info' | 'alert.warning' | 'alert.danger'
  | 'incident.fire' | 'incident.outage' | 'incident.resolved'
  | 'charter.earned' | 'charter.final' | 'time.newDay' | 'time.speedChange';

export const ALL_CUES: readonly SoundCue[] = [
  'ui.click', 'ui.hover', 'ui.open', 'ui.close', 'ui.error', 'ui.toggle',
  'build.place', 'build.placeBig', 'build.demolish', 'build.invalid', 'build.undo',
  'money.income', 'money.expense', 'money.rentDay',
  'lift.ding', 'lift.doorsOpen', 'lift.doorsClose', 'lift.breakdown',
  'tenant.moveIn', 'tenant.moveOut',
  'alert.info', 'alert.warning', 'alert.danger',
  'incident.fire', 'incident.outage', 'incident.resolved',
  'charter.earned', 'charter.final', 'time.newDay', 'time.speedChange',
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
}

export interface Volumes { master: number; music: number; sfx: number; ambience: number }

export interface PlayOpts { pan?: number; gain?: number; pitch?: number }

export interface AudioEngine {
  unlock(): Promise<void>;
  play(cue: SoundCue, opts?: PlayOpts): void;
  setScene(scene: SceneInfo): void;
  setVolumes(v: Partial<Volumes>): void;
  getVolumes(): Volumes;
  setMuted(muted: boolean): void;
  dispose(): void;
}
