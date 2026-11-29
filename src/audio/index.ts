import { Ambience } from './ambience';
import { buildGraph, duck, ramp, type Graph } from './graph';
import { Music, type MusicStatus } from './music';
import { clamp, createRng, type Rng } from './rng';
import { TrackPlayer, trackFor, type TrackOptions, type TrackStatus } from './tracks';
import { CUES, makeKit } from './sfx';
import type { AudioEngine, PlayOpts, SceneInfo, SoundCue, Volumes } from './types';

export type { AudioEngine, PlayOpts, SceneInfo, SoundCue, Volumes } from './types';
export { ALL_CUES } from './types';
export type { TrackStatus } from './tracks';

const DEFAULT_VOLUMES: Volumes = { master: 0.8, music: 0.5, sfx: 0.8, ambience: 0.6 };
/** global cap on simultaneous sfx voices */
const MAX_TOTAL_VOICES = 24;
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
}

export interface AudioDebug {
  readonly available: boolean;
  readonly unlocked: boolean;
  readonly context: AudioContext | null;
  readonly analyser: AnalyserNode | null;
  readonly graph: Graph | null;
  played: Partial<Record<SoundCue, number>>;
  dropped: Partial<Record<SoundCue, number>>;
  activeVoices(cue: SoundCue): number;
  totalVoices(): number;
  music(): MusicStatus | null;
  /** recorded-score player state; null when the synth is the only score */
  tracks(): TrackStatus | null;
  /** true while the synthesised score is the one playing */
  synthActive(): boolean;
  ambienceClinks(): number;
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
  let timer: ReturnType<typeof setInterval> | null = null;
  let unlocking: Promise<void> | null = null;
  let started = false;
  let sfxRng: Rng = createRng(opts.sfxSeed ?? 0x5eed1e);
  const lastPlay = new Map<SoundCue, number>();
  const live = new Map<SoundCue, number[]>();
  const played: Partial<Record<SoundCue, number>> = {};
  const dropped: Partial<Record<SoundCue, number>> = {};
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
    if (scene) { ambience?.setScene(scene); music?.setScene(scene); }
    applyTrack();
    tracks?.start();
    syncScore();
    applyVolumes(true);
    timer = setInterval(pump, TICK_MS);
    pump();
  }

  function init(): boolean {
    if (graph) return true;
    if (unavailable || disposed) return false;
    let c: AudioContext | null = null;
    try { c = factory(); } catch { c = null; }
    if (!c) { unavailable = true; return false; }
    try {
      const seed = opts.seed ?? ((Date.now() ^ 0x9e3779b9) >>> 0);
      graph = buildGraph(c, createRng(0xa11ce5));
      music = new Music(graph, seed);
      const topts = opts.tracks === false ? undefined : (opts.tracks ?? {});
      if (topts && TrackPlayer.supported(c, topts)) tracks = new TrackPlayer(graph, topts);
      ambience = new Ambience(graph);
      sfxRng = createRng(opts.sfxSeed ?? 0x5eed1e);
      graph.env.rng = sfxRng;
      applyVolumes(true);
      c.onstatechange = () => { if (c && c.state === 'running') begin(); };
      if (hasDoc) document.addEventListener('visibilitychange', onVisibility);
      return true;
    } catch {
      unavailable = true;
      graph = null;
      return false;
    }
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

  function liveVoices(cue: SoundCue, now: number): number[] {
    const arr = (live.get(cue) ?? []).filter((e) => e > now);
    live.set(cue, arr);
    return arr;
  }

  function totalVoices(now: number): number {
    let n = 0;
    for (const cue of live.keys()) n += liveVoices(cue, now).length;
    return n;
  }

  function bump(map: Partial<Record<SoundCue, number>>, cue: SoundCue): void { map[cue] = (map[cue] ?? 0) + 1; }

  const engine: DebugAudioEngine = {
    async unlock(): Promise<void> {
      if (disposed || unavailable) return;
      if (unlocking) return unlocking;
      unlocking = (async () => {
        if (!init() || !graph) return;
        try {
          if (graph.c.state !== 'running') {
            await Promise.race([graph.c.resume(), new Promise<void>((r) => setTimeout(r, 1500))]);
          }
        } catch { /* blocked: onstatechange will start us later */ }
        if (graph.c.state === 'running') { begin(); removeGestureHooks(); }
        else unlocking = null; // allow another attempt from a later gesture
      })();
      return unlocking;
    },

    play(cue: SoundCue, o?: PlayOpts): void {
      const def = CUES[cue];
      if (!def || !graph || disposed || graph.c.state !== 'running') return;
      try {
        const g = graph;
        const now = g.c.currentTime;
        const last = lastPlay.get(cue);
        if (last !== undefined && now - last < def.cooldown) { bump(dropped, cue); return; }
        const voices = liveVoices(cue, now);
        if (voices.length >= def.voices) { bump(dropped, cue); return; }
        if (def.minor && totalVoices(now) >= MAX_TOTAL_VOICES) { bump(dropped, cue); return; }
        if (totalVoices(now) >= MAX_TOTAL_VOICES * 1.5) { bump(dropped, cue); return; }
        lastPlay.set(cue, now);

        const gain = clamp(o?.gain ?? 1, 0, 2);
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
        voices.push(e);
        live.set(cue, voices);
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
      } catch { /* a failed sound must never break the game */ }
    },

    setScene(s: SceneInfo): void {
      if (disposed) return;
      const wasPaused = scene?.paused;
      const wasTitle = scene?.screen === 'title';
      scene = s;
      if (!graph) return;
      try {
        ambience?.setScene(s);
        music?.setScene(s);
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
      try { music?.stop(); tracks?.dispose(); ambience?.stop(); } catch { /* ignore */ }
      const c = graph?.c;
      graph = null;
      music = null;
      tracks = null;
      ambience = null;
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
      activeVoices: (cue) => (graph ? liveVoices(cue, graph.c.currentTime).length : 0),
      totalVoices: () => (graph ? totalVoices(graph.c.currentTime) : 0),
      music: () => music?.status ?? null,
      tracks: () => tracks?.status ?? null,
      synthActive: () => synthOn,
      ambienceClinks: () => ambience?.clinkCount ?? 0,
      pump,
    },
  };
  return engine;
}
