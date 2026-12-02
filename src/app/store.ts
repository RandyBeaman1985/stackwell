// The App implementation: owns the sim, view state, events, saves, settings, the frame loop and audio glue.
import { createAudio } from '../audio';
import type { AudioEngine } from '../audio';
import { createSim, loadSim, SAVE_VERSION, SaveError } from '../sim';
import type { Command, CommandResult, Difficulty, SimWithEvents, SimEvent } from '../sim';
import { buildScene, cueForCommand, cuesForEvents, panFor, playCues, SCENE_INTERVAL_MS } from './audioGlue';
import type {
  App, AppEvent, Renderer, SaveSlotInfo, Settings, UI, ViewState,
} from './contract';
import { buildDemoTower } from './demo';
import { Emitter } from './emitter';
import { createAccumulator, TICK_BUDGET_MS } from './loop';
import { tidyMoney } from './money';
import { CachedSaveStore, openIdbKV, SaveStore } from './saves';
import type { SaveKV, SaveStoreLike } from './saves';
import { loadSettings, safeStorage, saveSettings, sanitizeSettings } from './settings';
import { makeThumb, THUMB_H, THUMB_W } from './thumb';

export interface AppOptions {
  storage?: Storage | null;
  audio?: AudioEngine;
  now?: () => number;
  /** build the live demo tower shown behind the title screen (default true) */
  demo?: boolean;
  /**
   * Where saves live. Default: IndexedDB (gzip) in a browser that has it, otherwise `storage` (localStorage).
   * Tests pass `() => Promise<SaveKV>` to exercise the cached store, or leave it out to get the sync store.
   */
  saveKV?: () => Promise<SaveKV>;
  /** Monotonic clock (ms) for the per-frame sim tick budget (default performance.now). */
  clock?: () => number;
}

export interface AppHost extends App {
  /** Advance one animation frame: sim ticks, events, audio, renderer, ui. */
  frame(dtMs: number): void;
  attach(parts: { renderer?: Renderer; ui?: UI }): void;
  readonly renderer: Renderer | null;
  /** Persist an autosave now (no-op on the title screen). */
  autosave(): void;
  /** Resolves once the save cache is loaded: await it before showing the title screen (Continue reads saves). */
  readonly ready: Promise<void>;
  /** Resolves when every background save write has reached storage. */
  flushSaves(): Promise<void>;
  /** The page is going away: park unfinished writes where the next boot finds them. */
  pageHide(): void;
  dispose(): void;
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
  }
  return false;
};

