import { Ambience } from './ambience';
import { Governor, type DropReason } from './governor';
import { buildGraphSteps, duck, ramp, type Graph } from './graph';
import { runSliced } from './slices';
import { Music, type MusicStatus } from './music';
import { PeopleBed, wantsApplause, type PeopleOptions, type PeopleStatus } from './people';
import { clamp, createRng, type Rng } from './rng';
import { TrackPlayer, trackFor, type TrackOptions, type TrackStatus } from './tracks';
import { CUES, makeKit } from './sfx';
import type { AudioEngine, PlayOpts, SceneInfo, SoundCue, Volumes } from './types';

export type { AudioEngine, PlayOpts, SceneInfo, SoundCue, Volumes } from './types';
export { ALL_CUES } from './types';
export type { TrackStatus } from './tracks';
export type { PeopleStatus } from './people';
export { MAX_VOICES, POLICY, type CueClass, type CuePolicy, type DropReason } from './governor';

const DEFAULT_VOLUMES: Volumes = { master: 0.8, music: 0.5, sfx: 0.8, ambience: 0.6 };
const TICK_MS = 50;

export interface AudioOptions {
  /** seed for music composition (default: time based, so every session differs) */
  seed?: number;
  /** seed for sfx variation (default: fixed) */
  sfxSeed?: number;
  /** supply a context (tests); return null to simulate no WebAudio */
  contextFactory?: () => AudioContext | null;
  /** attach one-shot pointer/key listeners that unlock audio (default true) */
  autoUnlock?: boolean;
  /** recorded-score options (tests); false forces the synthesised score */
  tracks?: TrackOptions | false;
  /** recorded people-bed options (tests); false keeps only the synthesised crowd */
  people?: PeopleOptions | false;
}

export interface AudioDebug {
  readonly available: boolean;
  readonly unlocked: boolean;
  readonly context: AudioContext | null;
  readonly analyser: AnalyserNode | null;
  readonly graph: Graph | null;
  played: Partial<Record<SoundCue, number>>;
  dropped: Partial<Record<SoundCue, number>>;
  /** why requests were dropped, per reason */
  dropReasons: Partial<Record<DropReason, number>>;
  activeVoices(cue: SoundCue): number;
  totalVoices(): number;
  music(): MusicStatus | null;
  /** recorded-score player state; null when the synth is the only score */
  tracks(): TrackStatus | null;
  /** true while the synthesised score is the one playing */
  synthActive(): boolean;
  ambienceClinks(): number;
  /** recorded people-bed state; null when it is unsupported or disabled */
  people(): PeopleStatus | null;
  /** run the music/ambience scheduler once (tests) */
  pump(): void;
}

export interface DebugAudioEngine extends AudioEngine { readonly debug: AudioDebug }

function defaultFactory(): AudioContext | null {
  const g = globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  if (!Ctor) return null;
  try { return new Ctor({ latencyHint: 'interactive' }); } catch { return null; }
}

