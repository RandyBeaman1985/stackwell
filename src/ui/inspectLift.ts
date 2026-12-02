// Lift inspector: cars, per-floor queues, served floors, schedule modes, wait stats, upkeep.
import type { LiftMode, Period, Shaft } from '../sim';
import { MAX_FLOOR, MIN_FLOOR, ROOM_DEFS } from '../sim';
import { simpleChart } from './charts';
import { ticker } from './ctx';
import type { UICtx } from './ctx';
import { h, patch, setAttr, setText, tip, toggleClass } from './dom';
import { floorLabel, keptFloorNote, MODE_HELP, MODE_LABEL, money, moneyK, num, PERIOD_HOURS, PERIOD_LABEL, waitText } from './format';
import { icon } from './icons';
import { badge, button, kv, meter, section } from './widgets';
import type { InspectorView } from './inspector';
import { createShaftUpgradeBlock } from './upgrades';

const PERIODS: Period[] = ['night', 'morning', 'midday', 'afternoon', 'evening'];
const PHASE: Record<string, string> = { idle: 'Idle', moving: 'Moving', doors: 'Doors open', broken: 'Broken down' };

export function createLiftInspector(ctx: UICtx): InspectorView {
  const { app } = ctx;
  let shaftId = -1;
  let built = -1;
  let kindName = 'Lift';
  const root = h('div', { class: 'insp-body' });
  const refs = {
    title: h('input', { class: 'insp-title-input', type: 'text', maxlength: 40, placeholder: 'Give this lift a name', 'aria-label': 'Lift name. Edit to rename.' }),
    sub: h('p', { class: 'insp-sub' }),
    status: h('div', { class: 'pill-row' }),
    probs: h('ul', { class: 'problems' }),
    cars: h('ul', { class: 'cars' }),
    carBtns: h('div', { class: 'actions' }),
    floorsBody: h('tbody'),
    modes: h('div', { class: 'modes' }),
    home: h('select', { class: 'input', 'aria-label': 'Home floor' }) as HTMLSelectElement,
    stats: h('div', { class: 'kvs' }),
    chart: simpleChart({ kind: 'line', fmt: waitText, aria: 'Average lift wait for each of the last 24 hours', height: 56 }),
    resize: h('div', { class: 'resize' }),
    resizeNote: h('p', { class: 'note' }),
  };
  refs.title.addEventListener('change', () => app.run({ type: 'rename', target: 'shaft', id: shaftId, name: refs.title.value.trim() }, 'ui'));
  refs.title.addEventListener('keydown', (e) => { if (e.key === 'Enter') refs.title.blur(); else if (e.key === 'Escape') { e.stopPropagation(); refs.title.blur(); } });

  const th = (text: string, title: string): HTMLElement => h('th', { text, title, scope: 'col' });
  const table = h('table', { class: 'tbl floors-tbl' },
    h('thead', {}, h('tr', {}, th('Floor', 'Floor'), th('Stops', 'Tick to stop here'), th('Waiting', 'People waiting at the doors now (up / down)'), th('Typical', 'Smoothed typical wait at this floor'), th('Longest', 'Longest anyone has been waiting here right now'))), refs.floorsBody);
  const floorsWrap = h('div', { class: 'tbl-wrap short', tabindex: 0, role: 'region', 'aria-label': 'Per-floor lift queues' }, table);

  let modeSelects: Record<string, HTMLSelectElement> = {};
  let modeHelps: Record<string, HTMLElement> = {};
  let modeRows: Record<string, HTMLElement> = {};
  for (const p of PERIODS) {
    const sel = h('select', { class: 'input', 'aria-label': `Lift mode for ${PERIOD_LABEL[p]}`, 'data-period': p }) as HTMLSelectElement;
    for (const m of Object.keys(MODE_LABEL)) sel.appendChild(h('option', { value: m, text: MODE_LABEL[m] }));
    const helpEl = h('p', { class: 'mode-help' });
    sel.addEventListener('change', () => {
      app.run({ type: 'setLiftMode', shaftId, period: p, mode: sel.value as LiftMode }, 'ui');
      setText(helpEl, MODE_HELP[sel.value] ?? '');
    });
    modeSelects[p] = sel; modeHelps[p] = helpEl;
    const row = h('div', { class: 'mode-row' }, h('label', {}, h('strong', { text: PERIOD_LABEL[p] }), h('span', { class: 'hours', text: PERIOD_HOURS[p] }), h('span', { class: 'now-tag', text: 'now', hidden: true })), sel, helpEl);
    modeRows[p] = row;
    refs.modes.appendChild(row);
  }
  refs.home.addEventListener('change', () => app.run({ type: 'setLiftHome', shaftId, floor: refs.home.value === '' ? null : Number(refs.home.value) }, 'ui'));
  const homeField = h('div', { class: 'field inline' }, h('label', { for: 'lift-home', text: 'Resting floor' }), refs.home, h('p', { class: 'hint', text: 'Where idle cars wait in Balanced mode. Auto spreads them out.' }));
  refs.home.id = 'lift-home';

  const addBtn = button('Add a car', () => { app.run({ type: 'addCar', shaftId }, 'ui'); refresh(); }, { icon: icon('plus', 'icon sm') });
  const remBtn = button('Remove a car', () => { app.run({ type: 'removeCar', shaftId }, 'ui'); refresh(); }, { icon: icon('minus', 'icon sm') });
  tip(remBtn, 'Takes out the emptiest car; its riders step out and re-plan. Refund 40%.');
  refs.carBtns.append(addBtn, remBtn);
  const carNote = h('p', { class: 'note car-note', hidden: true });

  // Shape: pick the top and bottom floor directly. Every option is checked with the sim, so the list
  // shows the price (or refund) of each choice and greys out the ones that cannot be built.
  const topSel = h('select', { class: 'input', id: 'lift-top', 'aria-label': 'Top floor' }) as HTMLSelectElement;
  const botSel = h('select', { class: 'input', id: 'lift-bottom', 'aria-label': 'Bottom floor' }) as HTMLSelectElement;
  const applyShape = (): void => {
    const sh = ctx.sim().query.shaft(shaftId);
    if (!sh) return;
    const top = Number(topSel.value), bottom = Number(botSel.value);
    if (top === sh.top && bottom === sh.bottom) return;
    app.run({ type: 'resizeShaft', shaftId, bottom, top }, 'ui');
    shapeSig = '';
    refresh();
  };
  topSel.addEventListener('change', applyShape);
  botSel.addEventListener('change', applyShape);
  refs.resize.append(
    h('label', { class: 'shape-field', for: 'lift-top' }, h('span', { text: 'Top floor' }), topSel),
    h('label', { class: 'shape-field', for: 'lift-bottom' }, h('span', { text: 'Bottom floor' }), botSel),
  );
  let shapeSig = '';
  function shapeOptions(sh: Shaft, which: 'top' | 'bottom'): HTMLElement[] {
    const def = ROOM_DEFS[sh.kind];
    const span = def.lift?.maxFloors ?? 20;
    const out: HTMLElement[] = [];
    const lo = which === 'top' ? sh.bottom + 1 : Math.max(MIN_FLOOR, sh.top - span + 1);
    const hi = which === 'top' ? Math.min(MAX_FLOOR, sh.bottom + span - 1) : sh.top - 1;
    for (let f = hi; f >= lo; f--) {
      const cur = which === 'top' ? f === sh.top : f === sh.bottom;
      let text = floorLabel(f);
      let ok = true;
      if (cur) text += ' (now)';
      else {
        const res = ctx.sim().check({ type: 'resizeShaft', shaftId: sh.id, bottom: which === 'bottom' ? f : sh.bottom, top: which === 'top' ? f : sh.top });
        ok = res.ok;
        text += res.ok ? (res.cost >= 0 ? ` · ${moneyK(res.cost)}` : ` · refund ${moneyK(-res.cost)}`) : ' · not possible';
      }
      const o = h('option', { value: String(f), text }) as HTMLOptionElement;
      o.disabled = !ok;
      out.push(o);
    }
    return out;
  }

  const upg = createShaftUpgradeBlock(ctx);
  const upgSec = section('Modernisation', upg.el);
  const jumpBtn = button('Show in tower', () => ctx.jumpToShaft(shaftId, false), { icon: icon('jump', 'icon sm') });
  const demoBtn = button('Demolish', async () => {
    const sh = ctx.sim().query.shaft(shaftId);
    if (!sh) return;
    // refused up front (the game is over): say why instead of asking to confirm
    if (!ctx.sim().check({ type: 'demolishShaft', shaftId }).ok) { app.run({ type: 'demolishShaft', shaftId }, 'ui'); return; }
    const ok = await ctx.confirm({ title: `Demolish ${sh.name || ROOM_DEFS[sh.kind].name}?`, body: `Riders will be dropped at the nearest floor. You get back about ${money(Math.round(sh.cost * 0.4))} (40%).${keptFloorNote(ctx.sim().query.demolishKeeps('shaft', shaftId))} Undo works for one game day.`, confirmLabel: 'Demolish', danger: true });
    if (ok && app.run({ type: 'demolishShaft', shaftId }, 'ui').ok) app.setView({ selection: null });
  }, { danger: true, icon: icon('demolish', 'icon sm') });

  root.append(
    h('div', { class: 'insp-title' }, refs.title), refs.sub, refs.status, refs.probs,
    section('Cars', refs.cars, refs.carBtns, carNote),
    upgSec,
    section('Floors', floorsWrap, h('p', { class: 'note', text: 'Untick a floor to make the lift skip it. Waiting counts people at the doors; typical wait is a smoothed average.' })),
    section('Schedule by time of day', refs.modes, homeField),
    section('Waiting times', refs.stats, refs.chart.el, h('p', { class: 'note', text: 'Average wait for each of the last 24 game hours (oldest on the left).' })),
    section('Shape of the shaft', refs.resize, refs.resizeNote),
    h('div', { class: 'actions' }, jumpBtn, demoBtn),
  );

  // per-floor rows (built on show)
  let floorRows: { served: HTMLInputElement; up: HTMLElement; wait: HTMLElement; now: HTMLElement; tr: HTMLElement; floor: number }[] = [];
  function buildFloors(): void {
    const sh = ctx.sim().query.shaft(shaftId);
    refs.floorsBody.replaceChildren();
    floorRows = [];
    if (!sh) return;
    for (let f = sh.top; f >= sh.bottom; f--) {
      const cb = h('input', { type: 'checkbox', 'aria-label': `Lift stops at ${floorLabel(f)}` }) as HTMLInputElement;
      cb.addEventListener('change', () => { app.run({ type: 'setLiftServed', shaftId, floor: f, served: cb.checked }, 'ui'); });
      const up = h('td', { class: 'num' }), wait = h('td', { class: 'num' }), now = h('td', { class: 'num' });
      const tr = h('tr', {}, h('th', { scope: 'row', text: floorLabel(f) }), h('td', {}, cb), up, wait, now);
      refs.floorsBody.appendChild(tr);
      floorRows.push({ served: cb, up, wait, now, tr, floor: f });
    }
  }

  const slow = ticker(1000);
  void slow;

  function show(id: number): void {
    shaftId = id;
    built = -1;
    shapeSig = '';
    refresh();
  }

  function refresh(): void {
    const rep = ctx.sim().query.shaftReport(shaftId);
    if (!rep) { ctx.select(null); return; }
    const sh = rep.shaft;
    const sig = `${sh.id}:${sh.bottom}:${sh.top}`;
    if (built !== sig.length + sh.bottom * 1000 + sh.top) {
      built = sig.length + sh.bottom * 1000 + sh.top;
      buildFloors();
      refs.home.replaceChildren(h('option', { value: '', text: 'Auto' }), ...Array.from({ length: sh.top - sh.bottom + 1 }, (_, i) => h('option', { value: String(sh.top - i), text: floorLabel(sh.top - i) })));
      (refs.floorsBody as HTMLElement & { _sig?: string })._sig = undefined;
    }
    if (document.activeElement !== refs.title) refs.title.value = sh.name;
    kindName = rep.def.name;
    setText(refs.sub, `${floorLabel(sh.bottom)} to ${floorLabel(sh.top)} · ${sh.cars.length} ${sh.cars.length === 1 ? 'car' : 'cars'}, ${rep.cars[0]?.capacity ?? rep.def.lift?.capacity ?? 0} riders each`);
    // shape pickers: rebuilt when the shaft or the cash changes (prices and "not possible" depend on both)
    const shape = `${sh.id}:${sh.bottom}:${sh.top}:${Math.floor(app.sim.state.cash / 1000)}`;
    if (shape !== shapeSig && document.activeElement !== topSel && document.activeElement !== botSel) {
      shapeSig = shape;
      topSel.replaceChildren(...shapeOptions(sh, 'top'));
      botSel.replaceChildren(...shapeOptions(sh, 'bottom'));
      topSel.value = String(sh.top);
      botSel.value = String(sh.bottom);
    }
    patch(refs.status, `${rep.usable}|${rep.currentMode}`, () => [rep.usable ? badge('Running', 'good') : badge('Not running', 'bad'), badge(`Mode now: ${MODE_LABEL[rep.currentMode]}`, 'info'), rep.def.lift?.staffOnly ? badge('Staff only', 'dim') : null]);
    patch(refs.probs, rep.problems.join('|'), () => rep.problems.map((p) => h('li', { class: 'problem' }, icon('warning', 'icon sm'), h('div', {}, h('strong', { text: p })))));
    // cars
    patch(refs.cars, rep.cars.map((c) => `${c.id}`).join(','), () => rep.cars.map((c) => {
      const m = meter({ label: `Car ${c.id} load`, max: c.capacity });
      return h('li', { class: 'car', 'data-car': c.id }, h('span', { class: 'car-name', text: `Car ${c.id}` }), h('span', { class: 'car-phase' }), m.el, h('span', { class: 'car-pos num' }));
    }));
    refs.cars.querySelectorAll<HTMLElement>('.car').forEach((li, i) => {
      const c = rep.cars[i];
      if (!c) return;
      setText(li.querySelector('.car-phase')!, `${PHASE[c.phase] ?? c.phase}${c.dir > 0 ? ' ↑' : c.dir < 0 ? ' ↓' : ''}`);
      toggleClass(li, 'broken', c.phase === 'broken');
      const mEl = li.querySelector('.meter') as HTMLElement;
      const fill = mEl.querySelector('.meter-fill') as HTMLElement;
      fill.style.width = `${c.capacity ? (c.load / c.capacity) * 100 : 0}%`;
      setText(mEl.querySelector('.meter-val')!, `${c.load}/${c.capacity}`);
      setAttr(mEl, 'aria-valuenow', String(c.load));
      setText(li.querySelector('.car-pos')!, `at ${floorLabel(Math.round(c.pos))}${c.target !== null ? `, to ${floorLabel(c.target)}` : ''}`);
    });
    // the sim's own check decides (full shaft, cash, charter): a button that looks live always works
    const canAdd = ctx.sim().check({ type: 'addCar', shaftId });
    (addBtn as HTMLButtonElement).disabled = !canAdd.ok;
    (remBtn as HTMLButtonElement).disabled = sh.cars.length <= 0;
    carNote.hidden = canAdd.ok;
    if (!canAdd.ok) setText(carNote, canAdd.text);
    setText(addBtn.querySelector('span')!, `Add a car (${moneyK(rep.def.lift?.perCar ?? 0)})`);
    upg.update(shaftId);
    upgSec.hidden = upg.el.hidden;
    // floors
    let worstNow = 0;
    for (const f of rep.floors) worstNow = Math.max(worstNow, f.longestNow);
    for (const r of floorRows) {
      const f = rep.floors.find((x) => x.floor === r.floor);
      if (!f) continue;
      if (document.activeElement !== r.served) r.served.checked = f.served;
      setText(r.up, f.waitingUp + f.waitingDown > 0 ? `${f.waitingUp + f.waitingDown} (↑${f.waitingUp} ↓${f.waitingDown})` : '0');
      setText(r.wait, f.served ? waitText(f.avgWait) : 'skipped');
      setText(r.now, f.longestNow > 0 ? waitText(f.longestNow) : '–');
      toggleClass(r.tr, 'hot', f.longestNow > 0 && f.longestNow >= Math.max(40, worstNow * 0.8));
      toggleClass(r.tr, 'skipped', !f.served);
    }
    // modes
    for (const p of PERIODS) {
      const sel = modeSelects[p]!;
      if (document.activeElement !== sel) sel.value = sh.modes[p];
      setText(modeHelps[p]!, MODE_HELP[sh.modes[p]] ?? '');
      const now = app.sim.query.clock().period === p;
      toggleClass(modeRows[p]!, 'now', now);
      (modeRows[p]!.querySelector('.now-tag') as HTMLElement).hidden = !now;
    }
    if (document.activeElement !== refs.home) refs.home.value = sh.home === null ? '' : String(sh.home);
    // stats
    patch(refs.stats, `${Math.round(rep.avgWaitToday)}|${Math.round(rep.maxWaitToday)}|${rep.ridersToday}|${rep.weeklyUpkeep}`, () => [
      kv('Average wait today', waitText(rep.avgWaitToday)), kv('Longest wait today', waitText(rep.maxWaitToday)),
      kv('Riders today', num(rep.ridersToday)), kv('Upkeep', `${money(rep.weeklyUpkeep)} a week`),
    ]);
    refs.chart.update({ values: rep.hourly, labels: rep.hourly.map((_, i) => `${rep.hourly.length - i} h ago`) });
    const per = rep.def.lift?.perFloor ?? 0;
    setText(refs.resizeNote, `Each extra floor costs ${money(per)}; shrinking refunds 40%. Longer shafts serve more floors but make every trip slower. Lifts of this type reach at most ${rep.def.lift?.maxFloors ?? 0} floors. You can also pick the ${rep.def.name} tool and drag the arrow at either end of the shaft.`);
  }

  return { el: root, show, refresh, title: () => kindName };
}