export function createApp(opts: AppOptions = {}): AppHost {
  const storage = opts.storage === undefined ? safeStorage() : opts.storage;
  const now = opts.now ?? ((): number => Date.now());
  const clock = opts.clock ?? ((): number => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  const emitter = new Emitter();
  // Default (production) storage is IndexedDB; an explicit `storage` option without `saveKV` (unit tests) is localStorage-only.
  const kvOpener = opts.saveKV ?? (opts.storage === undefined && typeof indexedDB !== 'undefined' ? () => openIdbKV() : null);
  const saves: SaveStoreLike = kvOpener
    ? new CachedSaveStore(kvOpener, storage, { onSettled: (slot, r) => settleSave(slot, r) })
    : new SaveStore(storage);
  const acc = createAccumulator();
  const settings0 = loadSettings(storage);
  const audio: AudioEngine = opts.audio ?? createAudio(settings0.volumes);
  audio.setVolumes(settings0.volumes);
  audio.setMuted(settings0.muted);

  let renderer: Renderer | null = null;
  let ui: UI | null = null;
  let sim: SimWithEvents = makeDemo();
  let sinceAutosaveMs = 0;
  let sinceSceneMs = SCENE_INTERVAL_MS;
  let disposed = false;

  const view: ViewState = {
    screen: 'title',
    tool: { kind: 'inspect' },
    rentBrush: 'fair',
    overlay: null,
    speed: 1,
    paused: false,
    selection: null,
    follow: null,
    ghost: null,
    hover: null,
    hint: null,
    guide: null,
    settings: settings0,
  };

  function makeDemo(): SimWithEvents {
    const s = createSim({ seed: 20261111, difficulty: 'relaxed', name: 'Demo Tower', debug: true });
    if (opts.demo !== false) {
      try { buildDemoTower(s); } catch (e) { console.warn('[stackwell] demo tower failed', e); }
    }
    return s;
  }

  function toast(text: string, severity: Extract<AppEvent, { type: 'toast' }>['severity'] = 'info'): void {
    emitter.emit({ type: 'toast', text: tidyMoney(text), severity });
  }

  function setView(patch: Partial<ViewState>): void {
    const changed: (keyof ViewState)[] = [];
    const { settings: settingsPatch, ...rest } = patch;
    for (const k of Object.keys(rest) as (keyof ViewState)[]) {
      const next = (rest as Record<string, unknown>)[k];
      if (same(view[k], next)) continue;
      (view as unknown as Record<string, unknown>)[k] = next;
      changed.push(k);
    }
    if (settingsPatch) setSettings(settingsPatch);
    if (changed.length) {
      if (changed.includes('speed') || changed.includes('paused')) {
        if (view.screen === 'game') audio.play('time.speedChange');
      }
      if (changed.includes('selection') && view.follow !== null && view.selection?.kind !== 'person') {
        view.follow = null;
        changed.push('follow');
      }
      emitter.emit({ type: 'viewChanged', keys: changed });
    }
  }

  function setSettings(patch: Partial<Settings>): void {
    const merged = sanitizeSettings({ ...view.settings, ...patch, volumes: { ...view.settings.volumes, ...(patch.volumes ?? {}) } }, view.settings);
    if (same(merged, view.settings)) return;
    view.settings = merged;
    audio.setVolumes(merged.volumes);
    audio.setMuted(merged.muted);
    saveSettings(storage, merged);
    emitter.emit({ type: 'viewChanged', keys: ['settings'] });
  }

  function vp(): ReturnType<Renderer['viewport']> | null {
    try { return renderer ? renderer.viewport() : null; } catch { return null; }
  }

  function run(cmd: Command, source: 'canvas' | 'ui' | 'key'): CommandResult {
    const res = sim.apply(cmd);
    emitter.emit({ type: 'command', result: res, source });
    const cue = cueForCommand(cmd, res, source);
    if (cue) {
      const opts2 = { ...(cue.opts ?? {}) };
      if (cmd.type === 'placeRoom') opts2.pan = panFor(cmd.x + (cmd.w ?? 1) / 2, vp());
      playCues(audio, [{ cue: cue.cue, opts: opts2 }]);
    }
    if (!res.ok && cmd.type !== 'tutorialFlag') toast(res.text, 'warn');
    return res;
  }

  function undoRedo(which: 'undo' | 'redo'): CommandResult {
    const res = which === 'undo' ? sim.undo() : sim.redo();
    emitter.emit({ type: 'command', result: res, source: 'key' });
    if (res.ok) {
      playCues(audio, [{ cue: 'build.undo' }]);
      // the sim's undo text already says what happened ("Undid Café, refunded …"); redo texts need the prefix
      toast(which === 'undo' || /^(undid|restored|redid)\b/i.test(res.text) ? res.text : `Redid: ${res.text}`, 'info');
    }
    else { playCues(audio, [{ cue: 'ui.error' }]); toast(res.text, 'warn'); }
    return res;
  }

  function replaceSim(next: SimWithEvents, screen: 'title' | 'game', paused: boolean): void {
    sim = next;
    acc.reset();
    sinceAutosaveMs = 0;
    emitter.emit({ type: 'simReplaced' });
    setView({
      screen, paused, speed: 1, selection: null, follow: null, ghost: null, hover: null, hint: null, guide: null,
      tool: { kind: 'inspect' }, overlay: null,
    });
  }

  function slotInfo(slot: string): Omit<SaveSlotInfo, 'slot'> {
    const sum = sim.query.summary();
    return { name: sum.name, clockLabel: sum.clock.label, charter: sum.charter, population: sum.population, savedAt: now() };
  }

  /** A background write finished: say so (manual slots) or explain what went wrong. */
  function settleSave(slot: string, r: { ok: true } | { ok: false; text: string }): void {
    if (r.ok) {
      emitter.emit({ type: 'saved', slot });
      if (slot !== 'auto') toast(`Saved to slot ${slot}.`, 'good');
    } else {
      toast(r.text, 'bad');
      if (slot === 'auto') console.warn('[stackwell] autosave failed:', r.text);
    }
  }

  function save(slot: string): void {
    if (view.screen !== 'game') return;
    try {
      // thumbnail: the renderer's small capture when it has one (a few ms), else a full screenshot shrunk in the
      // background (encoding a full-size PNG costs 20 to 100+ ms on the main thread, a visible hitch per autosave)
      const small = safeThumbnail();
      const shot = small ? '' : safeScreenshot();
      const info = small ? { ...slotInfo(slot), thumb: small } : slotInfo(slot);
      const res = saves.write(slot, sim.serialize(), info);
      if (res === true) settleSave(slot, { ok: true }); // sync store: the hook is not involved
      if (shot) void makeThumb(shot).then((t) => { if (t && !disposed) { saves.setThumb(slot, info.savedAt, t); emitter.emit({ type: 'saved', slot }); } });
    } catch (e) {
      const text = e instanceof SaveError ? e.message : 'Saving failed.';
      toast(text, 'bad');
      if (slot === 'auto') console.warn('[stackwell] autosave failed:', text);
    }
  }

  function safeScreenshot(): string {
    try { return renderer ? renderer.screenshot() : ''; } catch { return ''; }
  }

  function safeThumbnail(): string {
    try {
      const t = renderer?.thumbnail?.(THUMB_W, THUMB_H) ?? '';
      return t.startsWith('data:image') ? t : '';
    } catch { return ''; }
  }

  /** Version of a save's text, read from its header (state.version is the first key); null if unknown. */
  function saveVersionOf(json: string): number | null {
    const m = /"version"\s*:\s*(\d+)/.exec(json.slice(0, 400));
    return m ? Number(m[1]) : null;
  }
  function upgradeNote(json: string): string {
    const v = saveVersionOf(json);
    return v !== null && v < SAVE_VERSION ? ` This save was made by an older version (v${v}) and has been upgraded to v${SAVE_VERSION}; saving again keeps the new format.` : '';
  }

  function load(slot: string): boolean {
    let loaded: SimWithEvents;
    let note = '';
    try {
      const text = saves.read(slot);
      note = upgradeNote(text);
      loaded = loadSim(text);
    } catch (e) {
      const text = e instanceof SaveError ? e.message : 'That save could not be read.';
      toast(slot === 'auto' ? `Autosave could not be loaded. ${text}` : `Slot ${slot} could not be loaded. ${text}`, 'bad');
      return false;
    }
    replaceSim(loaded, 'game', true);
    toast(`Loaded “${loaded.state.name}”. Press Space to resume.${note}`, 'info');
    return true;
  }

  function importSave(json: string): boolean {
    let loaded: SimWithEvents;
    try {
      loaded = loadSim(json);
    } catch (e) {
      toast(e instanceof SaveError ? `Import failed. ${e.message}` : 'Import failed: that file is not a Stackwell save.', 'bad');
      return false;
    }
    replaceSim(loaded, 'game', true);
    toast(`Imported “${loaded.state.name}”. Press Space to resume.${upgradeNote(json)}`, 'good');
    return true;
  }

  function newGame(o: { name: string; difficulty: Difficulty; seed?: number }): void {
    const seed = o.seed !== undefined && Number.isFinite(o.seed) ? Math.trunc(o.seed) >>> 0 : (now() ^ 0x5bd1e995) >>> 0;
    const name = (o.name || 'Stackwell Tower').trim().slice(0, 40) || 'Stackwell Tower';
    replaceSim(createSim({ seed, difficulty: o.difficulty, name }), 'game', false);
  }

  function quitToTitle(): void {
    if (view.screen === 'game' && !sim.state.gameOver) save('auto');
    replaceSim(makeDemo(), 'title', false);
  }

  const app: AppHost = {
    get sim() { return sim; },
    get view() { return view; },
    get audio() { return audio; },
    get renderer() { return renderer; },
    ready: saves.ready,
    flushSaves: () => saves.flush(),
    pageHide: () => saves.dumpPending(),
    setView, setSettings,
    on: (type, fn) => emitter.on(type, fn),
    emit: (e) => emitter.emit(e),
    run,
    undo: () => undoRedo('undo'),
    redo: () => undoRedo('redo'),
    newGame, save, load,
    listSaves: () => saves.list(),
    deleteSave: (slot) => saves.delete(slot),
    exportSave: () => sim.serialize(),
    importSave, quitToTitle,
    attach(parts) {
      if (parts.renderer) renderer = parts.renderer;
      if (parts.ui) ui = parts.ui;
    },
    autosave() { if (view.screen === 'game' && view.settings.autosaveMinutes > 0 && !sim.state.gameOver) save('auto'); },
    frame(dtMs) {
      if (disposed) return;
      const dt = Math.max(0, Math.min(dtMs, 1000));
      const ticks = acc.advance(dt, view.speed, view.paused && view.screen === 'game');
      const events: SimEvent[] = sim.drainEvents();
      const t0 = ticks > 1 ? clock() : 0;
      for (let i = 0; i < ticks; i++) {
        const ev = sim.step();
        if (ev.length) events.push(...ev);
        if (sim.state.gameOver) break;
        // out of time for this frame: the rest run on the next frames (see TICK_BUDGET_MS)
        if (i + 1 < ticks && clock() - t0 > TICK_BUDGET_MS) { acc.refund(ticks - i - 1); break; }
      }
      if (events.length) {
        emitter.emit({ type: 'simEvents', events });
        if (view.screen === 'game') playCues(audio, cuesForEvents(events, sim, vp()));
      }
      sinceSceneMs += dt;
      if (sinceSceneMs >= SCENE_INTERVAL_MS) {
        sinceSceneMs = 0;
        try { audio.setScene(buildScene(sim, view, vp())); } catch { /* audio is optional */ }
      }
      renderer?.frame(dt, acc.alpha());
      // after the renderer: the thumbnail can then reuse the frame just drawn instead of drawing another
      if (view.screen === 'game' && view.settings.autosaveMinutes > 0 && !view.paused) {
        sinceAutosaveMs += dt;
        if (sinceAutosaveMs >= view.settings.autosaveMinutes * 60_000) { sinceAutosaveMs = 0; app.autosave(); }
      }
      ui?.frame(dt);
    },
    dispose() {
      disposed = true;
      emitter.clear();
      try { audio.dispose(); } catch { /* ignore */ }
    },
  };
  return app;
}
