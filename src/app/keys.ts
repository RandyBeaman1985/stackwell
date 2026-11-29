// Global keyboard handling. The map lives in keymap.ts so it can be rebound; this file turns actions into effects.
import type { OverlayKind } from '../sim';
import type { App } from './contract';
import { effectiveKeymap, isTypingTarget, resolveAction } from './keymap';
import type { ActionId, Keymap } from './keymap';
import type { UIActions } from './uiActions';

export const OVERLAY_CYCLE: (OverlayKind | null)[] = [null, 'mood', 'wait', 'satisfaction', 'noise', 'reachability', 'income'];

export interface KeyHost {
  app: App;
  ui(): UIActions | null;
}

/** Actions that still work while a dialog is open. */
const ALWAYS: ActionId[] = ['cancel', 'toggleMute', 'help'];

export function runAction(action: ActionId, host: KeyHost): void {
  const { app } = host;
  const ui = host.ui();
  const view = app.view;
  if (view.screen === 'title' && action !== 'toggleMute' && action !== 'help' && action !== 'cancel') return;
  if (ui?.blocking() && !ALWAYS.includes(action)) return;
  switch (action) {
    case 'pause': app.setView({ paused: !view.paused }); break;
    case 'speed1': app.setView({ speed: 1, paused: false }); break;
    case 'speed2': app.setView({ speed: 2, paused: false }); break;
    case 'speed4': app.setView({ speed: 4, paused: false }); break;
    case 'undo': app.undo(); break;
    case 'redo': app.redo(); break;
    case 'cancel':
      if (ui?.escape()) break;
      if (view.screen !== 'game') break;
      if (view.tool.kind !== 'inspect') app.setView({ tool: { kind: 'inspect' }, ghost: null });
      else if (view.selection) app.setView({ selection: null });
      else if (view.overlay) app.setView({ overlay: null });
      else ui?.openMenu();
      break;
    case 'focusPalette': ui?.focusPalette(); break;
    case 'toolDemolish': app.setView({ tool: view.tool.kind === 'demolish' ? { kind: 'inspect' } : { kind: 'demolish' }, ghost: null }); break;
    case 'toolInspect': app.setView({ tool: { kind: 'inspect' }, ghost: null }); break;
    case 'toolRent': app.setView({ tool: view.tool.kind === 'rent' ? { kind: 'inspect' } : { kind: 'rent' }, ghost: null }); break;
    case 'toolEyedropper': app.setView({ tool: view.tool.kind === 'eyedropper' ? { kind: 'inspect' } : { kind: 'eyedropper' }, ghost: null }); break;
    case 'cycleOverlay': {
      const i = OVERLAY_CYCLE.indexOf(view.overlay);
      app.setView({ overlay: OVERLAY_CYCLE[(i + 1) % OVERLAY_CYCLE.length] ?? null });
      break;
    }
    case 'toggleLedger': ui?.toggleSheet('ledger'); break;
    case 'toggleCharter': ui?.toggleSheet('charter'); break;
    case 'toggleOverview': ui?.toggleSheet('overview'); break;
    case 'toggleFeed': ui?.toggleSheet('feed'); break;
    case 'toggleImprovements': ui?.toggleSheet('improvements'); break;
    case 'toggleLantern': ui?.toggleSheet('lantern'); break;
    case 'toggleMute': app.setSettings({ muted: !view.settings.muted }); break;
    case 'save': ui?.openSaveDialog(); break;
    case 'help': ui?.openHelp(); break;
    case 'zoomIn': app.emit({ type: 'camera', op: 'zoomIn' }); break;
    case 'zoomOut': app.emit({ type: 'camera', op: 'zoomOut' }); break;
    case 'fitTower': app.emit({ type: 'camera', op: 'fit' }); break;
    case 'catPrev': ui?.stepCategory(-1); break;
    case 'catNext': ui?.stepCategory(1); break;
    default:
      if (action.startsWith('cat')) ui?.selectCategory(Number(action.slice(3)) - 1);
  }
}

export interface KeyHandler {
  handle(e: KeyboardEvent): boolean;
  setMap(map: Keymap): void;
  dispose(): void;
}

/** Actions that keep firing while their key is held down (auto-repeat). */
const REPEATS = (a: ActionId): boolean => a === 'cancel' || a.startsWith('cat') || a === 'zoomIn' || a === 'zoomOut';

/**
 * The pause key has two jobs, and this handler is its only owner: a tap pauses or resumes; holding it
 * turns a left-drag on the tower into a pan (view.panHold). So pause fires when the key comes back up,
 * and only if the pointer did not pan while it was held.
 */
export function createKeyHandler(host: KeyHost, target: Document | HTMLElement = document, initial?: Keymap): KeyHandler {
  // the player's own bindings live in settings.keymap; follow them live
  let map = initial ?? effectiveKeymap(host.app.view?.settings?.keymap);
  const off = initial || typeof host.app.on !== 'function' ? null : host.app.on('viewChanged', (e) => { if (e.keys.includes('settings')) map = effectiveKeymap(host.app.view.settings.keymap); });
  /** physical key currently held as the pause / pan key */
  let held: string | null = null;
  const keyId = (e: KeyboardEvent): string => e.code || e.key.toLowerCase();
  const setHold = (v: 'held' | 'used' | null): void => { if ((host.app.view.panHold ?? null) !== v) host.app.setView({ panHold: v }); };
  const release = (pause: boolean): void => {
    if (held === null) return;
    held = null;
    const used = host.app.view.panHold === 'used';
    setHold(null);
    if (pause && !used) runAction('pause', host);
  };
  const handle = (e: KeyboardEvent): boolean => {
    if (e.defaultPrevented || e.isComposing) return false;
    const action = resolveAction(map, e);
    if (!action) return false;
    // typing in a field: only Escape (close the dialog) gets through
    if (isTypingTarget(e.target) && action !== 'cancel') return false;
    // Space/Enter on a focused button must activate the button, not pause the game.
    const t = e.target as HTMLElement | null;
    if (action === 'pause' && t && (t.tagName === 'BUTTON' || t.tagName === 'A' || t.getAttribute?.('role') === 'button' || t.getAttribute?.('role') === 'menuitemradio')) return false;
    if (action === 'pause') {
      e.preventDefault(); // also while held: no page scroll, no repeats
      if (e.repeat || held !== null) return true;
      const ui = host.ui();
      if (host.app.view.screen !== 'game' || ui?.blocking()) return true;
      held = keyId(e);
      setHold('held');
      return true;
    }
    if (e.repeat && !REPEATS(action)) return false;
    e.preventDefault();
    runAction(action, host);
    return true;
  };
  const listener = (e: Event): void => { handle(e as KeyboardEvent); };
  const up = (e: Event): void => {
    const k = e as KeyboardEvent;
    if (held !== null && keyId(k) === held) { k.preventDefault(); release(true); }
  };
  // losing focus mid-hold (alt-tab, a dialog stealing focus) must not leave the pan armed or pause later
  const lost = (): void => release(false);
  target.addEventListener('keydown', listener);
  target.addEventListener('keyup', up);
  if (typeof window !== 'undefined') window.addEventListener('blur', lost);
  return {
    handle,
    setMap(m) { map = m; },
    dispose() {
      target.removeEventListener('keydown', listener);
      target.removeEventListener('keyup', up);
      if (typeof window !== 'undefined') window.removeEventListener('blur', lost);
      release(false);
      off?.();
    },
  };
}
