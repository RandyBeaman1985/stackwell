// Person inspector: what they are doing, why they feel this way, their route.
import type { Leg, MoodCause } from '../sim';
import { ROOM_DEFS } from '../sim';
import type { UICtx } from './ctx';
import { h, patch, setAttr, setText, toggleClass } from './dom';
import { floorLabel, tickLabel } from './format';
import { icon, moodFace } from './icons';
import { button, meter, section } from './widgets';
import type { InspectorView } from './inspector';

/** A plain-language label for every mood cause the sim records (a Record over the type, so a new code cannot slip through raw). */
export const CAUSE_LABEL: Record<MoodCause, string> = {
  wait: 'Waited', crowd: 'Crowded', walk: 'Long walk', stairs: 'Stairs', noise: 'Noise', dirt: 'Dirt', incident: 'Incident', outage: 'Power cut',
  garden: 'Sky garden', amenity: 'Amenities', noRoute: 'Could not get there', full: 'Turned away', trip: 'Quick trip', clinic: 'Clinic visit',
  festival: 'Lantern Night', waste: 'Rubbish', home: 'At home',
};

export function createPersonInspector(ctx: UICtx): InspectorView {
  const { app } = ctx;
  let personId = -1;
  const root = h('div', { class: 'insp-body' });
  const title = h('h3', { class: 'insp-title' });
  const sub = h('p', { class: 'insp-sub' });
  const doing = h('p', { class: 'doing' });
  const dest = h('div', { class: 'dest' });
  const faceWrap = h('span', { class: 'big-face' });
  const moodNum = h('span', { class: 'mood-num num' });
  const moodWord = h('span', { class: 'mood-word' });
  const moodMeter = meter({ label: 'Mood', tone: 'mood' });
  const why = h('ul', { class: 'timeline' });
  const legs = h('ol', { class: 'legs' });
  const gone = h('p', { class: 'note', hidden: true, text: 'This person has left the tower.' });
  const followBtn = h('button', { class: 'btn', type: 'button', 'aria-pressed': 'false' }, icon('eye', 'icon sm'), h('span', { text: 'Follow with camera' }));
  followBtn.addEventListener('click', () => { const on = app.view.follow !== personId; app.setView({ follow: on ? personId : null }); sync(); });
  const jumpBtn = button('Show in tower', () => { const p = ctx.sim().query.person(personId); if (p) ctx.jumpTo(p.floor, p.x); }, { icon: icon('jump', 'icon sm') });
  const homeBtn = button('Go to home room', () => { const p = ctx.sim().query.person(personId); if (p && p.home >= 0) ctx.jumpToRoom(p.home, true); }, { icon: icon('home', 'icon sm') });
  const actions = h('div', { class: 'actions' }, followBtn, jumpBtn, homeBtn);

  // actions sit right under the headline so "Follow with camera" is never scrolled out of sight
  root.append(title, sub, doing, dest, gone, actions,
    section('Mood', h('div', { class: 'mood-head' }, faceWrap, moodNum, moodWord), moodMeter.el),
    section('Why they feel this way', why),
    section('Route', legs));

  function sync(): void {
    const on = app.view.follow === personId;
    setAttr(followBtn, 'aria-pressed', String(on));
    toggleClass(followBtn, 'on', on);
    setText(followBtn.querySelector('span')!, on ? 'Following (click to stop)' : 'Follow with camera');
  }

  function legText(l: Leg): string {
    switch (l.k) {
      case 'walk': return `Walk along ${floorLabel(l.to)} to tile ${Math.round(l.x)}`;
      case 'stairs': return `Take the stairs from ${floorLabel(l.from)} to ${floorLabel(l.to)}`;
      case 'esc': return `Ride the escalator from ${floorLabel(l.from)} to ${floorLabel(l.to)}`;
      case 'lift': { const sh = ctx.sim().query.shaft(l.id); return `Ride ${sh ? sh.name || ROOM_DEFS[sh.kind].name : 'a lift'} from ${floorLabel(l.from)} to ${floorLabel(l.to)}`; }
    }
  }

  function show(id: number): void { personId = id; (why as HTMLElement & { _sig?: string })._sig = undefined; (legs as HTMLElement & { _sig?: string })._sig = undefined; refresh(); }

  function refresh(): void {
    const rep = ctx.sim().query.personReport(personId);
    gone.hidden = !!rep;
    if (!rep) { setText(title, 'Person'); setText(doing, ''); return; }
    const p = rep.person;
    setText(title, `${rep.roleLabel} #${p.id}`);
    setText(sub, rep.homeName ? `Based at ${rep.homeName}` : 'Not based in the tower');
    setText(doing, rep.doing);
    // already there: "Working at X" says it all, "Heading to X" would contradict it
    const there = !!rep.destination && p.loc === 'room' && p.room === rep.destination.roomId;
    patch(dest, rep.destination && !there ? `${rep.destination.roomId}` : '-', () => rep.destination && !there ? [
      h('span', { class: 'dest-label', text: `Heading to ${rep.destination.name} on ${floorLabel(rep.destination.floor)}` }),
      button('Show', () => rep.destination && ctx.jumpToRoom(rep.destination.roomId, true), { cls: 'sm', icon: icon('pin', 'icon sm') }),
    ] : []);
    const band = rep.moodBand;
    if (faceWrap.dataset['band'] !== band) { faceWrap.dataset['band'] = band; faceWrap.replaceChildren(moodFace(band, 'icon lg')); faceWrap.style.color = `var(--mood-${band})`; }
    setText(moodNum, String(Math.round(p.mood)));
    setText(moodWord, band === 'calm' ? 'Calm' : band === 'uneasy' ? 'Uneasy' : 'Fuming');
    moodMeter.set(p.mood);
    patch(why, rep.recent.map((e) => `${e.tick}${e.delta}`).join(','), () => rep.recent.length
      ? rep.recent.map((e) => h('li', { class: e.delta >= 0 ? 'up' : 'down' },
        h('span', { class: 'delta num', text: `${e.delta >= 0 ? '+' : '−'}${Math.abs(e.delta)}` }),
        h('span', { class: 'why-text' }, h('strong', { text: CAUSE_LABEL[e.cause] ?? 'Mood' }), ' ', e.text),
        h('span', { class: 'why-time', text: tickLabel(e.tick) })))
      : [h('li', { class: 'more', text: 'Nothing has changed their mood lately.' })]);
    patch(legs, rep.legs.map((l) => `${l.k}${l.id}${l.from}${l.to}`).join(','), () => rep.legs.length ? rep.legs.map((l) => h('li', { text: legText(l) })) : [h('li', { class: 'more', text: 'No trip in progress.' })]);
    sync();
  }

  return { el: root, show, refresh, title: () => 'Person' };
}
