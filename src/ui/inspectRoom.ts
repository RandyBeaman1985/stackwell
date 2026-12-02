// Room inspector: tenant, satisfaction breakdown in words, problems with fixes, rent, income, occupants.
import type { Amenity, RentLevel, RoomProblem, SatParts } from '../sim';
import { ROOM_DEFS } from '../sim';
import { RENT_THRESHOLD } from '../sim/constants';
import { priceOf } from '../sim/economy';
import { simpleChart } from './charts';
import type { UICtx } from './ctx';
import { h, patch, setAttr, setText, tip, toggleClass } from './dom';
import { floorLabel, keptFloorNote, money, moneyK, num, RENT_LABEL, tickLabel } from './format';
import { icon, moodFace } from './icons';
import { badge, button, meter, section, segmented } from './widgets';
import { createRefitBlock } from './upgrades';
import type { InspectorView } from './inspector';
import { moodBand } from '../sim';

export const AMENITY_TEXT: Record<Amenity, string> = {
  parking: 'parking', grocer: 'a grocer', garden: 'a sky garden', quiet: 'quiet neighbours', food: 'food nearby',
  restaurant: 'a restaurant', gym: 'a gym', shortWaits: 'short lift waits',
};

const PART_HELP: Record<keyof SatParts, { what: string; fix: string }> = {
  mood: { what: 'How the people who use this room feel', fix: 'Cut lift waits (add a car or a second shaft), add a sky garden nearby, and keep the floor clean.' },
  noise: { what: 'How quiet it is around the room', fix: 'Move loud rooms (halls, gyms, diners) away from homes, or switch on Quiet hours in the Tower overview.' },
  amenities: { what: 'Whether the things they want are nearby', fix: 'Build what they ask for nearby.' },
  rent: { what: 'Whether the rent feels fair for what they get', fix: 'Lower the rent level one step. People judge rent against how good the room is.' },
  service: { what: 'Security cover and working power', fix: 'Add a security desk within 10 floors and a plant room within 7 floors.' },
  cleanliness: { what: 'How tidy the room and its floor are', fix: 'Build a linen room within 6 floors, or switch on Staff overtime in the Tower overview.' },
};

const PROBLEM_FIX: Record<RoomProblem['code'], string> = {
  unreachable: 'Link it to the lobby with stairs, an escalator or a lift that stops on this floor.',
  noRoute: 'Some trips here fail. Check for gaps in the floor and lifts that do not stop here.',
  dirty: 'Build a linen room within 6 floors so cleaners can reach it.',
  closed: 'It will reopen by itself. Security and plant rooms shorten outages and fires.',
  noise: 'Move noisy neighbours away or turn on Quiet hours.',
  missingAmenity: 'Build the amenity they are asking for nearby.',
  longWaits: 'Add a car to the lift that serves this floor, or a second shaft.',
  full: 'Customers are being turned away. Build another one nearby.',
  notice: 'The tenant has given notice. Raise satisfaction or lower the rent level before Monday.',
  vacant: 'Vacant rooms attract tenants during the day if they are reachable and the rent is fair.',
  dark: 'A plant room within 7 floors keeps the lights on.',
};

