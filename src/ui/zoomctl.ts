// Zoom control above the minimap: zoom out, the zoom level, zoom in, and "fit the whole tower".
// The buttons send the same camera requests as the zoom keys, so the renderer owns the actual camera.
import { combosOf, effectiveKeymap, prettyCombo } from '../app/keymap';
import type { ActionId } from '../app/keymap';
import type { Panel, UICtx } from './ctx';
import { ticker } from './ctx';
import { h, setText, tip } from './dom';
import { icon } from './icons';

export function createZoomControl(ctx: UICtx): Panel {
  const { app } = ctx;
  const keyOf = (a: ActionId): string => {
    const c = combosOf(effectiveKeymap(app.view.settings.keymap), a).filter((x) => x !== '+')[0];
    return c ? ` (${prettyCombo(c)})` : '';
  };
  const btn = (label: string, ic: Parameters<typeof icon>[0], op: 'zoomIn' | 'zoomOut' | 'fit', action: ActionId, tipText: string): HTMLButtonElement => {
    const b = h('button', { class: 'btn icon-btn sm zc-btn', type: 'button', 'aria-label': label, 'data-zoom': op }, icon(ic, 'icon sm'));
    b.addEventListener('click', () => app.emit({ type: 'camera', op }));
    tip(b, () => `${tipText}${keyOf(action)}`);
    return b;
  };
  const out = btn('Zoom out', 'minus', 'zoomOut', 'zoomOut', 'Zoom out');
  const inn = btn('Zoom in', 'plus', 'zoomIn', 'zoomIn', 'Zoom in');
  const fit = btn('Fit the whole tower in view', 'tower', 'fit', 'fitTower', 'Fit the whole tower in view');
  const level = h('span', { class: 'zc-level num', 'aria-live': 'off', 'data-testid': 'zoom-level' });
  const el = h('div', { class: 'zoomctl panel', role: 'group', 'aria-label': 'Zoom', 'data-tut': 'zoom' }, out, level, inn, fit);
  tip(level, 'Zoom level. Pinch, the mouse wheel, Ctrl or Cmd + scroll, or the + and - keys change it.');

  function update(): void {
    const z = ctx.renderer.viewport().zoom;
    setText(level, `${Math.round(z * 100)}%`);
  }
  const slow = ticker(150);
  update();
  return {
    el,
    frame(dt) { if (slow(dt)) update(); },
    reset: update,
  };
}
