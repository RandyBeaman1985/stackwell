// Tower overview: sortable room and lift tables with click-to-jump, bulk rent, and policy toggles.
import type { PolicyKey, RentLevel, Room, RoomKind } from '../sim';
import { ROOM_DEFS } from '../sim';
import type { SheetPanel, UICtx } from './ctx';
import { h, patch, setText, toggleClass } from './dom';
import { floorLabel, foldText, MODE_LABEL, money, moneyK, num, RENT_LABEL, waitText } from './format';
import { icon } from './icons';
import { badge, button, segmented, section } from './widgets';
import { improvementsOf } from './upgrades';

type Tab = 'rooms' | 'lifts' | 'policies';
type SortKey = 'name' | 'floor' | 'tenant' | 'sat' | 'income' | 'problems';

interface Row { room: Room; name: string; kind: string; tenant: string; sat: number; income: number; problems: string[]; rentable: boolean; tier: number; refittable: boolean }

const POLICIES: { key: PolicyKey; title: string; what: string; tradeoff: string }[] = [
  { key: 'quietHours', title: 'Quiet hours', what: 'Homes and hotel rooms hear less noise at night, and late venues close at 22:00.', tradeoff: 'Trade-off: cafés, diners and halls lose their late trade.' },
  { key: 'staffOvertime', title: 'Staff overtime', what: 'Cleaners work around the clock, so dirty rooms are cleaned faster and cleanliness stays high.', tradeoff: 'Trade-off: costs more upkeep every week.' },
  { key: 'lobbyMusic', title: 'Lobby music', what: 'Soft music makes waiting in the lobby feel shorter, softening the mood penalty for queues.', tradeoff: 'Trade-off: a little extra upkeep every week.' },
];

