import { ramp, type Graph } from './graph';
import type { SceneInfo } from './types';

export type TrackName = 'title' | 'morning' | 'midday' | 'evening' | 'night';
export const TRACK_NAMES: readonly TrackName[] = ['title', 'morning', 'midday', 'evening', 'night'];

/** Files live in public/music; the extension is the one format we ship. */
export const TRACK_EXT = 'm4a';

/** Which recording belongs to a scene. Pure, so the engine only switches when this value changes. */
export function trackFor(screen: 'title' | 'game', period: SceneInfo['period']): TrackName {
  if (screen === 'title') return 'title';
  switch (period) {
    case 'morning': return 'morning';
    case 'midday': case 'afternoon': return 'midday';
    case 'evening': return 'evening';
    default: return 'night';
  }
}

/** Seconds for one track to cross-fade into the next. */
export const CROSSFADE_S = 4;
/** First track fades in from silence a little quicker. */
const FADE_IN_S = 2.5;
/** Loop seam: the recording dips to silence this long before its end and after its start. */
export const SEAM_S = 1.6;
/** Give up on a track that has not started playing after this long (audio-context seconds). */
const START_TIMEOUT_S = 15;
/** Autoplay refusals are retried this often, this many times, before the track counts as failed. */
const RETRY_S = 1;
const MAX_RETRIES = 30;

/** The slice of HTMLAudioElement the player uses (so tests can supply a double). */
export interface TrackElement {
  src: string;
  loop: boolean;
  preload: string;
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, fn: () => void): void;
  canPlayType?(type: string): string;
}

export interface TrackOptions {
  /** make an element (default: new Audio()) */
  createElement?: () => TrackElement;
  /** url for a track (default: music/<name>.m4a relative to the page, so it works under a sub-path) */
  urlFor?: (name: TrackName) => string;
}

export type DeckState = 'starting' | 'playing' | 'failed';

interface Deck {
  name: TrackName;
  el: TrackElement;
  src: MediaElementAudioSourceNode;
  seam: GainNode;
  mix: GainNode;
  state: DeckState;
  /** mix level we are heading to */
  target: number;
  fadeEnd: number;
  born: number;
  nextTry: number;
  tries: number;
  inFlight: boolean;
}

export interface TrackStatus {
  desired: TrackName | null;
  leader: TrackName | null;
  failed: TrackName[];
  decks: { name: TrackName; state: DeckState; target: number; time: number }[];
}

function defaultUrl(name: TrackName): string {
  const rel = `music/${name}.${TRACK_EXT}`;
  try {
    if (typeof document !== 'undefined' && document.baseURI) return new URL(rel, document.baseURI).href;
  } catch { /* fall through */ }
  return rel;
}

/**
 * Streams the recorded score: one HTMLAudioElement per track, fed into the music input of the graph through a
 * MediaElementAudioSourceNode. Nothing is created (so nothing downloads) until `start()`, and only the track
 * that is wanted is ever fetched. Failure of the wanted track is reported through `failed`.
 */
export class TrackPlayer {
  private readonly c: AudioContext;
  private readonly decks = new Map<TrackName, Deck>();
  private readonly failedNames = new Set<TrackName>();
  private desired: TrackName | null = null;
  private leader: TrackName | null = null;
  private running = false;
  private readonly make: () => TrackElement;
  private readonly urlFor: (name: TrackName) => string;

  constructor(private readonly g: Graph, opts: TrackOptions = {}) {
    this.c = g.c;
    this.make = opts.createElement ?? (() => new Audio() as unknown as TrackElement);
    this.urlFor = opts.urlFor ?? defaultUrl;
  }

  static supported(c: AudioContext, opts: TrackOptions = {}): boolean {
    if (typeof (c as { createMediaElementSource?: unknown }).createMediaElementSource !== 'function') return false;
    return !!opts.createElement || typeof Audio !== 'undefined';
  }

  get failed(): boolean { return this.desired !== null && this.failedNames.has(this.desired); }

  get status(): TrackStatus {
    return {
      desired: this.desired, leader: this.leader, failed: [...this.failedNames],
      decks: [...this.decks.values()].map((d) => ({ name: d.name, state: d.state, target: d.target, time: d.el.currentTime })),
    };
  }

  setDesired(name: TrackName | null): void { this.desired = name; }

  start(): void { this.running = true; }

  stop(): void {
    this.running = false;
    for (const d of [...this.decks.values()]) this.release(d);
    this.leader = null;
  }

