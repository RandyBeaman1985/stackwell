// Top HUD: tower name, cash, population, mood, charter ring, clock, speed, overlay picker, panel buttons.
import type { OverlayKind } from '../sim';
import { moodBand } from '../sim';
import type { Panel, UICtx } from './ctx';
import { ticker } from './ctx';
import { h, hideTip, setAttr, setText, tip, toggleClass } from './dom';
import { compact, money, num, PERIOD_LABEL, signedMoney } from './format';
import { icon, moodFace } from './icons';

export const OVERLAYS: { id: OverlayKind | null; label: string; desc: string; good: string; bad: string }[] = [
  { id: null, label: 'Off', desc: 'Show the tower as it is.', good: '', bad: '' },
  { id: 'mood', label: 'Mood', desc: 'How the people in each room feel right now.', good: 'Calm', bad: 'Fuming' },
  { id: 'wait', label: 'Lift waits', desc: 'How long the people of each room wait for lifts.', good: 'Short', bad: 'Long' },
  { id: 'satisfaction', label: 'Satisfaction', desc: 'How happy each tenant is with their room. Unhappy tenants give notice.', good: 'Happy', bad: 'Leaving' },
  { id: 'noise', label: 'Noise', desc: 'How much noise reaches each room from its neighbours.', good: 'Quiet', bad: 'Loud' },
  { id: 'reachability', label: 'Reachability', desc: 'Whether a route from the street reaches each room. Unreachable rooms get no tenants.', good: 'Reachable', bad: 'Cut off' },
  { id: 'income', label: 'Income', desc: 'Which rooms earn the most money.', good: 'Earning', bad: 'Not earning' },
];

const PERIOD_ICON = { night: 'moon', morning: 'sunrise', midday: 'sun', afternoon: 'sun', evening: 'sunset' } as const;