export function createRoomInspector(ctx: UICtx): InspectorView {
  const { app } = ctx;
  let roomId = -1;
  let kindName = 'Room';
  const root = h('div', { class: 'insp-body' });

  // The panel heading already says what kind of room this is; the field below holds only the name the player gave it.
  const title = h('input', { class: 'insp-title-input', type: 'text', maxlength: 40, placeholder: 'Give this room a name', 'aria-label': 'Room name. Edit to rename.' });
  title.addEventListener('change', () => { app.run({ type: 'rename', target: 'room', id: roomId, name: title.value.trim() }, 'ui'); });
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter') title.blur(); else if (e.key === 'Escape') { e.stopPropagation(); title.blur(); } });
  const sub = h('p', { class: 'insp-sub' });
  const status = h('div', { class: 'pill-row' });
  const satMeter = meter({ label: 'Satisfaction', tone: 'mood' });
  const satNote = h('p', { class: 'note' });
  const parts = h('div', { class: 'parts' });
  const problems = h('ul', { class: 'problems' });
  const rentSec = h('div', {});
  const rentSeg = segmented<RentLevel>('Rent level', (['budget', 'fair', 'premium', 'luxe'] as RentLevel[]).map((v) => ({ value: v, label: RENT_LABEL[v]! })), (v) => {
    app.run({ type: 'setRent', roomIds: [roomId], level: v }, 'ui');
    refresh();
  });
  const rentNote = h('p', { class: 'note' });
  rentSec.append(rentSeg.el, rentNote);
  const income = simpleChart({ kind: 'bars', fmt: moneyK, aria: 'Income over the last 14 days', height: 48 });
  const incomeNote = h('p', { class: 'note' });
  const moveOut = h('p', { class: 'note' });
  const occupants = h('ul', { class: 'people-list' });
  const jumpBtn = button('Show in tower', () => ctx.jumpToRoom(roomId, false), { icon: icon('jump', 'icon sm') });
  const demoBtn = button('Demolish', async () => {
    const r = ctx.sim().query.room(roomId);
    if (!r) return;
    // refused up front (the game is over): say why instead of asking to confirm
    if (!ctx.sim().check({ type: 'demolishRoom', roomId }).ok) { app.run({ type: 'demolishRoom', roomId }, 'ui'); return; }
    const name = r.name || ROOM_DEFS[r.kind].name;
    const refund = Math.round(r.cost * 0.4);
    const ok = await ctx.confirm({
      title: `Demolish ${name}?`,
      body: `Its tenants will move out. You get back about ${money(refund)} (40% of what it cost).${keptFloorNote(ctx.sim().query.demolishKeeps('room', roomId))} You can undo this for one game day.`,
      confirmLabel: 'Demolish', danger: true,
    });
    if (ok && app.run({ type: 'demolishRoom', roomId }, 'ui').ok) app.setView({ selection: null });
  }, { danger: true, icon: icon('demolish', 'icon sm') });
  const actions = h('div', { class: 'actions' }, jumpBtn, demoBtn);

  const satSec = section('Satisfaction', satMeter.el, satNote, parts);
  const probSec = section('Problems and fixes', problems);
  const rentSecW = section('Rent', rentSec);
  const rentHead = rentSecW.querySelector('.sec-title')!;
  const refit = createRefitBlock(ctx);
  const refitSec = section('Fit-out', refit.el);
  const incSec = section('Income, last 14 days', income.el, incomeNote);
  const occSec = section('Who is here', occupants);
  root.append(h('div', { class: 'insp-title' }, title), sub, status, satSec, probSec, rentSecW, refitSec, incSec, moveOut, occSec, actions);

  function show(id: number): void {
    roomId = id;
    root.querySelectorAll('[data-sig]').forEach((n) => { (n as HTMLElement & { _sig?: string })._sig = undefined; });
    refresh();
  }

  function refresh(): void {
    const rep = ctx.sim().query.roomReport(roomId);
    if (!rep) { ctx.select(null); return; }
    const { room, def } = rep;
    if (document.activeElement !== title) title.value = room.name;
    kindName = def.name;
    setText(sub, `${floorLabel(room.floor)}${room.h > 1 ? ` to ${floorLabel(room.floor + room.h - 1)}` : ''} · ${room.w} wide`);
    patch(status, `${rep.tenant?.name}|${rep.reachable}|${room.closedUntil > app.sim.state.tick}|${room.dirty}`, () => [
      rep.tenant ? badge(`Tenant: ${rep.tenant.name}${rep.tenant.notice ? ' (gave notice)' : ''}`, rep.tenant.notice ? 'warn' : 'good') : (def.rentable || def.hotel ? badge('Vacant', 'warn') : null),
      rep.reachable ? badge('Reachable', 'dim') : badge('Cut off from the street', 'bad'),
      room.closedUntil > app.sim.state.tick ? badge(`Closed: ${room.closedReason || 'out of use'}`, 'bad') : null,
      room.dirty ? badge('Needs cleaning', 'warn') : null,
    ]);
    const hasSat = def.rentable || def.hotel || def.commercial;
    satSec.hidden = !hasSat;
    if (hasSat) {
      satMeter.set(rep.satisfaction);
      const threshold = RENT_THRESHOLD[room.rent];
      let worst = rep.breakdown[0];
      for (const b of rep.breakdown) if (!worst || b.weight * (100 - b.value) > worst.weight * (100 - worst.value)) worst = b;
      const drag = worst ? Math.round(worst.weight * (100 - worst.value)) : 0;
      const keep = rep.satisfaction >= threshold;
      const lead = def.rentable ? `${keep ? 'Safe' : 'At risk'}: tenants at the ${RENT_LABEL[room.rent]} level leave if satisfaction stays under ${threshold}. `
        : def.hotel ? `${keep ? 'Booking well' : 'Booking slowly'}: guests at the ${RENT_LABEL[room.rent]} level book less often while satisfaction is under ${threshold}. `
          : `Happier customers come back more often; ${RENT_LABEL[room.rent]} prices ${room.rent === 'budget' || room.rent === 'fair' ? 'please them' : 'put some of them off'}. `;
      setText(satNote, lead +
        (worst && drag >= 4 ? `Biggest drag: ${worst.label.toLowerCase()}, costing about ${drag} points.` : 'Nothing is dragging it down much.'));
      patch(parts, rep.breakdown.map((b) => `${b.key}${Math.round(b.value)}`).join(','), () => rep.breakdown.map((b) => {
        const help = PART_HELP[b.key];
        const m = meter({ label: b.label });
        m.set(b.value);
        const fix = b.key === 'amenities' && def.wants.length ? `Wants ${def.wants.map((a) => AMENITY_TEXT[a]).join(', ')}.` : help.fix;
        const row = h('div', { class: `part ${b.value < 50 ? 'weak' : ''}`, tabindex: 0 }, h('span', { class: 'part-name', text: b.label }), m.el,
          h('span', { class: 'part-weight', text: `${Math.round(b.weight * 100)}%` }));
        tip(row, h('div', { class: 'tip-rich' }, h('strong', { class: 'tip-title', text: b.label }), h('p', { text: `${help.what}. It makes up ${Math.round(b.weight * 100)}% of the score.` }), b.value < 60 ? h('p', { class: 'tip-warn', text: `Fix: ${fix}` }) : h('p', { text: 'Looks fine.' })));
        return row;
      }));
    }
    patch(problems, rep.problems.map((p) => p.code + p.text).join('|'), () => (rep.problems.length
      ? rep.problems.map((p) => h('li', { class: `problem ${p.code}` }, icon('warning', 'icon sm'), h('div', {}, h('strong', { text: p.text }), h('span', { class: 'fix', text: PROBLEM_FIX[p.code] }))))
      : [h('li', { class: 'ok' }, icon('check', 'icon sm'), 'No problems right now.')]));
    // the same rooms setRent (and the Rent brush) accepts: rent for homes, offices and hotels, prices for shops and food
    const priced = def.rentable || def.hotel || def.commercial;
    const rentable = def.rentable || def.hotel;
    rentSecW.hidden = !priced;
    if (priced) {
      rentSeg.set(room.rent);
      setText(rentHead, rentable ? 'Rent' : 'Prices');
      setAttr(rentSeg.el, 'aria-label', rentable ? 'Rent level' : 'Price level');
      const unit = def.hotel ? 'per night' : def.rentable ? 'per week' : 'per sale';
      const now = Math.round(priceOf(room));
      setText(rentNote, rentable
        ? `Now ${money(now)} ${unit} (Fair base ${money(Math.round(def.price))}). Higher levels earn more but need happier tenants; lower levels fill faster.`
        : `Now ${money(now)} ${unit} (Fair base ${money(Math.round(def.price))}). Higher prices earn more per sale but draw fewer customers; lower prices bring more in.`);
    }
    refit.update(roomId);
    refitSec.hidden = refit.el.hidden;
    incSec.hidden = !priced;
    income.update({ values: rep.incomeHistory, labels: rep.incomeHistory.map((_, i) => (i === rep.incomeHistory.length - 1 ? 'Today' : `${rep.incomeHistory.length - 1 - i} days ago`)) });
    setText(incomeNote, `About ${money(rep.weeklyIncomeEstimate)} a week at the current setup.`);
    const lm = rep.lastMoveOut;
    moveOut.hidden = !lm;
    if (lm) setText(moveOut, `Last move-out (${tickLabel(lm.tick)}): ${lm.tenant}. ${lm.text}`);
    const memberIds = room.members.slice(0, 12);
    patch(occupants, memberIds.map((id) => { const p = ctx.sim().query.person(id); return p ? `${id}:${p.loc === 'room' ? 1 : 0}:${moodBand(p.mood)}` : `${id}:x`; }).join(',') + room.members.length, () => {
      const rows = memberIds.map((id) => {
        const p = ctx.sim().query.person(id);
        if (!p) return null;
        const band = moodBand(p.mood);
        const face = moodFace(band, 'icon sm');
        face.style.color = `var(--mood-${band})`;
        const b = h('button', { class: 'person-row', type: 'button', 'aria-label': `Select ${p.role} ${id}, mood ${Math.round(p.mood)} ${band}` }, face,
          h('span', { class: 'pr-name', text: `${p.role[0]!.toUpperCase()}${p.role.slice(1)} #${id}` }), h('span', { class: 'pr-sub', text: p.loc === 'room' && p.room === roomId ? 'here' : p.loc === 'offsite' ? 'out' : 'on the move' }), h('span', { class: 'num', text: String(Math.round(p.mood)) }));
        b.addEventListener('click', () => ctx.select({ kind: 'person', id }));
        return h('li', {}, b);
      });
      if (room.members.length > 12) rows.push(h('li', { class: 'more', text: `and ${num(room.members.length - 12)} more` }));
      if (!rows.length) rows.push(h('li', { class: 'more', text: rep.tenant || def.commercial ? 'Nobody based here right now.' : 'Nobody is based here.' }));
      return rows;
    });
    occSec.hidden = !(def.rentable || def.hotel || room.members.length > 0);
    toggleClass(root, 'is-closed', room.closedUntil > app.sim.state.tick);
    setAttr(root, 'data-room', String(roomId));
  }

  return { el: root, show, refresh, title: () => kindName };
}
