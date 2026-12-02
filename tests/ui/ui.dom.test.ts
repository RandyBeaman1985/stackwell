// @vitest-environment happy-dom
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
});
afterEach(() => { ui.destroy(); app.dispose(); });

const startGame = (): void => { app.newGame({ name: 'Dom Tower', difficulty: 'relaxed', seed: 5 }); };

describe('ui shell', () => {
  it('shows the title screen first, with game chrome hidden', () => {
    expect($('.title').hidden).toBe(false);
    expect($('.palette').hidden).toBe(true);
    expect($('.hud').closest('.hud-wrap')).toBeTruthy();
    expect(root.querySelector('.ui-root')!.classList.contains('is-title')).toBe(true);
  });

  it('shows the game chrome after a new game', () => {
    startGame();
    expect($('.title').hidden).toBe(true);
    expect($('.palette').hidden).toBe(false);
    expect($('.hud-name-text').textContent).toBe('Dom Tower');
  });

  it('the palette lists every buildable and marks locked ones', () => {
    startGame();
    const cards = root.querySelectorAll('.card');
    expect(cards.length).toBe(app.sim.query.buildable().length);
    const esc = $('.card[data-build="escalator"]');
    expect(esc.classList.contains('locked')).toBe(true);
    expect(esc.textContent).toMatch(/Unlocks at charter 2: Corner Block/);
    expect(esc.getAttribute('aria-disabled')).toBe('true');
  });

  it('clicking a card selects the build tool; clicking it again keeps it; locked cards behave', () => {
    startGame();
    $<HTMLButtonElement>('.card[data-build="concourse"]').click();
    expect(app.view.tool).toEqual({ kind: 'build', id: 'concourse' });
    expect($('.card[data-build="concourse"]').getAttribute('aria-selected')).toBe('true');
    expect($('.tool-line').textContent).toMatch(/Building: Concourse/);
    // a second click must not silently put the tool down (players click the highlighted card to "pick" it)
    $<HTMLButtonElement>('.card[data-build="concourse"]').click();
    expect(app.view.tool).toEqual({ kind: 'build', id: 'concourse' });
    app.setView({ tool: { kind: 'inspect' } });
    $<HTMLButtonElement>('.card[data-build="escalator"]').click();
    expect(app.view.tool.kind).toBe('inspect');
  });

  it('search filters across categories', () => {
    startGame();
    const input = $<HTMLInputElement>('.palette .search');
    input.value = 'caf';
    input.dispatchEvent(new Event('input'));
    const visible = [...root.querySelectorAll<HTMLElement>('.card:not([hidden])')].map((c) => c.dataset['build']);
    expect(visible).toContain('cafe');
    expect(visible).not.toContain('concourse');
  });

  it('digit keys inside the palette list pick the nth room', () => {
    startGame();
    const first = root.querySelector<HTMLElement>('.card:not([hidden])')!;
    first.focus();
    first.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }));
    expect(app.view.tool.kind).toBe('build');
  });

  it('category hotkeys through the ui actions switch tab', () => {
    startGame();
    ui.actions.selectCategory(1);
    expect($('.tab[data-cat="work"]').getAttribute('aria-selected')).toBe('true');
    expect([...root.querySelectorAll<HTMLElement>('.card:not([hidden])')].every((c) => c.dataset['family'] === 'work')).toBe(true);
    ui.actions.stepCategory(1);
    expect($('.tab[data-cat="live"]').getAttribute('aria-selected')).toBe('true');
  });

  it('the HUD follows cash, speed and pause', () => {
    startGame();
    tick(3);
    expect($('.stat-cash .stat-val').textContent).toBe('$1.2M');
    app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 }, 'ui');
    tick(40);
    expect($('.stat-cash .stat-val').textContent).not.toBe('$1.2M');
    expect($('.cash-delta').textContent).toMatch(/^-\$/);
    app.setView({ paused: true });
    tick(2);
    expect($('.speed-btn[data-speed="pause"]').getAttribute('aria-pressed')).toBe('true');
    expect($('.paused-tag').hidden).toBe(false);
    $<HTMLButtonElement>('.speed-btn[data-speed="4"]').click();
    expect(app.view.speed).toBe(4);
    expect(app.view.paused).toBe(false);
  });

  it('the status bar shows the exact reason from the ghost in text', () => {
    startGame();
    app.setView({ tool: { kind: 'build', id: 'cafe' } });
    app.setView({ ghost: { x: 5, floor: 4, w: 6, h: 1, ok: false, reason: 'overhang', text: 'Would overhang: nothing below.', cost: 0, runningCost: 0 } });
    expect($('.sb-ghost').classList.contains('no')).toBe(true);
    expect($('.sb-ghost-text').textContent).toBe('Would overhang: nothing below.');
    app.setView({ ghost: { x: 5, floor: 0, w: 6, h: 1, ok: true, reason: null, text: '', cost: 25000, runningCost: 25000 } });
    expect($('.sb-ghost.ok .sb-ghost-text').textContent).toBe('Café: $25,000');
  });

  it('selecting a room opens the room inspector; Escape-equivalent closes it', () => {
    startGame();
    app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 }, 'ui');
    const r = app.run({ type: 'placeRoom', kind: 'office_s', floor: 1, x: 46 }, 'ui');
    expect(r.ok).toBe(true);
    app.setView({ selection: { kind: 'room', id: (r as { id: number }).id } });
    expect($('.inspector').hidden).toBe(false);
    expect($('.inspector .panel-title').textContent).toBe('Studio office');
    expect($('.inspector').textContent).toMatch(/Satisfaction/);
    expect($('.inspector').textContent).toMatch(/cut off from the street|Cut off/i);
    app.setView({ selection: null });
    expect($('.inspector').hidden).toBe(true);
  });

  it('sheets open, switch and close; Escape closes the top thing', () => {
    startGame();
    ui.actions.toggleSheet('ledger');
    expect($('.sheet').hidden).toBe(false);
    expect($('.sheet-title').textContent).toBe('Ledger');
    ui.actions.toggleSheet('charter');
    expect($('.sheet-title').textContent).toBe('City charters');
    expect(root.querySelectorAll('.rung').length).toBe(6);
    expect(ui.actions.escape()).toBe(true);
    expect($('.sheet').hidden).toBe(true);
    expect(ui.actions.escape()).toBe(false);
  });

  it('settings: the scroll wheel can be set to auto, always pan or always zoom', () => {
    startGame();
    ui.actions.openMenu();
    [...root.querySelectorAll<HTMLButtonElement>('.menu-btn')].find((b) => b.textContent === 'Settings')!.click();
    const sel = $<HTMLSelectElement>('#set-wheel');
    expect(sel.value).toBe('auto');
    expect([...sel.options].map((o) => o.value)).toEqual(['auto', 'pan', 'zoom']);
    sel.value = 'pan';
    sel.dispatchEvent(new Event('change'));
    expect(app.view.settings.wheelMode).toBe('pan');
    sel.value = 'auto';
    sel.dispatchEvent(new Event('change'));
    expect(app.view.settings.wheelMode ?? 'auto').toBe('auto');
  });

  it('the controls sheet explains trackpad and mouse, hold-Space pan and the zoom keys', () => {
    startGame();
    ui.actions.openHelp();
    const text = $('.dialog.help').textContent ?? '';
    expect(text).toMatch(/Two-finger scroll/);
    expect(text).toMatch(/Pinch/);
    expect(text).toMatch(/Mouse wheel/);
    expect(text).toMatch(/Hold Space \+ drag/);
    expect(text).toMatch(/Right-drag/);
    expect(text).toMatch(/Fit the whole tower/);
    expect($('.dialog.help [data-group="Camera"]')).toBeTruthy();
  });

  it('the zoom buttons send camera requests and show the zoom level', () => {
    startGame();
    const ops: string[] = [];
    app.on('camera', (e) => ops.push(e.op));
    $<HTMLButtonElement>('.zoomctl [data-zoom="zoomIn"]').click();
    $<HTMLButtonElement>('.zoomctl [data-zoom="zoomOut"]').click();
    $<HTMLButtonElement>('.zoomctl [data-zoom="fit"]').click();
    expect(ops).toEqual(['zoomIn', 'zoomOut', 'fit']);
    tick(1);
    expect($('[data-testid="zoom-level"]').textContent).toMatch(/^\d+%$/);
  });

  it('settings dialog changes settings live', () => {
    startGame();
    $<HTMLButtonElement>('button[aria-label="Menu"]').click();
    expect(ui.actions.blocking()).toBe(true);
    expect(app.view.paused).toBe(true);
    const cb = (id: string) => root.querySelector<HTMLInputElement>(id)!;
    [...root.querySelectorAll<HTMLButtonElement>('.menu-btn')].find((b) => b.textContent === 'Settings')!.click();
    const rm = cb('#set-rm');
    rm.checked = true;
    rm.dispatchEvent(new Event('change'));
    expect(app.view.settings.reducedMotion).toBe(true);
    expect(document.documentElement.dataset['reducedMotion']).toBe('true');
    const scale = cb('#set-scale');
    scale.value = '1.25';
    scale.dispatchEvent(new Event('input'));
    expect(app.view.settings.uiScale).toBe(1.25);
    expect(ui.actions.escape()).toBe(true);
    expect(ui.actions.escape()).toBe(true); // closes the pause menu
    expect(ui.actions.blocking()).toBe(false);
    expect(app.view.paused).toBe(false);
  });

  it('colour-blind mode swaps the mood palette variables', () => {
    startGame();
    const el = root.querySelector<HTMLElement>('.ui-root')!;
    const before = el.style.getPropertyValue('--mood-calm');
    app.setSettings({ colorBlindMood: true });
    expect(el.style.getPropertyValue('--mood-calm')).not.toBe(before);
    expect(el.style.getPropertyValue('--mood-calm')).toBe('#3b8fd9');
  });

  it('a charter event opens the ceremony and pauses until dismissed', () => {
    startGame();
    app.emit({ type: 'simEvents', events: [{ type: 'charter', level: 2, name: 'Corner Block' }] });
    expect($('.ceremony').textContent).toMatch(/Corner Block/);
    expect(app.view.paused).toBe(true);
    root.querySelector<HTMLButtonElement>('.ceremony .primary')!.click();
    expect(app.view.paused).toBe(false);
  });

  it('game over shows a recap with the sim reason', () => {
    startGame();
    app.emit({ type: 'simEvents', events: [{ type: 'gameOver', reason: 'x' }] });
    expect($('.gameover').textContent).toMatch(/Back to title/);
  });

  it('toasts show app messages and sim warnings, and the feed lists notifications', () => {
    startGame();
    app.emit({ type: 'toast', text: 'Hello there', severity: 'info' });
    expect($('.toasts').textContent).toMatch(/Hello there/);
    app.sim.apply({ type: 'cheat', cheat: 'incident', incident: 'pipe' });
    app.frame(100);
    ui.actions.toggleSheet('feed');
    expect($('.feed').textContent).toMatch(/messages/);
  });

  it('new game dialog validates the seed and honours the tutorial box', () => {
    $<HTMLButtonElement>('[data-testid="new-game"]').click();
    const seed = $<HTMLInputElement>('#ng-seed');
    seed.value = 'abc';
    $<HTMLButtonElement>('[data-testid="ng-start"]').click();
    expect($('.form-error').textContent).toMatch(/whole number/);
    expect(app.view.screen).toBe('title');
    seed.value = '77';
    $<HTMLButtonElement>('[data-testid="ng-start"]').click();
    expect(app.view.screen).toBe('game');
    expect(app.sim.state.seed).toBe(77);
    expect(app.sim.state.tutorial['tut.active']).toBe(true);
    tick(3);
    expect($('.coach').hidden).toBe(false);
    expect($('.coach-title').textContent).toBe('Lay the lobby');
  });

  it('each tutorial build step puts its room in hand; the palette shows the real tool, never a fake highlight', () => {
    startGame();
    app.sim.apply({ type: 'tutorialFlag', flag: 'tut.active', value: true });
    tick(3);
    expect($('.coach-title').textContent).toBe('Lay the lobby');
    expect(app.view.tool).toEqual({ kind: 'build', id: 'concourse' });
    expect(app.view.guide).toMatchObject({ floor: 0, builds: ['concourse'] });
    const card = $('.card[data-build="concourse"]');
    expect(card.classList.contains('on')).toBe(true);
    expect(card.classList.contains('tut-point')).toBe(false);
    // the player puts the tool down on purpose: the palette says Inspect, the card only gets a dashed "pick me" ring
    app.setView({ tool: { kind: 'inspect' } });
    tick(3);
    expect(app.view.tool.kind).toBe('inspect'); // not forced back
    expect(card.classList.contains('on')).toBe(false);
    expect(card.getAttribute('aria-selected')).toBe('false');
    expect(card.classList.contains('tut-point')).toBe(true);
    expect(card.classList.contains('tut-spot')).toBe(false);
    // later steps: lift, offices, café each arrive with their own room in hand
    app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 47, w: 26 }, 'canvas');
    tick(1);
    expect($('.coach-title').textContent).toBe('Connect the floors');
    expect(app.view.tool).toEqual({ kind: 'build', id: 'lift_local' });
    expect(app.view.guide).toMatchObject({ floor: 0, builds: ['lift_local', 'stairs'] });
    const lift = app.view.guide!;
    app.run({ type: 'placeShaft', kind: 'lift_local', x: lift.x, bottom: 0, top: 4 }, 'canvas');
    tick(1);
    expect($('.coach-title').textContent).toBe('Open for business');
    expect(app.view.tool).toEqual({ kind: 'build', id: 'office_s' });
    const off = app.view.guide!;
    expect(off).toMatchObject({ floor: 1, builds: ['office_s'] });
    app.run({ type: 'placeRoom', kind: 'office_s', floor: 1, x: off.x }, 'canvas');
    app.run({ type: 'placeRoom', kind: 'office_s', floor: 1, x: off.x + 6 }, 'canvas');
    tick(1);
    expect($('.coach-title').textContent).toBe('Feed your workers');
    expect(app.view.tool).toEqual({ kind: 'build', id: 'cafe' });
    const cafe = app.view.guide!;
    app.run({ type: 'placeRoom', kind: 'cafe', floor: cafe.floor, x: cafe.x }, 'canvas');
    tick(1);
    // a step that does not build (watch the rush, click a person) puts the last room down
    expect($('.coach-title').textContent).toBe('Watch the first rush');
    expect(app.view.tool.kind).toBe('inspect');
    expect(app.view.guide ?? null).toBeNull();
  });

  it('an idle Inspect (nothing selected) during a build step is re-armed, unless the player dropped the tool', () => {
    startGame();
    app.sim.apply({ type: 'tutorialFlag', flag: 'tut.active', value: true });
    tick(3);
    app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 47, w: 26 }, 'canvas');
    tick(1);
    expect(app.view.tool).toEqual({ kind: 'build', id: 'lift_local' });
    // the player drops it (Esc / right-click / Inspect): respected, the outline still builds on a press
    app.setView({ tool: { kind: 'inspect' } });
    tick(3);
    expect(app.view.tool.kind).toBe('inspect');
    // the game reloaded into the same step with Inspect in hand: idle, so the step's room comes back
    app.emit({ type: 'simReplaced' });
    tick(2);
    expect(app.view.tool).toEqual({ kind: 'build', id: 'lift_local' });
    // but not while the player is looking at something they clicked
    app.setView({ tool: { kind: 'inspect' } });
    tick(1);
    app.setView({ selection: { kind: 'room', id: app.sim.state.rooms[0]!.id } });
    tick(3);
    expect(app.view.tool.kind).toBe('inspect');
  });

  it('the tutorial can be skipped after confirming', async () => {
    startGame();
    app.sim.apply({ type: 'tutorialFlag', flag: 'tut.active', value: true });
    tick(3);
    expect($('.coach').hidden).toBe(false);
    [...root.querySelectorAll<HTMLButtonElement>('.coach .btn')].find((b) => /Skip the tutorial/.test(b.textContent ?? ''))!.click();
    await Promise.resolve();
    root.querySelector<HTMLButtonElement>('.confirm .primary')!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect($('.coach').hidden).toBe(true);
  });

  it('saving from the dialog writes a slot', async () => {
    startGame();
    ui.actions.openSaveDialog();
    const save = [...root.querySelectorAll<HTMLButtonElement>('.slot .btn')].find((b) => /Save here/.test(b.textContent ?? ''))!;
    save.click();
    await Promise.resolve();
    expect(app.listSaves().map((s) => s.slot)).toEqual(['1']);
  });

  it('every interactive control has an accessible name', () => {
    startGame();
    const bad = [...root.querySelectorAll<HTMLElement>('button, input, select')].filter((el) => {
      if ((el as HTMLInputElement).type === 'hidden' || el.closest('[hidden]')) return false;
      const named = (el.getAttribute('aria-label') || el.textContent || '').trim() || el.getAttribute('aria-labelledby') || (el.id && root.querySelector(`label[for="${el.id}"]`)) || el.closest('label') || el.getAttribute('placeholder');
      return !named;
    });
    expect(bad.map((b) => b.outerHTML.slice(0, 80))).toEqual([]);
  });
});