export function createHud(ctx: UICtx): Panel & { setUnread(n: number): void; closePopovers(): boolean; legend: HTMLElement } {
  const { app } = ctx;
  // ── tower name ──
  const nameBtn = h('button', { class: 'hud-name', type: 'button', 'aria-label': 'Tower name. Click to rename.' });
  const nameText = h('span', { class: 'hud-name-text' });
  nameBtn.append(icon('tower'), nameText);
  tip(nameBtn, 'Rename your tower');
  const nameBox = h('div', { class: 'hud-namebox' }, nameBtn);
  let editing = false;
  /** set when the HUD may no longer fit its row (resize, interface size, rename): refit on the next frame */
  let needFit = true;
  nameBtn.addEventListener('click', () => {
    if (editing) return;
    editing = true;
    const input = h('input', { class: 'hud-name-input', type: 'text', maxlength: 40, value: app.sim.state.name, 'aria-label': 'Tower name' });
    const done = (commit: boolean): void => {
      if (!editing) return;
      editing = false;
      const v = input.value.trim();
      if (commit && v && v !== app.sim.state.name) app.run({ type: 'rename', target: 'tower', id: 0, name: v }, 'ui');
      input.replaceWith(nameBtn);
      setText(nameText, app.sim.state.name);
      nameBtn.focus({ preventScroll: true });
      hideTip();
      fitSoon();
    };
    // preventDefault: the Enter that commits must not go on to "click" the name button it hands focus back to
    // (that reopened the editor and every later shortcut was typed into it)
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); done(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
    });
    input.addEventListener('blur', () => done(true));
    nameBtn.replaceWith(input);
    input.focus();
    input.select();
  });

  // ── charter badge ──
  const R = 15;
  const C = 2 * Math.PI * R;
  const charterBtn = h('button', { class: 'hud-charter', type: 'button', 'data-tut': 'charter' });
  const ringSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  ringSvg.setAttribute('viewBox', '0 0 36 36');
  ringSvg.setAttribute('class', 'ring');
  ringSvg.setAttribute('aria-hidden', 'true');
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  bg.setAttribute('cx', '18'); bg.setAttribute('cy', '18'); bg.setAttribute('r', String(R)); bg.setAttribute('class', 'ring-bg');
  const fg = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  fg.setAttribute('cx', '18'); fg.setAttribute('cy', '18'); fg.setAttribute('r', String(R)); fg.setAttribute('class', 'ring-fg');
  fg.setAttribute('stroke-dasharray', String(C));
  fg.setAttribute('transform', 'rotate(-90 18 18)');
  ringSvg.append(bg, fg);
  const charterNum = h('span', { class: 'charter-num' });
  const charterLabel = h('span', { class: 'charter-label' });
  charterBtn.append(h('span', { class: 'ring-wrap' }, ringSvg, charterNum), charterLabel);
  charterBtn.addEventListener('click', () => ctx.toggleSheet('charter'));
  let charterTip = '';
  tip(charterBtn, () => charterTip);

  // ── stats ──
  const cashVal = h('span', { class: 'stat-val num' });
  const cashDelta = h('span', { class: 'cash-delta', 'aria-hidden': 'true' });
  const cashStat = h('div', { class: 'stat stat-cash', tabindex: 0, role: 'group' }, h('span', { class: 'stat-label', text: 'Cash' }), cashVal, cashDelta);
  tip(cashStat, () => `${money(app.sim.state.cash)} in the bank.${app.sim.state.cash < 0 ? ' You are in the red: nothing new can be built until cash recovers.' : ''}`);
  const popVal = h('span', { class: 'stat-val num' });
  // the short label shows when the HUD is squeezed (narrow window or a large interface size)
  const popLabel = h('span', { class: 'stat-label' }, h('span', { class: 'sl-full', text: 'Population' }), h('span', { class: 'sl-short', text: 'Pop.', 'aria-hidden': 'true' }));
  const popStat = h('div', { class: 'stat stat-pop', tabindex: 0, role: 'group' }, popLabel, popVal);
  tip(popStat, () => {
    const st = app.sim.state.stats;
    return `${num(st.population)} people count toward charters: ${num(st.workers)} workers, ${num(st.residents)} residents, ${num(st.guests)} guests and about ${num(st.avgVisitors)} visitors a day.`;
  });
  const moodFaceWrap = h('span', { class: 'mood-face' });
  const moodVal = h('span', { class: 'stat-val num' });
  const moodStat = h('div', { class: 'stat stat-mood', tabindex: 0, role: 'group' }, h('span', { class: 'stat-label', text: 'Mood' }), h('span', { class: 'stat-row' }, moodFaceWrap, moodVal));
  tip(moodStat, () => {
    const m = app.sim.state.stats.avgMood;
    const band = moodBand(m);
    return `Average mood ${Math.round(m)} of 100: ${band}. Mood falls with long lift waits, crowding, noise and dirt. Click a person to see why they feel the way they do.`;
  });

  // ── clock ──
  const clockIcon = h('span', { class: 'clock-icon' });
  const clockText = h('span', { class: 'clock-text num' });
  const clockSub = h('span', { class: 'clock-sub' });
  const pausedTag = h('span', { class: 'paused-tag', text: 'Paused', hidden: true });
  const clockEl = h('div', { class: 'stat stat-clock', tabindex: 0, role: 'group' }, clockIcon, h('span', { class: 'clock-col' }, clockText, clockSub), pausedTag);
  tip(clockEl, () => `${app.sim.query.summary().clock.label}. ${app.sim.state.gameOver ? 'The game is over: time has stopped.' : 'One game day lasts about three real minutes at normal speed. Rent is collected on Monday at 06:00.'}`);
  let shortClock = false;

  // ── speed ──
  const speedBtns: Record<string, HTMLButtonElement> = {};
  const mk = (key: string, label: string, ic: Parameters<typeof icon>[0], tipText: string, on: () => void): HTMLButtonElement => {
    const b = h('button', { class: 'btn icon-btn speed-btn', type: 'button', 'aria-label': label, 'aria-pressed': 'false', 'data-speed': key }, icon(ic));
    b.addEventListener('click', on);
    tip(b, tipText, true);
    speedBtns[key] = b;
    return b;
  };
  const speedGroup = h('div', { class: 'btn-group', role: 'group', 'aria-label': 'Game speed', 'data-tut': 'speed' },
    mk('pause', 'Pause', 'pause', 'Pause (Space)', () => app.setView({ paused: !app.view.paused })),
    mk('1', 'Normal speed', 'play', 'Normal speed (1)', () => app.setView({ speed: 1, paused: false })),
    mk('2', 'Double speed', 'fast', 'Double speed (2)', () => app.setView({ speed: 2, paused: false })),
    mk('4', 'Quadruple speed', 'faster', 'Quadruple speed (3)', () => app.setView({ speed: 4, paused: false })),
  );

  // ── overlay picker ──
  const ovLabel = h('span', { class: 'ov-label' });
  const ovBtn = h('button', { class: 'btn ov-btn', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-tut': 'overlay' }, icon('layers'), ovLabel, icon('chevronD', 'icon sm'));
  tip(ovBtn, 'Colour the tower by what matters (O cycles)', true);
  const ovMenu = h('div', { class: 'popover ov-menu', role: 'menu', hidden: true });
  for (const o of OVERLAYS) {
    const b = h('button', { class: 'menu-item', type: 'button', role: 'menuitemradio', 'aria-checked': 'false', 'data-ov': o.id ?? 'off' },
      h('span', { class: 'mi-title', text: o.label }), h('span', { class: 'mi-desc', text: o.desc }));
    b.addEventListener('click', (e) => {
      app.setView({ overlay: o.id });
      closeOv();
      // keyboard users get their focus back on the picker; a mouse user does not, so its tooltip
      // (shown on focus) cannot linger over the speed buttons
      if (e.detail === 0) ovBtn.focus({ preventScroll: true });
      hideTip();
    });
    ovMenu.appendChild(b);
  }
  const closeOv = (): void => { ovMenu.hidden = true; setAttr(ovBtn, 'aria-expanded', 'false'); };
  ovBtn.addEventListener('click', () => {
    const open = ovMenu.hidden;
    if (open) closeMore();
    ovMenu.hidden = !open;
    setAttr(ovBtn, 'aria-expanded', String(open));
    if (open) (ovMenu.querySelector('[aria-checked="true"]') as HTMLElement | null)?.focus();
  });
  ovMenu.addEventListener('keydown', (e) => {
    const items = [...ovMenu.querySelectorAll<HTMLElement>('.menu-item')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  });
  document.addEventListener('pointerdown', (e) => { if (!ovMenu.hidden && !ovMenu.contains(e.target as Node) && !ovBtn.contains(e.target as Node)) closeOv(); });
  const ovWrap = h('div', { class: 'ov-wrap' }, ovBtn, ovMenu);

  // legend
  const legend = h('div', { class: 'ov-legend', hidden: true, role: 'img' });
  const legendTitle = h('span', { class: 'lg-title' });
  const legendGood = h('span', { class: 'lg-end' });
  const legendBad = h('span', { class: 'lg-end' });
  legend.append(legendTitle, legendGood, h('span', { class: 'lg-bar' }), legendBad);

  // ── panel buttons ──
  const panelBtn = (label: string, ic: Parameters<typeof icon>[0], tipText: string, on: () => void, extra = ''): HTMLButtonElement => {
    const b = h('button', { class: `btn icon-btn ${extra}`.trim(), type: 'button', 'aria-label': label }, icon(ic));
    b.addEventListener('click', on);
    tip(b, tipText, true);
    return b;
  };
  const ledgerBtn = panelBtn('Ledger', 'ledger', 'Ledger: income, costs and charts (F)', () => ctx.toggleSheet('ledger'));
  ledgerBtn.dataset['tut'] = 'ledger';
  const overviewBtn = panelBtn('Tower overview', 'list', 'Tower overview: every room and lift, bulk rent, policies (T)', () => ctx.toggleSheet('overview'));
  const improveBtn = panelBtn('Improvements', 'improve', 'Improvements: room refits, lift upgrades and civic projects (P)', () => ctx.toggleSheet('improvements'));
  improveBtn.dataset['tut'] = 'improvements';
  const feedBtn = panelBtn('Notification log', 'bell', 'Notification log (L)', () => ctx.toggleSheet('feed'), 'has-badge');
  const badge = h('span', { class: 'badge', hidden: true, 'aria-hidden': 'true' });
  feedBtn.appendChild(badge);
  const saveBtn = panelBtn('Save game', 'save', 'Save to a slot (Ctrl or Cmd + S)', () => ctx.openSaves('save'));
  const menuBtn = panelBtn('Menu', 'menu', 'Menu (Esc)', () => ctx.openMenu());

  // ── More: when the window is narrow or the interface large, the less used panel buttons fold into this menu ──
  // tier 1 folds first, tier 2 next; Menu and the speed buttons never fold
  const FOLD: { btn: HTMLButtonElement; tier: 1 | 2; label: string; key: string; run: () => void }[] = [
    { btn: ledgerBtn, tier: 2, label: 'Ledger', key: 'F', run: () => ctx.toggleSheet('ledger') },
    { btn: overviewBtn, tier: 2, label: 'Tower overview', key: 'T', run: () => ctx.toggleSheet('overview') },
    { btn: improveBtn, tier: 1, label: 'Improvements', key: 'P', run: () => ctx.toggleSheet('improvements') },
    { btn: feedBtn, tier: 1, label: 'Notification log', key: 'L', run: () => ctx.toggleSheet('feed') },
    { btn: saveBtn, tier: 1, label: 'Save game', key: 'Ctrl+S', run: () => ctx.openSaves('save') },
  ];
  const moreBtn = h('button', { class: 'btn icon-btn has-badge hud-more-btn', type: 'button', 'aria-label': 'More', 'aria-haspopup': 'menu', 'aria-expanded': 'false', hidden: true }, icon('more'));
  tip(moreBtn, 'More: the panels that do not fit on this bar', true);
  const moreBadge = h('span', { class: 'badge', hidden: true, 'aria-hidden': 'true' });
  moreBtn.appendChild(moreBadge);
  const moreMenu = h('div', { class: 'popover hud-more-menu', role: 'menu', 'aria-label': 'More panels', hidden: true });
  const moreItems = FOLD.map((f) => {
    f.btn.dataset['fold'] = String(f.tier);
    const text = h('span', { class: 'mi-title', text: f.label });
    const item = h('button', { class: 'menu-item mi-row', type: 'button', role: 'menuitem', hidden: true }, icon(f.btn === ledgerBtn ? 'ledger' : f.btn === overviewBtn ? 'list' : f.btn === improveBtn ? 'improve' : f.btn === feedBtn ? 'bell' : 'save'), text, h('kbd', { text: f.key }));
    // the tutorial points at this entry (and at More) while the bar button it stands for is folded away
    if (f.btn.dataset['tut']) item.dataset['tutFor'] = f.btn.dataset['tut'];
    item.addEventListener('click', (e) => {
      closeMore();
      // focus goes back to More first, so a panel or dialog opened from here returns focus to it when closed
      if (e.detail === 0) moreBtn.focus({ preventScroll: true });
      hideTip();
      f.run();
    });
    moreMenu.appendChild(item);
    return { ...f, item, text };
  });
  const closeMore = (): void => { moreMenu.hidden = true; setAttr(moreBtn, 'aria-expanded', 'false'); };
  moreBtn.addEventListener('click', () => {
    const open = moreMenu.hidden;
    if (open) closeOv();
    moreMenu.hidden = !open;
    setAttr(moreBtn, 'aria-expanded', String(open));
    if (open) moreMenu.querySelector<HTMLElement>('.menu-item:not([hidden])')?.focus();
  });
  moreMenu.addEventListener('keydown', (e) => {
    const items = [...moreMenu.querySelectorAll<HTMLElement>('.menu-item:not([hidden])')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    else if (e.key === 'Tab') closeMore();
  });
  document.addEventListener('pointerdown', (e) => { if (!moreMenu.hidden && !moreMenu.contains(e.target as Node) && !moreBtn.contains(e.target as Node)) closeMore(); });
  const moreWrap = h('div', { class: 'ov-wrap more-wrap' }, moreBtn, moreMenu);

  const hudLeft = h('div', { class: 'hud-left' }, nameBox, charterBtn);
  const hudStats = h('div', { class: 'hud-stats' }, cashStat, popStat, moodStat, clockEl);
  const hudRight = h('div', { class: 'hud-right' }, speedGroup, ovWrap, h('div', { class: 'btn-group hud-panels' }, ledgerBtn, overviewBtn, improveBtn, feedBtn), h('div', { class: 'btn-group' }, saveBtn, moreWrap, menuBtn));
  const bar = h('header', { class: 'hud', role: 'banner' }, hudLeft, hudStats, hudRight);
  const wrap = h('div', { class: 'hud-wrap' }, bar);

  // ── fitting the bar to the window ──
  // Ordered from roomiest to most compact; the first layout whose row(s) fit the window wins. Squeeze text
  // first (charter name, overlay name, labels, clock), then fold panel buttons into More, then use two rows.
  const SQUEEZE = ['nolabel', 'tight', 'ovicon', 'nosub', 'shortclock'];
  const LAYOUTS: string[][] = [
    [],
    ['nolabel'],
    ['nolabel', 'tight'],
    ['nolabel', 'tight', 'ovicon'],
    ['nolabel', 'tight', 'ovicon', 'nosub'],
    SQUEEZE,
    [...SQUEEZE, 'fold1'],
    [...SQUEEZE, 'fold1', 'fold2'],
    [...SQUEEZE, 'fold1', 'fold2', 'noname'],
    ['nolabel', 'tight', 'wrap'],
    ['nolabel', 'tight', 'ovicon', 'nosub', 'wrap'],
    [...SQUEEZE, 'fold1', 'wrap'],
    [...SQUEEZE, 'fold1', 'fold2', 'wrap'],
    [...SQUEEZE, 'fold1', 'fold2', 'noname', 'wrap'],
  ];
  const ALL_FLAGS = [...new Set(LAYOUTS.flat())];
  let layout: string[] = [];
  let fitKey = '';
  function applyLayout(flags: string[]): void {
    layout = flags;
    for (const f of ALL_FLAGS) toggleClass(bar, `fit-${f}`, flags.includes(f));
    shortClock = flags.includes('shortclock');
    setText(clockText, clockLabel());
    let folded = 0;
    for (const m of moreItems) {
      const gone = flags.includes(`fold${m.tier}`);
      m.item.hidden = !gone;
      if (gone) folded++;
    }
    moreBtn.hidden = folded === 0;
    if (!folded) closeMore();
    syncBadge();
  }
  const rowsOk = (): boolean => {
    if (bar.scrollWidth > bar.clientWidth + 1) return false;
    // two-row layout: name and controls share the first row, the stats take the second
    if (layout.includes('wrap')) return Math.abs(hudRight.offsetTop - hudLeft.offsetTop) < 4 && hudStats.offsetTop > hudLeft.offsetTop;
    return true;
  };
  function fit(): void {
    if (!bar.isConnected || bar.offsetParent === null) return;
    ctx.root.style.removeProperty('--hud-h');
    for (const l of LAYOUTS) {
      applyLayout(l);
      if (rowsOk()) break;
    }
    // palette, rail and sheets sit under the HUD: tell them how tall it is when it takes two rows
    if (layout.includes('wrap')) ctx.root.style.setProperty('--hud-h', `${bar.offsetHeight}px`);
    else ctx.root.style.removeProperty('--hud-h');
    fitKey = `${window.innerWidth}x${window.innerHeight}@${document.documentElement.style.fontSize}`;
  }
  /** Refit once the current event is done (the UI applies the new Interface size and shows the HUD in its own
   *  listener, after this one), so the bar never paints a frame overflowing the window. */
  const fitSoon = (): void => {
    needFit = true;
    queueMicrotask(() => { if (needFit) { needFit = false; fit(); } });
  };
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => fitSoon()).observe(wrap);
  window.addEventListener('resize', fitSoon);
  app.on('viewChanged', (e) => { if (e.keys.includes('settings') || e.keys.includes('screen')) fitSoon(); });

  let unreadCount = 0;
  function syncBadge(): void {
    const feedFolded = layout.includes('fold1');
    const show = feedFolded && unreadCount > 0;
    moreBadge.hidden = !show;
    setText(moreBadge, unreadCount > 9 ? '9+' : String(unreadCount));
    const feedItem = moreItems.find((m) => m.btn === feedBtn)!;
    setText(feedItem.text, unreadCount > 0 ? `Notification log (${unreadCount} new)` : 'Notification log');
    setAttr(moreBtn, 'aria-label', show ? `More, ${unreadCount} new notifications` : 'More');
  }

  // ── state ──
  let shownCash = NaN;
  let targetCash = 0;
  let deltaSum = 0;
  let deltaTimer = 0;
  let lastCash = NaN;
  let lastCashText = '';
  const slow = ticker(250);
  const charterTick = ticker(1000);

  function refreshSlow(): void {
    const sum = app.sim.query.summary();
    setText(nameText, sum.name);
    setText(popVal, num(sum.population));
    const band = moodBand(sum.avgMood);
    setText(moodVal, String(Math.round(sum.avgMood)));
    if (moodFaceWrap.dataset['band'] !== band) {
      moodFaceWrap.dataset['band'] = band;
      moodFaceWrap.replaceChildren(moodFace(band));
      moodFaceWrap.style.setProperty('color', `var(--mood-${band})`);
      moodStat.dataset['band'] = band;
    }
    setAttr(moodStat, 'aria-label', `Average mood ${Math.round(sum.avgMood)}, ${band}`);
    setAttr(popStat, 'aria-label', `Population ${num(sum.population)}`);
    const c = sum.clock;
    setText(clockText, clockLabel());
    setText(clockSub, PERIOD_LABEL[c.period] ?? '');
    if (clockIcon.dataset['p'] !== c.period) {
      clockIcon.dataset['p'] = c.period;
      clockIcon.replaceChildren(icon(PERIOD_ICON[c.period]));
    }
    // speed (after game over time has stopped for good: say so, and the speed buttons do nothing)
    const view = app.view;
    const over = !!app.sim.state.gameOver;
    const paused = view.paused;
    pausedTag.hidden = !paused && !over;
    setText(pausedTag, over ? 'Game over' : 'Paused');
    toggleClass(pausedTag, 'over', over);
    toggleClass(clockEl, 'stopped', over);
    for (const [k, b] of Object.entries(speedBtns)) {
      const on = !over && (k === 'pause' ? paused : !paused && String(view.speed) === k);
      setAttr(b, 'aria-pressed', String(on));
      toggleClass(b, 'on', on);
      b.disabled = over;
    }
    // a wider value (cash passing $1M, a longer clock) can push the bar past the window
    if (rowsOk() === false || fitKey !== `${window.innerWidth}x${window.innerHeight}@${document.documentElement.style.fontSize}`) needFit = true;
    // overlay
    const ov = OVERLAYS.find((o) => o.id === view.overlay) ?? OVERLAYS[0]!;
    setText(ovLabel, ov.id ? ov.label : 'Overlay');
    toggleClass(ovBtn, 'on', ov.id !== null);
    for (const item of ovMenu.querySelectorAll<HTMLElement>('.menu-item')) setAttr(item, 'aria-checked', String(item.dataset['ov'] === (ov.id ?? 'off')));
    legend.hidden = ov.id === null;
    if (ov.id) {
      setText(legendTitle, `${ov.label}:`);
      setText(legendGood, ov.good);
      setText(legendBad, ov.bad);
      setAttr(legend, 'aria-label', `${ov.label} overlay: ${ov.good} to ${ov.bad}. ${ov.desc}`);
    }
  }

  function refreshCharter(): void {
    const cp = app.sim.query.charterProgress();
    let frac = 1;
    let next = 'You hold the highest charter.';
    if (cp.next) {
      const reqs = cp.next.requirements;
      frac = reqs.length ? reqs.reduce((a, r) => a + Math.min(1, r.target > 0 ? r.current / r.target : 1), 0) / reqs.length : 1;
      const unmet = reqs.filter((r) => !r.met).map((r) => r.label);
      next = `${Math.round(frac * 100)}% of the way to charter ${cp.next.level}: ${cp.next.name}.${unmet.length ? ` Still needed: ${unmet.join(', ')}.` : ' Everything is met; the city will grant it within the hour.'}`;
    }
    setText(charterNum, String(cp.level));
    setText(charterLabel, cp.name);
    fg.setAttribute('stroke-dashoffset', String(C * (1 - frac)));
    charterTip = `Charter ${cp.level}: ${cp.name}. ${next} Click for details.`;
    setAttr(charterBtn, 'aria-label', `Charter ${cp.level}, ${cp.name}. ${Math.round(frac * 100)} percent to the next. Open charter panel.`);
  }

  function refreshCash(dt: number): void {
    const cash = app.sim.state.cash;
    if (Number.isNaN(lastCash)) lastCash = cash;
    if (cash !== lastCash) {
      const d = cash - lastCash;
      lastCash = cash;
      deltaSum += d;
      deltaTimer = 2200;
      setText(cashDelta, signedMoney(deltaSum));
      cashDelta.dataset['dir'] = deltaSum >= 0 ? 'up' : 'down';
      cashDelta.classList.add('show');
    }
    if (deltaTimer > 0) {
      deltaTimer -= dt;
      if (deltaTimer <= 0) { deltaSum = 0; cashDelta.classList.remove('show'); }
    }
    targetCash = cash;
    if (Number.isNaN(shownCash) || ctx.reduced()) shownCash = targetCash;
    else {
      const diff = targetCash - shownCash;
      shownCash = Math.abs(diff) < 1 ? targetCash : shownCash + diff * Math.min(1, dt / 220);
    }
    const text = (shownCash < 0 ? '-$' : '$') + compact(Math.abs(Math.round(shownCash)));
    if (text !== lastCashText) {
      lastCashText = text;
      setText(cashVal, text);
      setAttr(cashStat, 'aria-label', `Cash ${money(Math.round(targetCash))}`);
    }
    toggleClass(cashStat, 'neg', targetCash < 0);
  }

  function clockLabel(): string {
    const label = app.sim.query.summary().clock.label;
    // squeezed: "Mon 06:00" (the week is in the tooltip)
    return shortClock ? label.replace(/^Week \d+ · /, '') : label;
  }

  refreshSlow();
  refreshCharter();

  return {
    el: wrap, legend,
    frame(dt) {
      refreshCash(dt);
      if (slow(dt)) refreshSlow();
      if (charterTick(dt)) refreshCharter();
      if (needFit) { needFit = false; fit(); }
    },
    reset() {
      shownCash = NaN; lastCash = NaN; deltaSum = 0; deltaTimer = 0; lastCashText = '';
      cashDelta.classList.remove('show');
      closeMore(); closeOv();
      refreshSlow(); refreshCharter();
      fitSoon();
    },
    setUnread(n) {
      unreadCount = Math.max(0, n);
      badge.hidden = n <= 0;
      setText(badge, n > 9 ? '9+' : String(n));
      setAttr(feedBtn, 'aria-label', n > 0 ? `Notification log, ${n} new` : 'Notification log');
      syncBadge();
    },
    closePopovers() {
      if (!ovMenu.hidden) { closeOv(); ovBtn.focus({ preventScroll: true }); hideTip(); return true; }
      if (!moreMenu.hidden) { closeMore(); moreBtn.focus({ preventScroll: true }); hideTip(); return true; }
      if (editing) { editing = false; nameBox.replaceChildren(nameBtn); return true; }
      return false;
    },
  };
}

