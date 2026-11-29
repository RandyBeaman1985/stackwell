// Central keyboard map. Actions are data so the map can be rebound later; the cheat sheet reads it too.
export type ActionId =
  | 'pause' | 'speed1' | 'speed2' | 'speed4' | 'undo' | 'redo' | 'cancel'
  | 'focusPalette' | 'toolDemolish' | 'toolInspect' | 'toolRent' | 'toolEyedropper'
  | 'cycleOverlay' | 'toggleLedger' | 'toggleCharter' | 'toggleOverview' | 'toggleFeed' | 'toggleImprovements' | 'toggleLantern'
  | 'toggleMute' | 'save' | 'help'
  | 'zoomIn' | 'zoomOut' | 'fitTower'
  | 'cat1' | 'cat2' | 'cat3' | 'cat4' | 'cat5' | 'cat6' | 'cat7' | 'cat8' | 'catPrev' | 'catNext';

export interface ActionInfo { label: string; group: 'Time' | 'Tools' | 'Panels' | 'Build' | 'Camera' | 'General' }

export const ACTIONS: Record<ActionId, ActionInfo> = {
  pause: { label: 'Pause or resume', group: 'Time' },
  speed1: { label: 'Normal speed', group: 'Time' },
  speed2: { label: 'Double speed', group: 'Time' },
  speed4: { label: 'Quadruple speed', group: 'Time' },
  undo: { label: 'Undo last build', group: 'General' },
  redo: { label: 'Redo', group: 'General' },
  cancel: { label: 'Cancel, close or open the menu', group: 'General' },
  focusPalette: { label: 'Focus the build palette', group: 'Build' },
  toolDemolish: { label: 'Demolish tool', group: 'Tools' },
  toolInspect: { label: 'Inspect tool', group: 'Tools' },
  toolRent: { label: 'Rent brush', group: 'Tools' },
  toolEyedropper: { label: 'Eyedropper (copy a room type)', group: 'Tools' },
  cycleOverlay: { label: 'Cycle map overlays', group: 'Panels' },
  toggleLedger: { label: 'Ledger', group: 'Panels' },
  toggleCharter: { label: 'Charter', group: 'Panels' },
  toggleOverview: { label: 'Tower overview', group: 'Panels' },
  toggleFeed: { label: 'Notification log', group: 'Panels' },
  toggleImprovements: { label: 'Improvements (refits, lift upgrades, civic projects)', group: 'Panels' },
  toggleLantern: { label: 'Lantern Night', group: 'Panels' },
  toggleMute: { label: 'Mute or unmute', group: 'General' },
  save: { label: 'Save to a slot', group: 'General' },
  help: { label: 'Controls and keyboard cheat sheet', group: 'General' },
  zoomIn: { label: 'Zoom in', group: 'Camera' },
  zoomOut: { label: 'Zoom out', group: 'Camera' },
  fitTower: { label: 'Fit the whole tower in view', group: 'Camera' },
  cat1: { label: 'Build category 1: Transit', group: 'Build' },
  cat2: { label: 'Build category 2: Work', group: 'Build' },
  cat3: { label: 'Build category 3: Live', group: 'Build' },
  cat4: { label: 'Build category 4: Stay', group: 'Build' },
  cat5: { label: 'Build category 5: Eat', group: 'Build' },
  cat6: { label: 'Build category 6: Shop', group: 'Build' },
  cat7: { label: 'Build category 7: Leisure', group: 'Build' },
  cat8: { label: 'Build category 8: Services', group: 'Build' },
  catPrev: { label: 'Previous category', group: 'Build' },
  catNext: { label: 'Next category', group: 'Build' },
};

/** combo -> action. `mod` means Ctrl or Cmd. */
export type Keymap = Record<string, ActionId>;

export const DEFAULT_KEYMAP: Keymap = {
  space: 'pause',
  '1': 'speed1', '2': 'speed2', '3': 'speed4',
  'mod+z': 'undo', 'mod+shift+z': 'redo', 'mod+y': 'redo',
  escape: 'cancel',
  b: 'focusPalette', x: 'toolDemolish', i: 'toolInspect', r: 'toolRent', e: 'toolEyedropper',
  o: 'cycleOverlay', f: 'toggleLedger', c: 'toggleCharter', t: 'toggleOverview', l: 'toggleFeed', p: 'toggleImprovements', n: 'toggleLantern', m: 'toggleMute',
  'mod+s': 'save', '?': 'help', 'shift+/': 'help', f1: 'help',
  'shift+digit1': 'cat1', 'shift+digit2': 'cat2', 'shift+digit3': 'cat3', 'shift+digit4': 'cat4',
  'shift+digit5': 'cat5', 'shift+digit6': 'cat6', 'shift+digit7': 'cat7', 'shift+digit8': 'cat8',
  '[': 'catPrev', ']': 'catNext',
  '=': 'zoomIn', '+': 'zoomIn', '-': 'zoomOut', home: 'fitTower', h: 'fitTower',
};

export interface KeyLike {
  key: string; code?: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean;
}

