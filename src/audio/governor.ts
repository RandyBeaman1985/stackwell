// Sound governor: decides whether a requested cue plays, and how loud, from pure bookkeeping.
// No WebAudio here, so every rule (cooldowns, windows, voice caps, speed/zoom gates, ducking) is unit-testable.
import { clamp, type Rng } from './rng';
import type { PlayOpts, SceneInfo, SoundCue } from './types';

/**
 * ui/build: the player caused it directly (click, place, demolish) - answer every time, softened when repeated.
 * world: the tower ticking over by itself (lifts). Background texture: rare, near the camera, at 1x only.
 * event: something happened to a tenant or the calendar. Meaningful but sim-driven: sparse.
 * alert/fanfare: needs attention or celebrates; clearest, still never repeated in a burst.
 */
export type CueClass = 'ui' | 'build' | 'world' | 'event' | 'alert' | 'fanfare';

export interface CuePolicy {
  cls: CueClass;
  /** minimum seconds between two plays of this cue */
  gap: number;
  /** after each play the gap grows by up to this fraction at random, so sparse sounds never fall into a rhythm */
  jitter?: number;
  /** at most `max` plays in any `per` seconds */
  max?: number;
  per?: number;
  /** simultaneous voices of this cue */
  voices: number;
  /** silent above this game speed */
  maxSpeed?: 1 | 2 | 4;
  /** silent when zoomed out further than this (SceneInfo.zoom; 1 = closest) */
  minZoom?: number;
  /** needs the source on screen: PlayOpts.gain (the glue's on/off-screen factor) at least 0.9 */
  onScreen?: boolean;
  /** needs the source near the middle of the view: |PlayOpts.pan| at most this */
  maxPan?: number;
}

export const PLAYER_CLASSES: ReadonlySet<CueClass> = new Set<CueClass>(['ui', 'build']);
export const PRIORITY: Readonly<Record<CueClass, number>> = { world: 0, event: 1, ui: 2, build: 3, alert: 4, fanfare: 5 };

/** Total sfx voices at once. */
export const MAX_VOICES = 10;
/** Voices kept free for alerts and fanfares: lower classes stop at MAX_VOICES - RESERVED. */
export const RESERVED_VOICES = 2;
/** All world sounds together: at most WORLD_MAX in WORLD_PER seconds, and WORLD_GAP apart. */
export const WORLD_MAX = 2;
export const WORLD_PER = 10;
export const WORLD_GAP = 4;
/** Any sound the player did not cause directly repeats at most REPEAT_MAX times in REPEAT_PER seconds. */
export const REPEAT_MAX = 2;
export const REPEAT_PER = 10;

const P = (cls: CueClass, gap: number, voices: number, more: Partial<CuePolicy> = {}): CuePolicy => ({ cls, gap, voices, ...more });

