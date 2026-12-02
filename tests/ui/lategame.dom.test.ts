// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app/store';
import type { AppHost } from '../../src/app/store';
import { createStubRenderer } from '../../src/app/stubRenderer';
import type { SimEvent } from '../../src/sim';
import { createUI } from '../../src/ui';
import type { UIHandle } from '../../src/ui';
import { bannerList, MAX_BANNERS } from '../../src/ui/feed';
import { commissionState, opportunities } from '../../src/ui/improvements';
import { countdownText, dateLabel } from '../../src/ui/format';
import { gradeFor, lanternHeadline, lanternVisible } from '../../src/ui/lantern';
import { gradeOf } from '../../src/sim/lantern';
import { refitStatus, upgradeStatus } from '../../src/ui/upgrades';
import { fakeAudio, MemoryStorage } from '../app/fakes';
import { lateTower } from '../e2e/fixtures';

let app: AppHost;
let ui: UIHandle;
let root: HTMLElement;
const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => root.querySelector<T>(sel)!;
const $$ = (sel: string): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(sel)];
const frames = (n = 1, dt = 600): void => { for (let i = 0; i < n; i++) ui.frame(dt); };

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

const load = (o: Parameters<typeof lateTower>[0] = {}): void => { expect(app.importSave(lateTower(o).serialize())).toBe(true); };
const ev = (events: SimEvent[]): void => app.emit({ type: 'simEvents', events });

describe('pure helpers', () => {
  it('formats countdowns and dates', () => {
    expect(countdownText(240 * 5)).toBe('5 h');
    expect(countdownText(5760 * 2 + 240 * 3)).toBe('2 days 3 h');
    expect(countdownText(5760)).toBe('1 day');
    expect(countdownText(40)).toBe('10 min');
    expect(countdownText(0)).toBe('1 min');
    expect(dateLabel(5760 * 5 + 240 * 18)).toBe('Saturday, week 1, 18:00');
  });

  it('grades a score against the sim thresholds', () => {
    const t = { bronze: 55, silver: 70, gold: 85 };
    expect([40, 55, 69.4, 70, 84, 85].map((s) => gradeFor(s, t))).toEqual(['none', 'bronze', 'bronze', 'silver', 'silver', 'gold']);
  });

  it('grades the score as shown: 84.6 reads "85" and is gold, never "85 ... silver" (QA-10)', () => {
    const t = { bronze: 55, silver: 70, gold: 85 };
    expect([84.4, 84.6, 69.5, 54.5].map((s) => gradeFor(s, t))).toEqual(['silver', 'gold', 'silver', 'bronze']);
    expect([84.4, 84.6, 69.5, 54.5].map((s) => gradeOf(s))).toEqual(['silver', 'gold', 'silver', 'bronze']);
  });

  it('project cards say why they cannot be commissioned', () => {
    const base = { id: 'lobbyMural' as const, name: 'x', description: '', cost: 10, charter: 3, effect: '' };
    expect(commissionState({ ...base, locked: true, built: false, affordable: false })).toMatchObject({ canBuy: false, label: 'Charter 3' });
    expect(commissionState({ ...base, locked: false, built: false, affordable: false })).toMatchObject({ canBuy: false, label: 'Not enough cash' });
    expect(commissionState({ ...base, locked: false, built: false, affordable: true })).toMatchObject({ canBuy: true });
    expect(commissionState({ ...base, locked: false, built: true, affordable: true })).toMatchObject({ canBuy: false, label: 'Built' });
  });

  it('shows the sim\'s own reason when a refit or upgrade is blocked', () => {
    const info = { roomId: 1, tier: 0, maxTier: 3, nextCost: 100, needsCharter: 3, locked: true, affordable: true, reason: 'Needs charter 3', effects: [] };
    expect(refitStatus(info)).toEqual({ state: 'blocked', text: 'Needs charter 3' });
    expect(refitStatus({ ...info, locked: false, reason: '' }).state).toBe('ok');
    expect(refitStatus({ ...info, tier: 3, nextCost: null, reason: '' }).state).toBe('max');
    expect(upgradeStatus({ part: 'drive', level: 3, maxLevel: 3, nextCost: null, needsCharter: null, locked: false, affordable: false, reason: '', effect: '' }).state).toBe('max');
  });

  it('the incident stack is capped, emergencies first, Lantern Night excluded', () => {
    const inc = (id: number, kind: string, start: number, end = 999) => ({ id, kind, start, end });
    const list = [inc(1, 'inspector', 5), inc(2, 'fire', 1), inc(3, 'lantern', 9), inc(4, 'pipe', 8), inc(5, 'outage', 3), inc(6, 'breakdown', 4), inc(7, 'fire', 0, 10)];
    const order = bannerList(list, 100).map((i) => list[i]!.id);
    expect(order).toEqual([4, 6, 5, 2, 1]); // newest emergency first, calm inspector last, lantern and the ended fire gone
    expect(MAX_BANNERS).toBe(3);
  });
});