export function createAudio(initial?: Partial<Volumes>, opts: AudioOptions = {}): DebugAudioEngine {
  const volumes: Volumes = { ...DEFAULT_VOLUMES };
  const factory = opts.contextFactory ?? defaultFactory;
  let muted = false;
  let disposed = false;
  let unavailable = false;
  let scene: SceneInfo | null = null;
  let graph: Graph | null = null;
  let music: Music | null = null;
  let tracks: TrackPlayer | null = null;
  let synthOn = false;
  let ambience: Ambience | null = null;
  let people: PeopleBed | null = null;
  /** created in the unlock gesture; `graph` is set once the sliced build has finished */
  let ctx: AudioContext | null = null;
  let building: Promise<boolean> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let unlocking: Promise<void> | null = null;
  let started = false;
  let sfxRng: Rng = createRng(opts.sfxSeed ?? 0x5eed1e);
  // its own stream so jittered gaps never shift the pitch drift of the sounds themselves
  let governor = new Governor(createRng((opts.sfxSeed ?? 0x5eed1e) ^ 0x60fe));
  const played: Partial<Record<SoundCue, number>> = {};
  const dropped: Partial<Record<SoundCue, number>> = {};
  const dropReasons: Partial<Record<DropReason, number>> = {};
  const hasDoc = typeof document !== 'undefined';

  setVolumesInternal(initial);

  function setVolumesInternal(v?: Partial<Volumes>): void {
    if (!v) return;
    for (const k of ['master', 'music', 'sfx', 'ambience'] as const) {
      const x = v[k];
      if (typeof x === 'number' && Number.isFinite(x)) volumes[k] = clamp(x, 0, 1);
    }
  }

  /** the pause dip applies in game only; the title screen reports paused but should be heard in full */
  function dipped(): boolean { return !!scene && scene.paused && scene.screen !== 'title'; }

  function applyVolumes(immediate = false): void {
    if (!graph) return;
    const g = graph;
    const paused = dipped();
    const tc = immediate ? 0.005 : 0.08;
    // perceptual-ish curve so mid slider positions are usable
    const curve = (x: number): number => x * x;
    ramp(g.master.gain, muted ? 0 : curve(volumes.master) * 1.1, g.c, tc);
    ramp(g.sfx.gain, curve(volumes.sfx), g.c, tc);
    ramp(g.sfxWet.gain, curve(volumes.sfx), g.c, tc);
    ramp(g.musicBus.gain, curve(volumes.music) * (paused ? 0.5 : 1) * 0.9, g.c, paused ? 0.6 : 0.3);
    ramp(g.ambBus.gain, curve(volumes.ambience) * (paused ? 0.6 : 1) * 1.1, g.c, 0.4);
  }

  function pump(): void {
    if (!graph || graph.c.state !== 'running') return;
    try {
      tracks?.pump();
      syncScore();
      music?.pump();
      ambience?.tick();
    } catch { /* never let audio crash the game */ }
  }

  /** Which recording the scene wants (title until the first scene says otherwise). */
  function applyTrack(): void {
    if (!tracks) return;
    tracks.setDesired(scene ? trackFor(scene.screen ?? 'game', scene.period) : 'title');
  }

  /** The synth plays only when there is no recorded score or the wanted recording failed. */
  function syncScore(): void {
    if (!graph || !started || !music) return;
    const want = !tracks || tracks.failed;
    if (want !== synthOn) {
      synthOn = want;
      if (want) music.start(); else music.stop();
    }
    // the synth drives the music filter itself; for recordings keep it open, closing it a little while paused
    if (!synthOn) ramp(graph.musicFilter.frequency, dipped() ? 1800 : 18000, graph.c, 0.5);
  }

  /** The people loops download only once the game screen is up and audio is running. */
  function maybeLoadPeople(): void {
    if (people && started && scene && (scene.screen ?? 'game') === 'game') people.load();
  }

  function onVisibility(): void {
    if (!graph) return;
    const c = graph.c;
    try {
      if (document.hidden) void c.suspend().catch(() => undefined);
      else if (started) void c.resume().catch(() => undefined);
    } catch { /* ignore */ }
  }

  function begin(): void {
    if (started || !graph || disposed) return;
    if (graph.c.state !== 'running') return;
    started = true;
    ambience?.start();
    if (scene) { ambience?.setScene(scene); music?.setScene(scene); people?.setScene(scene); }
    maybeLoadPeople();
    applyTrack();
    tracks?.start();
    syncScore();
    applyVolumes(true);
    timer = setInterval(pump, TICK_MS);
    pump();
  }

  /**
   * Step 1, inside the user gesture: create the context (cheap) so it may be resumed there.
   * Nothing is built yet; the heavy part comes after the gesture, in slices.
   */
  function createContext(): AudioContext | null {
    if (ctx) return ctx;
    if (unavailable || disposed) return null;
    let c: AudioContext | null = null;
    try { c = factory(); } catch { c = null; }
    if (!c) { unavailable = true; return null; }
    ctx = c;
    const cc = c;
    cc.onstatechange = () => { if (cc.state === 'running') begin(); };
    return cc;
  }

  /**
   * Step 2, after the gesture: build the graph, its noise and reverb buffers and the ambience buffers in bursts
   * of a few milliseconds between frames (slices.ts), then wire the rest. The engine counts as built (`graph`
   * set) only when everything is in place, so play() and begin() never see half a graph.
   */
  function build(c: AudioContext): Promise<boolean> {
    building ??= (async (): Promise<boolean> => {
      const aborted = (): boolean => disposed;
      try {
        const seed = opts.seed ?? ((Date.now() ^ 0x9e3779b9) >>> 0);
        const g = await runSliced(buildGraphSteps(c, createRng(0xa11ce5)), { aborted });
        sfxRng = createRng(opts.sfxSeed ?? 0x5eed1e);
        g.env.rng = sfxRng;
        const amb = new Ambience(g);
        await runSliced(amb.prepareSteps(), { aborted });
        if (disposed) return false;
        music = new Music(g, seed);
        const topts = opts.tracks === false ? undefined : (opts.tracks ?? {});
        if (topts && TrackPlayer.supported(c, topts)) tracks = new TrackPlayer(g, topts);
        ambience = amb;
        const popts = opts.people === false ? undefined : (opts.people ?? {});
        if (popts && PeopleBed.supported(c, popts)) {
          const bed = new PeopleBed(g, createRng((opts.sfxSeed ?? 0x5eed1e) ^ 0x9e09), popts);
          bed.onChange = () => { ambience?.setRecorded({ crowd: bed.live('lobby'), cafe: bed.live('cafe') }); };
          people = bed;
        }
        governor = new Governor(createRng((opts.sfxSeed ?? 0x5eed1e) ^ 0x60fe));
        governor.setScene(scene);
        graph = g;
        applyVolumes(true);
        if (hasDoc) document.addEventListener('visibilitychange', onVisibility);
        return true;
      } catch {
        if (!disposed) unavailable = true;
        graph = null;
        return false;
      }
    })();
    return building;
  }

  const unlockOnce = (): void => { void engine.unlock(); };
  function removeGestureHooks(): void {
    if (!hasDoc) return;
    document.removeEventListener('pointerdown', unlockOnce, true);
    document.removeEventListener('keydown', unlockOnce, true);
    document.removeEventListener('touchend', unlockOnce, true);
  }
  if (hasDoc && opts.autoUnlock !== false) {
    document.addEventListener('pointerdown', unlockOnce, true);
    document.addEventListener('keydown', unlockOnce, true);
    document.addEventListener('touchend', unlockOnce, true);
  }

  function bump<K extends string>(map: Partial<Record<K, number>>, k: K): void { map[k] = (map[k] ?? 0) + 1; }

  const engine: DebugAudioEngine = {
    async unlock(): Promise<void> {
      if (disposed || unavailable) return;
      if (unlocking) return unlocking;
      // inside the gesture: create and resume the context (both cheap); everything heavy waits for build()
      const c = createContext();
      if (!c) return;
      let resumed: Promise<void> = Promise.resolve();
      try { if (c.state !== 'running') resumed = Promise.resolve(c.resume()).catch(() => undefined); } catch { /* blocked */ }
      unlocking = (async () => {
        if (!(await build(c)) || !graph) return;
        try {
          if (c.state !== 'running') await Promise.race([resumed, new Promise<void>((r) => setTimeout(r, 1500))]);
        } catch { /* blocked: onstatechange will start us later */ }
        if (c.state === 'running') { begin(); removeGestureHooks(); }
        else unlocking = null; // allow another attempt (and another resume) from a later gesture
      })();
      return unlocking;
    },

    play(cue: SoundCue, o?: PlayOpts): void {
      const def = CUES[cue];
      if (!def || !graph || disposed || graph.c.state !== 'running') return;
      try {
        const g = graph;
        const now = g.c.currentTime;
        const verdict = governor.decide(cue, now, o);
        if (!verdict.ok) { bump(dropped, cue); bump(dropReasons, verdict.reason); return; }

        // caller gain (the glue's on/off-screen factor) x governor gain (density, repeats, zoom)
        const gain = clamp(o?.gain ?? 1, 0, 2) * verdict.gain;
        const pitch = clamp(o?.pitch ?? 1, 0.25, 4) * (1 + (sfxRng.next() * 2 - 1) * def.drift);
        const out = g.c.createGain();
        out.gain.value = def.gain * gain;
        const pan = g.c.createStereoPanner();
        pan.pan.value = clamp(o?.pan ?? 0, -1, 1);
        out.connect(pan);
        pan.connect(g.sfx);
        const send = g.c.createGain();
        send.gain.value = def.wet;
        out.connect(send);
        send.connect(g.sfxWet);

        const t0 = now + 0.012;
        const { kit, end } = makeKit(g.env, out, t0, pitch);
        def.play(kit);
        const e = end();
        governor.commit(cue, now, e);
        bump(played, cue);
        if (def.duck) duck(g, def.duck.depth, def.duck.hold, def.duck.release);
        if (cue === 'charter.earned') music?.stinger(false);
        else if (cue === 'charter.final') music?.stinger(true);
        // tidy the voice bus once every sound inside it has finished
        const tidy = setTimeout(() => {
          try { out.disconnect(); pan.disconnect(); send.disconnect(); } catch { /* gone */ }
        }, Math.max(100, (e - now) * 1000 + 300));
        const maybeUnref = tidy as unknown as { unref?: () => void };
        maybeUnref.unref?.();
        // the people on screen answer a charter fanfare with a light round of applause (its own governed cue)
        if ((cue === 'charter.earned' || cue === 'charter.final') && !o?.force && wantsApplause(scene)) engine.play('people.applause');
      } catch { /* a failed sound must never break the game */ }
    },

    setScene(s: SceneInfo): void {
      if (disposed) return;
      const wasPaused = scene?.paused;
      const wasTitle = scene?.screen === 'title';
      scene = s;
      governor.setScene(s);
      if (!graph) return;
      try {
        ambience?.setScene(s);
        music?.setScene(s);
        people?.setScene(s);
        maybeLoadPeople();
        applyTrack();
        if (wasPaused !== s.paused || wasTitle !== (s.screen === 'title')) applyVolumes();
      } catch { /* ignore */ }
    },

    setVolumes(v: Partial<Volumes>): void {
      setVolumesInternal(v);
      applyVolumes();
    },

    getVolumes(): Volumes { return { ...volumes }; },

    setMuted(m: boolean): void {
      muted = !!m;
      applyVolumes();
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      removeGestureHooks();
      if (timer) clearInterval(timer);
      timer = null;
      if (hasDoc) document.removeEventListener('visibilitychange', onVisibility);
      try { music?.stop(); tracks?.dispose(); ambience?.stop(); people?.stop(); } catch { /* ignore */ }
      const c = graph?.c ?? ctx;
      graph = null;
      ctx = null;
      music = null;
      tracks = null;
      ambience = null;
      people = null;
      if (c) { try { c.onstatechange = null; void c.close().catch(() => undefined); } catch { /* ignore */ } }
    },

    debug: {
      get available() { return !unavailable; },
      get unlocked() { return started; },
      get context() { return graph?.c ?? null; },
      get analyser() { return graph?.analyser ?? null; },
      get graph() { return graph; },
      played,
      dropped,
      dropReasons,
      activeVoices: (cue) => (graph ? governor.active(graph.c.currentTime, cue) : 0),
      totalVoices: () => (graph ? governor.active(graph.c.currentTime) : 0),
      music: () => music?.status ?? null,
      tracks: () => tracks?.status ?? null,
      synthActive: () => synthOn,
      ambienceClinks: () => ambience?.clinkCount ?? 0,
      people: () => people?.status ?? null,
      pump,
    },
  };
  return engine;
}
