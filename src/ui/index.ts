// DOM interface for Stackwell. createUI(app, root, renderer) builds every panel and wires them to the app.
import type { App, Renderer, Selection } from '../app/contract';
import { HEAT_RAMP, MOOD_COLORS } from '../app/contract';
import type { SheetName, UIActions } from '../app/uiActions';
import type { UI } from '../app/contract';
import { createAdvisor } from './advisor';
import { showCeremony, createCharterSheet } from './charterPanel';
import type { Notification } from '../sim';
import type { ConfirmSpec, ModalHandle, ModalSpec, Panel, SheetPanel, ToastSeverity, UICtx } from './ctx';
import { h, mountTooltip, hideTip, setText } from './dom';
import { createBanners, createFeedSheet, createToasts } from './feed';
import { dateLabel } from './format';
import { ROOM_DEFS } from '../sim';
import { createHud } from './hud';
import { createImprovementsSheet } from './improvements';
import { createLanternChip, createLanternSheet, showLanternResult } from './lantern';
import { tidyMoney } from '../app/money';
import { icon } from './icons';
import { createInspector } from './inspector';
import { createLedgerSheet } from './ledger';
import { exportFile, importFile, openAbout, openHelp, openMenu, openNewGame, openSaves, openSettings, showGameOver } from './menus';
import { createMinimap } from './minimap';
import { createZoomControl } from './zoomctl';
import { createModalManager } from './modal';
import { createOverviewSheet } from './overview';
import { createPalette } from './palette';
import { createStatusBar } from './statusbar';
import { createTitle } from './title';
import { createTutorial } from './tutorial';
import { tutorialStatus } from './tutorialSteps';
import './tokens.css';
import './ui.css';

export interface UIHandle extends UI {
  actions: UIActions;
  /** the root element holding every panel (tests) */
  readonly el: HTMLElement;
}

const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;
/** readable ink colour (black or white) for a background */
function inkFor(color: number): string {
  const r = (color >> 16) & 255, g = (color >> 8) & 255, b = color & 255;
  const lin = (c: number): number => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return (L + 0.05) / 0.05 > 1.05 / (L + 0.05) ? '#10131c' : '#ffffff';
}

