// Shared contract between app shell, renderer, UI and audio glue.
// Owner: orchestrator. Renderer and UI code import from here; neither imports the other.
import type {
  BuildableId, CommandResult, Difficulty, GhostResult, OverlayKind, Sim, SimEvent,
} from '../sim';
import type { AudioEngine } from '../audio';

export type Speed = 1 | 2 | 4;

/** What the pointer does on the tower canvas. */
export type Tool =
  | { kind: 'inspect' }
  | { kind: 'build'; id: BuildableId }
  | { kind: 'demolish' }
  | { kind: 'rent' } // paint rent level onto rooms (uses view.rentBrush)
  | { kind: 'eyedropper' };

export type Selection =
  | { kind: 'room'; id: number }
  | { kind: 'shaft'; id: number }
  | { kind: 'person'; id: number }
  | null;

export interface Settings {
  uiScale: number; // 0.8 .. 1.5
  colorBlindMood: boolean; // alternative mood palette
  reducedMotion: boolean;
  showPeople: boolean;
  edgePan: boolean;
  autosaveMinutes: number; // real minutes, 0 = off
  volumes: { master: number; music: number; sfx: number; ambience: number };
  muted: boolean;
  /**
   * Key rebinding (additive, optional): the complete combo -> action map when the player has customised
   * the keys; absent = the defaults in keymap.ts. Combos look like `mod+shift+z`, `space`, `shift+digit1`.
   */
  keymap?: Record<string, string>;
  /**
   * What an unmodified scroll on the tower does (additive, optional; absent = 'auto'). 'auto' tells the
   * devices apart: two-finger trackpad scroll pans, a notched mouse wheel zooms at the cursor. 'pan' and
   * 'zoom' force one behaviour. Pinch and Ctrl/Cmd + scroll always zoom; Shift + wheel always pans sideways.
   */
  wheelMode?: 'auto' | 'pan' | 'zoom';
}

/**
 * The overlay heat ramp (good -> bad), five evenly spaced stops. The renderer colours rooms with it and the overlay
 * legend bar draws the same gradient, so a colour on a room means what it means on the legend.
 */
export const HEAT_RAMP = {
  normal: [0x2fb8a6, 0x96cd5a, 0xf2c94c, 0xf08c3c, 0xd9366f],
  colorBlind: [0x3b8fd9, 0x8cbebe, 0xf2c94c, 0xbe7878, 0x5a2a82],
} as const;

/** Mood colours. Renderer and UI must both read them from here. */
export const MOOD_COLORS = {
  normal: { calm: 0x2fb8a6, uneasy: 0xf2a93b, fuming: 0xd9366f },
  colorBlind: { calm: 0x3b8fd9, uneasy: 0xf2c94c, fuming: 0x5a2a82 },
} as const;

export interface ViewState {
  screen: 'title' | 'game';
  tool: Tool;
  rentBrush: 'budget' | 'fair' | 'premium' | 'luxe';
  overlay: OverlayKind | null;
  speed: Speed;
  paused: boolean;
  selection: Selection;
  /** Person the camera follows, if any. */
  follow: number | null;
  /** Live result of the current build drag, for the status bar (set by renderer). */
  ghost: GhostResult | null;
  /** Tile under the pointer (set by renderer), null when off the lot. */
  hover: { floor: number; x: number } | null;
  /**
   * Short sentence the renderer wants in the status bar for the current gesture, e.g. while hovering or
   * dragging a lift shaft's end ("Stretch Lift A to F8"). null = the normal build/inspect wording.
   */
  hint: string | null;
  /**
   * Tutorial on-canvas guidance (additive, optional): a tile rectangle the renderer outlines with a pulsing
   * region and a label. `floor` is the bottom floor, `h` the number of floors it spans (usually 1), `x`/`w` in tiles.
   * Set by the UI's tutorial, cleared (null) when the step completes or the tutorial ends.
   */
  guide?: { floor: number; x: number; w: number; h: number; label: string; builds?: BuildableId[] } | null;
  /**
   * Hold-to-pan (additive, optional). The key handler sets 'held' while the pause key (Space) is down; the
   * renderer turns a left-drag into a pan while it is held and marks it 'used', and then releasing the key
   * does not pause. Only a press with no drag toggles pause. null / absent = not held.
   */
  panHold?: 'held' | 'used' | null;
  settings: Settings;
}