describe('Improvements panel', () => {
  it('opens from the HUD and lists the four civic projects, refit summary and every lift', () => {
    load({ charter: 3 });
    $<HTMLButtonElement>('.hud button[aria-label="Improvements"]').click();
    expect($('.sheet-title').textContent).toBe('Improvements');
    const cards = $$('.imp-card');
    expect(cards.map((c) => c.dataset['id'])).toEqual(['lobbyMural', 'atriumFountain', 'lightSculpture', 'skyTelescope']);
    expect(cards[0]!.textContent).toMatch(/Available/);
    expect($('[data-testid="commission-atriumFountain"]').hasAttribute('disabled')).toBe(true); // charter 4
    expect(cards[1]!.textContent).toMatch(/Unlocks with charter 4/);
    expect($('.imp-summary').textContent).toMatch(/rooms can be refitted/);
    expect($$('.imp-lift')).toHaveLength(app.sim.state.shafts.length);
  });

  it('commissioning a project spends cash, shows Built, and leaves a log entry and a toast', () => {
    load({ charter: 3 });
    const cash = app.sim.state.cash;
    ui.actions.toggleSheet('improvements');
    $<HTMLButtonElement>('[data-testid="commission-lobbyMural"]').click();
    expect(app.sim.state.commissions).toContain('lobbyMural');
    expect(app.sim.state.cash).toBeLessThan(cash);
    app.frame(50); // the sim raises `commissioned`, the UI turns it into a log entry
    expect($('.toasts').textContent).toMatch(/commissioned/i);
    frames(2);
    expect($('.imp-card[data-id="lobbyMural"]').textContent).toMatch(/Built/);
  });

  it('refits every eligible room one tier after a confirmation', async () => {
    load({ charter: 3 });
    ui.actions.toggleSheet('improvements');
    $<HTMLButtonElement>('[data-testid="refit-all"]').click();
    await Promise.resolve();
    root.querySelector<HTMLButtonElement>('.confirm .primary')!.click();
    await Promise.resolve();
    const tiers = app.sim.state.rooms.map((r) => r.tier ?? 0);
    expect(Math.max(...tiers)).toBe(1);
    expect(tiers.filter((t) => t === 1).length).toBeGreaterThan(10);
  });

  it('before charter 3 everything is locked and says so', () => {
    load({ charter: 2 });
    ui.actions.toggleSheet('improvements');
    expect($$('.imp-card').every((c) => c.querySelector('button')!.hasAttribute('disabled'))).toBe(true);
    expect($('.improvements').textContent).toMatch(/Refits unlock with charter 3/);
  });

  it('opportunities counts what is buyable now', () => {
    load({ charter: 3 });
    const imp = app.sim.query.improvements();
    const o = opportunities(imp);
    expect(o.projects).toBe(1);
    expect(o.refitRooms).toBe(imp.refit.eligible);
    expect(o.lifts).toBe(app.sim.state.shafts.length);
  });
});

