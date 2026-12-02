// Build palette: categories by room family, search, rich tooltips, and the tool row.
import type { Tool } from '../app/contract';
import type { BuildableId, BuildableInfo, Family, RentLevel } from '../sim';
import { ROOM_DEFS } from '../sim';
import { UNDO_WINDOW } from '../sim/constants';
import type { Panel, UICtx } from './ctx';
import { ticker } from './ctx';
import { h, setAttr, setText, tip, toggleClass } from './dom';
import { foldText, moneyK, money, num, RENT_LABEL, sizeText } from './format';
import { icon } from './icons';
import { roomThumb } from './thumbs';

export const CATEGORIES: { id: Family; label: string }[] = [
  { id: 'transit', label: 'Transit' }, { id: 'work', label: 'Work' }, { id: 'live', label: 'Live' }, { id: 'stay', label: 'Stay' },
  { id: 'eat', label: 'Eat' }, { id: 'shop', label: 'Shop' }, { id: 'leisure', label: 'Leisure' }, { id: 'service', label: 'Services' },
];


export interface PaletteApi extends Panel {
  focus(): void;
  selectCategory(i: number): void;
  stepCategory(d: number): void;
}

const fold = foldText;

export function createPalette(ctx: UICtx): PaletteApi {
  const { app } = ctx;
  let cat = 0;
  let query = '';
  let infos: BuildableInfo[] = [];
  const cards = new Map<BuildableId, HTMLButtonElement>();

  const collapseBtn = h('button', { class: 'btn icon-btn sm', type: 'button', 'aria-label': 'Collapse build palette', 'aria-expanded': 'true' }, icon('chevronL'));
  tip(collapseBtn, 'Collapse or expand the palette', true);
  const head = h('div', { class: 'panel-head' }, h('h2', { class: 'panel-title', text: 'Build' }), collapseBtn);

  const search = h('input', { class: 'input search', type: 'search', placeholder: 'Search rooms', 'aria-label': 'Search buildable rooms', autocomplete: 'off', spellcheck: 'false' });
  const searchWrap = h('label', { class: 'search-wrap' }, icon('search', 'icon sm'), search);

  const tabs = h('div', { class: 'tabs cat-tabs', role: 'tablist', 'aria-label': 'Room categories' });
  const tabBtns = CATEGORIES.map((c, i) => {
    const b = h('button', { class: 'tab', type: 'button', role: 'tab', 'aria-selected': 'false', 'data-cat': c.id, 'data-tut': `cat-${c.id}` }, h('span', { class: 'tab-dot', style: `background:var(--fam-${c.id})` }), c.label);
    b.addEventListener('click', () => setCat(i));
    tip(b, `${c.label} (Shift + ${i + 1})`, true);
    tabs.appendChild(b);
    return b;
  });

  const list = h('div', { class: 'build-list', role: 'listbox', 'aria-label': 'Buildable rooms', 'data-tut': 'palette-list' });
  const empty = h('p', { class: 'empty', text: 'Nothing matches that search.', hidden: true });

  // ── tools ──
  const toolDefs: { kind: Tool['kind']; label: string; ic: Parameters<typeof icon>[0]; tip: string; key: string }[] = [
    { kind: 'inspect', label: 'Inspect', ic: 'inspect', tip: 'Inspect: click rooms, lifts and people to learn about them', key: 'I' },
    { kind: 'demolish', label: 'Demolish', ic: 'demolish', tip: 'Demolish: remove rooms and lifts (refunds 40%; undo is allowed for a day). The floor stays to hold up what is above.', key: 'X' },
    { kind: 'rent', label: 'Rent', ic: 'rent', tip: 'Rent brush: paint the chosen rent level onto rooms', key: 'R' },
    { kind: 'eyedropper', label: 'Pick', ic: 'eyedropper', tip: 'Eyedropper: click a room to build more of the same', key: 'E' },
  ];
  const toolBtns = new Map<string, HTMLButtonElement>();
  const toolRow = h('div', { class: 'tool-row', role: 'group', 'aria-label': 'Tools', 'data-tut': 'tools' });
  for (const t of toolDefs) {
    const b = h('button', { class: 'btn tool-btn', type: 'button', 'aria-pressed': 'false', 'data-tool': t.kind }, icon(t.ic), h('span', { class: 'tool-label', text: t.label }));
    b.addEventListener('click', () => app.setView({ tool: view().tool.kind === t.kind && t.kind !== 'inspect' ? { kind: 'inspect' } : ({ kind: t.kind } as Tool), ghost: null }));
    tip(b, `${t.tip} (${t.key})`);
    toolBtns.set(t.kind, b);
    toolRow.appendChild(b);
  }
  const undoBtn = h('button', { class: 'btn tool-btn', type: 'button', 'aria-label': 'Undo' }, icon('undo'), h('span', { class: 'tool-label', text: 'Undo' }));
  const redoBtn = h('button', { class: 'btn tool-btn', type: 'button', 'aria-label': 'Redo' }, icon('redo'), h('span', { class: 'tool-label', text: 'Redo' }));
  undoBtn.addEventListener('click', () => app.undo());
  redoBtn.addEventListener('click', () => app.redo());
  tip(undoBtn, 'Undo the last build (Ctrl or Cmd + Z). Works for one game day.');
  tip(redoBtn, 'Redo (Ctrl or Cmd + Shift + Z)');
  const undoRow = h('div', { class: 'tool-row two', role: 'group', 'aria-label': 'History' }, undoBtn, redoBtn);

  const rentRow = h('div', { class: 'rent-row', role: 'radiogroup', 'aria-label': 'Rent brush level', hidden: true });
  const rentBtns = (['budget', 'fair', 'premium', 'luxe'] as RentLevel[]).map((lv) => {
    const b = h('button', { class: 'chip', type: 'button', role: 'radio', 'aria-checked': 'false', 'data-rent': lv, text: RENT_LABEL[lv] });
    b.addEventListener('click', () => app.setView({ rentBrush: lv, tool: { kind: 'rent' } }));
    rentRow.appendChild(b);
    return b;
  });
  tip(rentRow, 'Budget fills fast but earns less. Luxe earns the most but tenants are pickier and leave if they are not happy.');

  const toolLine = h('p', { class: 'tool-line' });
  const tools = h('div', { class: 'palette-tools' }, toolLine, toolRow, rentRow, undoRow);

  const el = h('aside', { class: 'palette panel', 'aria-label': 'Build palette' }, head, h('div', { class: 'palette-body' }, searchWrap, tabs, list, empty), tools);

  const view = (): typeof app.view => app.view;

  // ── locks ──
  /** Is this id locked right now? Asks the sim, never a cached card. */
  const isLocked = (id: BuildableId): boolean => app.sim.query.buildable().find((i) => i.id === id)?.locked ?? true;

  /** What unlocks a locked room, with what is still missing when that charter is the next one. */
  function lockText(info: BuildableInfo): string {
    const cp = app.sim.query.charterProgress();
    let need = '';
    if (cp.next && cp.next.level === info.charter) {
      const left = cp.next.requirements.filter((r) => !r.met);
      if (left.length) need = ` Still needed: ${left.map((r) => (r.target > 1 ? `${r.label.toLowerCase()} ${num(Math.min(r.current, r.target))} of ${num(r.target)}` : r.label.toLowerCase())).join(', ')}.`;
    } else if (cp.next) need = ` First earn charter ${cp.next.level}: ${cp.next.name}.`;
    return `${info.name} is locked until charter ${info.charter}: ${ctx.charterName(info.charter)}.${need}`;
  }

  /** Refuse a locked room: one short toast that says what unlocks it. */
  function refuse(info: BuildableInfo): void {
    ctx.toast(lockText(info), 'warn');
  }

  // ── cards ──
  function tooltipFor(info: BuildableInfo): HTMLElement {
    const def = ROOM_DEFS[info.id];
    const lines: (HTMLElement | string)[] = [
      h('strong', { class: 'tip-title', text: info.name }),
      h('div', { class: 'tip-meta', text: `${def.lift ? 'From ' : ''}${money(info.cost)} · ${sizeText(info.w, info.h)}${def.lift ? ' · ' + (def.lift.minCars === def.lift.maxCars ? '' : `${def.lift.minCars}–${def.lift.maxCars} cars`) : ''}` }),
      h('p', { text: info.description }),
    ];
    if (info.locked) lines.push(h('p', { class: 'tip-warn' }, icon('lock', 'icon xs'), ` ${lockText(info)}`));
    else if (!info.affordable) lines.push(h('p', { class: 'tip-warn', text: `You are ${money(info.cost - app.sim.state.cash)} short right now.` }));
    return h('div', { class: 'tip-rich' }, lines);
  }

  function buildCards(): void {
    list.replaceChildren();
    cards.clear();
    infos = app.sim.query.buildable();
    const sorted = [...infos].sort((a, b) => a.charter - b.charter || a.cost - b.cost);
    for (const info of sorted) {
      const thumb = roomThumb(info.id, 40);
      const name = h('span', { class: 'card-name', text: info.name });
      const sub = h('span', { class: 'card-sub' });
      const cost = h('span', { class: 'card-cost num' });
      const b = h('button', { class: 'card', type: 'button', role: 'option', 'aria-selected': 'false', 'data-build': info.id, 'data-family': info.family },
        thumb, h('span', { class: 'card-text' }, name, sub), cost);
      b.addEventListener('click', () => {
        // ask the sim at click time (the card's own state can be up to half a second old)
        if (isLocked(info.id)) { refuse(app.sim.query.buildable().find((i) => i.id === info.id) ?? info); return; }
        // a card always arms its room (clicking the armed card again keeps it: Esc, right-click or Inspect drop the tool)
        const t = view().tool;
        if (t.kind === 'build' && t.id === info.id) return;
        app.setView({ tool: { kind: 'build', id: info.id }, ghost: null });
      });
      tip(b, () => tooltipFor(cardInfo(info.id)));
      cards.set(info.id, b);
      list.appendChild(b);
    }
    updateCards(true);
    applyFilter();
  }

  const cardInfo = (id: BuildableId): BuildableInfo => infos.find((i) => i.id === id) ?? ({} as BuildableInfo);

  function updateCards(force = false): void {
    infos = app.sim.query.buildable();
    for (const info of infos) {
      const b = cards.get(info.id);
      if (!b) continue;
      const def = ROOM_DEFS[info.id];
      const sig = `${info.cost}|${info.locked}|${info.affordable}`;
      if (!force && b.dataset['sig'] === sig) continue;
      b.dataset['sig'] = sig;
      const sub = b.querySelector('.card-sub') as HTMLElement;
      const cost = b.querySelector('.card-cost') as HTMLElement;
      toggleClass(b, 'locked', info.locked);
      toggleClass(b, 'poor', !info.locked && !info.affordable);
      setAttr(b, 'aria-disabled', info.locked ? 'true' : null);
      setText(cost, `${def.lift ? 'from ' : ''}${moneyK(info.cost)}`);
      sub.replaceChildren();
      if (info.locked) sub.append(icon('lock', 'icon xs'), `Unlocks at charter ${info.charter}: ${ctx.charterName(info.charter)}`);
      else if (!info.affordable) sub.append(icon('warning', 'icon xs'), `Need ${moneyK(Math.max(0, info.cost - app.sim.state.cash))} more`);
      else sub.append(def.lift ? `${info.w} wide, ${def.lift.minCars}+ car` : sizeText(info.w, info.h));
      setAttr(b, 'aria-label', `${info.name}, ${money(info.cost)}${info.locked ? `, locked: unlocks at charter ${info.charter}, ${ctx.charterName(info.charter)}` : !info.affordable ? ', cannot afford yet' : ''}`);
      b.dataset['locked'] = info.locked ? 'true' : 'false';
    }
  }

  function visibleCards(): HTMLButtonElement[] {
    return [...list.querySelectorAll<HTMLButtonElement>('.card:not([hidden])')];
  }

  function applyFilter(): void {
    const q = fold(query.trim());
    const fam = CATEGORIES[cat]!.id;
    let n = 0;
    for (const [id, b] of cards) {
      const def = ROOM_DEFS[id];
      const show = q ? fold(def.name).includes(q) || fold(def.description).includes(q) : def.family === fam;
      b.hidden = !show;
      if (show) n++;
    }
    empty.hidden = n > 0;
    tabBtns.forEach((t, i) => { const on = !q && i === cat; setAttr(t, 'aria-selected', String(on)); toggleClass(t, 'on', on); t.tabIndex = on || (q && i === cat) ? 0 : -1; });
  }

  function setCat(i: number): void {
    cat = ((i % CATEGORIES.length) + CATEGORIES.length) % CATEGORIES.length;
    query = '';
    search.value = '';
    applyFilter();
  }

  search.addEventListener('input', () => { query = search.value; applyFilter(); });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); visibleCards()[0]?.focus(); }
    else if (e.key === 'Escape') { e.stopPropagation(); if (search.value) { search.value = ''; query = ''; applyFilter(); } else search.blur(); }
  });
  tabs.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); setCat(cat + 1); tabBtns[cat]?.focus(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); setCat(cat - 1); tabBtns[cat]?.focus(); }
  });
  list.addEventListener('keydown', (e) => {
    const vis = visibleCards();
    const i = vis.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); vis[Math.min(vis.length - 1, i + 1)]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (i <= 0) search.focus(); else vis[i - 1]?.focus(); }
    else if (/^[1-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      const target = vis[Number(e.key) - 1];
      if (target) { e.preventDefault(); e.stopPropagation(); target.focus(); target.click(); }
    }
  });

  collapseBtn.addEventListener('click', () => {
    const c = !el.classList.contains('collapsed');
    el.classList.toggle('collapsed', c);
    setAttr(collapseBtn, 'aria-expanded', String(!c));
    collapseBtn.replaceChildren(icon(c ? 'chevronR' : 'chevronL'));
    try { localStorage.setItem('stackwell.ui.paletteCollapsed', c ? '1' : '0'); } catch { /* optional */ }
  });
  try { if (localStorage.getItem('stackwell.ui.paletteCollapsed') === '1') collapseBtn.click(); } catch { /* optional */ }

  /** `quiet`: a new tower replaced the old one (the app drops the tool anyway): no toast. */
  function syncTool(quiet = false): void {
    let t = app.view.tool;
    // whatever put it in hand (eyedropper, tutorial outline, a stale card, a script), a locked room is never a tool
    if (t.kind === 'build' && (!ROOM_DEFS[t.id] || isLocked(t.id))) {
      const held = t.id;
      const info = app.sim.query.buildable().find((i) => i.id === held);
      app.setView({ tool: { kind: 'inspect' }, ghost: null });
      if (info && !quiet) refuse(info);
      t = app.view.tool;
      if (t.kind === 'build') return; // a listener put another tool in hand; its own viewChanged syncs it
    }
    for (const [k, b] of toolBtns) { const on = k === t.kind; setAttr(b, 'aria-pressed', String(on)); toggleClass(b, 'on', on); }
    for (const [id, b] of cards) { const on = t.kind === 'build' && t.id === id; setAttr(b, 'aria-selected', String(on)); toggleClass(b, 'on', on); }
    rentRow.hidden = t.kind !== 'rent';
    for (const b of rentBtns) { const on = b.dataset['rent'] === app.view.rentBrush; setAttr(b, 'aria-checked', String(on)); toggleClass(b, 'on', on); }
    let line = 'Tool: Inspect. Click anything in the tower.';
    if (t.kind === 'build') line = `Building: ${ROOM_DEFS[t.id].name}. Click to place, drag for a run. Esc or right-click to stop.`;
    else if (t.kind === 'demolish') line = 'Tool: Demolish. Click a room or lift (or drag across several) to remove it. The floor stays to hold up what is above.';
    else if (t.kind === 'rent') line = `Tool: Rent brush (${RENT_LABEL[app.view.rentBrush]}). Click rooms to set their rent.`;
    else if (t.kind === 'eyedropper') line = 'Tool: Eyedropper. Click a room to build more of it.';
    setText(toolLine, line);
    // keep the visible category in step with the chosen tool
    if (t.kind === 'build' && !query) {
      const fam = ROOM_DEFS[t.id].family;
      const i = CATEGORIES.findIndex((c) => c.id === fam);
      if (i >= 0 && i !== cat) { cat = i; applyFilter(); }
    }
  }

  function syncUndo(): void {
    const s = app.sim.state;
    // undo only reaches entries inside the one-day window (the newest entry is the last to expire)
    const last = s.undo[s.undo.length - 1];
    const canUndo = !s.gameOver && !!last && s.tick - last.tick <= UNDO_WINDOW;
    undoBtn.disabled = !canUndo;
    redoBtn.disabled = !!s.gameOver || s.redo.length === 0;
  }

  app.on('viewChanged', (e) => { if (e.keys.some((k) => k === 'tool' || k === 'rentBrush')) syncTool(); });
  app.on('command', () => { updateCards(); syncUndo(); });

  const slow = ticker(500);
  buildCards();
  syncTool();
  syncUndo();
  applyFilter();

  return {
    el,
    frame(dt) { if (slow(dt)) { updateCards(); syncUndo(); } },
    reset() { buildCards(); syncTool(true); syncUndo(); },
    focus() {
      if (el.classList.contains('collapsed')) collapseBtn.click();
      const t = app.view.tool;
      const active = t.kind === 'build' ? cards.get(t.id) : undefined;
      (active && !active.hidden ? active : visibleCards()[0] ?? search).focus();
    },
    selectCategory(i) { if (i >= 0 && i < CATEGORIES.length) { if (el.classList.contains('collapsed')) collapseBtn.click(); setCat(i); tabBtns[cat]?.focus(); } },
    stepCategory(d) { setCat(cat + d); tabBtns[cat]?.focus(); },
  };
}
