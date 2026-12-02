// @vitest-environment happy-dom
// QA bug hunt (2026-11-29) follow-ups that can be checked without a real browser: dialogs pause the game and
// put it back, seed range, credits, plain-language labels, the price control for shops and food, overview focus,
// demolish under occupied floors (bare floor) and accent-free search.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app/store';
import type { AppHost } from '../../src/app/store';
import { createStubRenderer } from '../../src/app/stubRenderer';
import { createUI } from '../../src/ui';
import type { UIHandle } from '../../src/ui';
import { fakeAudio, MemoryStorage } from '../app/fakes';
import { CAUSE_LABEL } from '../../src/ui/inspectPerson';

let app: AppHost;
let ui: UIHandle;
let root: HTMLElement;

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => root.querySelector<T>(sel)!;
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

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

const startGame = (): void => { app.newGame({ name: 'QA Tower', difficulty: 'relaxed', seed: 12 }); };
const build = (cmds: Record<string, unknown>[]): void => { for (const c of cmds) { const r = app.run(c as never, 'ui'); if (!r.ok) throw new Error(r.text); } };
const SMALL = [
  { type: 'placeRoom', kind: 'concourse', floor: 0, x: 40, w: 40 },
  { type: 'placeShaft', kind: 'lift_local', x: 58, bottom: 0, top: 4, cars: 1 },
  { type: 'placeRoom', kind: 'office_s', floor: 1, x: 46 },
  { type: 'placeRoom', kind: 'office_s', floor: 1, x: 52 },
  { type: 'placeRoom', kind: 'cafe', floor: 1, x: 60 },
];

describe('dialogs pause the game and put it back (QA-6)', () => {
  it('Help pauses a running game; closing it resumes', () => {
    startGame();
    app.setView({ paused: false });
    ui.actions.openHelp();
    expect($('.dialog.help')).toBeTruthy();
    expect(app.view.paused).toBe(true);
    ui.actions.escape();
    expect(root.querySelector('.dialog')).toBeNull();
    expect(app.view.paused).toBe(false);
  });

  it('the Save dialog pauses too, and a game that was paused stays paused', () => {
    startGame();
    app.setView({ paused: false });
    ui.actions.openSaveDialog();
    expect($('.dialog.saves')).toBeTruthy();
    expect(app.view.paused).toBe(true);
    ui.actions.escape();
    expect(app.view.paused).toBe(false);
    app.setView({ paused: true });
    ui.actions.openSaveDialog();
    ui.actions.escape();
    expect(app.view.paused).toBe(true);
  });

  it('menu, then Save on top: the game resumes only when the last dialog closes', () => {
    startGame();
    app.setView({ paused: false });
    ui.actions.openMenu();
    expect(app.view.paused).toBe(true);
    ui.actions.openSaveDialog();
    ui.actions.escape(); // Save
    expect(app.view.paused).toBe(true);
    ui.actions.escape(); // menu
    expect(app.view.paused).toBe(false);
  });

  it('a tower loaded from a dialog is not resumed behind the player\'s back', () => {
    startGame();
    app.save('1');
    app.setView({ paused: false });
    ui.actions.openSaveDialog();
    expect(app.load('1')).toBe(true); // replaces the sim, paused ("Press Space to resume")
    expect(app.view.paused).toBe(true);
    expect(root.querySelector('.dialog')).toBeNull();
  });

  it('the Save dialog puts keyboard focus on a control that can take it (QA-12)', async () => {
    startGame();
    ui.actions.openSaveDialog();
    await flush();
    const a = document.activeElement as HTMLElement | null;
    expect(a?.closest('.dialog')).toBeTruthy();
    expect((a as HTMLButtonElement).disabled ?? false).toBe(false);
  });
});

describe('new tower form (QA-13)', () => {
  it('refuses a seed above 4294967295 instead of wrapping it', async () => {
    $<HTMLButtonElement>('[data-testid="new-game"]').click();
    $<HTMLInputElement>('[data-testid="ng-seed"]').value = '4294967296';
    $<HTMLButtonElement>('[data-testid="ng-start"]').click();
    await flush();
    expect(app.view.screen).toBe('title');
    expect($('.form-error').textContent).toMatch(/0 to 4294967295/);
    $<HTMLInputElement>('[data-testid="ng-seed"]').value = '4294967295';
    $<HTMLButtonElement>('[data-testid="ng-start"]').click();
    await flush();
    expect(app.view.screen).toBe('game');
    expect(app.sim.state.seed).toBe(4294967295);
  });
});

