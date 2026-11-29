// The advisor chip: the sim's own `query.advice()` (worst problem first), shown as one compact chip that
// expands to the top five. Each entry jumps the camera to its target and selects it. Quiet when nothing is wrong.
import type { Advice } from '../sim';
import type { Panel, UICtx } from './ctx';
import { ticker } from './ctx';
import { h, setText, toggleClass } from './dom';
import { icon } from './icons';
import { tidyMoney } from '../app/money';

export const ADVICE_LIMIT = 5;
/** the sim needs a little while after a new game before "problems" mean anything (4 game hours after 06:00 start) */
export const GRACE_TICKS = 4 * 240;
const DISMISS_MS = 90_000;

/** Only real problems reach the chip; dismissed ones stay hidden for a while. */
export function pickAdvice(list: readonly Advice[], dismissed: ReadonlyMap<string, number>, nowMs: number, limit = ADVICE_LIMIT): Advice[] {
  return list.filter((a) => (a.severity === 'warn' || a.severity === 'bad') && (dismissed.get(a.key) ?? 0) <= nowMs).slice(0, limit);
}

/** Where the camera should go for an advice item: a room, else a shaft, else a floor/tile; null when it points at nothing. */
export function adviceTarget(a: Advice): { kind: 'room'; id: number } | { kind: 'shaft'; id: number; floor: number | null } | { kind: 'tile'; floor: number; x: number } | null {
  const t = a.target;
  if (t.roomId >= 0) return { kind: 'room', id: t.roomId };
  if (t.shaftId >= 0) return { kind: 'shaft', id: t.shaftId, floor: t.floor };
  if (t.floor !== null) return { kind: 'tile', floor: t.floor, x: t.x ?? 60 };
  return null;
}

export function jumpToAdvice(ctx: UICtx, a: Advice): void {
  const t = adviceTarget(a);
  if (!t) return;
  if (t.kind === 'room') ctx.jumpToRoom(t.id, true);
  else if (t.kind === 'shaft') {
    // select the lift, but look at the floor that has the problem when the advice names one
    ctx.jumpToShaft(t.id, true);
    const sh = ctx.sim().query.shaft(t.id);
    if (sh && t.floor !== null) ctx.jumpTo(t.floor, sh.x + sh.w / 2);
  } else ctx.jumpTo(t.floor, t.x);
}

/** The chip in the notice dock. */
export function createAdvisor(ctx: UICtx, isBusy: () => boolean): Panel {
  const text = h('span', { class: 'adv-text' });
  const main = h('button', { class: 'adv-main', type: 'button', 'aria-label': 'Advisor: jump to the top problem' }, icon('info'), h('strong', { class: 'adv-label', text: 'Advisor' }), text);
  const count = h('span', { class: 'adv-count', hidden: true });
  const more = h('button', { class: 'btn icon-btn sm adv-more', type: 'button', 'aria-expanded': 'false', 'aria-label': 'Show the top problems' }, count, icon('chevronD', 'icon sm'));
  const dismiss = h('button', { class: 'btn icon-btn sm', type: 'button', 'aria-label': 'Dismiss this advice for a while' }, icon('close', 'icon xs'));
  const list = h('ul', { class: 'adv-list popover', hidden: true, 'aria-label': 'Top problems, worst first' });
  const chip = h('div', { class: 'adv-chip' }, main, more, dismiss);
  const el = h('div', { class: 'advisor', role: 'status', hidden: true }, chip, list);
  let items: Advice[] = [];
  let open = false;
  const dismissed = new Map<string, number>();
  const slow = ticker(2000);
  let clockMs = 0;

  function setOpen(v: boolean): void {
    open = v && items.length > 1;
    list.hidden = !open;
    more.setAttribute('aria-expanded', String(open));
    toggleClass(more, 'on', open);
  }

  main.addEventListener('click', () => { const a = items[0]; if (a) jumpToAdvice(ctx, a); });
  more.addEventListener('click', () => setOpen(!open));
  dismiss.addEventListener('click', () => { const a = items[0]; if (a) dismissed.set(a.key, clockMs + DISMISS_MS); refresh(); });
  document.addEventListener('pointerdown', (e) => { if (open && !el.contains(e.target as Node)) setOpen(false); });

  function render(): void {
    const top = items[0];
    el.hidden = !top;
    if (!top) { setOpen(false); return; }
    el.dataset['sev'] = top.severity;
    setText(text, tidyMoney(top.text));
    main.title = tidyMoney(top.text);
    count.hidden = items.length < 2;
    setText(count, String(items.length));
    more.hidden = items.length < 2;
    if (items.length < 2) setOpen(false);
    list.replaceChildren(...items.map((a, i) => {
      const b = h('button', { class: `adv-item ${a.severity}`, type: 'button', 'data-code': a.code },
        icon(a.severity === 'bad' ? 'alert' : 'warning', 'icon sm'), h('span', { class: 'adv-item-text', text: tidyMoney(a.text) }), adviceTarget(a) ? icon('jump', 'icon sm dim') : null);
      b.addEventListener('click', () => { jumpToAdvice(ctx, a); setOpen(false); });
      if (i === 0) b.classList.add('top');
      return h('li', {}, b);
    }));
  }

  function refresh(): void {
    if (ctx.app.view.screen !== 'game' || isBusy()) { items = []; render(); return; }
    const sim = ctx.sim();
    if (sim.state.gameOver || sim.state.tick < 6 * 240 + GRACE_TICKS) { items = []; render(); return; }
    const next = pickAdvice(sim.query.advice(ADVICE_LIMIT + 3), dismissed, clockMs);
    const sig = (l: Advice[]): string => l.map((a) => `${a.key}|${a.text}`).join('\n');
    if (sig(next) !== sig(items)) { items = next; render(); }
  }

  return { el, frame(dt) { clockMs += dt; if (slow(dt)) refresh(); }, reset() { dismissed.clear(); items = []; render(); } };
}
