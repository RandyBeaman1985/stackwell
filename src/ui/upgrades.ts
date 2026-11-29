// Late-game spending controls shared by the inspectors, the overview and the Improvements panel:
// room refits, lift modernisation (drive and cabin) and civic commissions.
import type { Improvements, RefitInfo, ShaftUpgradeInfo } from '../sim';
import { ROOM_DEFS } from '../sim';
import type { UICtx } from './ctx';
import { h, patch, setText } from './dom';
import { money, moneyK, TIER_NAME } from './format';
import { icon } from './icons';
import { button, pips } from './widgets';

/** improvements() walks every room and shaft: share one result for a moment instead of asking at 4 Hz. */
export function improvementsOf(ctx: UICtx, force = false): Improvements {
  const s = ctx.sim().state;
  const key = `${s.tick >> 5}:${Math.round(s.cash)}:${s.rooms.length}:${s.shafts.length}:${s.charter.level}:${s.commissions.length}`;
  const memo = (ctx as UICtx & { _imp?: { key: string; sim: unknown; value: Improvements } })._imp;
  if (!force && memo && memo.key === key && memo.sim === ctx.sim()) return memo.value;
  const value = ctx.sim().query.improvements();
  (ctx as UICtx & { _imp?: unknown })._imp = { key, sim: ctx.sim(), value };
  return value;
}

/** Spend confirmation threshold: ask first when a purchase is this big a bite of the cash. */
export const CONFIRM_SHARE = 0.25;

// ───────────────────────────── room refit ─────────────────────────────

export interface Block { el: HTMLElement; update(id: number): void }

/** Why the next tier cannot be bought, in the sim's own words, or a friendly line when it simply is not available. */
export function refitStatus(info: RefitInfo, cashText = 'You cannot afford this tier yet.'): { state: 'max' | 'ok' | 'blocked'; text: string } {
  if (info.nextCost === null) return { state: 'max', text: 'Fully refitted: there is nothing more to buy for this room.' };
  if (info.reason) return { state: 'blocked', text: info.reason };
  // the sim's reason covers charters and room types; cash is checked when you press the button, so say it here too
  if (!info.affordable) return { state: 'blocked', text: cashText };
  return { state: 'ok', text: '' };
}

export function createRefitBlock(ctx: UICtx): Block {
  const { app } = ctx;
  const pipHost = h('div', { class: 'tier-head' });
  const next = h('div', { class: 'upg-next' });
  const note = h('p', { class: 'note' });
  const host = h('div', { class: 'upg' }, pipHost, next, note);
  let id = -1;
  const btnHost = h('div', { class: 'actions' });
  host.insertBefore(btnHost, note);

  function update(roomId: number): void {
    id = roomId;
    const info = ctx.sim().query.refit(roomId);
    host.hidden = !info;
    if (!info) return;
    const st = refitStatus(info, !info.affordable && !info.reason ? ctx.sim().check({ type: 'refitRooms', roomIds: [roomId] }).text : undefined);
    patch(pipHost, `${info.tier}/${info.maxTier}`, () => [
      pips(info.tier, info.maxTier, 'Fit-out'),
      h('span', { class: 'tier-name', text: TIER_NAME[Math.min(info.tier, TIER_NAME.length - 1)]! }),
      h('span', { class: 'dim', text: `Tier ${info.tier} of ${info.maxTier}` }),
    ]);
    patch(next, `${info.tier}|${info.nextCost}|${info.effects.join(',')}`, () => (info.nextCost === null ? [] : [
      h('p', { class: 'upg-line' }, h('strong', { text: `Tier ${info.tier + 1}: ${TIER_NAME[Math.min(info.tier + 1, TIER_NAME.length - 1)]!}` }), h('span', { class: 'num', text: ` · ${money(info.nextCost)}` }),
        info.locked && info.needsCharter ? h('span', { class: 'dim', text: ` · needs charter ${info.needsCharter}` }) : null),
      h('ul', { class: 'effects' }, ...info.effects.map((e) => h('li', {}, icon('check', 'icon xs'), e))),
    ]));
    patch(btnHost, `${info.tier}|${info.nextCost}|${info.locked}|${info.affordable}|${st.state}`, () => {
      if (st.state === 'max') return [];
      const b = button(`Refit to tier ${info.tier + 1} · ${moneyK(info.nextCost ?? 0)}`, async () => {
        const cost = info.nextCost ?? 0;
        if (cost >= ctx.sim().state.cash * CONFIRM_SHARE) {
          const ok = await ctx.confirm({ title: 'Refit this room?', body: `Tier ${info.tier + 1} costs ${money(cost)}, a big share of your cash, and cannot be undone.`, confirmLabel: 'Refit' });
          if (!ok) return;
        }
        app.run({ type: 'refitRooms', roomIds: [id] }, 'ui');
        update(id);
      }, { primary: true, icon: icon('plus', 'icon sm') });
      b.dataset['testid'] = 'refit-one';
      b.disabled = st.state !== 'ok';
      return [b];
    });
    setText(note, st.state === 'ok' ? 'Each tier adds to the one before. Refits cannot be undone.' : st.text);
    note.dataset['state'] = st.state;
  }
  return { el: host, update };
}