export function createOverviewSheet(ctx: UICtx): SheetPanel {
  const { app } = ctx;
  let tab: Tab = 'rooms';
  let sortKey: SortKey = 'sat';
  let sortDir: 1 | -1 = 1;
  let text = '';
  let kindFilter = '';
  let onlyProblems = false;
  const selected = new Set<number>();
  let shown: Row[] = [];

  const tabs = segmented<Tab>('Overview section', [{ value: 'rooms', label: 'Rooms' }, { value: 'lifts', label: 'Lifts' }, { value: 'policies', label: 'Policies' }], (v) => { tab = v; tabs.set(v); sync(); refresh(); });
  tabs.set(tab);

  // ── rooms ──
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Filter by name or tenant', 'aria-label': 'Filter rooms by name or tenant' });
  const kindSel = h('select', { class: 'input', 'aria-label': 'Filter by room type' }) as HTMLSelectElement;
  const probCb = h('input', { type: 'checkbox', id: 'ov-prob' }) as HTMLInputElement;
  search.addEventListener('input', () => { text = foldText(search.value); refresh(true); });
  kindSel.addEventListener('change', () => { kindFilter = kindSel.value; refresh(true); });
  probCb.addEventListener('change', () => { onlyProblems = probCb.checked; refresh(true); });
  const filters = h('div', { class: 'filters' }, search, kindSel, h('label', { class: 'check', for: 'ov-prob' }, probCb, 'Only rooms with problems'));

  const bulkTarget = h('select', { class: 'input', 'aria-label': 'Apply rent change to' },
    h('option', { value: 'selected', text: 'selected rooms (0)' }), h('option', { value: 'shown', text: 'every room shown' })) as HTMLSelectElement;
  bulkTarget.addEventListener('change', () => updateBulk());
  const bulkNote = h('span', { class: 'note' });
  const bulkBtns = (['budget', 'fair', 'premium', 'luxe'] as RentLevel[]).map((lv) => {
    const b = h('button', { class: 'chip', type: 'button', text: RENT_LABEL[lv] });
    b.addEventListener('click', () => {
      const targets = (bulkTarget.value === 'selected' ? shown.filter((r) => selected.has(r.room.id)) : shown).filter((r) => r.rentable);
      if (!targets.length) { ctx.toast('No rooms with rent or prices in that selection.', 'info'); return; }
      const res = app.run({ type: 'setRent', roomIds: targets.map((r) => r.room.id), level: lv }, 'ui');
      if (res.ok) ctx.toast(`Set ${targets.length} ${targets.length === 1 ? 'room' : 'rooms'} to the ${RENT_LABEL[lv]} level.`, 'good');
      refresh(true);
    });
    return b;
  });
  const bulk = h('div', { class: 'bulk' }, h('strong', { text: 'Set rent and prices for' }), bulkTarget, ...bulkBtns, bulkNote);

  // bulk refit: same selection as the rent row; the sim's own check says what it would cost or why not
  const refitBtn = button('Refit', () => { void refitSelection(); }, { primary: true, cls: 'sm' });
  refitBtn.dataset['testid'] = 'refit-bulk';
  const refitNote = h('span', { class: 'note', 'data-testid': 'refit-bulk-note' });
  const refitBar = h('div', { class: 'bulk refit-bulk' }, h('strong', { text: 'Refit' }), refitBtn, refitNote);
  let refitIds: number[] = [];

  function targetRows(): Row[] { return bulkTarget.value === 'selected' ? shown.filter((r) => selected.has(r.room.id)) : shown; }

  function updateRefit(): void {
    const q = ctx.sim().query;
    const rows = targetRows();
    refitIds = [];
    let firstReason = '';
    for (const r of rows) {
      if (!r.refittable) continue;
      const i = q.refit(r.room.id);
      if (!i) continue;
      if (i.nextCost !== null && !i.locked) refitIds.push(r.room.id);
      else if (!firstReason && i.reason) firstReason = i.reason;
    }
    if (!refitIds.length) {
      refitBtn.disabled = true;
      setText(refitBtn.querySelector('span')!, 'Refit');
      setText(refitNote, rows.length ? (firstReason || 'None of these rooms can be refitted any further.') : 'Tick rooms first, or pick “every room shown”.');
      return;
    }
    const chk = ctx.sim().check({ type: 'refitRooms', roomIds: refitIds });
    refitBtn.disabled = !chk.ok;
    setText(refitBtn.querySelector('span')!, `Refit ${refitIds.length} ${refitIds.length === 1 ? 'room' : 'rooms'} · ${moneyK(chk.ok ? chk.cost : 0)}`);
    setText(refitNote, chk.ok ? `One tier up for ${money(chk.cost)} in total. Refits cannot be undone.${refitIds.length < rows.filter((r) => r.refittable).length ? ' Rooms already at their limit are skipped.' : ''}` : chk.text);
  }

  async function refitSelection(): Promise<void> {
    if (!refitIds.length) return;
    const chk = ctx.sim().check({ type: 'refitRooms', roomIds: refitIds });
    if (!chk.ok) { ctx.toast(chk.text, 'warn'); return; }
    const ok = await ctx.confirm({ title: `Refit ${refitIds.length} ${refitIds.length === 1 ? 'room' : 'rooms'}?`, body: `Each goes up one tier for ${money(chk.cost)} in total. It cannot be undone.`, confirmLabel: 'Refit' });
    if (!ok) return;
    app.run({ type: 'refitRooms', roomIds: refitIds }, 'ui');
    improvementsOf(ctx, true);
    refresh(true);
  }

  const allCb = h('input', { type: 'checkbox', 'aria-label': 'Select all shown rooms' }) as HTMLInputElement;
  allCb.addEventListener('change', () => { if (allCb.checked) shown.forEach((r) => selected.add(r.room.id)); else selected.clear(); refresh(true); });
  const sortBtn = (key: SortKey, label: string, cls = ''): HTMLElement => {
    const b = h('button', { class: 'th-btn', type: 'button', 'data-sort': key }, label, h('span', { class: 'arrow', 'aria-hidden': 'true' }));
    b.addEventListener('click', () => { if (sortKey === key) sortDir = (sortDir * -1) as 1 | -1; else { sortKey = key; sortDir = key === 'name' || key === 'tenant' ? 1 : key === 'sat' || key === 'problems' ? (key === 'sat' ? 1 : -1) : 1; } refresh(true); });
    return h('th', { scope: 'col', class: cls, 'data-col': key }, b);
  };
  const roomHead = h('thead', {}, h('tr', {}, h('th', { class: 'cb' }, allCb), sortBtn('name', 'Room'), sortBtn('floor', 'Floor', 'r'), sortBtn('tenant', 'Tenant'), h('th', { scope: 'col', text: 'Fit-out' }), sortBtn('sat', 'Satisfaction', 'r'), sortBtn('income', 'Income, 7 days', 'r'), sortBtn('problems', 'Problems')));
  const roomBody = h('tbody');
  const roomTable = h('table', { class: 'tbl rooms-tbl' }, roomHead, roomBody);
  const roomWrap = h('div', { class: 'tbl-wrap tall', tabindex: 0, role: 'region', 'aria-label': 'Rooms table' }, roomTable);
  const roomCount = h('p', { class: 'note' });
  const roomsPane = h('div', { class: 'pane' }, filters, bulk, refitBar, roomWrap, roomCount);

  // ── lifts ──
  const liftBody = h('tbody');
  const liftTable = h('table', { class: 'tbl lifts-tbl' }, h('thead', {}, h('tr', {}, ...['Lift', 'Floors', 'Cars', 'Mode now', 'Average wait today', 'Longest wait now', 'Waiting', 'Status'].map((t, i) => h('th', { scope: 'col', class: i >= 4 && i <= 6 ? 'r' : '', text: t })))), liftBody);
  const liftsPane = h('div', { class: 'pane' }, h('div', { class: 'tbl-wrap tall', tabindex: 0, role: 'region', 'aria-label': 'Lifts table' }, liftTable), h('p', { class: 'note', text: 'Click a lift to jump to it and open its schedule editor. Waits above about 5 minutes are making people unhappy.' }));

  // ── policies ──
  const policyList = h('div', { class: 'policies' });
  for (const p of POLICIES) {
    const cb = h('input', { type: 'checkbox', id: `pol-${p.key}`, role: 'switch', 'data-policy': p.key }) as HTMLInputElement;
    cb.addEventListener('change', () => { app.run({ type: 'setPolicy', policy: p.key, value: cb.checked }, 'ui'); });
    policyList.appendChild(h('div', { class: 'policy' }, h('label', { class: 'switch', for: `pol-${p.key}` }, cb, h('span', { class: 'slider' }), h('strong', { text: p.title })), h('p', { text: p.what }), h('p', { class: 'tradeoff', text: p.tradeoff })));
  }
  const policiesPane = h('div', { class: 'pane' }, section('Tower policies', policyList));

  const el = h('div', { class: 'sheet-body overview' }, tabs.el, roomsPane, liftsPane, policiesPane);

  function sync(): void { roomsPane.hidden = tab !== 'rooms'; liftsPane.hidden = tab !== 'lifts'; policiesPane.hidden = tab !== 'policies'; }

  function problemsOf(r: Room, reach: boolean): string[] {
    const s = app.sim.state;
    const def = ROOM_DEFS[r.kind];
    const out: string[] = [];
    if (!reach && r.kind !== 'concourse') out.push('Cut off');
    if (r.closedUntil > s.tick) out.push('Closed');
    if (r.dirty) out.push('Dirty');
    if (r.noRoute > 0) out.push('Failed trips');
    if (r.tenant?.notice) out.push('Notice given');
    if ((def.rentable || def.hotel) && !r.tenant) out.push('Vacant');
    if (r.turnedAway > 0) out.push('Full');
    return out;
  }

  function roomRows(): Row[] {
    const q = ctx.sim().query;
    return ctx.sim().state.rooms.map((room) => {
      const def = ROOM_DEFS[room.kind];
      // every room setRent accepts (the Rent brush paints the same set): rent for homes, offices, hotels; prices for the rest
      const rentable = def.rentable || def.hotel || def.commercial;
      const refittable = q.refit(room.id) !== null;
      const reach = q.reachable(room.id);
      return {
        room, name: room.name || def.name, kind: room.kind, tenant: room.tenant?.name ?? '', sat: def.rentable || def.hotel || def.commercial ? room.sat : -1,
        income: room.incomeDays.slice(-7).reduce((a, b) => a + b, 0) + room.incomeToday, problems: problemsOf(room, reach), rentable, tier: room.tier ?? 0, refittable,
      };
    });
  }

  function refreshRooms(force: boolean): void {
    const s = ctx.sim().state;
    // kind filter options
    const kinds = [...new Set(s.rooms.map((r) => r.kind))].sort();
    if (kindSel.options.length !== kinds.length + 1) {
      kindSel.replaceChildren(h('option', { value: '', text: 'All room types' }), ...kinds.map((k) => h('option', { value: k, text: ROOM_DEFS[k as RoomKind].name })));
      kindSel.value = kindFilter;
    }
    // keyboard focus inside the table survives a rebuild: remember which row and control held it
    const act = document.activeElement as HTMLElement | null;
    const held = act && roomBody.contains(act) ? { id: act.closest('tr')?.dataset['id'] ?? '', cb: act.tagName === 'INPUT' } : null;
    let rows = roomRows();
    if (kindFilter) rows = rows.filter((r) => r.kind === kindFilter);
    if (text) rows = rows.filter((r) => foldText(r.name).includes(text) || foldText(r.tenant).includes(text));
    if (onlyProblems) rows = rows.filter((r) => r.problems.length > 0);
    const cmp: Record<SortKey, (a: Row, b: Row) => number> = {
      name: (a, b) => a.name.localeCompare(b.name), floor: (a, b) => a.room.floor - b.room.floor || a.room.x - b.room.x,
      tenant: (a, b) => a.tenant.localeCompare(b.tenant), sat: (a, b) => (a.sat < 0 ? 999 : a.sat) - (b.sat < 0 ? 999 : b.sat),
      income: (a, b) => a.income - b.income, problems: (a, b) => a.problems.length - b.problems.length,
    };
    rows.sort((a, b) => cmp[sortKey](a, b) * sortDir || a.room.id - b.room.id);
    shown = rows;
    const cap = 400;
    const vis = rows.slice(0, cap);
    for (const id of [...selected]) if (!s.rooms.some((r) => r.id === id)) selected.delete(id);
    const selN = shown.filter((r) => selected.has(r.room.id)).length;
    const sig = `${sortKey}${sortDir}|${vis.map((r) => `${r.room.id}.${Math.round(r.sat)}.${r.income}.${r.tenant}.${r.problems.join('')}.${selected.has(r.room.id) ? 1 : 0}.${r.room.rent}.${r.tier}`).join(',')}`;
    patch(roomBody, sig, () => vis.map((r) => {
      const cb = h('input', { type: 'checkbox', 'aria-label': `Select ${r.name} on ${floorLabel(r.room.floor)}`, checked: selected.has(r.room.id) }) as HTMLInputElement;
      cb.addEventListener('change', () => { if (cb.checked) selected.add(r.room.id); else selected.delete(r.room.id); updateBulk(); });
      const jump = h('button', { class: 'link-btn', type: 'button' }, icon('jump', 'icon xs'), r.name);
      jump.addEventListener('click', () => { ctx.jumpToRoom(r.room.id, true); ctx.closeSheet(); });
      return h('tr', { class: r.problems.length ? 'has-problem' : '', 'data-id': r.room.id },
        h('td', { class: 'cb' }, cb), h('th', { scope: 'row' }, jump), h('td', { class: 'r num', text: floorLabel(r.room.floor) }),
        h('td', { text: r.tenant || (r.rentable ? '—' : '') }),
        h('td', { class: 'fitout', 'data-tier': r.tier, text: r.refittable ? (r.tier > 0 ? `Tier ${r.tier}` : '–') : '' }),
        h('td', { class: 'r num' }, r.sat < 0 ? '' : h('span', { class: `sat ${r.sat >= 55 ? 'calm' : r.sat >= 30 ? 'uneasy' : 'fuming'}` }, `${Math.round(r.sat)}`, r.rentable ? h('span', { class: 'dim', text: ` ${RENT_LABEL[r.room.rent]}` }) : '')),
        h('td', { class: 'r num', text: r.income ? moneyK(r.income) : '–' }),
        h('td', {}, r.problems.length ? r.problems.map((p) => badge(p, p === 'Vacant' || p === 'Full' ? 'warn' : 'bad')) : h('span', { class: 'dim', text: 'None' })));
    }));
    if (held && !roomBody.contains(document.activeElement)) {
      const row = roomBody.querySelector<HTMLElement>(`tr[data-id="${held.id}"]`);
      const back = row?.querySelector<HTMLElement>(held.cb ? 'input' : '.link-btn');
      if (back) back.focus({ preventScroll: true });
      else roomWrap.focus({ preventScroll: true }); // the row went away: stay in the table
    }
    for (const th of roomHead.querySelectorAll<HTMLElement>('th[data-col]')) {
      const on = th.dataset['col'] === sortKey;
      th.setAttribute('aria-sort', on ? (sortDir === 1 ? 'ascending' : 'descending') : 'none');
      (th.querySelector('.arrow') as HTMLElement).textContent = on ? (sortDir === 1 ? ' ▲' : ' ▼') : '';
    }
    allCb.checked = shown.length > 0 && selN === shown.length;
    setText(roomCount, `${num(shown.length)} of ${num(s.rooms.length)} rooms${shown.length > cap ? `, showing the first ${cap}` : ''}.`);
    // update the options in place: rebuilding them would close the list under the player's pointer
    const shownOpt = bulkTarget.options[1];
    if (shownOpt) shownOpt.text = `every room shown (${shown.filter((r) => r.rentable).length} with rent or prices)`;
    updateBulk();
  }

  function updateBulk(): void {
    const n = shown.filter((r) => selected.has(r.room.id)).length;
    const opt = bulkTarget.options[0];
    if (opt) opt.text = `selected rooms (${n})`;
    setText(bulkNote, bulkTarget.value === 'selected' && n === 0 ? 'Tick rooms first, or pick “every room shown”.' : 'Homes, offices and hotel rooms take a rent level; shops, food, leisure and parking take a price level.');
    updateRefit();
  }

  function refreshLifts(): void {
    const q = ctx.sim().query;
    const reps = ctx.sim().state.shafts.map((sh) => q.shaftReport(sh.id)).filter((r): r is NonNullable<typeof r> => !!r);
    patch(liftBody, reps.map((r) => `${r.shaft.id}.${Math.round(r.avgWaitToday)}.${Math.round(Math.max(0, ...r.floors.map((f) => f.longestNow)))}.${r.cars.length}.${r.usable}.${r.floors.reduce((a, f) => a + f.waitingUp + f.waitingDown, 0)}`).join('|'), () => reps.length ? reps.map((r) => {
      const longest = Math.max(0, ...r.floors.map((f) => f.longestNow));
      const waiting = r.floors.reduce((a, f) => a + f.waitingUp + f.waitingDown, 0);
      const bad = r.avgWaitToday > 20 || longest > 40;
      const b = h('button', { class: 'link-btn', type: 'button' }, icon('jump', 'icon xs'), r.displayName);
      b.addEventListener('click', () => { ctx.jumpToShaft(r.shaft.id, true); ctx.closeSheet(); });
      return h('tr', { class: bad ? 'has-problem' : '' }, h('th', { scope: 'row' }, b), h('td', { text: `${floorLabel(r.shaft.bottom)} to ${floorLabel(r.shaft.top)}` }), h('td', { class: 'num', text: String(r.cars.length) }),
        h('td', { text: MODE_LABEL[r.currentMode] }), h('td', { class: 'r num', text: waitText(r.avgWaitToday) }), h('td', { class: 'r num', text: longest ? waitText(longest) : '–' }), h('td', { class: 'r num', text: String(waiting) }),
        h('td', {}, r.usable ? (bad ? badge('Slow', 'warn') : badge('Running', 'good')) : badge('Not running', 'bad')));
    }) : [h('tr', {}, h('td', { colspan: 8, class: 'empty', text: 'No lifts yet. Build one from the Transit tab.' }))]);
  }

  function refreshPolicies(): void {
    for (const cb of policiesPane.querySelectorAll<HTMLInputElement>('input[data-policy]')) cb.checked = !!ctx.sim().state.policies[cb.dataset['policy'] as PolicyKey];
  }

  function refresh(force = false): void {
    if (tab === 'rooms') refreshRooms(force);
    else if (tab === 'lifts') refreshLifts();
    else refreshPolicies();
  }
  sync();
  void toggleClass;
  return { el, title: 'Tower overview', refreshMs: 1500, onOpen() { sync(); refresh(true); }, refresh: () => refresh(false) };
}