export function createUI(app: App, root: HTMLElement, renderer: Renderer): UIHandle {
  root.replaceChildren();
  const el = h('div', { class: 'ui-root', 'data-testid': 'ui-root' });
  root.appendChild(el);

  // Every dialog pauses the game while it is up (they also swallow Space), and closing the last one puts the
  // pause back as it was, unless the game was replaced meanwhile (load, import, new tower) or something else
  // (a ceremony finishing) already chose the pause state.
  let pauseMemo: { sim: unknown; was: boolean } | null = null;
  const modals = createModalManager({
    opened() {
      pauseMemo = null;
      if (app.view.screen !== 'game' || app.sim.state.gameOver) return;
      pauseMemo = { sim: app.sim, was: app.view.paused };
      if (!app.view.paused) app.setView({ paused: true });
    },
    emptied() {
      const m = pauseMemo;
      pauseMemo = null;
      if (m && app.sim === m.sim && app.view.screen === 'game' && app.view.paused && !m.was) app.setView({ paused: false });
    },
  });
  let sheetName: SheetName | null = null;
  let sheetOpener: HTMLElement | null = null;
  let sheetTimer = 0;
  let unread = 0;
  let ceremonyActive = false;
  type CeremonyItem = { kind: 'charter'; level: number; name: string } | { kind: 'lantern'; score: number; grade: 'none' | 'bronze' | 'silver' | 'gold' };
  const ceremonyQueue: CeremonyItem[] = [];
  /** the UI's own log entries (refits, upgrades, commissions): the sim raises events for these but no notification */
  const localNotes: Notification[] = [];
  let localId = -1;
  let pausedBeforeCeremony = false;
  let gameOverShownFor: unknown = null;
  let lastGoodToast = 0;

  // ── ctx ──
  const ctx: UICtx = {
    app, renderer, root: el,
    sim: () => app.sim,
    toast: (text, sev: ToastSeverity = 'info') => toasts.push(text, sev),
    openSheet, closeSheet, toggleSheet: (n) => (sheetName === n ? closeSheet() : openSheet(n)), currentSheet: () => sheetName,
    modal: (spec: ModalSpec): ModalHandle => modals.open(spec),
    closeAllModals: () => modals.closeAll(),
    confirm: (spec: ConfirmSpec) => modals.confirm(spec),
    select: (sel: Selection) => app.setView({ selection: sel }),
    jumpTo: (floor, x) => app.emit({ type: 'jumpTo', floor, x }),
    jumpToRoom(id, select = true) {
      const r = app.sim.query.room(id);
      if (!r) return;
      app.emit({ type: 'jumpTo', floor: r.floor, x: r.x + r.w / 2 });
      if (select) app.setView({ selection: { kind: 'room', id } });
    },
    jumpToShaft(id, select = true) {
      const s = app.sim.query.shaft(id);
      if (!s) return;
      app.emit({ type: 'jumpTo', floor: Math.round((s.bottom + s.top) / 2), x: s.x + s.w / 2 });
      if (select) app.setView({ selection: { kind: 'shaft', id } });
    },
    charterName: (level) => app.sim.query.charterProgress().all.find((c) => c.level === level)?.name ?? `Charter ${level}`,
    reduced: () => app.view.settings.reducedMotion,
    openSettings: () => openSettings(ctx),
    openSaves: (mode) => openSaves(ctx, mode),
    openMenu: () => { if (app.view.screen === 'game' && modals.depth() === 0) openMenu(ctx); },
    openHelp: () => { if (modals.depth() === 0 || !el.querySelector('.dialog.help')) openHelp(ctx); },
    openNewGame: () => openNewGame(ctx, tutorialDefault()),
    openAbout: () => openAbout(ctx),
    importFile: () => importFile(ctx),
    exportFile: () => exportFile(ctx),
  };

  function tutorialDefault(): boolean {
    try { return localStorage.getItem('stackwell.ui.tutorialSeen') !== '1'; } catch { return true; }
  }

  // ── panels ──
  const hud = createHud(ctx);
  const palette = createPalette(ctx);
  const status = createStatusBar(ctx);
  const inspector = createInspector(ctx);
  const minimap = createMinimap(ctx);
  const zoomCtl = createZoomControl(ctx);
  const toasts = createToasts(ctx);
  const banners = createBanners(ctx);
  const tutorial = createTutorial(ctx);
  const advisor = createAdvisor(ctx, () => tutorial.active());
  const lanternChip = createLanternChip(ctx);
  const title = createTitle(ctx);

  const sheets: Record<SheetName, SheetPanel> = {
    ledger: createLedgerSheet(ctx),
    charter: createCharterSheet(ctx),
    overview: createOverviewSheet(ctx),
    feed: createFeedSheet(ctx, () => { unread = 0; hud.setUnread(0); }, () => localNotes),
    improvements: createImprovementsSheet(ctx),
    lantern: createLanternSheet(ctx),
  };
  const SHEET_ICON = { ledger: 'ledger', charter: 'charter', overview: 'list', feed: 'bell', improvements: 'improve', lantern: 'lantern' } as const;
  const sheetTitle = h('h2', { class: 'sheet-title', id: 'sheet-title' });
  const sheetIcon = h('span', { class: 'sheet-icon' });
  const sheetClose = h('button', { class: 'btn icon-btn sm', type: 'button', 'aria-label': 'Close panel' }, icon('close'));
  sheetClose.addEventListener('click', closeSheet);
  const sheetBody = h('div', { class: 'sheet-scroll' });
  const sheetEl = h('section', { class: 'sheet panel', role: 'dialog', 'aria-labelledby': 'sheet-title', 'aria-modal': 'false', hidden: true, tabindex: -1 }, h('div', { class: 'panel-head' }, sheetIcon, sheetTitle, sheetClose), sheetBody);

  function openSheet(name: SheetName): void {
    if (app.view.screen !== 'game') return;
    if (sheetName === name) return;
    if (sheetName) sheets[sheetName].onClose?.();
    const opener = document.activeElement as HTMLElement | null;
    if (!sheetName) sheetOpener = opener && opener !== document.body ? opener : null;
    sheetName = name;
    const s = sheets[name];
    sheetBody.replaceChildren(s.el);
    setText(sheetTitle, s.title);
    sheetIcon.replaceChildren(icon(SHEET_ICON[name]));
    sheetEl.hidden = false;
    sheetEl.dataset['sheet'] = name;
    hideTip();
    s.onOpen();
    window.clearInterval(sheetTimer);
    if (s.refreshMs > 0) sheetTimer = window.setInterval(() => { if (sheetName === name && !document.hidden) s.refresh(); }, s.refreshMs);
    sheetEl.focus({ preventScroll: true });
  }
  function closeSheet(): void {
    if (!sheetName) return;
    sheets[sheetName].onClose?.();
    sheetName = null;
    window.clearInterval(sheetTimer);
    sheetEl.hidden = true;
    sheetBody.replaceChildren();
    if (sheetOpener && document.contains(sheetOpener)) sheetOpener.focus();
    sheetOpener = null;
  }

  // The right rail holds everything that is not the tower: notices on top (legend, festival chip, incident
  // stack, tutorial card, advisor), the inspector in the middle, toasts and the minimap at the bottom.
  // Nothing sits at top centre, so the top floors of the tower stay visible.
  const notices = h('div', { class: 'notices' }, hud.legend, lanternChip.el, banners.el, tutorial.el, advisor.el);
  const rail = h('div', { class: 'rail' }, notices, inspector.el, h('div', { class: 'rail-bottom' }, toasts.el, zoomCtl.el, minimap.el));
  el.append(palette.el, hud.el, rail, status.el, sheetEl, title.el, modals.el);
  mountTooltip(el);
  // After a mouse click, drop focus from the button so game shortcuts (Space, digits) keep working;
  // keyboard users keep their focus.
  el.addEventListener('click', (e) => {
    if (e.detail === 0) return;
    const b = (e.target as Element).closest('button');
    if (b && !b.closest('.dialog') && !b.closest('.sheet')) queueMicrotask(() => { if (document.activeElement === b) b.blur(); });
  });

  // ── theme ──
  function applyTheme(): void {
    const st = app.view.settings;
    const pal = st.colorBlindMood ? MOOD_COLORS.colorBlind : MOOD_COLORS.normal;
    const s = el.style;
    s.setProperty('--mood-calm', hex(pal.calm)); s.setProperty('--mood-uneasy', hex(pal.uneasy)); s.setProperty('--mood-fuming', hex(pal.fuming));
    // the overlay legend bar: the exact ramp the renderer colours rooms with
    s.setProperty('--heat-ramp', `linear-gradient(90deg, ${(st.colorBlindMood ? HEAT_RAMP.colorBlind : HEAT_RAMP.normal).map(hex).join(', ')})`);
    s.setProperty('--mood-calm-ink', inkFor(pal.calm)); s.setProperty('--mood-uneasy-ink', inkFor(pal.uneasy)); s.setProperty('--mood-fuming-ink', inkFor(pal.fuming));
    // responsive base: 1280x720 = 1x, larger screens scale up so 4K stays readable
    const auto = Math.max(1, Math.min(1.9, Math.min(window.innerWidth / 1280, window.innerHeight / 720) / 1.25));
    document.documentElement.style.fontSize = `${(16 * st.uiScale * auto).toFixed(2)}px`;
    document.documentElement.dataset['reducedMotion'] = String(st.reducedMotion);
    document.documentElement.dataset['colorBlind'] = String(st.colorBlindMood);
  }
  const onResize = (): void => applyTheme();
  window.addEventListener('resize', onResize);

  function syncScreen(): void {
    const title_ = app.view.screen === 'title';
    el.classList.toggle('is-title', title_);
    title.el.hidden = !title_;
    for (const p of [palette.el, hud.el, status.el, minimap.el, zoomCtl.el]) p.hidden = title_;
    if (title_) { closeSheet(); }
    if (title_) title.reset?.();
    // Leaving the title: a hidden title button must not keep focus, or the next Space/Enter
    // "clicks" it (re-opening the New tower dialog) instead of reaching the game.
    else {
      const a = document.activeElement as HTMLElement | null;
      if (a && a !== document.body && (title.el.contains(a) || !a.isConnected || a.offsetParent === null)) a.blur();
    }
  }

  // ── events ──
  const offs: (() => void)[] = [];
  offs.push(app.on('viewChanged', (e) => {
    if (e.keys.includes('settings')) applyTheme();
    if (e.keys.includes('screen')) syncScreen();
  }));
  offs.push(app.on('toast', (e) => toasts.push(e.text, e.severity)));
  offs.push(app.on('simReplaced', () => {
    closeSheet(); modals.closeAll();
    ceremonyQueue.length = 0; ceremonyActive = false; localNotes.length = 0;
    unread = 0; hud.setUnread(0);
    gameOverShownFor = null;
    for (const p of panels) p.reset?.();
    const s = app.sim.state;
    if (s.rooms.length) {
      let sx = 0, n = 0;
      for (const r of s.rooms) { sx += r.x + r.w / 2; n++; }
      renderer.centerOn(app.view.screen === 'title' ? 4 : Math.max(2, s.rooms.reduce((m, r) => Math.max(m, r.floor), 0) / 2), sx / n, { instant: true });
    } else renderer.centerOn(2, 60, { instant: true });
    if (s.gameOver && app.view.screen === 'game') { gameOverShownFor = s; showGameOver(ctx); }
  }));
  offs.push(app.on('simEvents', ({ events }) => {
    // a new incident already gets a clickable banner at the top: do not repeat it as a toast
    // the Lantern Night result gets its own ceremony; the sim's matching notification stays in the log but is not toasted twice
    const lanternEnded = events.some((e) => e.type === 'lantern' && e.phase === 'ended');
    const incidentFloors = new Set<number>();
    for (const ev of events) if (ev.type === 'incidentStart' && ev.kind !== 'inspector' && ev.kind !== 'lantern') incidentFloors.add(ev.floor);
    if (app.view.screen === 'game') lateGameEvents(events);
    for (const ev of events) {
      if (ev.type === 'notification') {
        const n = ev.note;
        const bannered = (n.floor !== null && incidentFloors.has(n.floor) && (n.severity === 'warn' || n.severity === 'bad')) || (lanternEnded && /^Lantern Night/.test(n.text));
        if (bannered) { if (sheetName !== 'feed') { unread++; hud.setUnread(unread); } continue; }
        // the Lantern Night start is announced once, by the sim's own note (the UI adds no second toast)
        const lanternStart = n.severity === 'good' && /^Lantern Night has begun/.test(n.text);
        if (n.severity === 'warn' || n.severity === 'bad' || lanternStart || (n.severity === 'good' && Date.now() - lastGoodToast > 6000)) {
          if (n.severity === 'good') lastGoodToast = Date.now();
          toasts.push(n.text, n.severity, n);
        }
        if (n.severity === 'warn' || n.severity === 'bad') { if (sheetName !== 'feed') { unread++; hud.setUnread(unread); } }
      } else if (ev.type === 'charter' && app.view.screen === 'game') {
        ceremonyQueue.push({ kind: 'charter', level: ev.level, name: ev.name });
        pumpCeremony();
      } else if (ev.type === 'lantern' && app.view.screen === 'game') {
        onLantern(ev);
      } else if (ev.type === 'gameOver' && app.view.screen === 'game' && gameOverShownFor !== app.sim.state) {
        gameOverShownFor = app.sim.state;
        showGameOver(ctx);
      }
    }
  }));

  function pumpCeremony(): void {
    if (ceremonyActive || !ceremonyQueue.length) return;
    const c = ceremonyQueue.shift()!;
    ceremonyActive = true;
    if (!ceremonyQueue.length) pausedBeforeCeremony = app.view.paused;
    app.setView({ paused: true });
    const done = (): void => {
      ceremonyActive = false;
      if (ceremonyQueue.length) pumpCeremony();
      else app.setView({ paused: pausedBeforeCeremony });
    };
    if (c.kind === 'charter') showCeremony(ctx, c.level, c.name, done);
    else showLanternResult(ctx, { score: c.score, grade: c.grade }, done);
  }

  /** Lantern Night events: booking and start are announced, the end opens the result ceremony. */
  function onLantern(ev: Extract<import('../sim').SimEvent, { type: 'lantern' }>): void {
    if (ev.phase === 'scheduled') {
      const r = app.sim.query.lantern();
      const when = r.startsAt !== null ? dateLabel(r.startsAt) : 'a Saturday';
      toasts.push(`Lantern Night is booked for ${when}. Press N to see your score and what to improve.`, 'info');
    } else if (ev.phase === 'ended') {
      ceremonyQueue.push({ kind: 'lantern', score: ev.score, grade: ev.grade });
      pumpCeremony();
    }
  }

  /** Refits, lift upgrades and commissions: one log entry and one toast per kind per batch (a bulk refit is one line, not fifty). */
  function lateGameEvents(events: readonly import('../sim').SimEvent[]): void {
    const refits = events.filter((e): e is Extract<typeof e, { type: 'roomRefitted' }> => e.type === 'roomRefitted');
    const note = (severity: Notification['severity'], text: string, target: Partial<Pick<Notification, 'floor' | 'x' | 'roomId' | 'shaftId'>> = {}): void => {
      localNotes.push({ id: localId--, tick: app.sim.state.tick, severity, text: tidyMoney(text), floor: null, x: null, roomId: -1, shaftId: -1, ...target });
      if (localNotes.length > 200) localNotes.shift();
      toasts.push(text, severity, localNotes[localNotes.length - 1]);
      if (sheetName === 'feed') sheets.feed.refresh();
    };
    if (refits.length === 1) {
      const e = refits[0]!;
      const r = app.sim.query.room(e.roomId);
      note('good', `${r ? (r.name || ROOM_DEFS[r.kind].name) : 'Room'} refitted to tier ${e.tier}.`, r ? { floor: r.floor, x: r.x + r.w / 2, roomId: r.id } : {});
    } else if (refits.length > 1) {
      note('good', `Refitted ${refits.length} rooms by one tier.`);
    }
    for (const e of events) {
      if (e.type === 'shaftUpgraded') {
        const sh = app.sim.query.shaft(e.shaftId);
        note('good', `${sh ? (sh.name || ROOM_DEFS[sh.kind].name) : 'Lift'}: ${e.part === 'drive' ? 'drive' : 'cabin'} modernised to level ${e.level}.`, sh ? { floor: Math.round((sh.bottom + sh.top) / 2), x: sh.x + sh.w / 2, shaftId: sh.id } : {});
      } else if (e.type === 'commissioned') {
        note('good', `${e.name} commissioned. The city will notice.`);
      }
    }
  }

  const panels: Panel[] = [hud, palette, status, inspector, minimap, zoomCtl, toasts, banners, tutorial, advisor, lanternChip, title, ...Object.values(sheets)];
  applyTheme();
  syncScreen();

  // hovered-tooltip safety: hide when the pointer leaves the window
  const onBlur = (): void => hideTip();
  window.addEventListener('blur', onBlur);

  const actions: UIActions = {
    escape() {
      hideTip();
      if (modals.escape()) return true;
      if (hud.closePopovers()) return true;
      if (sheetName) { closeSheet(); return true; }
      return false;
    },
    blocking: () => modals.depth() > 0 || app.view.screen === 'title',
    focusPalette: () => palette.focus(),
    selectCategory: (i) => palette.selectCategory(i),
    stepCategory: (d) => palette.stepCategory(d),
    toggleSheet: (n) => ctx.toggleSheet(n),
    openMenu: () => ctx.openMenu(),
    openHelp: () => ctx.openHelp(),
    openSaveDialog: () => { if (app.view.screen === 'game') ctx.openSaves('save'); },
    openSheet: () => sheetName,
  };

  return {
    el, actions,
    frame(dt) {
      if (app.view.screen === 'game') {
        hud.frame?.(dt); palette.frame?.(dt); inspector.frame?.(dt); minimap.frame?.(dt); zoomCtl.frame?.(dt); banners.frame?.(dt); tutorial.frame?.(dt); advisor.frame?.(dt); lanternChip.frame?.(dt);
      }
      toasts.frame?.(dt);
    },
    destroy() {
      for (const o of offs) o();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onBlur);
      window.clearInterval(sheetTimer);
      root.replaceChildren();
    },
  };
}

export { tutorialStatus };