/** Normalise a keyboard event to a combo string such as `mod+shift+z`. */
export function comboOf(e: KeyLike): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('mod');
  if (e.altKey) parts.push('alt');
  let key = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
  if (key === ' ' || key === 'spacebar') key = 'space';
  if (key === 'esc') key = 'escape';
  const digit = e.code && /^Digit[0-9]$/.test(e.code) ? e.code.toLowerCase() : null;
  if (e.shiftKey) {
    if (digit) { parts.push('shift'); key = digit; }
    else if (key.length > 1 || /[a-z]/.test(key) || (e.ctrlKey || e.metaKey)) parts.push('shift');
    // shifted symbols such as "?" already carry the shift in the character
  }
  parts.push(key);
  return parts.join('+');
}

export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  const tag = el.tagName;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    // sliders, checkboxes and buttons are not text entry
    return !['range', 'checkbox', 'radio', 'button', 'submit', 'color', 'file'].includes(type);
  }
  return tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

/** Display form of a combo for the cheat sheet. */
export function prettyCombo(combo: string, mac = false): string {
  return combo.split('+').map((p) => {
    if (p === 'mod') return mac ? 'Cmd' : 'Ctrl';
    if (p === 'shift') return 'Shift';
    if (p === 'alt') return mac ? 'Option' : 'Alt';
    if (p === 'space') return 'Space';
    if (p === 'escape') return 'Esc';
    if (/^digit\d$/.test(p)) return p.slice(5);
    if (p.length === 1) return p.toUpperCase();
    return p.charAt(0).toUpperCase() + p.slice(1);
  }).join(' + ');
}

export function resolveAction(map: Keymap, e: KeyLike): ActionId | null {
  return map[comboOf(e)] ?? null;
}

// ───────────────────────────── rebinding (pure helpers; the settings dialog and the key handler use them) ─────────────────────────────

/** Actions the player may rebind. Cancel stays on Escape so a dialog can always be closed. */
export const REBINDABLE: ActionId[] = (Object.keys(ACTIONS) as ActionId[]).filter((a) => a !== 'cancel');

export const isActionId = (v: unknown): v is ActionId => typeof v === 'string' && Object.prototype.hasOwnProperty.call(ACTIONS, v);

const MODIFIER_KEYS = new Set(['control', 'shift', 'alt', 'meta', 'altgraph', 'capslock', 'os', 'dead']);
/** True for a key press that is only a modifier (cannot be a binding by itself). */
export const isModifierOnly = (e: KeyLike): boolean => MODIFIER_KEYS.has(e.key.toLowerCase());

/** Validate a stored map: drops unknown actions, junk combos and combos that are only modifiers. Returns null if nothing is left. */
export function sanitizeKeymap(raw: unknown): Keymap | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Keymap = {};
  for (const [combo, act] of Object.entries(raw as Record<string, unknown>)) {
    if (!isActionId(act) || typeof combo !== 'string' || combo.length === 0 || combo.length > 40) continue;
    if (combo === 'escape' && act !== 'cancel') continue; // Escape always cancels
    out[combo] = act;
  }
  // Escape must still cancel whatever the stored map says
  out['escape'] = 'cancel';
  return Object.keys(out).length > 1 ? out : null;
}

/** The map in force: the player's custom map, else the defaults. */
export const effectiveKeymap = (custom: unknown): Keymap => sanitizeKeymap(custom) ?? DEFAULT_KEYMAP;

export const combosOf = (map: Keymap, action: ActionId): string[] => Object.entries(map).filter(([, a]) => a === action).map(([c]) => c);

/** Combos that count as "the same key" for the cheat sheet (aliases of the default help / redo keys are hidden there). */
export const HIDDEN_ALIASES = new Set(['shift+/', 'f1', 'mod+y', '+']);

/** The action a combo is already bound to, if it is not `action` itself. */
export function conflictOf(map: Keymap, combo: string, action: ActionId): ActionId | null {
  const cur = map[combo];
  return cur && cur !== action ? cur : null;
}

/**
 * Bind `combo` to `action`, replacing the action's previous combos. If the combo belonged to another action,
 * that action loses it (`displaced`). Escape is never rebound.
 */
export function bindCombo(map: Keymap, combo: string, action: ActionId): { map: Keymap; displaced: ActionId | null } {
  if (combo === 'escape' || action === 'cancel') return { map, displaced: null };
  const displaced = conflictOf(map, combo, action);
  const next: Keymap = {};
  for (const [c, a] of Object.entries(map)) if (a !== action && c !== combo) next[c] = a;
  next[combo] = action;
  return { map: next, displaced };
}

/** Restore one action to its default combos (taking them back from whoever holds them now). */
export function resetAction(map: Keymap, action: ActionId): Keymap {
  const next: Keymap = {};
  for (const [c, a] of Object.entries(map)) if (a !== action) next[c] = a;
  for (const [c, a] of Object.entries(DEFAULT_KEYMAP)) if (a === action) next[c] = a;
  return next;
}

/** Same bindings as the defaults? */
export function isDefaultKeymap(map: Keymap): boolean {
  const a = Object.entries(map).sort(([x], [y]) => x.localeCompare(y));
  const b = Object.entries(DEFAULT_KEYMAP).sort(([x], [y]) => x.localeCompare(y));
  return a.length === b.length && a.every(([c, act], i) => c === b[i]![0] && act === b[i]![1]);
}

/** Actions that end up with no key at all (e.g. after another action took their only key). */
export const unboundActions = (map: Keymap): ActionId[] => (Object.keys(ACTIONS) as ActionId[]).filter((a) => combosOf(map, a).length === 0);
