// Lantern Night: the festival panel (booked date, countdown, live score with its four weighted components,
// medal thresholds, tips), the corner chip that opens it, and the result ceremony.
import type { LanternGrade, LanternReport } from '../sim';
import type { Panel, SheetPanel, UICtx } from './ctx';
import { ticker } from './ctx';
import { h, patch, setStyle, setText, toggleClass } from './dom';
import { countdownText, dateLabel, GRADE_LABEL, floorLabel } from './format';
import { icon } from './icons';
import { badge, button, meter, section } from './widgets';
import { tidyMoney } from '../app/money';

const GRADE_TONE: Record<LanternGrade, 'dim' | 'warn' | 'info' | 'good'> = { none: 'dim', bronze: 'warn', silver: 'info', gold: 'good' };

/** The grade a score earns, from the thresholds the sim reports. Pure, for the track and tests. */
export function gradeFor(raw: number, t: { bronze: number; silver: number; gold: number }): LanternGrade {
  const score = Math.round(raw); // the number the player sees decides the grade
  return score >= t.gold ? 'gold' : score >= t.silver ? 'silver' : score >= t.bronze ? 'bronze' : 'none';
}

/** One line for the chip and the sheet header. */
export function lanternHeadline(r: LanternReport, nowTick: number): string {
  switch (r.phase) {
    case 'preparing': return `Lantern Night in ${countdownText(r.startsAt !== null ? r.startsAt - nowTick : r.startsIn)}`;
    case 'live': return `Lantern Night is on: ${countdownText((r.endsAt ?? nowTick) - nowTick)} left`;
    case 'ready': return 'Lantern Night: being booked';
    case 'done': return r.passed ? `Lantern Night: ${GRADE_LABEL[r.bestGrade]}` : 'Lantern Night: next try pending';
    default: return 'Lantern Night: not yet';
  }
}

export const lanternVisible = (r: LanternReport): boolean => r.phase === 'ready' || r.phase === 'preparing' || r.phase === 'live';

function jumpToTip(ctx: UICtx, tip: LanternReport['tips'][number]): void {
  if (tip.roomId >= 0 && ctx.sim().query.room(tip.roomId)) { ctx.jumpToRoom(tip.roomId, true); ctx.closeSheet(); return; }
  if (tip.shaftId >= 0 && ctx.sim().query.shaft(tip.shaftId)) { ctx.jumpToShaft(tip.shaftId, true); ctx.closeSheet(); return; }
  if (tip.floor !== null) { ctx.jumpTo(tip.floor, 60); ctx.closeSheet(); }
}

// ───────────────────────────── the sheet ─────────────────────────────

