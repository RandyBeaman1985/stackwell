// Title screen: logo, continue / new / load / import / settings / about over the live demo tower.
import type { Panel, UICtx } from './ctx';
import { h, setText } from './dom';
import { ago } from './format';
import { icon } from './icons';
import type { IconName } from './icons';

const LOGO = `${import.meta.env.BASE_URL ?? './'}art/ui/logo.png`;

export function createTitle(ctx: UICtx): Panel {
  const { app } = ctx;
  const cont = h('button', { class: 'btn menu-btn primary', type: 'button', 'data-testid': 'continue' });
  const contText = h('span', { class: 'mb-text' });
  const contSub = h('span', { class: 'mb-sub' });
  const contThumb = h('img', { class: 'continue-thumb', alt: '', width: 320, height: 180, hidden: true, draggable: 'false' }) as HTMLImageElement;
  cont.append(icon('play'), h('span', { class: 'mb-col' }, contText, contSub), contThumb);
  cont.addEventListener('click', () => {
    const latest = [...app.listSaves()].filter((i) => !i.damaged).sort((a, b) => b.savedAt - a.savedAt)[0] ?? [...app.listSaves()].sort((a, b) => b.savedAt - a.savedAt)[0];
    if (latest) app.load(latest.slot);
  });
  const item = (label: string, ic: IconName, fn: () => void, testid: string, primary = false): HTMLButtonElement => {
    const b = h('button', { class: `btn menu-btn ${primary ? 'primary' : ''}`.trim(), type: 'button', 'data-testid': testid }, icon(ic), h('span', { class: 'mb-col' }, h('span', { class: 'mb-text', text: label })));
    b.addEventListener('click', fn);
    return b;
  };
  const newBtn = item('New tower', 'plus', () => ctx.openNewGame(), 'new-game');
  const loadBtn = item('Load a tower', 'upload', () => ctx.openSaves('load'), 'load-game');
  const importBtn = item('Import a file', 'download', () => ctx.importFile(), 'import-file');
  const settingsBtn = item('Settings', 'settings', () => ctx.openSettings(), 'settings');
  const aboutBtn = item('About', 'info', () => ctx.openAbout(), 'about');
  const logo = h('img', { class: 'title-logo', src: LOGO, alt: 'Stackwell', width: 512, height: 200, draggable: 'false' });
  logo.addEventListener('error', () => { logo.replaceWith(h('h1', { class: 'title-wordmark', text: 'Stackwell' })); });
  const el = h('main', { class: 'title', 'aria-label': 'Stackwell title screen' },
    h('div', { class: 'title-card' }, logo, h('p', { class: 'tagline', text: 'Build it tall. Keep it moving.' }),
      h('nav', { class: 'menu-list', 'aria-label': 'Main menu' }, cont, newBtn, loadBtn, importBtn, settingsBtn, aboutBtn),
      h('p', { class: 'title-foot dim' }, 'Press ', h('kbd', { text: '?' }), ' any time for keyboard shortcuts.')));

  function refresh(): void {
    const latest = [...app.listSaves()].sort((a, b) => b.savedAt - a.savedAt)[0];
    cont.hidden = !latest;
    if (latest) {
      setText(contText, 'Continue');
      setText(contSub, `${latest.name} · ${latest.clockLabel} · ${ago(latest.savedAt)}`);
      if (latest.thumb) { if (contThumb.getAttribute('src') !== latest.thumb) contThumb.src = latest.thumb; contThumb.hidden = false; } else contThumb.hidden = true;
      cont.classList.toggle('has-thumb', !!latest.thumb);
    }
    newBtn.classList.toggle('primary', !latest);
  }
  refresh();
  // a thumbnail lands a moment after the save itself
  app.on('saved', () => { if (app.view.screen === 'title') refresh(); });
  return { el, reset: refresh, frame() { /* static */ } };
}
