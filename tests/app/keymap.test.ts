// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { App } from '../../src/app/contract';
import { createKeyHandler, OVERLAY_CYCLE, runAction } from '../../src/app/keys';
import { ACTIONS, comboOf, DEFAULT_KEYMAP, isTypingTarget, prettyCombo, resolveAction } from '../../src/app/keymap';
import type { UIActions } from '../../src/app/uiActions';

const key = (key: string, extra: Partial<KeyboardEvent> = {}) => ({ key, ...extra }) as KeyboardEvent;

describe('combos', () => {
  it('normalises modifiers and special keys', () => {
    expect(comboOf(key(' '))).toBe('space');
    expect(comboOf(key('z', { ctrlKey: true }))).toBe('mod+z');
    expect(comboOf(key('Z', { metaKey: true, shiftKey: true }))).toBe('mod+shift+z');
    expect(comboOf(key('?', { shiftKey: true }))).toBe('?');
    expect(comboOf(key('!', { shiftKey: true, code: 'Digit1' }))).toBe('shift+digit1');
    expect(comboOf(key('Escape'))).toBe('escape');
  });
  it('resolves the default map for every documented shortcut', () => {
    const cases: [KeyboardEvent, string][] = [
      [key(' '), 'pause'], [key('1'), 'speed1'], [key('2'), 'speed2'], [key('3'), 'speed4'],
      [key('z', { ctrlKey: true }), 'undo'], [key('z', { metaKey: true, shiftKey: true }), 'redo'], [key('Escape'), 'cancel'],
      [key('b'), 'focusPalette'], [key('x'), 'toolDemolish'], [key('i'), 'toolInspect'], [key('r'), 'toolRent'], [key('e'), 'toolEyedropper'],
      [key('o'), 'cycleOverlay'], [key('f'), 'toggleLedger'], [key('c'), 'toggleCharter'], [key('m'), 'toggleMute'],
      [key('s', { ctrlKey: true }), 'save'], [key('?', { shiftKey: true }), 'help'], [key('!', { shiftKey: true, code: 'Digit1' }), 'cat1'],
    ];
    for (const [e, action] of cases) expect(resolveAction(DEFAULT_KEYMAP, e)).toBe(action);
  });
  it('every mapped action has a label and every action a binding', () => {
    for (const a of Object.values(DEFAULT_KEYMAP)) expect(ACTIONS[a]).toBeTruthy();
    for (const a of Object.keys(ACTIONS)) expect(Object.values(DEFAULT_KEYMAP)).toContain(a);
  });
  it('prettifies combos for the cheat sheet', () => {
    expect(prettyCombo('mod+shift+z', true)).toBe('Cmd + Shift + Z');
    expect(prettyCombo('space')).toBe('Space');
    expect(prettyCombo('shift+digit3')).toBe('Shift + 3');
  });
  it('knows what typing targets are', () => {
    const el = (tagName: string, extra: object = {}) => ({ tagName, ...extra }) as unknown as EventTarget;
    expect(isTypingTarget(el('INPUT', { type: 'text' }))).toBe(true);
    expect(isTypingTarget(el('INPUT', { type: 'range' }))).toBe(false);
    expect(isTypingTarget(el('TEXTAREA'))).toBe(true);
    expect(isTypingTarget(el('DIV', { isContentEditable: true }))).toBe(true);
    expect(isTypingTarget(el('BUTTON'))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

function fakeApp() {
  const view = { screen: 'game', paused: false, speed: 1, tool: { kind: 'inspect' }, selection: null, overlay: null, settings: { muted: false } } as Record<string, unknown>;
  const app = {
    view,
    setView: vi.fn((p: Record<string, unknown>) => Object.assign(view, p)),
    setSettings: vi.fn(),
    undo: vi.fn(), redo: vi.fn(),
  } as unknown as App & { setView: ReturnType<typeof vi.fn>; undo: ReturnType<typeof vi.fn>; setSettings: ReturnType<typeof vi.fn> };
  const ui = {
    escape: vi.fn(() => false), blocking: vi.fn(() => false), focusPalette: vi.fn(), selectCategory: vi.fn(), stepCategory: vi.fn(),
    toggleSheet: vi.fn(), openMenu: vi.fn(), openHelp: vi.fn(), openSaveDialog: vi.fn(), openSheet: vi.fn(() => null),
  } satisfies UIActions;
  return { app, ui, view };
}

describe('actions', () => {
  it('pause, speeds, tools and overlay cycling', () => {
    const { app, ui, view } = fakeApp();
    const host = { app, ui: () => ui };
    runAction('pause', host);
    expect(view['paused']).toBe(true);
    runAction('speed4', host);
    expect(view['speed']).toBe(4);
    expect(view['paused']).toBe(false);
    runAction('toolDemolish', host);
    expect(view['tool']).toEqual({ kind: 'demolish' });
    runAction('toolDemolish', host);
    expect(view['tool']).toEqual({ kind: 'inspect' });
    const seen: unknown[] = [];
    for (let i = 0; i < OVERLAY_CYCLE.length; i++) { runAction('cycleOverlay', host); seen.push(view['overlay']); }
    expect(seen.at(-1)).toBeNull();
    expect(seen).toContain('income');
    runAction('undo', host);
    expect(app.undo).toHaveBeenCalled();
    runAction('toggleMute', host);
    expect(app.setSettings).toHaveBeenCalledWith({ muted: true });
    runAction('cat3', host);
    expect(ui.selectCategory).toHaveBeenCalledWith(2);
  });

  it('Escape layers: ui first, then tool, then selection, then menu', () => {
    const { app, ui, view } = fakeApp();
    const host = { app, ui: () => ui };
    ui.escape.mockReturnValueOnce(true);
    runAction('cancel', host);
    expect(ui.openMenu).not.toHaveBeenCalled();
    view['tool'] = { kind: 'build', id: 'cafe' };
    runAction('cancel', host);
    expect(view['tool']).toEqual({ kind: 'inspect' });
    view['selection'] = { kind: 'room', id: 1 };
    runAction('cancel', host);
    expect(view['selection']).toBeNull();
    runAction('cancel', host);
    expect(ui.openMenu).toHaveBeenCalledTimes(1);
  });

  it('game shortcuts are inert on the title screen and behind dialogs', () => {
    const { app, ui, view } = fakeApp();
    const host = { app, ui: () => ui };
    view['screen'] = 'title';
    runAction('pause', host);
    expect(view['paused']).toBe(false);
    view['screen'] = 'game';
    ui.blocking.mockReturnValue(true);
    runAction('pause', host);
    expect(view['paused']).toBe(false);
    runAction('toggleMute', host);
    expect(app.setSettings).toHaveBeenCalled();
  });
});

describe('key handler (DOM)', () => {
  it('ignores typing in inputs except Escape, and lets buttons keep Space', () => {
    const { app, ui, view } = fakeApp();
    const target = document.createElement('div');
    const h = createKeyHandler({ app, ui: () => ui }, target);
    const input = document.createElement('input');
    target.appendChild(input);
    fire(input, ' ');
    expect(view['paused']).toBe(false);
    fire(input, 'Escape');
    expect(ui.escape).toHaveBeenCalled();
    const btn = document.createElement('button');
    target.appendChild(btn);
    expect(fire(btn, ' ').defaultPrevented).toBe(false);
    expect(view['paused']).toBe(false);
    const e = fire(target, ' ', { code: 'Space' });
    expect(e.defaultPrevented).toBe(true);
    expect(view['paused']).toBe(false); // the pause key acts when it comes back up (holding it pans)
    fireUp(target, ' ', { code: 'Space' });
    expect(view['paused']).toBe(true);
    h.dispose();
    fire(target, ' ', { code: 'Space' });
    fireUp(target, ' ', { code: 'Space' });
    expect(view['paused']).toBe(true);
  });

  it('Space: a tap pauses; held + a pointer drag pans and does not pause; losing focus never pauses', () => {
    const { app, ui, view } = fakeApp();
    const target = document.createElement('div');
    const h = createKeyHandler({ app, ui: () => ui }, target);
    fire(target, ' ', { code: 'Space' });
    expect(view['panHold']).toBe('held');
    fire(target, ' ', { code: 'Space', repeat: true }); // auto-repeat while held changes nothing
    expect(view['panHold']).toBe('held');
    view['panHold'] = 'used'; // the renderer panned while the key was down
    fireUp(target, ' ', { code: 'Space' });
    expect(view['paused']).toBe(false);
    expect(view['panHold']).toBeNull();
    // a plain tap
    fire(target, ' ', { code: 'Space' });
    fireUp(target, ' ', { code: 'Space' });
    expect(view['paused']).toBe(true);
    // held, then the window loses focus: no pause, hold cleared
    fire(target, ' ', { code: 'Space' });
    window.dispatchEvent(new Event('blur'));
    expect(view['panHold']).toBeNull();
    fireUp(target, ' ', { code: 'Space' });
    expect(view['paused']).toBe(true);
    // a rebound pause key gets the same two jobs
    h.setMap({ ...DEFAULT_KEYMAP, p: 'pause' });
    fire(target, 'p', { code: 'KeyP' });
    expect(view['panHold']).toBe('held');
    fireUp(target, 'p', { code: 'KeyP' });
    expect(view['paused']).toBe(false);
    h.dispose();
  });

  it('zoom and fit keys ask the renderer through a camera event, and zoom keys repeat while held', () => {
    const { app, ui } = fakeApp();
    const emitted: unknown[] = [];
    (app as unknown as { emit: (e: unknown) => void }).emit = (e) => emitted.push(e);
    const target = document.createElement('div');
    const h = createKeyHandler({ app, ui: () => ui }, target);
    fire(target, '=', { code: 'Equal' });
    fire(target, '=', { code: 'Equal', repeat: true });
    fire(target, '+', { code: 'Equal', shiftKey: true });
    fire(target, '-', { code: 'Minus' });
    fire(target, 'Home', { code: 'Home' });
    fire(target, 'h', { code: 'KeyH' });
    fire(target, 'h', { code: 'KeyH', repeat: true }); // fit does not repeat
    expect(emitted).toEqual([
      { type: 'camera', op: 'zoomIn' }, { type: 'camera', op: 'zoomIn' }, { type: 'camera', op: 'zoomIn' },
      { type: 'camera', op: 'zoomOut' }, { type: 'camera', op: 'fit' }, { type: 'camera', op: 'fit' },
    ]);
    h.dispose();
  });
});

const fire = (el: EventTarget, k: string, extra: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }); el.dispatchEvent(e); return e; };
const fireUp = (el: EventTarget, k: string, extra: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keyup', { key: k, bubbles: true, cancelable: true, ...extra }); el.dispatchEvent(e); return e; };
