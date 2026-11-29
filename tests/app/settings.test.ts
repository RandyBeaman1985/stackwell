import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, sanitizeSettings, saveSettings, SETTINGS_KEY } from '../../src/app/settings';
import { MemoryStorage } from './fakes';

describe('settings', () => {
  it('clamps out-of-range and wrong-typed values', () => {
    const s = sanitizeSettings({ uiScale: 9, autosaveMinutes: -3, volumes: { master: 2, music: 'loud' }, muted: 'yes', reducedMotion: true });
    expect(s.uiScale).toBe(1.5);
    expect(s.autosaveMinutes).toBe(0);
    expect(s.volumes.master).toBe(1);
    expect(s.volumes.music).toBe(DEFAULT_SETTINGS.volumes.music);
    expect(s.muted).toBe(false);
    expect(s.reducedMotion).toBe(true);
  });

  it('round-trips through storage', () => {
    const st = new MemoryStorage();
    const s = { ...DEFAULT_SETTINGS, uiScale: 1.2, colorBlindMood: true };
    expect(saveSettings(st, s)).toBe(true);
    expect(loadSettings(st)).toEqual(s);
  });

  it('survives corrupt JSON and missing storage', () => {
    const st = new MemoryStorage();
    st.setItem(SETTINGS_KEY, '{not json');
    expect(loadSettings(st)).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(saveSettings(null, DEFAULT_SETTINGS)).toBe(false);
  });

  it('scroll wheel mode: optional, auto by default (not stored), unknown values fall back to auto', () => {
    expect(sanitizeSettings({}).wheelMode).toBeUndefined();
    expect(sanitizeSettings({ wheelMode: 'pan' }).wheelMode).toBe('pan');
    expect(sanitizeSettings({ wheelMode: 'zoom' }).wheelMode).toBe('zoom');
    expect(sanitizeSettings({ wheelMode: 'auto' })).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ wheelMode: 'sideways' }).wheelMode).toBeUndefined();
    // a patch without the field keeps the player's choice
    expect(sanitizeSettings({ muted: true }, { ...DEFAULT_SETTINGS, wheelMode: 'pan' }).wheelMode).toBe('pan');
    const st = new MemoryStorage();
    saveSettings(st, sanitizeSettings({ wheelMode: 'zoom' }));
    expect(loadSettings(st).wheelMode).toBe('zoom');
  });
});
