// Settings defaults, validation and persistence.
import type { Settings } from './contract';
import { isDefaultKeymap, sanitizeKeymap } from './keymap';

export const DEFAULT_SETTINGS: Settings = {
  uiScale: 1,
  colorBlindMood: false,
  reducedMotion: false,
  showPeople: true,
  edgePan: true,
  autosaveMinutes: 3,
  volumes: { master: 0.8, music: 0.5, sfx: 0.8, ambience: 0.6 },
  muted: false,
};

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

/** Merge arbitrary data over a base, clamping every field. Unknown keys are dropped. */
export function sanitizeSettings(raw: unknown, base: Settings = DEFAULT_SETTINGS): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const v = (r['volumes'] && typeof r['volumes'] === 'object' ? r['volumes'] : {}) as Record<string, unknown>;
  return {
    uiScale: clamp(num(r['uiScale'], base.uiScale), 0.8, 1.5),
    colorBlindMood: bool(r['colorBlindMood'], base.colorBlindMood),
    reducedMotion: bool(r['reducedMotion'], base.reducedMotion),
    showPeople: bool(r['showPeople'], base.showPeople),
    edgePan: bool(r['edgePan'], base.edgePan),
    autosaveMinutes: clamp(Math.round(num(r['autosaveMinutes'], base.autosaveMinutes)), 0, 30),
    volumes: {
      master: clamp(num(v['master'], base.volumes.master), 0, 1),
      music: clamp(num(v['music'], base.volumes.music), 0, 1),
      sfx: clamp(num(v['sfx'], base.volumes.sfx), 0, 1),
      ambience: clamp(num(v['ambience'], base.volumes.ambience), 0, 1),
    },
    muted: bool(r['muted'], base.muted),
    ...keymapField(r['keymap']),
    ...wheelField(r['wheelMode'] === undefined ? base.wheelMode : r['wheelMode']),
  };
}

/** 'auto' is the default and is not stored; anything unknown falls back to it. */
function wheelField(raw: unknown): { wheelMode?: 'pan' | 'zoom' } {
  return raw === 'pan' || raw === 'zoom' ? { wheelMode: raw } : {};
}

/** A custom keymap equal to the defaults is not stored: `keymap` is only present when the player changed something. */
function keymapField(raw: unknown): { keymap?: Record<string, string> } {
  const km = sanitizeKeymap(raw);
  return km && !isDefaultKeymap(km) ? { keymap: km } : {};
}

export const SETTINGS_KEY = 'stackwell.v1.settings';

export function loadSettings(storage: Storage | null): Settings {
  if (!storage) return { ...DEFAULT_SETTINGS, volumes: { ...DEFAULT_SETTINGS.volumes } };
  try {
    const text = storage.getItem(SETTINGS_KEY);
    if (!text) return sanitizeSettings({});
    return sanitizeSettings(JSON.parse(text));
  } catch {
    return sanitizeSettings({});
  }
}

export function saveSettings(storage: Storage | null, s: Settings): boolean {
  if (!storage) return false;
  try { storage.setItem(SETTINGS_KEY, JSON.stringify(s)); return true; } catch { return false; }
}

/** Browser storage, or null when unavailable (private windows, blocked site data). */
export function safeStorage(): Storage | null {
  try {
    const s = globalThis.localStorage;
    const probe = '__stackwell_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}
