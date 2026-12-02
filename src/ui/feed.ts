// Toasts, incident banners and the notification log sheet.
import type { Notification, Severity } from '../sim';
import { tidyMoney } from '../app/money';
import type { Panel, SheetPanel, UICtx } from './ctx';
import { ticker } from './ctx';
import { h, patch, setText, toggleClass } from './dom';
import { floorLabel, tickLabel } from './format';
import { icon } from './icons';
import type { IconName } from './icons';

const SEV_ICON: Record<Severity, IconName> = { info: 'info', good: 'check', warn: 'warning', bad: 'alert' };
const SEV_WORD: Record<Severity, string> = { info: 'Info', good: 'Good news', warn: 'Warning', bad: 'Problem' };

export interface Toasts extends Panel { push(text: string, sev: Severity, target?: Notification): void }

/** Transient toasts (bottom-right corner, above the minimap), at most three at once. Warn/bad stay longer; click to jump when a target exists. */
export function createToasts(ctx: UICtx): Toasts {
  const el = h('div', { class: 'toasts', 'aria-live': 'polite', 'aria-atomic': 'false', role: 'region', 'aria-label': 'Notifications' });
  const live: { node: HTMLElement; left: number }[] = [];
  const MAX = 3;
  function dismiss(t: { node: HTMLElement; left: number }): void {
    const i = live.indexOf(t);
    if (i >= 0) live.splice(i, 1);
    if (ctx.reduced()) t.node.remove();
    else { t.node.classList.add('out'); window.setTimeout(() => t.node.remove(), 200); }
  }
  return {
    el,
    push(rawText, sev, target) {
      const text = tidyMoney(rawText);
      const dupe = live.find((t) => t.node.dataset['text'] === text);
      if (dupe) { dupe.left = Math.max(dupe.left, 3000); return; }
      const hasTarget = !!target && (target.floor !== null || target.roomId >= 0 || target.shaftId >= 0);
      // a div, not a button: it holds the Dismiss button, and buttons cannot nest. The jump is its own button.
      const go = hasTarget ? h('button', { class: 'toast-go', type: 'button', 'aria-label': 'Show where in the tower' }, icon('jump', 'icon sm dim')) : null;
      const node = h('div', { class: `toast ${sev}${hasTarget ? ' jumps' : ''}`, 'data-text': text, role: sev === 'bad' ? 'alert' : 'status' },
        icon(SEV_ICON[sev]), h('span', { class: 'toast-text' }, h('span', { class: 'sr-only', text: `${SEV_WORD[sev]}: ` }), text), go);
      const t = { node, left: sev === 'warn' || sev === 'bad' ? 8000 : 5000 };
      node.addEventListener('click', () => { if (target && hasTarget) jumpToNote(ctx, target); dismiss(t); });
      const x = h('button', { class: 'toast-x', type: 'button', 'aria-label': 'Dismiss' }, icon('close', 'icon xs'));
      x.addEventListener('click', (e) => { e.stopPropagation(); dismiss(t); });
      node.appendChild(x);
      el.appendChild(node);
      live.push(t);
      while (live.length > MAX) dismiss(live[0]!);
    },
    frame(dt) {
      for (const t of [...live]) {
        if (t.node.matches(':hover, :focus-within')) continue;
        t.left -= dt;
        if (t.left <= 0) dismiss(t);
      }
    },
    reset() { for (const t of [...live]) { t.node.remove(); } live.length = 0; },
  };
}

export function jumpToNote(ctx: UICtx, n: Pick<Notification, 'floor' | 'x' | 'roomId' | 'shaftId'>): void {
  if (n.roomId >= 0 && ctx.sim().query.room(n.roomId)) { ctx.jumpToRoom(n.roomId, true); return; }
  if (n.shaftId >= 0 && ctx.sim().query.shaft(n.shaftId)) { ctx.jumpToShaft(n.shaftId, true); return; }
  if (n.floor !== null) ctx.jumpTo(n.floor, n.x ?? 60);
}

/** Most incident rows shown at once; the rest collapse into one "+N more" row so the stack has a fixed height. */
export const MAX_BANNERS = 3;

/** Incidents worth a banner, worst first: emergencies before the calm visits, newest first within each. Lantern Night has its own chip. */
export function bannerList(incidents: readonly { id: number; kind: string; end: number; start: number }[], tick: number): number[] {
  return incidents
    .map((i, idx) => ({ i, idx }))
    .filter(({ i }) => i.kind !== 'lantern' && (i.end > tick || i.kind === 'inspector'))
    .sort((a, b) => (Number(a.i.kind === 'inspector') - Number(b.i.kind === 'inspector')) || b.i.start - a.i.start || a.i.id - b.i.id)
    .map(({ idx }) => idx);
}

