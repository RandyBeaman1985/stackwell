// Ledger sheet: today / week / lifetime by category, 28-day and 52-week charts, weekly estimates.
import type { LedgerCategory, LedgerPeriod, Money } from '../sim';
import { flowChart, simpleChart } from './charts';
import type { SheetPanel, UICtx } from './ctx';
import { h, patch, setText } from './dom';
import { money, moneyK, signedMoney } from './format';
import { section, segmented } from './widgets';

const LABEL: Record<LedgerCategory, string> = {
  rent: 'Rent', hotel: 'Hotel nights', sales: 'Shop and food sales', gym: 'Gym memberships', tickets: 'Concert tickets', parking: 'Parking fees',
  clinic: 'Clinic visits', refund: 'Demolition refunds', construction: 'Construction', upkeep: 'Upkeep and wages', damage: 'Incident damage', cheat: 'Debug money',
};
const ORDER: LedgerCategory[] = ['rent', 'hotel', 'sales', 'gym', 'tickets', 'parking', 'clinic', 'refund', 'construction', 'upkeep', 'damage', 'cheat'];

type Range = 'today' | 'week' | 'lifetime';
type Span = 'days' | 'weeks';

export function createLedgerSheet(ctx: UICtx): SheetPanel {
  let range: Range = 'week';
  let span: Span = 'days';
  const est = h('div', { class: 'est-cards' });
  const rangeSeg = segmented<Range>('Period', [{ value: 'today', label: 'Today' }, { value: 'week', label: 'This week' }, { value: 'lifetime', label: 'Lifetime' }], (v) => { range = v; rangeSeg.set(v); refresh(); });
  const table = h('table', { class: 'tbl ledger-tbl' });
  const tableWrap = h('div', { class: 'tbl-wrap' }, table);
  const flow = flowChart({ slots: 28, fmt: moneyK, aria: 'Income and costs per period, with net as a line', height: 140 });
  const cash = simpleChart({ slots: 28, kind: 'line', fmt: moneyK, aria: 'Cash at the end of each period', height: 70, zeroBase: false });
  const spanSeg = segmented<Span>('Chart span', [{ value: 'days', label: '28 days' }, { value: 'weeks', label: '52 weeks' }], (v) => { span = v; spanSeg.set(v); refresh(); });
  const chartNote = h('p', { class: 'note' });
  rangeSeg.set(range); spanSeg.set(span);

  const el = h('div', { class: 'sheet-body ledger two-col' },
    h('div', { class: 'col' }, section('Where the money goes', rangeSeg.el, tableWrap), section('Next week, at the current build', est)),
    h('div', { class: 'col' }, section('History', spanSeg.el, h('h4', { class: 'mini', text: 'Income above the line, costs below, net as the line' }), flow.el, h('h4', { class: 'mini', text: 'Cash at the end of each period' }), cash.el, chartNote)),
  );

  function refresh(): void {
    const rep = ctx.sim().query.ledger();
    const m: Money = rep[range];
    const rows = ORDER.filter((c) => m[c] !== 0 || (c !== 'cheat' && c !== 'damage'));
    let inc = 0, exp = 0;
    for (const c of ORDER) { if (m[c] > 0) inc += m[c]; else exp -= m[c]; }
    patch(table, `${range}|${rows.map((c) => m[c]).join(',')}`, () => [
      h('thead', {}, h('tr', {}, h('th', { text: 'Category' }), h('th', { class: 'r', text: 'Amount' }))),
      h('tbody', {}, rows.map((c) => h('tr', { class: m[c] < 0 ? 'cost' : m[c] > 0 ? 'inc' : 'zero' },
        h('th', { scope: 'row', text: LABEL[c] }), h('td', { class: 'r num', text: m[c] === 0 ? '–' : `${m[c] > 0 ? '+' : '−'}${money(Math.abs(m[c]))}` })))),
      h('tfoot', {}, h('tr', {}, h('th', { scope: 'row', text: 'Net' }), h('td', { class: `r num ${inc - exp >= 0 ? 'up' : 'down'}`, text: `${inc - exp >= 0 ? '+' : '−'}${money(Math.abs(inc - exp))}` }))),
    ]);
    const net = rep.weeklyRent - rep.weeklyUpkeep;
    patch(est, `${rep.weeklyRent}|${rep.weeklyUpkeep}`, () => [
      h('div', { class: 'est' }, h('span', { class: 'est-k', text: 'Rent coming in' }), h('span', { class: 'est-v num up', text: `+${money(rep.weeklyRent)}` })),
      h('div', { class: 'est' }, h('span', { class: 'est-k', text: 'Upkeep going out' }), h('span', { class: 'est-v num down', text: `−${money(rep.weeklyUpkeep)}` })),
      h('div', { class: 'est total' }, h('span', { class: 'est-k', text: 'Rent minus upkeep' }), h('span', { class: `est-v num ${net >= 0 ? 'up' : 'down'}`, text: `${signedMoney(net)} a week` })),
      h('p', { class: 'note', text: 'Rent is collected on Monday at 06:00. Shop, hotel and ticket sales are on top of this.' }),
    ]);
    const periods: LedgerPeriod[] = span === 'days' ? rep.days : rep.weeks;
    const labels = periods.map((p) => (span === 'days' ? `Day ${p.index + 1}` : `Week ${p.index}`));
    flow.update({ values: periods.map((p) => p.net), labels }, { income: periods.map((p) => p.income), expense: periods.map((p) => p.expense) });
    cash.update({ values: periods.map((p) => p.cash), labels });
    setText(chartNote, periods.length ? `Showing the last ${periods.length} completed ${span === 'days' ? 'days' : 'weeks'}. Hover or use the arrow keys on a chart for exact values.` : 'No completed days yet. The first full day closes at midnight.');
  }
  return { el, title: 'Ledger', refreshMs: 1500, onOpen: refresh, refresh };
}
