// The people bed: four recorded loops (lobby murmur, office typing, café chatter, footsteps) mixed from what
// is on screen, so the tower sounds inhabited. Everything that decides a level or builds the loop is a pure
// function (peopleMix, loopRange, seamlessLoop, loopGain) so it can be unit tested without WebAudio.
//
// Loading is lazy: nothing is fetched until the engine calls `load()` (game screen, audio unlocked). Each file
// is decoded into an AudioBuffer, trimmed of its fade-in/out, and its end is cross-faded into its beginning with
// an equal-power curve, so a plain looping buffer source plays it with no seam. A file that is missing or fails
// to decode leaves its layer silent; the engine then keeps the synthesised crowd/chatter for that layer.
import { daylight } from './ambience';
import { ramp, type Graph } from './graph';
import { clamp, smooth, type Rng } from './rng';
import { drain, runSliced, type Steps } from './slices';

/** Samples per slice step when measuring a loop. */
const CHUNK_SAMPLES = 1 << 17;
import type { SceneInfo } from './types';

export type PeopleLayer = 'lobby' | 'office' | 'cafe' | 'steps';
export const PEOPLE_LAYERS: readonly PeopleLayer[] = ['lobby', 'office', 'cafe', 'steps'];
export type PeopleMix = Record<PeopleLayer, number>;

/** Files live in public/ambience/<layer>.m4a. */
export const PEOPLE_EXT = 'm4a';

/** Time constant of the level glides: a change settles in about a second (3 time constants). */
export const PEOPLE_FADE_TC = 0.33;
/** Paused: the bed drops to this fraction (the ambience bus dips further on top). */
export const PAUSE_DUCK = 0.25;
/** Fast-forward keeps the bed, a little lower. */
export const SPEED_GAIN: Readonly<Record<1 | 2 | 4, number>> = { 1: 1, 2: 0.9, 4: 0.75 };
/** While a fire, outage or breakdown is on, the bed steps back so alerts stay clear. */
export const INCIDENT_GAIN = 0.7;

/** Highest level of each layer at full presence (before the loop's loudness trim). */
export const LAYER_CEIL: Readonly<PeopleMix> = { lobby: 1, office: 0.8, cafe: 0.9, steps: 0.7 };
/** Count at which a layer is at full presence. */
export const LAYER_FULL: Readonly<PeopleMix> = { lobby: 24, office: 6, cafe: 3, steps: 16 };
/** Each loop is normalised so that at level 1 it measures this RMS (dBFS) into the ambience input. */
export const TARGET_DB: Readonly<PeopleMix> = { lobby: -34, office: -38, cafe: -35, steps: -38 };
/** Loop-point cross-fade per file, seconds. Footsteps get a short one so steps never double up for long. */
export const SEAM_FADE_S: Readonly<PeopleMix> = { lobby: 2, office: 2, cafe: 2.5, steps: 0.5 };

const ZERO: Readonly<PeopleMix> = { lobby: 0, office: 0, cafe: 0, steps: 0 };

/** 0 when zoomed far out (zoom <= 0.15), ~0.7 at mid zoom, 1 right in. */
export function peopleZoom(zoom: number): number {
  const z = clamp(zoom, 0, 1);
  return smooth(z, 0.15, 0.55) * (0.7 + 0.3 * smooth(z, 0.55, 1));
}

/** 1 through the working day (09:00-17:00), easing in from 07:00 and out by 19:30. */
export function workHours(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  return smooth(h, 7, 9) * (1 - smooth(h, 17, 19.5));
}

/** 0 for nobody, rising quickly for the first few, 1 at `full`. */
export function presence(n: number | undefined, full: number): number {
  if (!n || n <= 0) return 0;
  return Math.sqrt(clamp(n / full, 0, 1));
}

/**
 * Target level of each layer for a scene. Pure.
 * level = ceiling x presence(count) x time-of-day x zoom x pause x speed x incident
 */
