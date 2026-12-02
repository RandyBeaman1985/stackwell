// Status bar: live ghost feedback while building, hover tile and what is under the pointer.
import { ROOM_DEFS } from '../sim';
import type { Panel, UICtx } from './ctx';
import { h, setAttr, setText, toggleClass } from './dom';
import { floorLabel, money, RENT_LABEL } from './format';
import { icon } from './icons';

export function createStatusBar(ctx: UICtx): Panel {
  const { app } = ctx;
  const toolEl = h('span', { class: 'sb-tool' });
  const ghostIcon = h('span', { class: 'sb-icon' });
  const ghostText = h('span', { class: 'sb-ghost-text' });
  const ghostEl = h('span', { class: 'sb-ghost', 'aria-live': 'off' }, ghostIcon, ghostText);
  const hoverEl = h('span', { class: 'sb-hover num' });
  const el = h('div', { class: 'statusbar', role: 'status', 'aria-label': 'Build and pointer status' }, toolEl, ghostEl, hoverEl);
  let lastIcon = '';

  function toolText(): string {
    const t = app.view.tool;
    switch (t.kind) {
      case 'build': return `Building ${ROOM_DEFS[t.id].name}`;
      case 'demolish': return 'Demolish';
      case 'rent': return `Rent brush: ${RENT_LABEL[app.view.rentBrush] ?? app.view.rentBrush}`;
      case 'eyedropper': return 'Eyedropper';
      default: return 'Inspect';
    }
  }

  function hoverText(): string {
    const hv = app.view.hover;
    if (!hv) return 'Pointer is off the lot';
    const q = app.sim.query;
    const hit = q.hit(hv.floor, hv.x);
    let under = hv.floor === 0 ? 'Street level' : hv.floor < 0 ? 'Below ground' : 'Open air';
    if (hit.roomId >= 0) {
      const r = q.room(hit.roomId);
      if (r) {
        const nm = r.name || ROOM_DEFS[r.kind].name;
        const def = ROOM_DEFS[r.kind];
        under = `${nm}${def.rentable || def.hotel ? (r.tenant ? `, let to ${r.tenant.name}` : ', vacant') : ''}`;
        // with the rent brush, show what the room is set to now
        if (app.view.tool.kind === 'rent' && (def.rentable || def.hotel || def.commercial)) under += ` · ${RENT_LABEL[r.rent] ?? r.rent} ${def.rentable || def.hotel ? 'rent' : 'prices'}`;
      }
    } else if (hit.shaftId >= 0) {
      const s = q.shaft(hit.shaftId);
      if (s) under = s.name || ROOM_DEFS[s.kind].name;
    }
    return `${floorLabel(hv.floor)} · tile ${hv.x} · ${under}`;
  }

  function update(): void {
    setText(toolEl, toolText());
    const g = app.view.ghost;
    const t = app.view.tool;
    const showGhost = t.kind === 'build' && g !== null;
    ghostEl.hidden = !(showGhost || t.kind === 'build');
    if (t.kind === 'build') {
      if (g) {
        const key = g.ok ? 'ok' : 'no';
        if (lastIcon !== key) { lastIcon = key; ghostIcon.replaceChildren(icon(g.ok ? 'check' : 'close', 'icon sm')); }
        toggleClass(ghostEl, 'ok', g.ok);
        toggleClass(ghostEl, 'no', !g.ok);
        const name = ROOM_DEFS[t.id].name;
        const hint = app.view.hint;
        setText(ghostText, g.ok
          ? hint
            ? `${hint}: ${g.cost < 0 ? `refund ${money(-g.cost)}` : money(g.cost)}`
            // a lobby run over lobby that is already there says how many of its tiles are new
            : `${name}: ${/ new tiles?\b/.test(g.text) ? `${g.text.replace(/^.*?: /, '').replace(/, .*$/, '')}, ` : ''}${money(g.cost)}${g.runningCost > g.cost ? ` (run so far ${money(g.runningCost)})` : ''}`
          : g.text);
        setAttr(ghostEl, 'title', g.text);
      } else {
        lastIcon = '';
        ghostIcon.replaceChildren();
        toggleClass(ghostEl, 'ok', false); toggleClass(ghostEl, 'no', false);
        setText(ghostText, app.view.hint ?? 'Move over the tower to see the cost and whether it fits.');
      }
    } else if (t.kind === 'demolish') {
      ghostEl.hidden = false; ghostIcon.replaceChildren(); lastIcon = '';
      // during a drag: what the sweep holds so far (set by the renderer); otherwise what is under the pointer
      const hv = app.view.hover;
      const hit = hv ? app.sim.query.hit(hv.floor, hv.x) : null;
      const res = hit && hit.roomId >= 0 ? app.sim.check({ type: 'demolishRoom', roomId: hit.roomId })
        : hit && hit.shaftId >= 0 ? app.sim.check({ type: 'demolishShaft', shaftId: hit.shaftId }) : null;
      const bare = !res && hv ? app.sim.query.bareFloor(hv.floor, hv.x) : null;
      toggleClass(ghostEl, 'ok', false); toggleClass(ghostEl, 'no', !!res && !res.ok);
      setText(ghostText, app.view.hint
        ?? (res ? (res.ok ? `${res.text}.` : res.text)
          : bare ? bare.text
            : 'Click a room or lift to demolish it (or drag across several). You get 40% back; where it holds up what is above, the floor stays.'));
    } else if (t.kind === 'eyedropper') {
      ghostEl.hidden = false; ghostIcon.replaceChildren(); lastIcon = '';
      toggleClass(ghostEl, 'ok', false); toggleClass(ghostEl, 'no', false);
      setText(ghostText, 'Click a room to switch to building that type.');
    } else if (t.kind === 'rent') {
      ghostEl.hidden = false; ghostIcon.replaceChildren(); lastIcon = '';
      toggleClass(ghostEl, 'ok', false); toggleClass(ghostEl, 'no', false);
      setText(ghostText, 'Click or drag over rooms to set their rent or price level.');
    }
    setText(hoverEl, hoverText());
  }

  app.on('viewChanged', (e) => { if (e.keys.some((k) => k === 'ghost' || k === 'hover' || k === 'tool' || k === 'rentBrush' || k === 'hint')) update(); });
  app.on('simReplaced', update);
  update();
  return { el, reset: update };
}
