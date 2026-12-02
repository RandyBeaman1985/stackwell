// Charter sheet (the ladder) and the ceremony modal.
import type { BuildableId } from '../sim';
import { BUILDABLE_IDS, ROOM_DEFS } from '../sim';
import type { SheetPanel, UICtx } from './ctx';
import { h, patch } from './dom';
import { num } from './format';
import { icon } from './icons';
import { roomThumb } from './thumbs';
import { badge, button, meter } from './widgets';

const BLURB: Record<number, string> = {
  1: 'Break ground. Lay a lobby, connect the floors and open your first rooms.',
  2: 'A real address. Hotels, boutiques and diners arrive, and the city expects security and power.',
  3: 'Mid-rise. Express lifts and the services a growing tower needs. Security and power must cover every built floor.',
  4: 'The skyline notices you. Penthouses open up, and the city inspector pays a visit.',
  5: 'A landmark. The tram and the concert hall bring the city to your door.',
  6: 'The Beacon. Light it and host Lantern Night to earn the final charter.',
};

export const unlocksOf = (level: number): BuildableId[] => BUILDABLE_IDS.filter((id) => ROOM_DEFS[id].charter === level);

function thumb(id: BuildableId): HTMLElement {
  return roomThumb(id, 32, 'sm');
}

export function createCharterSheet(ctx: UICtx): SheetPanel {
  const list = h('ol', { class: 'ladder' });
  const el = h('div', { class: 'sheet-body charter' }, list);

  function refresh(): void {
    const cp = ctx.sim().query.charterProgress();
    const req = cp.next?.requirements ?? [];
    const sig = `${cp.level}|${cp.all.map((a) => a.earnedTick ?? '-').join(',')}|${req.map((r) => `${r.current}/${r.target}`).join(',')}`;
    patch(list, sig, () => cp.all.map((c) => {
      const state = c.level < cp.level ? 'done' : c.level === cp.level ? 'current' : c.level === cp.level + 1 ? 'next' : 'later';
      const unlocks = unlocksOf(c.level);
      const body: (HTMLElement | null)[] = [
        h('p', { class: 'blurb', text: BLURB[c.level] ?? '' }),
        unlocks.length ? h('div', { class: 'unlock-row' }, h('span', { class: 'unlock-label', text: 'Unlocks' }), ...unlocks.map((id) => h('span', { class: 'unlock' }, thumb(id), ROOM_DEFS[id].name))) : null,
      ];
      if (state === 'next' && cp.next) {
        body.push(h('div', { class: 'reqs' }, ...cp.next.requirements.map((r) => {
          const m = meter({ label: r.label, max: Math.max(1, r.target) });
          m.set(Math.min(r.current, r.target), r.target > 1 ? `${num(Math.min(r.current, r.target))} / ${num(r.target)}` : r.met ? 'Done' : 'Not yet');
          return h('div', { class: `req ${r.met ? 'met' : ''}` }, h('span', { class: 'req-label' }, r.met ? icon('check', 'icon sm') : icon('ring', 'icon sm'), r.label), m.el);
        })));
      } else if (state === 'later') {
        body.push(h('p', { class: 'note', text: 'Its requirements appear once you hold the charter before it.' }));
      }
      return h('li', { class: `rung ${state}`, 'aria-current': state === 'current' ? 'step' : undefined },
        h('div', { class: 'rung-head' }, h('span', { class: 'rung-num', text: String(c.level) }), h('h3', { text: c.name }),
          state === 'done' ? badge('Earned', 'good') : state === 'current' ? badge('Current', 'info') : state === 'next' ? badge('Next', 'warn') : badge('Later', 'dim')),
        ...body);
    }));
  }
  /** Open at the charter the tower holds now (with the next one's requirements below it), not at charter 1. */
  function onOpen(): void {
    refresh();
    const rung = list.querySelector<HTMLElement>('.rung.current');
    const sc = el.closest<HTMLElement>('.sheet-scroll') ?? el;
    if (!rung) return;
    const place = (): void => { sc.scrollTop += rung.getBoundingClientRect().top - sc.getBoundingClientRect().top - 8; };
    place();
    requestAnimationFrame(place); // again once the sheet has laid out
  }
  return { el, title: 'City charters', refreshMs: 1000, onOpen, refresh };
}

export function showCeremony(ctx: UICtx, level: number, name: string, onClose: () => void): void {
  const unlocks = unlocksOf(level);
  const final = level >= 6;
  ctx.modal({
    title: final ? 'The city celebrates' : 'Charter earned',
    cls: 'ceremony', bare: true,
    onClose,
    body: (close) => {
      const btn = button(final ? 'Admire the tower' : 'Keep building', close, { primary: true });
      queueMicrotask(() => btn.focus());
      // a lower-third card: ring on the left, words on the right, so the fireworks over the tower stay visible
      return h('div', { class: 'ceremony-body' },
        h('div', { class: 'ceremony-ring' }, h('span', { class: 'big-num', text: String(level) })),
        h('div', { class: 'ceremony-text' },
          h('p', { class: 'eyebrow', text: final ? 'Final charter' : `Charter ${level}` }),
          h('h2', { text: name }),
          // the ladder's blurb for the last rung is the goal ("light it and host Lantern Night"); once earned, celebrate instead
          h('p', { class: 'blurb', text: final ? 'The Beacon is lit and Lantern Night is a memory the whole city shares. Your tower is the landmark of the skyline. Keep building as long as you like.' : BLURB[level] ?? 'The city salutes your tower.' }),
          unlocks.length ? h('div', { class: 'unlock-grid' }, h('span', { class: 'eyebrow', text: 'Now available' }), ...unlocks.map((id) => h('span', { class: 'unlock' }, thumb(id), ROOM_DEFS[id].name))) : null),
        h('div', { class: 'actions ceremony-actions' }, btn));
    },
  });
}