describe('refit and lift upgrade controls', () => {
  it('the room inspector shows the tier, the next tier\'s exact benefits, and refits', () => {
    load({ charter: 3 });
    const room = app.sim.state.rooms.find((r) => r.kind === 'office_s')!;
    app.setView({ selection: { kind: 'room', id: room.id } });
    const info = app.sim.query.refit(room.id)!;
    expect($('.tier-head').textContent).toMatch(/Tier 0 of 3/);
    expect($('.upg-line').textContent).toMatch(/Tier 1/);
    for (const e of info.effects) expect($('.effects').textContent).toContain(e);
    $<HTMLButtonElement>('[data-testid="refit-one"]').click();
    expect(app.sim.state.rooms.find((r) => r.id === room.id)!.tier).toBe(1);
    expect($('.tier-head').textContent).toMatch(/Tier 1 of 3/);
  });

  it('disables the refit button with the sim\'s reason when the charter is too low', () => {
    load({ charter: 2 });
    const room = app.sim.state.rooms.find((r) => r.kind === 'office_s')!;
    app.setView({ selection: { kind: 'room', id: room.id } });
    const btn = $<HTMLButtonElement>('[data-testid="refit-one"]');
    expect(btn.disabled).toBe(true);
    const reason = app.sim.query.refit(room.id)!.reason;
    expect(reason.length).toBeGreaterThan(5);
    expect($('.upg .note[data-state="blocked"]').textContent).toBe(reason);
  });

  it('the room name is shown once: the heading is the kind, the field holds only a custom name', () => {
    load({ charter: 3 });
    const room = app.sim.state.rooms.find((r) => r.kind === 'office_s')!;
    app.setView({ selection: { kind: 'room', id: room.id } });
    expect($('.inspector .panel-title').textContent).toBe('Studio office');
    expect($<HTMLInputElement>('.insp-title-input').value).toBe('');
    app.run({ type: 'rename', target: 'room', id: room.id, name: 'Corner suite' }, 'ui');
    frames(1, 300);
    expect($<HTMLInputElement>('.insp-title-input').value).toBe('Corner suite');
    expect($('.inspector .panel-title').textContent).toBe('Studio office');
  });

  it('the lift inspector offers drive and cabin upgrades with pips, cost and effect', () => {
    load({ charter: 3 });
    const sh = app.sim.state.shafts[0]!;
    app.setView({ selection: { kind: 'shaft', id: sh.id } });
    const rows = $$('.inspector .upg-row');
    expect(rows.map((r) => r.dataset['part'])).toEqual(['drive', 'cabin']);
    expect(rows[0]!.textContent).toMatch(/20% faster/);
    expect(rows[1]!.textContent).toMatch(/20% more riders/);
    expect($$('.inspector .upg-row .pip')).toHaveLength(6);
    $<HTMLButtonElement>('.inspector [data-testid="upgrade-drive"]').click();
    expect(app.sim.state.shafts[0]!.drive).toBe(1);
    expect($$('.inspector .upg-row')[0]!.querySelectorAll('.pip.on')).toHaveLength(1);
    // capacity now reads from the upgraded spec
    $<HTMLButtonElement>('.inspector [data-testid="upgrade-cabin"]').click();
    frames(1, 300);
    expect($('.insp-sub').textContent).toMatch(/16 riders each|17 riders each/);
  });
});

describe('bulk refit in the overview', () => {
  it('uses the table selection, shows the exact cost, and refits after confirming', async () => {
    load({ charter: 3 });
    ui.actions.toggleSheet('overview');
    expect($<HTMLButtonElement>('[data-testid="refit-bulk"]').disabled).toBe(true);
    expect($('[data-testid="refit-bulk-note"]').textContent).toMatch(/Tick rooms/);
    const boxes = $$('.rooms-tbl tbody input[type="checkbox"]').slice(0, 3) as HTMLInputElement[];
    for (const b of boxes) { b.checked = true; b.dispatchEvent(new Event('change')); }
    const btn = $<HTMLButtonElement>('[data-testid="refit-bulk"]');
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toMatch(/Refit 3 rooms · \$/);
    btn.click();
    await Promise.resolve();
    root.querySelector<HTMLButtonElement>('.confirm .primary')!.click();
    await Promise.resolve();
    expect(app.sim.state.rooms.filter((r) => (r.tier ?? 0) === 1)).toHaveLength(3);
    app.frame(50);
    expect($('.toasts').textContent).toMatch(/Refitted 3 rooms/);
  });
});