export type AppEvent =
  | { type: 'viewChanged'; keys: (keyof ViewState)[] }
  | { type: 'simReplaced' } // new game or load: drop every cached reference to the old sim
  | { type: 'simEvents'; events: SimEvent[] } // once per frame when there are any
  | { type: 'command'; result: CommandResult; source: 'canvas' | 'ui' | 'key' }
  | { type: 'toast'; text: string; severity: 'info' | 'good' | 'warn' | 'bad' }
  | { type: 'jumpTo'; floor: number; x: number } // UI asks renderer to centre the camera
  | { type: 'camera'; op: 'zoomIn' | 'zoomOut' | 'fit' } // zoom keys / zoom buttons / "fit the tower" (additive)
  | { type: 'saved'; slot: string };

export interface SaveSlotInfo {
  slot: string; // 'auto' | '1' | '2' | '3'
  name: string;
  clockLabel: string;
  charter: number;
  population: number;
  savedAt: number; // epoch ms
  /** small JPEG data URL of the tower when it was saved (additive, optional) */
  thumb?: string;
  /** stored size in bytes, after compression (additive, optional) */
  bytes?: number;
  /** the slot's data could not be read back (additive, optional); loading it is refused with an explanation */
  damaged?: boolean;
}

export interface App {
  /** Current sim. Replaced on new game / load: always read through `app.sim`. */
  readonly sim: Sim;
  readonly view: Readonly<ViewState>;
  readonly audio: AudioEngine;

  /** Shallow-merge into view state and emit viewChanged. */
  setView(patch: Partial<ViewState>): void;
  setSettings(patch: Partial<Settings>): void;
  on<T extends AppEvent['type']>(type: T, fn: (e: Extract<AppEvent, { type: T }>) => void): () => void;
  emit(e: AppEvent): void;

  /** Apply a sim command, emit `command`, play build/error sounds, return the result. */
  run(cmd: Parameters<Sim['apply']>[0], source: 'canvas' | 'ui' | 'key'): CommandResult;
  undo(): CommandResult;
  redo(): CommandResult;

  newGame(opts: { name: string; difficulty: Difficulty; seed?: number }): void;
  save(slot: string): void;
  /**
   * Synchronous: reads the in-memory save cache that the app fills (and awaits) at boot, so it never touches
   * IndexedDB itself. Writes (`save`) update the cache at once and persist in the background.
   */
  load(slot: string): boolean;
  listSaves(): SaveSlotInfo[];
  deleteSave(slot: string): void;
  exportSave(): string; // JSON text for download
  importSave(json: string): boolean;
  quitToTitle(): void;
}

/** Camera info the UI needs for the minimap; implemented by the renderer. */
export interface Renderer {
  /** Visible world rect in tiles/floors (fractional). */
  viewport(): { x0: number; x1: number; floor0: number; floor1: number; zoom: number };
  centerOn(floor: number, x: number, opts?: { zoom?: number; instant?: boolean }): void;
  /** Called by the app every animation frame after sim stepping. `alpha` 0..1 = progress to next tick. */
  frame(dtMs: number, alpha: number): void;
  /** PNG data URL of the current view (for save thumbnails / tests). */
  screenshot(): string;
  /**
   * Small JPEG data URL of the current view, cover-cropped to w x h (additive, optional). Save thumbnails use
   * it instead of `screenshot`, which encodes a full-size PNG on the main thread.
   */
  thumbnail?(w: number, h: number): string;
  destroy(): void;
}

export interface UI {
  /** Called by the app every animation frame; UI must throttle its own DOM work. */
  frame(dtMs: number): void;
  destroy(): void;
}

// Factories each side must export:
//   src/render/index.ts : export async function createRenderer(app: App, host: HTMLElement): Promise<Renderer>
//   src/ui/index.ts     : export function createUI(app: App, root: HTMLElement, renderer: Renderer): UI
// DOM layout owned by the app shell (index.html + src/app/main.ts):
//   <div id="app"><div id="stage"></div><div id="ui"></div></div>
//   #stage fills the window (canvas host); #ui overlays it with pointer-events:none, and the
//   UI re-enables pointer events on its own panels so the canvas receives everything else.