describe('integration fixes', () => {
  it('lifts get a drawn thumbnail (no missing-image request); rooms keep their art', () => {
    startGame();
    const lift = $('.card[data-build="lift_local"] .thumb');
    expect(lift.classList.contains('drawn')).toBe(true);
    expect(lift.querySelector('svg')).toBeTruthy();
    expect(lift.querySelector('img')).toBeNull();
    expect($('.card[data-build="office_s"] .thumb img')).toBeTruthy();
  });

  it('the status bar shows the renderer hint for lift stretching, with the price', () => {
    startGame();
    app.setView({ tool: { kind: 'build', id: 'lift_local' }, hint: 'Stretch Local lift to Ground–F6' });
    app.setView({ ghost: { x: 57, floor: 0, w: 2, h: 7, ok: true, reason: null, text: 'Resize', cost: 8000, runningCost: 8000 } });
    expect($('.sb-ghost-text').textContent).toBe('Stretch Local lift to Ground–F6: $8,000');
    app.setView({ ghost: { x: 57, floor: 0, w: 2, h: 3, ok: true, reason: null, text: 'Resize', cost: -3200, runningCost: -3200 } });
    expect($('.sb-ghost-text').textContent).toContain('refund $3,200');
  });

  it('leaving the title drops focus from its (now hidden) buttons so Space reaches the game', () => {
    const btn = $<HTMLButtonElement>('[data-testid="new-game"]');
    btn.focus();
    expect(document.activeElement).toBe(btn);
    startGame();
    expect(document.activeElement).not.toBe(btn);
  });

  it('the person inspector keeps "Follow with camera" above the fold and does not contradict itself', () => {
    startGame();
    for (const c of [
      { type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 },
      { type: 'placeShaft', kind: 'lift_local', x: 57, bottom: 0, top: 3 },
      { type: 'placeRoom', kind: 'office_s', floor: 1, x: 51 },
    ] as const) app.run(c as never, 'ui');
    for (let i = 0; i < 14000 && !app.sim.state.people.some((p) => p.loc === 'room'); i++) app.sim.step();
    const p = app.sim.state.people.find((x) => x.loc === 'room');
    expect(p).toBeTruthy();
    app.setView({ selection: { kind: 'person', id: p!.id } });
    tick(2);
    const body = $('.inspector .insp-body');
    const kids = [...body.children];
    const actions = kids.findIndex((k) => k.classList.contains('actions'));
    const firstSection = kids.findIndex((k) => k.classList.contains('sec'));
    expect(actions).toBeGreaterThan(-1);
    expect(actions).toBeLessThan(firstSection);
    if (p!.dest === p!.room) expect($('.inspector .dest').textContent).toBe('');
  });
});