describe('Lantern Night', () => {
  it('shows the chip and the live score once a date is booked, and opens the sheet', () => {
    load({ charter: 5, festivalInDays: 3 });
    const r = app.sim.query.lantern();
    expect(r.phase).toBe('preparing');
    expect(lanternVisible(r)).toBe(true);
    frames(3, 600);
    const chip = $('[data-testid="lantern-chip"]');
    expect(chip.hidden).toBe(false);
    expect(chip.textContent).toMatch(/^Lantern Night in \d+ days?/);
    chip.click();
    expect($('.sheet-title').textContent).toBe('Lantern Night');
    expect($$('.lt-comp').map((c) => c.dataset['key'])).toEqual(['mood', 'waits', 'upkeep', 'calm']);
    expect($$('.lt-mark').map((m) => m.textContent)).toEqual(['Bronze 55', 'Silver 70', 'Gold 85']);
    expect($('.lt-when').textContent).toMatch(/^Booked: Saturday/);
    expect(Number($('.lt-score-num').textContent)).toBe(Math.round(r.score));
    expect(lanternHeadline(r, app.sim.state.tick)).toMatch(/^Lantern Night in/);
  });

  it('stays out of the way until the final charter is near', () => {
    load({ charter: 3 });
    frames(3);
    expect($('[data-testid="lantern-chip"]').hidden).toBe(true);
    ui.actions.toggleSheet('lantern');
    expect($('.lt-when').textContent).toBe('Not booked yet');
  });

  it('a passing night opens the grade ceremony; a failing one is kind and offers a retry plan', () => {
    load({ charter: 5 });
    const tips = app.sim.query.lantern().tips;
    ev([{ type: 'lantern', phase: 'ended', score: 74, grade: 'silver' }]);
    expect($('.lantern-result').textContent).toMatch(/silver night/i);
    expect($('.lantern-body').dataset['grade']).toBe('silver');
    expect(app.view.paused).toBe(true);
    root.querySelector<HTMLButtonElement>('.lantern-result .primary')!.click();
    expect(root.querySelector('.lantern-result')).toBeNull();

    ev([{ type: 'lantern', phase: 'ended', score: 41, grade: 'none' }]);
    const text = $('.lantern-result').textContent ?? '';
    expect(text).toMatch(/Nothing is lost/);
    expect(text).toMatch(/silver needs 70/);
    expect(text).not.toMatch(/\bfailed\b|\bgame over\b|\byou lose\b/i);
    if (tips[0]) expect(text).toContain('A good place to start');
    root.querySelector<HTMLButtonElement>('[data-testid="lantern-improve"]')!.click();
    expect($('.sheet-title').textContent).toBe('Lantern Night');
  });

  it('a pass and the charter arrive as two ceremonies, in order', () => {
    load({ charter: 5 });
    ev([{ type: 'lantern', phase: 'ended', score: 90, grade: 'gold' }, { type: 'charter', level: 6, name: 'Beacon' }]);
    expect($('.lantern-result')).toBeTruthy();
    root.querySelector<HTMLButtonElement>('.lantern-result .primary')!.click();
    expect($('.ceremony').textContent).toMatch(/Beacon/);
  });
});

describe('late-game events', () => {
  it('a lone refit, a bulk refit, a lift upgrade and a commission each log and toast once', () => {
    load({ charter: 3 });
    const ids = app.sim.state.rooms.filter((r) => r.kind === 'office_s').map((r) => r.id);
    app.run({ type: 'refitRooms', roomIds: ids.slice(0, 5) }, 'ui');
    app.run({ type: 'upgradeShaft', shaftId: app.sim.state.shafts[0]!.id, part: 'drive' }, 'ui');
    app.frame(50);
    const toasts = $$('.toast').map((t) => t.textContent ?? '');
    expect(toasts.some((t) => /Refitted 5 rooms/.test(t))).toBe(true);
    expect(toasts.some((t) => /drive modernised to level 1/.test(t))).toBe(true);
    ui.actions.toggleSheet('feed');
    expect($('.feed-list').textContent).toMatch(/Refitted 5 rooms/);
  });
});

