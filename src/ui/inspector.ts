// Docked inspector panel driven by view.selection. Refreshes ~4x/s only while something is selected.
import type { Selection } from '../app/contract';
import type { Panel, UICtx } from './ctx';
import { ticker } from './ctx';
import { h, setText } from './dom';
import { icon } from './icons';
import { createLiftInspector } from './inspectLift';
import { createPersonInspector } from './inspectPerson';
import { createRoomInspector } from './inspectRoom';

export interface InspectorView {
  el: HTMLElement;
  show(id: number): void;
  refresh(): void;
  title(): string;
}

export function createInspector(ctx: UICtx): Panel & { visible(): boolean } {
  const { app } = ctx;
  const views: Record<'room' | 'shaft' | 'person', InspectorView> = {
    room: createRoomInspector(ctx), shaft: createLiftInspector(ctx), person: createPersonInspector(ctx),
  };
  const heading = h('h2', { class: 'panel-title', id: 'insp-heading' });
  const closeBtn = h('button', { class: 'btn icon-btn sm', type: 'button', 'aria-label': 'Close inspector' }, icon('close'));
  closeBtn.addEventListener('click', () => app.setView({ selection: null }));
  const body = h('div', { class: 'insp-scroll' });
  const el = h('aside', { class: 'inspector panel', 'aria-labelledby': 'insp-heading', hidden: true, 'data-tut': 'inspector' },
    h('div', { class: 'panel-head' }, heading, closeBtn), body);
  let cur: Selection = null;
  let curView: InspectorView | null = null;
  const slow = ticker(250);

  function apply(sel: Selection): void {
    const same = cur && sel && cur.kind === sel.kind && cur.id === sel.id;
    cur = sel;
    if (!sel) { el.hidden = true; curView = null; body.replaceChildren(); return; }
    el.hidden = false;
    const v = views[sel.kind];
    if (curView !== v) { body.replaceChildren(v.el); curView = v; body.scrollTop = 0; }
    if (!same) { v.show(sel.id); body.scrollTop = 0; }
    setText(heading, v.title());
  }

  app.on('viewChanged', (e) => { if (e.keys.includes('selection')) apply(app.view.selection); });
  app.on('simReplaced', () => apply(app.view.selection));
  apply(app.view.selection);

  return {
    el,
    visible: () => !el.hidden,
    frame(dt) { if (cur && slow(dt)) curView?.refresh(); },
    reset() { cur = null; apply(app.view.selection); },
  };
}