export const POLICY: Readonly<Record<SoundCue, CuePolicy>> = {
  'ui.click': P('ui', 0.04, 2),
  'ui.hover': P('ui', 0.09, 1),
  'ui.open': P('ui', 0.08, 2),
  'ui.close': P('ui', 0.08, 2),
  'ui.error': P('ui', 0.25, 1),
  'ui.toggle': P('ui', 0.06, 2),
  'time.speedChange': P('ui', 0.08, 1),
  'build.place': P('build', 0.06, 3),
  'build.placeBig': P('build', 0.2, 2),
  'build.demolish': P('build', 0.15, 2),
  'build.invalid': P('build', 0.2, 1),
  'build.undo': P('build', 0.1, 2),

  // the arrival chime: an occasional soft tone from a lift you are looking at, never a stream
  'lift.ding': P('world', 9, 1, { jitter: 0.6, max: 3, per: 40, maxSpeed: 1, minZoom: 0.28, onScreen: true, maxPan: 0.6 }),
  // doors only when zoomed right in on them
  'lift.doorsOpen': P('world', 12, 1, { jitter: 0.6, max: 2, per: 30, maxSpeed: 1, minZoom: 0.55, onScreen: true, maxPan: 0.5 }),
  'lift.doorsClose': P('world', 12, 1, { jitter: 0.6, max: 2, per: 30, maxSpeed: 1, minZoom: 0.55, onScreen: true, maxPan: 0.5 }),

  'tenant.moveIn': P('event', 4, 1, { jitter: 0.3, max: 2, per: 15 }),
  'tenant.moveOut': P('event', 4, 1, { jitter: 0.3, max: 2, per: 15 }),
  'money.income': P('event', 3, 1, { max: 2, per: 10 }),
  'money.expense': P('event', 3, 1, { max: 2, per: 10 }),
  'money.rentDay': P('event', 8, 1),
  'time.newDay': P('event', 8, 1),

  'alert.info': P('alert', 3, 1, { max: 2, per: 10 }),
  'alert.warning': P('alert', 4, 1, { max: 2, per: 12 }),
  'alert.danger': P('alert', 5, 1, { max: 2, per: 15 }),
  'lift.breakdown': P('alert', 6, 1, { max: 2, per: 20 }),
  'incident.fire': P('alert', 8, 1, { max: 2, per: 30 }),
  'incident.outage': P('alert', 8, 1, { max: 2, per: 30 }),
  'incident.resolved': P('alert', 5, 1, { max: 2, per: 20 }),

  // people: a hello only from someone on screen, close up, at 1x (world budget); a grumble or a round of
  // applause now and then, never in a row
  'people.hello': P('world', 10, 1, { jitter: 0.6, max: 2, per: 40, maxSpeed: 1, minZoom: 0.4, onScreen: true, maxPan: 0.7 }),
  'people.grumble': P('event', 12, 1, { jitter: 0.5, max: 2, per: 40 }),
  'people.applause': P('event', 20, 1),

  'charter.earned': P('fanfare', 4, 1),
  'charter.final': P('fanfare', 8, 1),
};

export type DropReason = 'gap' | 'window' | 'voices' | 'cap' | 'speed' | 'zoom' | 'offscreen' | 'paused' | 'world';

export type Decision = { ok: true; gain: number } | { ok: false; reason: DropReason };

interface Voice { cue: SoundCue; cls: CueClass; end: number }

/** Gain applied to a new voice when `overlap` sfx voices are already sounding: stacked events never sum loud. */
export function densityGain(overlap: number, cls: CueClass): number {
  const floor = cls === 'alert' || cls === 'fanfare' ? 0.75 : 0.45;
  return Math.max(floor, 1 / (1 + 0.3 * Math.max(0, overlap)));
}

/** Gain for a player sound repeated `recent` times in the last 1.5 s (dragging out rooms, clicking fast). */
export function repeatGain(recent: number): number {
  return Math.max(0.55, Math.pow(0.86, Math.max(0, recent)));
}

/** World sounds are a touch louder zoomed in, quieter towards their zoom limit. */
export function zoomGain(zoom: number, minZoom: number): number {
  const t = clamp((zoom - minZoom) / Math.max(0.01, 1 - minZoom), 0, 1);
  return 0.6 + 0.4 * t;
}

export class Governor {
  private scene: SceneInfo | null = null;
  private voices: Voice[] = [];
  /** start times per cue, newest last, trimmed to the longest window in use */
  private history = new Map<SoundCue, number[]>();
  /** earliest next start per cue (gap plus jitter) */
  private nextOk = new Map<SoundCue, number>();
  private worldStarts: number[] = [];

  constructor(private readonly rng: Rng, private readonly policy: Readonly<Record<SoundCue, CuePolicy>> = POLICY) {}

  setScene(s: SceneInfo | null): void { this.scene = s; }

  policyOf(cue: SoundCue): CuePolicy { return this.policy[cue]; }

  /** Live voices of a cue (or all of them) at `now`. */
  active(now: number, cue?: SoundCue): number {
    this.prune(now);
    return cue ? this.voices.filter((v) => v.cue === cue).length : this.voices.length;
  }