  /** Drive loading, cross-fades and loop seams; call every ~50 ms. */
  pump(): void {
    if (!this.running) return;
    const now = this.c.currentTime;

    // make sure the wanted track exists and is trying to play
    const want = this.desired;
    if (want && !this.failedNames.has(want)) {
      const d = this.decks.get(want) ?? this.open(want, now);
      if (d && d.state === 'starting' && !d.inFlight && d.el.paused && now >= d.nextTry) this.tryPlay(d, now);
    }

    for (const d of [...this.decks.values()]) {
      if (d.state === 'starting') {
        if (!d.el.paused && d.el.currentTime > 0) d.state = 'playing';
        else if (now - d.born > START_TIMEOUT_S) this.fail(d);
      }
      if (d.state === 'playing') this.updateSeam(d);
    }

    // hand the lead to the wanted track once it is really playing; if it failed, nobody leads
    const wd = want ? this.decks.get(want) : undefined;
    if (wd && wd.state === 'playing') this.leader = wd.name;
    else if (want && this.failedNames.has(want)) this.leader = null;
    else if (this.leader && this.decks.get(this.leader)?.state !== 'playing') this.leader = null;

    for (const d of [...this.decks.values()]) {
      if (d.state === 'failed') continue;
      const tgt = d.name === this.leader ? 1 : 0;
      if (d.state === 'playing' && tgt !== d.target) this.fade(d, tgt, now);
      // a deck that has finished fading out is released (stops its download)
      if (d.state === 'playing' && d.target === 0 && now >= d.fadeEnd) this.release(d);
      else if (d.state === 'starting' && d.name !== want && d.name !== this.leader) this.release(d);
    }
  }

  dispose(): void { this.stop(); this.failedNames.clear(); }

  // --- internals ---

  private open(name: TrackName, now: number): Deck | null {
    try {
      const e = this.make();
      if (e.canPlayType && e.canPlayType('audio/mp4; codecs="mp4a.40.2"') === '' && TRACK_EXT === 'm4a') {
        this.failedNames.add(name);
        return null;
      }
      e.loop = true;
      e.preload = 'auto';
      const src = this.c.createMediaElementSource(e as unknown as HTMLMediaElement);
      const seam = this.c.createGain();
      const mix = this.c.createGain();
      seam.gain.value = 0;
      mix.gain.value = 0;
      src.connect(seam);
      seam.connect(mix);
      mix.connect(this.g.musicIn);
      const d: Deck = {
        name, el: e, src, seam, mix, state: 'starting', target: 0, fadeEnd: 0,
        born: now, nextTry: 0, tries: 0, inFlight: false,
      };
      e.addEventListener('error', () => { if (this.decks.get(name) === d) this.fail(d); });
      e.src = this.urlFor(name);
      this.decks.set(name, d);
      return d;
    } catch {
      this.failedNames.add(name);
      return null;
    }
  }

  private tryPlay(d: Deck, now: number): void {
    d.inFlight = true;
    d.tries++;
    let p: Promise<void> | undefined;
    try { p = d.el.play(); } catch (err) { d.inFlight = false; this.onPlayError(d, err, now); return; }
    void Promise.resolve(p).then(
      () => { d.inFlight = false; },
      (err: unknown) => { d.inFlight = false; this.onPlayError(d, err, this.c.currentTime); },
    );
  }

  private onPlayError(d: Deck, err: unknown, now: number): void {
    if (this.decks.get(d.name) !== d) return;
    const name = (err as { name?: string } | null)?.name;
    // autoplay refusal or an interrupted play(): try again shortly; anything else (bad codec, 404) is final
    if ((name === 'NotAllowedError' || name === 'AbortError') && d.tries < MAX_RETRIES) { d.nextTry = now + RETRY_S; return; }
    this.fail(d);
  }

  private fail(d: Deck): void {
    this.failedNames.add(d.name);
    d.state = 'failed';
    this.release(d);
  }

  private release(d: Deck): void {
    try { d.el.pause(); } catch { /* ignore */ }
    try { d.el.removeAttribute('src'); d.el.load(); } catch { /* ignore */ }
    for (const n of [d.src, d.seam, d.mix]) { try { n.disconnect(); } catch { /* gone */ } }
    this.decks.delete(d.name);
    if (this.leader === d.name) this.leader = null;
  }

  private fade(d: Deck, target: number, now: number): void {
    const p = d.mix.gain;
    const others = [...this.decks.values()].some((o) => o !== d && o.state === 'playing' && o.target > 0 && o.mix.gain.value > 0.05);
    const dur = target > 0 && !others ? FADE_IN_S : CROSSFADE_S;
    try {
      p.cancelScheduledValues(now);
      p.setValueAtTime(p.value, now);
      p.linearRampToValueAtTime(target, now + dur);
    } catch { p.value = target; }
    d.target = target;
    d.fadeEnd = now + dur + 0.1;
  }

  /** Dip to silence at the ends of the file so the unclean loop point is never heard. */
  private updateSeam(d: Deck): void {
    const dur = d.el.duration;
    const t = d.el.currentTime;
    let v = 1;
    if (Number.isFinite(dur) && dur > SEAM_S * 4) {
      v = Math.max(0, Math.min(1, t / SEAM_S, (dur - t) / SEAM_S));
    }
    ramp(d.seam.gain, v, this.c, 0.03);
  }
}