/** Active incidents as a compact stack of one-line banners (at most MAX_BANNERS rows plus one overflow row). */
export function createBanners(ctx: UICtx): Panel {
  const el = h('div', { class: 'banners', role: 'region', 'aria-label': 'Active incidents' });
  const slow = ticker(500);
  const TITLE: Record<string, string> = { fire: 'Fire', outage: 'Power outage', breakdown: 'Lift breakdown', pipe: 'Burst pipe', inspector: 'City inspector' };
  function refresh(): void {
    const s = ctx.sim().state;
    const order = bannerList(s.incidents, s.tick);
    const shown = order.slice(0, MAX_BANNERS).map((i) => s.incidents[i]!);
    const extra = order.length - shown.length;
    patch(el, `${shown.map((i) => `${i.id}:${i.responded}:${Math.floor((i.end - s.tick) / 20)}`).join('|')}+${extra}`, () => {
      const rows: HTMLElement[] = shown.map((i) => {
        const mins = Math.max(0, Math.round((i.end - s.tick) / 4));
        const calm = i.kind === 'inspector';
        const status = calm ? 'Touring' : i.responded || i.responder >= 0 ? 'Help coming' : 'No response';
        const long = calm ? 'The inspector is touring the tower' : i.responded || i.responder >= 0 ? 'Help is on the way' : 'No response yet';
        const b = h('button', { class: `banner ${calm ? 'info' : 'bad'}`, type: 'button', title: i.text, 'data-kind': i.kind, 'aria-label': `${TITLE[i.kind] ?? 'Incident'} on ${floorLabel(i.floor)}. ${i.text}. ${long}. About ${mins} minutes left. Click to jump.` },
          icon(calm ? 'info' : 'alert', 'icon sm'),
          h('span', { class: 'banner-text' }, h('strong', { text: TITLE[i.kind] ?? 'Incident' }), h('span', { class: 'banner-floor', text: ` · ${floorLabel(i.floor)}` })),
          h('span', { class: 'banner-meta num', text: `${status} · ~${mins} min` }));
        b.addEventListener('click', () => { if (i.roomId >= 0 && ctx.sim().query.room(i.roomId)) ctx.jumpToRoom(i.roomId, true); else if (i.shaftId >= 0) ctx.jumpToShaft(i.shaftId, true); else ctx.jumpTo(i.floor, i.x0 >= 0 ? (i.x0 + i.x1) / 2 : 60); });
        return b;
      });
      if (extra > 0) {
        const more = h('button', { class: 'banner more', type: 'button', text: `+${extra} more ${extra === 1 ? 'incident' : 'incidents'}: open the log` });
        more.addEventListener('click', () => ctx.openSheet('feed'));
        rows.push(more);
      }
      return rows;
    });
  }
  return { el, frame(dt) { if (slow(dt)) refresh(); }, reset: refresh };
}

/** The scrollable log, with severity filters and click-to-jump. */
export function createFeedSheet(ctx: UICtx, onSeen: () => void, local: () => readonly Notification[] = () => []): SheetPanel {
  const filters: Record<Severity, boolean> = { info: true, good: true, warn: true, bad: true };
  const list = h('ul', { class: 'feed-list' });
  const bar = h('div', { class: 'filter-bar', role: 'group', 'aria-label': 'Show these kinds of messages' });
  for (const sev of ['bad', 'warn', 'good', 'info'] as Severity[]) {
    const b = h('button', { class: `chip sev-${sev} on`, type: 'button', 'aria-pressed': 'true' }, icon(SEV_ICON[sev], 'icon xs'), SEV_WORD[sev]);
    b.addEventListener('click', () => { filters[sev] = !filters[sev]; b.setAttribute('aria-pressed', String(filters[sev])); toggleClass(b, 'on', filters[sev]); (list as HTMLElement & { _sig?: string })._sig = undefined; refresh(); });
    bar.appendChild(b);
  }
  const count = h('span', { class: 'note' });
  const el = h('div', { class: 'sheet-body feed' }, bar, count, list);

  function refresh(): void {
    // the sim's log plus the UI's own entries (refits, upgrades, commissions), in time order
    const extra = local();
    const notes = extra.length ? [...ctx.sim().state.notifications, ...extra].sort((a, b) => a.tick - b.tick || a.id - b.id) : ctx.sim().state.notifications;
    const shown = notes.filter((n) => filters[n.severity]);
    setText(count, `${shown.length} of ${notes.length} messages. Newest first. Click one to jump to it.`);
    patch(list, `${notes.length}:${notes[notes.length - 1]?.id}:${notes[notes.length - 1]?.tick}:${Object.values(filters).join('')}`, () => {
      if (!shown.length) return [h('li', { class: 'empty', text: notes.length ? 'No messages match these filters.' : 'Nothing has happened yet.' })];
      return [...shown].reverse().map((n) => {
        const target = n.floor !== null || n.roomId >= 0 || n.shaftId >= 0;
        const row = h(target ? 'button' : 'div', { class: `feed-row ${n.severity}`, type: target ? 'button' : undefined },
          icon(SEV_ICON[n.severity]), h('span', { class: 'feed-text' }, h('span', { class: 'sr-only', text: `${SEV_WORD[n.severity]}: ` }), tidyMoney(n.text)),
          h('span', { class: 'feed-time num', text: tickLabel(n.tick) }), target ? icon('jump', 'icon sm dim') : null);
        if (target) row.addEventListener('click', () => { jumpToNote(ctx, n); ctx.closeSheet(); });
        return h('li', {}, row);
      });
    });
  }
  return { el, title: 'Notification log', refreshMs: 1000, onOpen() { refresh(); onSeen(); }, refresh };
}