export function peopleMix(s: SceneInfo): PeopleMix {
  if (s.screen === 'title') return { ...ZERO };
  const day = daylight(s.hour);
  const k = peopleZoom(s.zoom) * (s.paused ? PAUSE_DUCK : 1) * (SPEED_GAIN[s.speed] ?? 1) * (s.incidentActive ? INCIDENT_GAIN : 1);
  if (k <= 0) return { ...ZERO };
  return {
    // the lobby thins at night even with a few people about
    lobby: LAYER_CEIL.lobby * presence(s.lobbyPeople, LAYER_FULL.lobby) * (0.35 + 0.65 * day) * k,
    // typing only in working hours
    office: LAYER_CEIL.office * presence(s.busyOffices, LAYER_FULL.office) * workHours(s.hour) * k,
    // cafés and diners still chatter over an evening meal
    cafe: LAYER_CEIL.cafe * presence(s.busyFoodRooms, LAYER_FULL.cafe) * (0.45 + 0.55 * day) * k,
    steps: LAYER_CEIL.steps * presence(s.walkingPeople, LAYER_FULL.steps) * (0.4 + 0.6 * day) * k,
  };
}

/** The tower applauds a charter only when there are people on screen to do it, and the camera is not far out. */
export const APPLAUSE_MIN_PEOPLE = 4;
export const APPLAUSE_MIN_ZOOM = 0.2;
export function wantsApplause(s: SceneInfo | null): boolean {
  return !!s && s.screen !== 'title' && s.visiblePeople >= APPLAUSE_MIN_PEOPLE && s.zoom >= APPLAUSE_MIN_ZOOM;
}

// ───────────────────────────── loop building (pure) ─────────────────────────────

/** RMS window used to find the usable part of a file. */
const EDGE_WIN_S = 0.05;
/** A window quieter than this fraction of the file's median level (about -9 dB) counts as fade or silence. */
const EDGE_THRESHOLD = 0.35;
/** Never trim more than this share of the file from either end. */
const EDGE_MAX_TRIM = 0.2;

/**
 * The part of a recording worth looping, [start, end) in samples: skips a silent lead-in, a fade-in and a
 * fade-out tail, which would otherwise dip at every pass of the loop.
 */
export function loopRange(chs: readonly Float32Array[], sr: number): { start: number; end: number } {
  return drain(loopRangeSteps(chs, sr));
}

/** loopRange as a generator that yields every few hundred thousand samples (see slices.ts). */
export function* loopRangeSteps(chs: readonly Float32Array[], sr: number): Steps<{ start: number; end: number }> {
  const n = chs[0]?.length ?? 0;
  const win = Math.max(1, Math.floor(sr * EDGE_WIN_S));
  const count = Math.floor(n / win);
  if (count < 10 || chs.length === 0) return { start: 0, end: n };
  const rms = new Float64Array(count);
  for (let w = 0; w < count; w++) {
    let sum = 0;
    for (const ch of chs) for (let i = w * win, e = i + win; i < e; i++) { const v = ch[i] ?? 0; sum += v * v; }
    rms[w] = Math.sqrt(sum / (win * chs.length));
    if ((w & 63) === 63) yield;
  }
  const sorted = Float64Array.from(rms).sort();
  const thr = (sorted[Math.floor(count / 2)] ?? 0) * EDGE_THRESHOLD;
  const maxTrim = Math.floor(count * EDGE_MAX_TRIM);
  let a = 0;
  while (a < maxTrim && (rms[a] ?? 0) < thr) a++;
  let b = count - 1;
  while (b > count - 1 - maxTrim && (rms[b] ?? 0) < thr) b--;
  return { start: a * win, end: b === count - 1 ? n : (b + 1) * win };
}

/** Samples of the loop-point cross-fade for a segment of `len` samples (at most a third of it). */
export function fadeLength(len: number, sr: number, fadeS: number): number {
  return Math.max(0, Math.min(Math.floor(fadeS * sr), Math.floor(len / 3)));
}

/**
 * Build a seamless loop from [start, end) of each channel. The output is `x` samples shorter than the segment
 * (x = fade length): its first x samples are the segment's last x samples cross-fading (equal power: cos/sin)
 * into its first x. So the loop's last sample runs straight on into its first, and the tail-to-head blend keeps a
 * steady loudness for uncorrelated material like crowd noise. Pure; never touches its input.
 */
export function seamlessLoop(
  chs: readonly Float32Array[], sr: number, fadeS: number, range?: { start: number; end: number },
): Float32Array[] {
  const n = chs[0]?.length ?? 0;
  const start = clamp(Math.floor(range?.start ?? 0), 0, n);
  const end = clamp(Math.floor(range?.end ?? n), start, n);
  const len = end - start;
  const x = fadeLength(len, sr, fadeS);
  const outLen = len - x;
  return chs.map((src) => {
    const out = new Float32Array(outLen);
    const seg = src.subarray(start, end);
    out.set(seg.subarray(x, outLen), x);
    for (let i = 0; i < x; i++) {
      const th = ((i + 0.5) / x) * (Math.PI / 2);
      out[i] = (seg[i] ?? 0) * Math.sin(th) + (seg[outLen + i] ?? 0) * Math.cos(th);
    }
    return out;
  });
}

