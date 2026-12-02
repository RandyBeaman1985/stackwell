// @vitest-environment happy-dom
// Charter locks in the UI: a locked room can never be the tool in hand, whatever route tries to put it there,
// its card says what unlocks it, and the buttons that look live in the palette and inspector really work.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app/store';
import type { AppHost } from '../../src/app/store';
import { createStubRenderer } from '../../src/app/stubRenderer';
import { BUILDABLE_IDS, ROOM_DEFS } from '../../src/sim';
import { UNDO_WINDOW } from '../../src/sim/constants';
import { createUI } from '../../src/ui';
import type { UIHandle } from '../../src/ui';
import { fakeAudio, MemoryStorage } from '../app/fakes';

let app: AppHost;
let ui: UIHandle;
let root: HTMLElement;
/** Toasts on screen now (the UI's own toasts go straight to the DOM, not through app events). */
const shown = (): { text: string; severity: string }[] => [...root.querySelectorAll<HTMLElement>('.toast')].map((n) => ({ text: n.dataset['text'] ?? '', severity: [...n.classList].find((c) => c !== 'toast') ?? '' }));
const toastFor = (name: string): { text: string; severity: string } | undefined => shown().find((t) => t.text.startsWith(`${name} is locked`));

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => root.querySelector<T>(sel)!;

beforeEach(() => {
  document.body.innerHTML = '<div id="ui"></div>';
  root = document.getElementById('ui')!;
  app = createApp({ audio: fakeAudio(), storage: new MemoryStorage(), demo: false });
  const renderer = createStubRenderer(undefined, app);
  app.attach({ renderer });
  ui = createUI(app, root, renderer);
  app.attach({ ui });
  app.emit({ type: 'simReplaced' });
  app.newGame({ name: 'Lock Tower', difficulty: 'standard', seed: 5 });
  app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 30, w: 60 }, 'ui');
});
afterEach(() => { ui.destroy(); app.dispose(); });

const locked = BUILDABLE_IDS.filter((id) => ROOM_DEFS[id].charter > 1);

describe('locked rooms in the UI', () => {
  it('clicking a locked card keeps Inspect in hand and says what unlocks it and what is missing', () => {
    for (const id of locked) {
      const card = $(`.card[data-build="${id}"]`);
      expect(card.classList.contains('locked'), id).toBe(true);
      expect(card.dataset['locked']).toBe('true');
      expect(card.textContent).toContain(`Unlocks at charter ${ROOM_DEFS[id].charter}`);
      card.click();
      expect(app.view.tool, id).toEqual({ kind: 'inspect' });
      const t = toastFor(ROOM_DEFS[id].name);
      expect(t, id).toBeTruthy();
      expect(t!.severity).toBe('warn');
      expect(t!.text).toContain(`${ROOM_DEFS[id].name} is locked until charter ${ROOM_DEFS[id].charter}`);
      // the next charter lists what is still missing; later ones say which charter comes first
      if (ROOM_DEFS[id].charter === 2) expect(t!.text).toMatch(/Still needed: population \d+ of 250/);
      else expect(t!.text).toContain('First earn charter 2');
    }
  });

  it('any other route that puts a locked room in hand (eyedropper, guide, script) is undone at once', () => {
    for (const id of locked) {
      app.setView({ tool: { kind: 'build', id } });
      expect(app.view.tool, id).toEqual({ kind: 'inspect' });
      expect(toastFor(ROOM_DEFS[id].name), id).toBeTruthy();
      expect($('.card.on')).toBeNull();
    }
    // unlocked rooms still go in hand
    app.setView({ tool: { kind: 'build', id: 'office_s' } });
    expect(app.view.tool).toEqual({ kind: 'build', id: 'office_s' });
    expect($('.card[data-build="office_s"]').classList.contains('on')).toBe(true);
  });

  it('earning the charter unlocks the card and the tool without a reload', () => {
    const sim = app.sim;
    (sim.state as { debug: boolean }).debug = true;
    expect(app.run({ type: 'cheat', cheat: 'charter' }, 'ui').ok).toBe(true);
    app.frame(600);
    const card = $('.card[data-build="hotel_room"]');
    expect(card.classList.contains('locked')).toBe(false);
    card.click();
    expect(app.view.tool).toEqual({ kind: 'build', id: 'hotel_room' });
    expect($('.card[data-build="hotel_suite"]').classList.contains('locked')).toBe(true);
  });

  it('a new tower at a lower charter drops the tool quietly', () => {
    (app.sim.state as { debug: boolean }).debug = true;
    app.run({ type: 'cheat', cheat: 'charter' }, 'ui');
    $('.card[data-build="hotel_room"]').click();
    expect(app.view.tool).toEqual({ kind: 'build', id: 'hotel_room' });
    app.newGame({ name: 'Fresh', difficulty: 'standard', seed: 6 });
    expect(app.view.tool).toEqual({ kind: 'inspect' });
    expect(shown().filter((t) => /locked/.test(t.text))).toEqual([]);
    expect($('.card[data-build="hotel_room"]').classList.contains('locked')).toBe(true);
  });

  it('undo is only offered inside its one-day window', () => {
    const undoBtn = $<HTMLButtonElement>('.tool-btn[aria-label="Undo"]');
    expect(undoBtn.disabled).toBe(false);
    const s = app.sim.state as { tick: number };
    s.tick += UNDO_WINDOW + 1;
    app.frame(600);
    expect(undoBtn.disabled).toBe(true);
  });

  it('the lift inspector greys out Add a car when the sim would refuse it, and says why', () => {
    const lift = app.run({ type: 'placeShaft', kind: 'lift_local', x: 50, bottom: 0, top: 4, cars: 1 }, 'ui');
    expect(lift.ok).toBe(true);
    app.setView({ selection: { kind: 'shaft', id: (lift as { id: number }).id } });
    app.frame(600);
    const add = [...root.querySelectorAll<HTMLButtonElement>('.inspector button')].find((b) => /Add a car/.test(b.textContent ?? ''))!;
    expect(add.disabled).toBe(false);
    (app.sim.state as { cash: number }).cash = 100;
    app.frame(600);
    expect(add.disabled).toBe(true);
    expect($('.car-note').hidden).toBe(false);
    expect($('.car-note').textContent).toMatch(/costs/);
  });
});