export function createLanternSheet(ctx: UICtx): SheetPanel {
  const headline = h('h3', { class: 'lt-headline' });
  const when = h('p', { class: 'lt-when' });
  const sub = h('p', { class: 'note' });
  const status = h('section', { class: 'lt-status' }, headline, when, sub);

  const scoreNum = h('span', { class: 'lt-score-num num' });
  const gradeBadge = h('span', { class: 'lt-grade' });
  const trackFill = h('span', { class: 'lt-fill' });
  const marks = h('div', { class: 'lt-marks' });
  const track = h('div', { class: 'lt-track', role: 'meter', 'aria-label': 'Live Lantern Night score', 'aria-valuemin': 0, 'aria-valuemax': 100 }, trackFill, marks);
  const scoreNote = h('p', { class: 'note' });
  const scoreBox = h('div', { class: 'lt-score' }, h('div', { class: 'lt-score-head' }, scoreNum, h('span', { class: 'dim', text: 'of 100' }), gradeBadge), track, scoreNote);

  const comps = h('div', { class: 'lt-comps' });
  const tipsList = h('ul', { class: 'lt-tips' });
  const hours = h('div', { class: 'pill-row lt-samples' });
  const history = h('p', { class: 'note' });
  const goCharter = button('Open the charter panel', () => ctx.openSheet('charter'), { cls: 'sm' });

  const el = h('div', { class: 'sheet-body lantern', 'data-testid': 'lantern-sheet' },
    status,
    section('Live score', scoreBox, hours),
    section('What the score is made of', comps),
    section('What to fix first', tipsList),
    history, h('div', { class: 'actions' }, goCharter));

  let built = '';
  const bars: Record<string, { m: ReturnType<typeof meter>; detail: HTMLElement; pts: HTMLElement }> = {};

  function refresh(): void {
    const sim = ctx.sim();
    const r = sim.query.lantern();
    const tick = sim.state.tick;
    setText(headline, lanternHeadline(r, tick));
    toggleClass(el, 'is-locked', r.phase === 'locked');
    goCharter.hidden = r.phase !== 'locked';
    switch (r.phase) {
      case 'locked':
        setText(when, 'Not booked yet');
        setText(sub, 'Lantern Night is the final charter requirement. Meet the other charter 6 requirements first, then the city books a Saturday for you.');
        break;
      case 'ready':
        setText(when, 'The city is about to book a date');
        setText(sub, 'The first Saturday at least three days away will be announced shortly. Your score below already counts as if it were tonight.');
        break;
      case 'preparing':
        setText(when, `Booked: ${r.startsAt !== null ? dateLabel(r.startsAt) : '?'}`);
        setText(sub, `Starts in ${countdownText(r.startsIn > 0 && r.startsAt !== null ? r.startsAt - tick : r.startsIn)}. It runs 18:00 to 23:00 and is scored every hour; the final score is the average. Use the days before to fix what is below.`);
        break;
      case 'live':
        setText(when, 'Live now');
        setText(sub, `Ends in ${countdownText((r.endsAt ?? tick) - tick)}. Hourly samples so far: ${r.samples.length ? r.samples.map((s) => Math.round(s)).join(', ') : 'none yet'}.`);
        break;
      default:
        setText(when, r.passed ? `Earned: ${GRADE_LABEL[r.bestGrade]}` : r.lastScore !== null ? `Last night: ${GRADE_LABEL[r.lastGrade]}, ${r.lastScore}` : 'No festival yet');
        setText(sub, r.passed ? 'The festival is a happy memory. Charter 6 is yours.' : 'The city will try again on a later Saturday, with at least three days notice. Nothing is lost.');
    }

    // score + track
    const score = Math.round(r.score);
    setText(scoreNum, String(score));
    const g = gradeFor(r.score, r.thresholds);
    patch(gradeBadge, g, () => [badge(g === 'none' ? 'Below bronze' : GRADE_LABEL[g]!, GRADE_TONE[g])]);
    setStyle(trackFill, 'width', `${Math.max(0, Math.min(100, r.score))}%`);
    track.dataset['grade'] = g;
    track.setAttribute('aria-valuenow', String(score));
    patch(marks, `${r.thresholds.bronze}.${r.thresholds.silver}.${r.thresholds.gold}`, () => (['bronze', 'silver', 'gold'] as const).map((k) =>
      h('span', { class: `lt-mark ${k}`, style: `left:${r.thresholds[k]}%` }, h('span', { class: 'lt-mark-label', text: `${GRADE_LABEL[k]} ${r.thresholds[k]}` }))));
    const next = g === 'gold' ? null : g === 'silver' ? r.thresholds.gold : g === 'bronze' ? r.thresholds.silver : r.thresholds.bronze;
    setText(scoreNote, next === null ? 'Gold. Hold it until the festival ends.' : `${Math.max(1, next - score)} more points for ${GRADE_LABEL[gradeFor(next, r.thresholds)]}. Silver or gold earns the charter.`);
    hours.hidden = r.samples.length === 0;
    patch(hours, r.samples.map((s) => Math.round(s)).join(','), () => r.samples.map((s, i) => badge(`Hour ${i + 1}: ${Math.round(s)}`, GRADE_TONE[gradeFor(s, r.thresholds)])));

    // components
    const sig = r.components.map((c) => c.key).join(',');
    if (built !== sig) {
      built = sig;
      comps.replaceChildren(...r.components.map((c) => {
        const m = meter({ label: c.label, tone: 'mood' });
        const detail = h('span', { class: 'lt-detail' });
        const pts = h('span', { class: 'lt-pts num' });
        bars[c.key] = { m, detail, pts };
        return h('div', { class: 'lt-comp', 'data-key': c.key },
          h('div', { class: 'lt-comp-head' }, h('strong', { text: c.label }), h('span', { class: 'dim', text: `${Math.round(c.weight * 100)}% of the score` }), pts), m.el, detail);
      }));
    }
    for (const c of r.components) {
      const b = bars[c.key];
      if (!b) continue;
      b.m.set(c.value);
      setText(b.detail, tidyMoney(c.detail));
      setText(b.pts, `${(c.weight * c.value).toFixed(1)} pts`);
    }

    // tips
    patch(tipsList, r.tips.map((t) => t.text).join('|'), () => (r.tips.length
      ? r.tips.map((t) => {
        const has = t.roomId >= 0 || t.shaftId >= 0 || t.floor !== null;
        const row = h(has ? 'button' : 'div', { class: 'lt-tip', type: has ? 'button' : undefined }, icon('warning', 'icon sm'), h('span', { class: 'lt-tip-text', text: tidyMoney(t.text) }),
          t.floor !== null ? h('span', { class: 'dim num', text: floorLabel(t.floor) }) : null, has ? icon('jump', 'icon sm dim') : null);
        if (has) row.addEventListener('click', () => jumpToTip(ctx, t));
        return h('li', {}, row);
      })
      : [h('li', { class: 'ok' }, icon('check', 'icon sm'), 'Nothing is costing you points right now.')]));

    setText(history, r.tries > 0 ? `Festivals held: ${r.tries}. Best grade: ${GRADE_LABEL[r.bestGrade]}${r.lastScore !== null ? `. Last score: ${r.lastScore}` : ''}.` : 'No festival has been held yet.');
  }

  return { el, title: 'Lantern Night', refreshMs: 1000, onOpen: refresh, refresh };
}

