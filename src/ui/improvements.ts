// The Improvements panel: everything late-game money can buy, in one place. Civic projects as cards,
// a refit summary (with a one-tier-everywhere shortcut) and a modernisation row for every lift.
import type { CommissionInfo, Improvements } from '../sim';
import type { SheetPanel, UICtx } from './ctx';
import { h, patch, setText } from './dom';
import { floorLabel, money, moneyK, num, plural, TIER_NAME } from './format';
import { icon } from './icons';
import { badge, button, meter, section } from './widgets';
import { CONFIRM_SHARE, improvementsOf, upgradeRow, upgradeStatus } from './upgrades';

/** What a project card's button says, and whether it can be pressed. Pure, for tests. */
export function commissionState(c: CommissionInfo): { label: string; tone: 'good' | 'warn' | 'bad' | 'info' | 'dim'; canBuy: boolean; reason: string } {
  if (c.built) return { label: 'Built', tone: 'good', canBuy: false, reason: 'Already in your tower.' };
  if (c.locked) return { label: `Charter ${c.charter}`, tone: 'dim', canBuy: false, reason: `Unlocks with charter ${c.charter}.` };
  if (!c.affordable) return { label: 'Not enough cash', tone: 'warn', canBuy: false, reason: `You need ${money(c.cost)}.` };
  return { label: 'Available', tone: 'info', canBuy: true, reason: '' };
}

export interface Opportunities { projects: number; refitRooms: number; refitCost: number; lifts: number }

/** The headline numbers: how many things the player could buy now, from an improvements() report. */
export function opportunities(imp: Improvements): Opportunities {
  const projects = imp.commissions.filter((c) => !c.built && !c.locked && c.affordable).length;
  const lifts = imp.shafts.filter((s) => (s.drive.nextCost !== null && !s.drive.reason) || (s.cabin.nextCost !== null && !s.cabin.reason)).length;
  return { projects, refitRooms: imp.refit.eligible, refitCost: imp.refit.costOneTierAll, lifts };
}