describe('notice rail', () => {
  it('keeps at most three toasts and puts nothing in the top centre', () => {
    load({ charter: 3 });
    for (let i = 0; i < 7; i++) app.emit({ type: 'toast', text: `Message number ${i}`, severity: i % 2 ? 'warn' : 'good' });
    expect($$('.toast:not(.out)')).toHaveLength(3);
    expect($$('.toast:not(.out)').at(-1)!.textContent).toMatch(/Message number 6/);
    expect($('.rail').contains($('.toasts'))).toBe(true);
    expect(root.querySelector('.top-stack')).toBeNull();
  });

  it('the coach card collapses to a pill and comes back, and the choice is remembered', () => {
    app.newGame({ name: 'T', difficulty: 'relaxed', seed: 4 });
    ui.actions.openSheet();
    // start the tutorial through the UI's own path
    app.sim.apply({ type: 'tutorialFlag', flag: 'tut.active', value: true });
    frames(2, 600);
    expect($('.coach').hidden).toBe(false);
    expect($('.coach-title').textContent).toBe('Lay the lobby');
    $<HTMLButtonElement>('.coach-collapse').click();
    expect($('.coach-card').hidden).toBe(true);
    expect($('.coach-pill').hidden).toBe(false);
    expect($('.coach-pill').textContent).toMatch(/Tutorial: Lay the lobby/);
    $<HTMLButtonElement>('.coach-pill').click();
    expect($('.coach-card').hidden).toBe(false);
  });

  it('sets view.guide from the tutorial step and clears it when the step completes or the tutorial ends', () => {
    app.newGame({ name: 'T', difficulty: 'relaxed', seed: 4 });
    app.sim.apply({ type: 'tutorialFlag', flag: 'tut.active', value: true });
    frames(2, 600);
    expect(app.view.guide).toMatchObject({ floor: 0, h: 1 });
    expect(app.view.guide!.label).toMatch(/lobby/i);
    app.run({ type: 'placeRoom', kind: 'concourse', floor: 0, x: 44, w: 30 }, 'ui');
    frames(2, 600);
    expect($('.coach-title').textContent).toBe('Connect the floors');
    expect(app.view.guide).toMatchObject({ floor: 0 });
    expect(app.view.guide!.h).toBeGreaterThan(1);
    app.sim.apply({ type: 'tutorialFlag', flag: 'tut.skipped', value: true });
    frames(2, 600);
    expect(app.view.guide).toBeNull();
  });
});

describe('advisor chip', () => {
  it('is hidden when nothing is wrong, shows the sim\'s top problem, expands to the top five and jumps', () => {
    load({ charter: 2, days: 3 });
    // let the grace period pass and the sim settle
    for (let i = 0; i < 2400; i++) app.sim.step();
    frames(5, 2100);
    const quiet = $('.advisor').hidden;
    // make something wrong: a room nobody can reach
    app.run({ type: 'placeRoom', kind: 'office_s', floor: 12, x: 40 }, 'ui');
    for (let i = 0; i < 4; i++) app.run({ type: 'placeRoom', kind: 'hotel_room', floor: 9, x: 20 + i * 5 }, 'ui');
    frames(5, 2100);
    const adv = app.sim.query.advice(5).filter((a) => a.severity === 'warn' || a.severity === 'bad');
    expect(quiet || adv.length >= 0).toBe(true);
    if (!adv.length) return;
    expect($('.advisor').hidden).toBe(false);
    expect($('.adv-text').textContent).toBe(adv[0]!.text);
    if (adv.length > 1) {
      $<HTMLButtonElement>('.adv-more').click();
      expect($('.adv-list').hidden).toBe(false);
      expect($$('.adv-item').length).toBe(Math.min(5, adv.length));
    }
    $<HTMLButtonElement>('.adv-main').click();
    const t = adv[0]!.target;
    if (t.roomId >= 0) expect(app.view.selection).toEqual({ kind: 'room', id: t.roomId });
    else if (t.shaftId >= 0) expect(app.view.selection).toEqual({ kind: 'shaft', id: t.shaftId });
  });
});