/** Linear gain that brings the loop to `targetDb` RMS (bounded so a near-silent file is not blown up). */
export function loopGain(chs: readonly Float32Array[], targetDb: number): number {
  return drain(loopGainSteps(chs, targetDb));
}

/** loopGain as a generator that yields every CHUNK_SAMPLES samples (see slices.ts). */
export function* loopGainSteps(chs: readonly Float32Array[], targetDb: number): Steps<number> {
  let sum = 0, n = 0;
  for (const ch of chs) {
    for (let i = 0; i < ch.length; i++) {
      const v = ch[i] ?? 0;
      sum += v * v;
      if ((i & (CHUNK_SAMPLES - 1)) === CHUNK_SAMPLES - 1) yield;
    }
    n += ch.length;
  }
  if (n === 0 || sum <= 0) return 0;
  const rms = Math.sqrt(sum / n);
  return clamp(Math.pow(10, targetDb / 20) / rms, 0.25, 8);
}

// ───────────────────────────── the player ─────────────────────────────

export interface PeopleOptions {
  /** fetch a file's bytes (default: fetch(url)); reject for a missing file */
  fetchBytes?: (url: string) => Promise<ArrayBuffer>;
  /** url for a layer (default: ambience/<layer>.m4a relative to the page, so it works under a sub-path) */
  urlFor?: (layer: PeopleLayer) => string;
}

export type LayerState = 'idle' | 'loading' | 'ready' | 'failed';

export interface PeopleStatus {
  requested: boolean;
  states: Record<PeopleLayer, LayerState>;
  /** current target levels */
  mix: PeopleMix;
  /** loop length in seconds per ready layer */
  loopSeconds: Partial<PeopleMix>;
}

interface Slot {
  state: LayerState;
  src: AudioBufferSourceNode | null;
  gain: GainNode | null;
  nodes: AudioNode[];
  seconds: number;
}

export function defaultPeopleUrl(layer: PeopleLayer): string {
  const rel = `ambience/${layer}.${PEOPLE_EXT}`;
  try {
    if (typeof document !== 'undefined' && document.baseURI) return new URL(rel, document.baseURI).href;
  } catch { /* fall through */ }
  return rel;
}

async function defaultFetch(url: string): Promise<ArrayBuffer> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  // a dev server or host that answers a missing file with its index page is a miss too
  if ((r.headers.get('content-type') ?? '').includes('text/html')) throw new Error(`not audio: ${url}`);
  return r.arrayBuffer();
}

/** decodeAudioData in its promise form, falling back to the callback form older Safari needs. */
function decode(c: AudioContext, bytes: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    try {
      const p = c.decodeAudioData(bytes, resolve, (e) => reject(e ?? new Error('decode failed'))) as Promise<AudioBuffer> | undefined;
      if (p && typeof p.then === 'function') p.then(resolve, reject);
    } catch (e) { reject(e); }
  });
}

export class PeopleBed {
  private readonly c: AudioContext;
  private readonly slots: Record<PeopleLayer, Slot>;
  private bus: GainNode | null = null;
  private busNodes: AudioNode[] = [];
  private mix: PeopleMix = { ...ZERO };
  private requested = false;
  private stopped = false;
  private readonly fetchBytes: (url: string) => Promise<ArrayBuffer>;
  private readonly urlFor: (layer: PeopleLayer) => string;
  /** called whenever a layer becomes ready or fails */
  onChange: (() => void) | null = null;

  constructor(private readonly g: Graph, private readonly rng: Rng, opts: PeopleOptions = {}) {
    this.c = g.c;
    this.fetchBytes = opts.fetchBytes ?? defaultFetch;
    this.urlFor = opts.urlFor ?? defaultPeopleUrl;
    const slot = (): Slot => ({ state: 'idle', src: null, gain: null, nodes: [], seconds: 0 });
    this.slots = { lobby: slot(), office: slot(), cafe: slot(), steps: slot() };
  }

  static supported(c: AudioContext, opts: PeopleOptions = {}): boolean {
    if (typeof (c as { decodeAudioData?: unknown }).decodeAudioData !== 'function') return false;
    return !!opts.fetchBytes || typeof fetch === 'function';
  }

