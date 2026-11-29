// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app/store';
import { createKeyHandler } from '../../src/app/keys';
import { ACTIONS, bindCombo, combosOf, comboOf, conflictOf, DEFAULT_KEYMAP, effectiveKeymap, isDefaultKeymap, isModifierOnly, REBINDABLE, resetAction, sanitizeKeymap, unboundActions } from '../../src/app/keymap';
import { loadSettings, sanitizeSettings } from '../../src/app/settings';
import { tidyMoney } from '../../src/app/money';
import { fakeAudio, MemoryStorage } from './fakes';

describe('rebinding helpers', () => {
  it('binds a free key, replacing the action\'s old keys', () => {
    const r = bindCombo(DEFAULT_KEYMAP, 'g', 'toggleLedger');
    expect(r.displaced).toBeNull();
    expect(r.map['g']).toBe('toggleLedger');
    expect(r.map['f']).toBeUndefined(); // old key released
    expect(combosOf(r.map, 'toggleLedger')).toEqual(['g']);
  });

  it('reports the conflict, and taking a key from another action leaves that action unbound', () => {
    expect(conflictOf(DEFAULT_KEYMAP, 'c', 'toggleLedger')).toBe('toggleCharter');
    expect(conflictOf(DEFAULT_KEYMAP, 'f', 'toggleLedger')).toBeNull(); // its own key is no conflict
    const r = bindCombo(DEFAULT_KEYMAP, 'c', 'toggleLedger');
    expect(r.displaced).toBe('toggleCharter');
    expect(r.map['c']).toBe('toggleLedger');
    expect(unboundActions(r.map)).toEqual(['toggleCharter']);
  });

  it('never rebinds Escape, and Escape cannot be taken by another action', () => {
    expect(REBINDABLE).not.toContain('cancel');
    expect(bindCombo(DEFAULT_KEYMAP, 'escape', 'toggleLedger').map).toBe(DEFAULT_KEYMAP);
    expect(sanitizeKeymap({ escape: 'toggleLedger', g: 'toggleLedger' })?.['escape']).toBe('cancel');
  });

  it('resets one action or everything', () => {
    const changed = bindCombo(bindCombo(DEFAULT_KEYMAP, 'c', 'toggleLedger').map, 'g', 'toggleCharter').map;
    const back = resetAction(changed, 'toggleLedger');
    expect(back['f']).toBe('toggleLedger');
    expect(isDefaultKeymap(DEFAULT_KEYMAP)).toBe(true);
    expect(isDefaultKeymap(changed)).toBe(false);
  });

  it('shift + digit and alt combos are captured the way the key handler reads them', () => {
    expect(comboOf({ key: '!', code: 'Digit1', shiftKey: true })).toBe('shift+digit1');
    expect(comboOf({ key: 'k', altKey: true })).toBe('alt+k');
    expect(isModifierOnly({ key: 'Shift' })).toBe(true);
    expect(isModifierOnly({ key: 'a' })).toBe(false);
  });

  it('every action has a label and at least one default key', () => {
    for (const a of Object.keys(ACTIONS) as (keyof typeof ACTIONS)[]) expect(combosOf(DEFAULT_KEYMAP, a).length, a).toBeGreaterThan(0);
    expect(DEFAULT_KEYMAP['p']).toBe('toggleImprovements');
  });
});

describe('persisted key bindings', () => {
  it('are sanitised: unknown actions and junk are dropped, defaults are not stored', () => {
    const s = sanitizeSettings({ keymap: { g: 'toggleLedger', h: 'launchMissiles', '': 'pause' } });
    expect(s.keymap).toBeDefined();
    expect(s.keymap!['g']).toBe('toggleLedger');
    expect(s.keymap!['h']).toBeUndefined();
    expect(sanitizeSettings({ keymap: DEFAULT_KEYMAP }).keymap).toBeUndefined();
    expect(sanitizeSettings({ keymap: 'nope' }).keymap).toBeUndefined();
  });

  it('survive a restart and drive the key handler live', () => {
    const storage = new MemoryStorage();
    const app = createApp({ audio: fakeAudio(), storage, demo: false });
    app.newGame({ name: 'K', difficulty: 'relaxed', seed: 1 });
    const opened: string[] = [];
    const handler = createKeyHandler({ app, ui: () => ({ escape: () => false, blocking: () => false, focusPalette() {}, selectCategory() {}, stepCategory() {}, toggleSheet: (n) => opened.push(n), openMenu() {}, openHelp() {}, openSaveDialog() {}, openSheet: () => null }) }, document);
    const press = (key: string): boolean => handler.handle(new KeyboardEvent('keydown', { key, cancelable: true }));
    expect(press('g')).toBe(false);
    app.setSettings({ keymap: bindCombo(DEFAULT_KEYMAP, 'g', 'toggleLedger').map });
    expect(press('g')).toBe(true);
    expect(opened).toEqual(['ledger']);
    expect(press('f')).toBe(false); // the old key is free now
    // a new app over the same storage still has them
    const again = loadSettings(storage);
    expect(effectiveKeymap(again.keymap)['g']).toBe('toggleLedger');
    // resetting to defaults stores nothing
    app.setSettings({ keymap: DEFAULT_KEYMAP });
    expect(loadSettings(storage).keymap).toBeUndefined();
    expect(press('f')).toBe(true);
    handler.dispose();
  });
});

describe('money text', () => {
  it('fixes doubled signs and marks, and leaves good text alone', () => {
    expect(tidyMoney('Cost $$5,000')).toBe('Cost $5,000');
    expect(tidyMoney('Cash $-1,200 left')).toBe('Cash -$1,200 left');
    expect(tidyMoney('Net −-$9.1k')).toBe('Net −$9.1k');
    expect(tidyMoney('Net +-$9.1k')).toBe('Net -$9.1k');
    expect(tidyMoney('Rent day: +$41.2k rent, −$9.1k upkeep.')).toBe('Rent day: +$41.2k rent, −$9.1k upkeep.');
    expect(tidyMoney(tidyMoney('a $-5 b $$7'))).toBe('a -$5 b $7');
  });
});