// ───────────────────────────── the corner chip ─────────────────────────────

/** A small chip in the notice rail while a festival is near: headline and live score, click opens the sheet. */
export function createLanternChip(ctx: UICtx): Panel {
  const text = h('span', { class: 'lt-chip-text' });
  const score = h('span', { class: 'lt-chip-score num' });
  const el = h('button', { class: 'lantern-chip', type: 'button', hidden: true, 'data-testid': 'lantern-chip', 'aria-label': 'Lantern Night: open the festival panel' }, icon('charter', 'icon sm'), text, score);
  el.addEventListener('click', () => ctx.toggleSheet('lantern'));
  const slow = ticker(1000);
  function refresh(): void {
    if (ctx.app.view.screen !== 'game') { el.hidden = true; return; }
    const r = ctx.sim().query.lantern();
    el.hidden = !lanternVisible(r);
    if (el.hidden) return;
    const g = gradeFor(r.score, r.thresholds);
    el.dataset['grade'] = g;
    setText(text, lanternHeadline(r, ctx.sim().state.tick));
    setText(score, `${Math.round(r.score)} · ${g === 'none' ? 'no medal' : GRADE_LABEL[g]!.toLowerCase()}`);
  }
  return { el, frame(dt) { if (slow(dt)) refresh(); }, reset: refresh };
}

// ───────────────────────────── the result ceremony ─────────────────────────────

/** Lower-third card with the grade (kept clear of the fireworks over the tower). Failure gets a kind retry message. */
export function showLanternResult(ctx: UICtx, result: { score: number; grade: LanternGrade }, onClose: () => void): void {
  const r = ctx.sim().query.lantern();
  const { score, grade } = result;
  const passed = grade === 'silver' || grade === 'gold';
  const tip = r.tips[0];
  const retry = r.thresholds.silver;
  ctx.modal({
    title: passed ? 'Lantern Night: a success' : 'Lantern Night: not quite', cls: 'ceremony lantern-result', bare: true, onClose,
    body: (close) => {
      const go = button(passed ? 'Wonderful' : 'Keep building', close, { primary: true });
      queueMicrotask(() => go.focus());
      const plan = passed ? null : button('What to improve', () => { close(); ctx.openSheet('lantern'); });
      plan?.setAttribute('data-testid', 'lantern-improve');
      return h('div', { class: `ceremony-body lantern-body ${grade}`, 'data-grade': grade },
        h('div', { class: `ceremony-ring grade-${grade}` }, h('span', { class: 'big-num', text: String(Math.round(score)) })),
        h('div', { class: 'ceremony-text' },
          h('p', { class: 'eyebrow', text: `Lantern Night · ${GRADE_LABEL[grade]}` }),
          h('h2', { text: passed ? (grade === 'gold' ? 'Golden. The city will remember it.' : 'A silver night, and a success.') : grade === 'bronze' ? 'A modest bronze this time.' : 'The lanterns flickered this time.' }),
          h('p', { class: 'blurb', text: passed
            ? `You scored ${Math.round(score)}. ${grade === 'silver' ? `Gold needs ${r.thresholds.gold}.` : ''} The final charter follows.`.replace('  ', ' ')
            : `You scored ${Math.round(score)}; silver needs ${retry}. Nothing is lost and nothing was spent: the city will hold Lantern Night again on a later Saturday, with at least three days notice.${tip ? ` A good place to start: ${tidyMoney(tip.text)}` : ''}` })),
        h('div', { class: 'actions ceremony-actions' }, go, plan));
    },
  });
}