  /** Start fetching all four loops (once). Each loads and fails on its own. */
  load(): void {
    if (this.requested || this.stopped) return;
    this.requested = true;
    for (const l of PEOPLE_LAYERS) void this.loadOne(l);
  }

  /** True once the layer's recording is playing (possibly at level 0). */
  live(layer: PeopleLayer): boolean { return this.slots[layer].state === 'ready'; }

  setScene(s: SceneInfo): void {
    this.mix = peopleMix(s);
    for (const l of PEOPLE_LAYERS) {
      const gn = this.slots[l].gain;
      if (gn) ramp(gn.gain, this.mix[l], this.c, PEOPLE_FADE_TC);
    }
  }

  get status(): PeopleStatus {
    const states = {} as Record<PeopleLayer, LayerState>;
    const loopSeconds: Partial<PeopleMix> = {};
    for (const l of PEOPLE_LAYERS) {
      states[l] = this.slots[l].state;
      if (this.slots[l].state === 'ready') loopSeconds[l] = this.slots[l].seconds;
    }
    return { requested: this.requested, states, mix: { ...this.mix }, loopSeconds };
  }

  stop(): void {
    this.stopped = true;
    for (const l of PEOPLE_LAYERS) {
      const s = this.slots[l];
      try { s.src?.stop(); } catch { /* not started */ }
      for (const n of s.nodes) { try { n.disconnect(); } catch { /* gone */ } }
      s.src = null; s.gain = null; s.nodes = [];
    }
    for (const n of this.busNodes) { try { n.disconnect(); } catch { /* gone */ } }
    this.bus = null;
    this.busNodes = [];
  }

  // --- internals ---

  private async loadOne(l: PeopleLayer): Promise<void> {
    const slot = this.slots[l];
    slot.state = 'loading';
    try {
      const bytes = await this.fetchBytes(this.urlFor(l));
      if (this.stopped) return;
      const buf = await decode(this.c, bytes);
      if (this.stopped) return;
      // trimming, cross-fading and measuring a 30 s stereo loop is a few passes over ~3M samples: one per slice
      await runSliced(this.installSteps(l, buf), { aborted: () => this.stopped });
    } catch {
      if (!this.stopped) slot.state = 'failed';
    }
    try { this.onChange?.(); } catch { /* never let audio break the game */ }
  }

  /** People bus: soft band-limit (no rumble, no fizz) into the ambience input, so the ambience slider rules it. */
  private ensureBus(): GainNode {
    if (this.bus) return this.bus;
    const { c } = this;
    const bus = c.createGain();
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 110;
    hp.Q.value = 0.5;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 7000;
    lp.Q.value = 0.5;
    bus.connect(hp);
    hp.connect(lp);
    lp.connect(this.g.ambIn);
    this.bus = bus;
    this.busNodes = [bus, hp, lp];
    return bus;
  }

  private *installSteps(l: PeopleLayer, decoded: AudioBuffer): Steps<void> {
    const { c } = this;
    const sr = decoded.sampleRate;
    const chs: Float32Array[] = [];
    for (let i = 0; i < decoded.numberOfChannels; i++) chs.push(decoded.getChannelData(i));
    const range = yield* loopRangeSteps(chs, sr);
    yield;
    const looped: Float32Array[] = [];
    for (const ch of chs) { looped.push(...seamlessLoop([ch], sr, SEAM_FADE_S[l], range)); yield; }
    const len = looped[0]?.length ?? 0;
    const norm = yield* loopGainSteps(looped, TARGET_DB[l]);
    yield;
    if (len < sr || norm <= 0) throw new Error('unusable loop');
    const buf = c.createBuffer(looped.length, len, sr);
    for (let i = 0; i < looped.length; i++) { buf.getChannelData(i).set(looped[i] as Float32Array); yield; }

    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const trim = c.createGain();
    trim.gain.value = norm;
    const gain = c.createGain();
    gain.gain.value = 0;
    src.connect(trim);
    trim.connect(gain);
    gain.connect(this.ensureBus());
    // start somewhere inside the loop so a session never opens on the same second
    src.start(0, this.rng.next() * (len / sr));
    const slot = this.slots[l];
    slot.state = 'ready';
    slot.src = src;
    slot.gain = gain;
    slot.nodes = [src, trim, gain];
    slot.seconds = len / sr;
    ramp(gain.gain, this.mix[l], c, PEOPLE_FADE_TC);
  }
}