// ───────────────────────────── lift upgrades ─────────────────────────────

export function upgradeStatus(u: ShaftUpgradeInfo, cashText = 'You cannot afford this upgrade yet.'): { state: 'max' | 'ok' | 'blocked'; text: string } {
  if (u.nextCost === null) return { state: 'max', text: 'Fully modernised.' };
  if (u.reason) return { state: 'blocked', text: u.reason };
  if (!u.affordable) return { state: 'blocked', text: cashText };
  return { state: 'ok', text: '' };
}

const PART_TEXT = { drive: { title: 'Drive' }, cabin: { title: 'Cabin' } } as const;

/** One drive/cabin row. Used in the lift inspector and the Improvements panel. */
export function upgradeRow(ctx: UICtx, shaftId: number, u: ShaftUpgradeInfo, after: () => void): HTMLElement {
  const st = upgradeStatus(u, !u.affordable && !u.reason && u.nextCost !== null ? ctx.sim().check({ type: 'upgradeShaft', shaftId, part: u.part }).text : undefined);
  const t = PART_TEXT[u.part];
  const b = button(st.state === 'max' ? 'Done' : `Upgrade · ${moneyK(u.nextCost ?? 0)}`, async () => {
    const cost = u.nextCost ?? 0;
    if (cost >= ctx.sim().state.cash * CONFIRM_SHARE) {
      const ok = await ctx.confirm({ title: `Modernise the ${t.title.toLowerCase()}?`, body: `Level ${u.level + 1} costs ${money(cost)} (every car in the shaft) and cannot be undone.`, confirmLabel: 'Upgrade' });
      if (!ok) return;
    }
    ctx.app.run({ type: 'upgradeShaft', shaftId, part: u.part }, 'ui');
    improvementsOf(ctx, true);
    after();
  }, { cls: 'sm', primary: st.state === 'ok' });
  b.disabled = st.state !== 'ok';
  b.dataset['testid'] = `upgrade-${u.part}`;
  b.dataset['part'] = u.part;
  return h('div', { class: `upg-row ${st.state}`, 'data-part': u.part },
    h('div', { class: 'upg-title' }, h('strong', { text: t.title }), pips(u.level, u.maxLevel, `${t.title} level`)),
    h('div', { class: 'upg-body' },
      h('span', { class: 'upg-effect', text: st.state === 'max' ? 'All levels fitted' : u.effect }),
      st.state === 'blocked' ? h('span', { class: 'upg-reason', text: st.text }) : null),
    b);
}

export function createShaftUpgradeBlock(ctx: UICtx): Block {
  const host = h('div', { class: 'upg' });
  const specLine = h('p', { class: 'note' });
  const rows = h('div', { class: 'upg-rows' });
  host.append(specLine, rows);
  function update(shaftId: number): void {
    const imp = improvementsOf(ctx);
    const e = imp.shafts.find((x) => x.shaftId === shaftId);
    host.hidden = !e;
    if (!e) return;
    const base = ROOM_DEFS[ctx.sim().query.shaft(shaftId)?.kind ?? 'lift_local'].lift;
    const pct = base ? Math.round((e.speed / base.speed) * 100) : 100;
    setText(specLine, `Now: cars carry ${e.capacity} riders and run at ${pct}% of the standard speed. Each level adds 15% to the shaft's weekly upkeep.`);
    patch(rows, `${e.drive.level}.${e.drive.nextCost}.${e.drive.reason}.${e.cabin.level}.${e.cabin.nextCost}.${e.cabin.reason}.${e.drive.affordable}.${e.cabin.affordable}`, () => [
      upgradeRow(ctx, shaftId, e.drive, () => update(shaftId)),
      upgradeRow(ctx, shaftId, e.cabin, () => update(shaftId)),
    ]);
  }
  return { el: host, update };
}