  /** Should `cue` start at `now`? Pure apart from pruning finished voices. */
  decide(cue: SoundCue, now: number, opts?: PlayOpts): Decision {
    const pol = this.policy[cue];
    if (!pol) return { ok: false, reason: 'cap' };
    this.prune(now);
    const s = this.scene;
    const player = PLAYER_CLASSES.has(pol.cls);

    if (opts?.force) return this.voices.length >= MAX_VOICES ? { ok: false, reason: 'cap' } : { ok: true, gain: 1 };

    if (pol.cls === 'world') {
      if (s && s.paused) return { ok: false, reason: 'paused' };
      if (s && pol.maxSpeed !== undefined && s.speed > pol.maxSpeed) return { ok: false, reason: 'speed' };
      if (s && pol.minZoom !== undefined && s.zoom < pol.minZoom) return { ok: false, reason: 'zoom' };
      if (pol.onScreen && opts?.gain !== undefined && opts.gain < 0.9) return { ok: false, reason: 'offscreen' };
      if (pol.maxPan !== undefined && Math.abs(opts?.pan ?? 0) > pol.maxPan) return { ok: false, reason: 'offscreen' };
    }

    if (now < (this.nextOk.get(cue) ?? -Infinity)) return { ok: false, reason: 'gap' };

    const hist = this.history.get(cue) ?? [];
    if (pol.max !== undefined && pol.per !== undefined && countSince(hist, now - pol.per) >= pol.max) return { ok: false, reason: 'window' };
    if (!player && countSince(hist, now - REPEAT_PER) >= REPEAT_MAX) return { ok: false, reason: 'window' };

    if (pol.cls === 'world') {
      const lastWorld = this.worldStarts[this.worldStarts.length - 1];
      if (lastWorld !== undefined && now - lastWorld < WORLD_GAP) return { ok: false, reason: 'world' };
      if (countSince(this.worldStarts, now - WORLD_PER) >= WORLD_MAX) return { ok: false, reason: 'world' };
      // one world sound at a time, and none on top of anything already sounding
      if (this.voices.length > 0) return { ok: false, reason: 'world' };
    }

    const mine = this.voices.filter((v) => v.cue === cue).length;
    if (mine >= pol.voices) return { ok: false, reason: 'voices' };
    const total = this.voices.length;
    const top = PRIORITY[pol.cls] >= PRIORITY.alert;
    if (total >= MAX_VOICES || (!top && total >= MAX_VOICES - RESERVED_VOICES)) return { ok: false, reason: 'cap' };

    let gain = densityGain(total, pol.cls);
    if (player) gain *= repeatGain(countSince(hist, now - 1.5));
    if (pol.cls === 'world' && s && pol.minZoom !== undefined) gain *= zoomGain(s.zoom, pol.minZoom);
    if (pol.cls === 'world' && pol.maxPan !== undefined) gain *= 1 - 0.4 * Math.min(1, Math.abs(opts?.pan ?? 0) / Math.max(0.01, pol.maxPan));
    return { ok: true, gain };
  }

  /** Record that `cue` started at `now` and its voice rings until `end`. */
  commit(cue: SoundCue, now: number, end: number): void {
    const pol = this.policy[cue];
    if (!pol) return;
    this.voices.push({ cue, cls: pol.cls, end: Math.max(end, now) });
    const hist = this.history.get(cue) ?? [];
    hist.push(now);
    const keep = Math.max(pol.per ?? 0, REPEAT_PER, 1.5);
    while (hist.length && (hist[0] ?? 0) < now - keep) hist.shift();
    this.history.set(cue, hist);
    this.nextOk.set(cue, now + pol.gap * (1 + (pol.jitter ?? 0) * this.rng.next()));
    if (pol.cls === 'world') {
      this.worldStarts.push(now);
      while (this.worldStarts.length && (this.worldStarts[0] ?? 0) < now - WORLD_PER) this.worldStarts.shift();
    }
  }

  /** decide + commit with an estimated duration (tests and simulations). */
  request(cue: SoundCue, now: number, opts?: PlayOpts, duration = 0.5): Decision {
    const d = this.decide(cue, now, opts);
    if (d.ok) this.commit(cue, now, now + duration);
    return d;
  }

  private prune(now: number): void {
    if (this.voices.some((v) => v.end <= now)) this.voices = this.voices.filter((v) => v.end > now);
  }
}

function countSince(times: readonly number[], since: number): number {
  let n = 0;
  for (let i = times.length - 1; i >= 0; i--) {
    if ((times[i] ?? -Infinity) > since) n++;
    else break;
  }
  return n;
}
