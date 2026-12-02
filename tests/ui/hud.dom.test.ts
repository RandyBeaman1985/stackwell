// @vitest-environment happy-dom
// HUD fixes from the QA pass: rename with Enter, the More menu, the game-over state.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app/store';
import type { AppHost } from '../../src/app/store';
import { createStubRenderer } from '../../src/app/stubRenderer';
import { createUI } from '../../src/ui';
import type { UIHandle } from '../../src/ui';
import { fakeAudio, MemoryStorage } from '../app/fakes';

let app: AppHost;
let ui: UIHandle;
let root: HTMLElement;

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => root.querySelector<T>(sel)!;
const tick = (n = 1): void => { for (let i = 0; i < n; i++) app.frame(300); };

beforeEach(() => {
  document.body.innerHTML = '<div id="ui"></div>';
  root = document.getElementById('ui')!;
  app = createApp({ audio: fakeAudio(), storage: new MemoryStorage(), demo: false });
  const renderer = createStubRenderer(undefined, app);
  app.attach({ renderer });
  ui = createUI(app, root, renderer);
  app.attach({ ui });
  app.emit({ type: 'simReplaced' });
  app.newGame({ name: 'Hud Tower', difficulty: 'relaxed', seed: 5 });
});
afterEach(() => { ui.destroy(); app.dispose(); });

describe('HUD', () => {
  it('Enter commits a rename, swallows the key and leaves the editor closed', () => {
    $<HTMLButtonElement>('.hud-name').click();
    const input = $<HTMLInputElement>('.hud-name-input');
    input.value = 'Renamed';
    const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(app.sim.state.name).toBe('Renamed');
    expect(root.querySelector('.hud-name-input')).toBeNull();
    expect($('.hud-name-text').textContent).toBe('Renamed');
  });

  it('Escape cancels a rename', () => {
    $<HTMLButtonElement>('.hud-name').click();
    const input = $<HTMLInputElement>('.hud-name-input');
    input.value = 'Nope';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(app.sim.state.name).toBe('Hud Tower');
    expect(root.querySelector('.hud-name-input')).toBeNull();
  });

  it('the More menu holds the folding panel buttons and runs them', () => {
    const items = [...root.querySelectorAll<HTMLButtonElement>('.hud-more-menu .menu-item')];
    expect(items.map((b) => b.querySelector('.mi-title')!.textContent)).toEqual(['Ledger', 'Tower overview', 'Improvements', 'Notification log', 'Save game']);
    // nothing is folded while the bar fits, so More stays out of the way
    expect($('.hud-more-btn').hidden).toBe(true);
    items[1]!.click();
    expect(ui.actions.openSheet()).toBe('overview');
    // menu items carry no aria-label, so lookups by the bar buttons' labels stay unique
    for (const b of items) expect(b.hasAttribute('aria-label')).toBe(false);
  });

  it('after game over the clock says so and the speed buttons are disabled', () => {
    app.setView({ paused: false, speed: 2 });
    (app.sim.state as { gameOver: unknown }).gameOver = { tick: app.sim.state.tick, reason: 'Test' };
    tick(2);
    expect($('.paused-tag').hidden).toBe(false);
    expect($('.paused-tag').textContent).toBe('Game over');
    for (const b of root.querySelectorAll<HTMLButtonElement>('.speed-btn')) {
      expect(b.disabled).toBe(true);
      expect(b.getAttribute('aria-pressed')).toBe('false');
    }
  });
});

describe('tutorial spotlight and the More menu', () => {
  it('points at More (and the entry inside it) while the Ledger button is folded away, and back at the Ledger once it fits', async () => {
    const { STEPS, stepFlag } = await import('../../src/ui/tutorialSteps');
    app.sim.apply({ type: 'tutorialFlag', flag: 'tut.active', value: true });
    for (const s of STEPS) if (s.id !== 'rent' && s.id !== 'finish') app.sim.apply({ type: 'tutorialFlag', flag: stepFlag(s.id), value: true });
    tick(3);
    expect($('.coach').dataset['step']).toBe('rent');
    const ledger = $('.hud [data-tut="ledger"]');
    const more = $('.hud-more-btn');
    const entry = $('.hud-more-menu [data-tut-for="ledger"]');
    expect(ledger.classList.contains('tut-spot')).toBe(true);
    expect(more.classList.contains('tut-spot')).toBe(false);
    // the bar is too narrow: the panel buttons fold into More
    $('.hud').classList.add('fit-fold1', 'fit-fold2');
    tick(3);
    expect(ledger.classList.contains('tut-spot')).toBe(false);
    expect(more.classList.contains('tut-spot')).toBe(true);
    expect(entry.classList.contains('tut-spot')).toBe(true);
    // the speed buttons never fold: still spotlit directly
    expect($('.hud [data-tut="speed"]').classList.contains('tut-spot')).toBe(true);
    $('.hud').classList.remove('fit-fold1', 'fit-fold2');
    tick(3);
    expect(ledger.classList.contains('tut-spot')).toBe(true);
    expect(more.classList.contains('tut-spot')).toBe(false);
  });
});