export function createImprovementsSheet(ctx: UICtx): SheetPanel {
  const { app } = ctx;
  const summary = h('div', { class: 'imp-summary', 'data-testid': 'imp-summary' });
  const cards = h('div', { class: 'imp-cards' });
  const refitBox = h('div', { class: 'imp-refit' });
  const liftList = h('ul', { class: 'imp-lifts' });
  const el = h('div', { class: 'sheet-body improvements' },
    summary,
    section('Civic projects', h('p', { class: 'note', text: 'One-off commissions that raise your reputation and draw the city to your door. Paid once, kept for good.' }), cards),
    section('Room refits', refitBox),
    section('Lift modernisation', h('p', { class: 'note', text: 'A faster drive or a roomier cabin, priced per car and applied to every car in the shaft. Each level adds 15% to that shaft\'s weekly upkeep.' }), liftList));

  /** Rooms that can take one more tier right now (no charter or cash problem of their own). */
  function eligibleIds(): number[] {
    const q = ctx.sim().query;
    const out: number[] = [];
    for (const r of ctx.sim().state.rooms) {
      const i = q.refit(r.id);
      if (i && i.nextCost !== null && !i.locked) out.push(r.id);
    }
    return out;
  }

  async function refitAll(): Promise<void> {
    const ids = eligibleIds();
    if (!ids.length) return;
    const check = ctx.sim().check({ type: 'refitRooms', roomIds: ids });
    if (!check.ok) { ctx.toast(check.text, 'warn'); return; }
    const ok = await ctx.confirm({ title: `Refit ${plural(ids.length, 'room')}?`, body: `Every eligible room goes up one tier for ${money(check.cost)} in total. It cannot be undone. To choose rooms yourself, use the Tower overview.`, confirmLabel: 'Refit them all' });
    if (!ok) return;
    app.run({ type: 'refitRooms', roomIds: ids }, 'ui');
    improvementsOf(ctx, true);
    refresh();
  }

  function refresh(): void {
    const imp = improvementsOf(ctx);
    const s = ctx.sim().state;
    const opp = opportunities(imp);

    patch(summary, `${opp.projects}|${opp.refitRooms}|${opp.refitCost}|${opp.lifts}|${Math.round(s.cash)}|${s.charter.level}`, () => [
      h('div', { class: 'imp-sum' }, h('strong', { class: 'num', text: String(opp.projects) }), h('span', { text: opp.projects === 1 ? 'civic project you can afford' : 'civic projects you can afford' })),
      h('div', { class: 'imp-sum' }, h('strong', { class: 'num', text: num(opp.refitRooms) }), h('span', { text: `rooms can be refitted (${moneyK(opp.refitCost)} for one tier everywhere)` })),
      h('div', { class: 'imp-sum' }, h('strong', { class: 'num', text: String(opp.lifts) }), h('span', { text: opp.lifts === 1 ? 'lift can be modernised' : 'lifts can be modernised' })),
      h('div', { class: 'imp-sum cash' }, h('strong', { class: 'num', text: money(Math.round(s.cash)) }), h('span', { text: 'in the bank' })),
    ]);

    // civic cards
    patch(cards, imp.commissions.map((c) => `${c.id}${c.built}${c.locked}${c.affordable}`).join('|'), () => imp.commissions.map((c) => {
      const st = commissionState(c);
      const b = button(c.built ? 'Built' : `Commission · ${moneyK(c.cost)}`, async () => {
        if (c.cost >= ctx.sim().state.cash * CONFIRM_SHARE) {
          const ok = await ctx.confirm({ title: `Commission ${c.name}?`, body: `${c.effect}. It costs ${money(c.cost)}, one time, and cannot be undone.`, confirmLabel: 'Commission it' });
          if (!ok) return;
        }
        app.run({ type: 'commission', project: c.id }, 'ui');
        improvementsOf(ctx, true);
        refresh();
      }, { primary: st.canBuy, icon: c.built ? icon('check', 'icon sm') : undefined });
      b.disabled = !st.canBuy;
      b.dataset['testid'] = `commission-${c.id}`;
      return h('article', { class: `imp-card ${c.built ? 'built' : c.locked ? 'locked' : ''}`, 'data-id': c.id },
        h('div', { class: 'imp-card-head' }, h('h4', { text: c.name }), badge(st.label, st.tone)),
        h('p', { class: 'imp-effect', text: c.effect }),
        h('p', { class: 'note', text: c.description }),
        h('div', { class: 'imp-card-foot' }, h('span', { class: 'num imp-cost', text: money(c.cost) }), h('span', { class: 'dim', text: `charter ${c.charter}` }), b),
        !st.canBuy && !c.built ? h('p', { class: 'upg-reason', text: st.reason }) : null);
    }));

    // refit summary
    const r = imp.refit;
    patch(refitBox, `${r.eligible}|${r.byTier.join(',')}|${r.costOneTierAll}|${s.charter.level}`, () => {
      if (r.eligible === 0) return [h('p', { class: 'empty', text: 'No rooms can be refitted yet. Rentable, hotel and shop rooms can.' })];
      const rows = r.byTier.map((n, t) => {
        const m = meter({ label: `Rooms at ${TIER_NAME[Math.min(t, TIER_NAME.length - 1)]}`, max: Math.max(1, r.eligible) });
        m.set(n, num(n));
        return h('div', { class: 'tier-row' }, h('span', { class: 'tier-label', text: `Tier ${t}: ${TIER_NAME[Math.min(t, TIER_NAME.length - 1)]}` }), m.el);
      });
      const allBtn = button(`Refit every eligible room one tier · ${moneyK(r.costOneTierAll)}`, () => { void refitAll(); }, { primary: true, icon: icon('plus', 'icon sm') });
      allBtn.dataset['testid'] = 'refit-all';
      allBtn.disabled = r.costOneTierAll <= 0;
      const open = button('Choose rooms in the overview', () => ctx.openSheet('overview'), { cls: 'ghost' });
      return [
        h('p', { class: 'note', text: 'Each tier adds 4 satisfaction, about 6% more rent or takings, and a bigger room. Tier 1, 2 and 3 unlock with charters 3, 4 and 5 and cost 35%, 90% and 200% of the room\'s build price.' }),
        h('div', { class: 'tiers' }, ...rows),
        h('div', { class: 'actions' }, allBtn, open),
        r.costOneTierAll <= 0 ? h('p', { class: 'note', text: s.charter.level < 3 ? 'Refits unlock with charter 3.' : 'Nothing more can be refitted until the next charter.' }) : null,
      ];
    });

    // lifts
    patch(liftList, imp.shafts.map((x) => `${x.shaftId}.${x.drive.level}.${x.cabin.level}.${x.drive.affordable}.${x.cabin.affordable}.${x.drive.reason}.${x.cabin.reason}`).join('|'), () => (imp.shafts.length
      ? imp.shafts.map((x) => {
        const sh = ctx.sim().query.shaft(x.shaftId);
        const go = h('button', { class: 'link-btn', type: 'button' }, icon('jump', 'icon xs'), x.name);
        go.addEventListener('click', () => { ctx.jumpToShaft(x.shaftId, true); ctx.closeSheet(); });
        return h('li', { class: 'imp-lift', 'data-shaft': x.shaftId },
          h('div', { class: 'imp-lift-head' }, go, h('span', { class: 'dim', text: sh ? `${floorLabel(sh.bottom)} to ${floorLabel(sh.top)} · ${x.capacity} riders per car` : '' })),
          h('div', { class: 'upg-rows' }, upgradeRow(ctx, x.shaftId, x.drive, refresh), upgradeRow(ctx, x.shaftId, x.cabin, refresh)));
      })
      : [h('li', { class: 'empty', text: 'No lifts yet.' })]));
    void upgradeStatus; void setText;
  }

  return { el, title: 'Improvements', refreshMs: 1000, onOpen: () => { improvementsOf(ctx, true); refresh(); }, refresh };
}