describe('words the player reads', () => {
  it('About credits the recorded music and ambience to ElevenLabs and no longer says there are no audio files (QA-22)', () => {
    ui.actions.escape();
    const about = [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => /About/.test(b.textContent ?? ''));
    expect(about).toBeTruthy();
    about!.click();
    const text = $('.dialog').textContent ?? '';
    expect(text).toMatch(/music .*ElevenLabs/i);
    expect(text).toMatch(/ambience/i);
    expect(text).not.toMatch(/no audio files/i);
  });

  it('the status bar names the rent brush level with a capital (QA-18)', () => {
    startGame();
    app.setView({ tool: { kind: 'rent' }, rentBrush: 'luxe' });
    expect($('.sb-tool').textContent).toBe('Rent brush: Luxe');
  });

  it('palette search ignores accents: "cafe" finds the Café (QA-20)', () => {
    startGame();
    const search = $<HTMLInputElement>('.palette input.search');
    search.value = 'cafe';
    search.dispatchEvent(new Event('input'));
    expect($('.card[data-build="cafe"]').hidden).toBe(false);
    expect($('.palette .empty').hidden).toBe(true);
  });

  it('the person inspector gives every mood cause a plain label, never a code (QA-17)', () => {
    const codes = ['wait', 'crowd', 'walk', 'stairs', 'noise', 'dirt', 'incident', 'outage', 'garden', 'amenity', 'noRoute', 'full', 'trip', 'clinic', 'festival', 'waste', 'home'];
    expect(Object.keys(CAUSE_LABEL).sort()).toEqual([...codes].sort());
    for (const c of codes) {
      const label = CAUSE_LABEL[c as keyof typeof CAUSE_LABEL];
      expect(label).not.toBe(c);
      expect(label).toMatch(/^[A-Z][a-z]/);
    }
  });
});

describe('prices for shops and food (QA-4)', () => {
  it('a café shows its price level, and the control sets it', () => {
    startGame();
    build(SMALL);
    const cafe = app.sim.state.rooms.find((r) => r.kind === 'cafe')!;
    app.setView({ selection: { kind: 'room', id: cafe.id } });
    const group = $('.inspector [role="radiogroup"][aria-label="Price level"]');
    expect(group).toBeTruthy();
    expect(group.closest('section')!.querySelector('.sec-title')!.textContent).toBe('Prices');
    group.querySelector<HTMLButtonElement>('[data-v="premium"]')!.click();
    expect(app.sim.query.room(cafe.id)!.rent).toBe('premium');
    expect(group.querySelector('[aria-checked="true"]')!.textContent).toBe('Premium');
  });

  it('the overview bulk row includes cafés', () => {
    startGame();
    build(SMALL);
    ui.actions.toggleSheet('overview');
    const sel = $<HTMLSelectElement>('.overview select[aria-label="Apply rent change to"]');
    sel.value = 'shown';
    sel.dispatchEvent(new Event('change'));
    [...root.querySelectorAll<HTMLButtonElement>('.overview .bulk .chip')].find((b) => b.textContent === 'Luxe')!.click();
    expect(app.sim.state.rooms.find((r) => r.kind === 'cafe')!.rent).toBe('luxe');
  });
});

describe('overview table keeps keyboard focus across refreshes (QA-14)', () => {
  it('a focused row checkbox is focused again after the table is rebuilt', async () => {
    startGame();
    build(SMALL);
    ui.actions.toggleSheet('overview');
    const cafe = app.sim.state.rooms.find((r) => r.kind === 'cafe')!;
    const cb = $<HTMLInputElement>(`.overview tr[data-id="${cafe.id}"] input[type="checkbox"]`);
    cb.focus();
    expect(document.activeElement).toBe(cb);
    // something in the row changes, so the sheet's 1.5 s refresh rebuilds the table
    const oldRow = cb.closest('tr')!;
    app.run({ type: 'setRent', roomIds: [cafe.id], level: 'budget' }, 'ui');
    await new Promise((r) => setTimeout(r, 1700));
    expect(oldRow.isConnected).toBe(false);
    const now = document.activeElement as HTMLElement;
    expect(now.tagName).toBe('INPUT');
    expect(now.closest('tr')?.getAttribute('data-id')).toBe(String(cafe.id));
  });
});

describe('demolish under occupied floors leaves bare floor (QA-3)', () => {
  it('the inspector confirms the lobby demolish, says the floor stays, and leaves the offices standing on bare floor', async () => {
    startGame();
    build(SMALL);
    const lobby = app.sim.state.rooms.find((r) => r.kind === 'concourse' && r.x === 40)!;
    app.setView({ selection: { kind: 'room', id: lobby.id }, paused: true });
    [...root.querySelectorAll<HTMLButtonElement>('.inspector button')].find((b) => /Demolish/.test(b.textContent ?? ''))!.click();
    await flush();
    const dialog = root.querySelector('.dialog.confirm');
    expect(dialog?.textContent).toMatch(/The floor stays to hold up what is above/);
    [...dialog!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Demolish')!.click();
    await flush();
    expect(app.sim.query.room(lobby.id)).toBeNull();
    for (const o of app.sim.state.rooms.filter((r) => r.kind === 'office_s')) {
      for (let x = o.x; x < o.x + o.w; x++) expect(app.sim.query.bareFloor(0, x)?.holds).toBe('studio office');
    }
  });

  it('the inspector says nothing about the floor for a room with nothing on it', async () => {
    startGame();
    build(SMALL);
    const cafe = app.sim.state.rooms.find((r) => r.kind === 'cafe')!;
    app.setView({ selection: { kind: 'room', id: cafe.id }, paused: true });
    [...root.querySelectorAll<HTMLButtonElement>('.inspector button')].find((b) => /Demolish/.test(b.textContent ?? ''))!.click();
    await flush();
    const dialog = root.querySelector('.dialog.confirm');
    expect(dialog?.textContent).toMatch(/40% of what it cost/);
    expect(dialog?.textContent).not.toMatch(/floor stays/);
  });
});
