// Boot: create app -> renderer into #stage -> UI into #ui, then run the frame loop.
import { createKeyHandler } from './keys';
import { createStubRenderer } from './stubRenderer';
import { createApp } from './store';
import type { AppHost } from './store';
import type { App, Renderer } from './contract';
import { createUI } from '../ui';
import type { UIHandle } from '../ui';

type RendererModule = { createRenderer(app: App, host: HTMLElement): Promise<Renderer> };

/** The real renderer if src/render exists, otherwise (or if it fails to start) a blank stub. */
async function makeRenderer(app: AppHost, host: HTMLElement): Promise<{ renderer: Renderer; real: boolean }> {
  const mods = import.meta.glob<RendererModule>('../render/index.ts');
  const loader = Object.values(mods)[0];
  if (loader) {
    try {
      const mod = await loader();
      if (typeof mod.createRenderer === 'function') return { renderer: await mod.createRenderer(app, host), real: true };
    } catch (e) {
      console.warn('[stackwell] renderer failed to start, using the blank stand-in:', e);
    }
  }
  return { renderer: createStubRenderer(host, app), real: false };
}

async function boot(): Promise<void> {
  const stage = document.getElementById('stage');
  const uiRoot = document.getElementById('ui');
  if (!stage || !uiRoot) throw new Error('Missing #stage or #ui in index.html');

  const app = createApp();
  // Saves live in IndexedDB; the title screen's Continue card reads them, so wait for the cache first.
  await app.ready;
  const { renderer, real } = await makeRenderer(app, stage);
  app.attach({ renderer });
  const ui: UIHandle = createUI(app, uiRoot, renderer);
  app.attach({ ui });
  // the app is fully wired: tell panels to read the first sim
  app.emit({ type: 'simReplaced' });

  const keys = createKeyHandler({ app, ui: () => ui.actions });
  const unlock = (): void => {
    void app.audio.unlock();
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);

  document.addEventListener('visibilitychange', () => { if (document.hidden) app.autosave(); });
  window.addEventListener('pagehide', () => { app.autosave(); app.pageHide(); });

  let last = performance.now();
  let raf = 0;
  const loop = (t: number): void => {
    const dt = t - last;
    last = t;
    try { app.frame(dt); } catch (e) { console.error('[stackwell] frame failed', e); }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);

  if (import.meta.env.DEV) {
    (window as unknown as { __stackwell: unknown }).__stackwell = { app, ui, renderer, realRenderer: real, keys };
  }
  window.addEventListener('beforeunload', () => { cancelAnimationFrame(raf); });
}

boot().catch((e: unknown) => {
  console.error('[stackwell] boot failed', e);
  const root = document.getElementById('app');
  if (root) {
    const div = document.createElement('div');
    div.id = 'boot-error';
    div.textContent = `Stackwell could not start: ${e instanceof Error ? e.message : String(e)}`;
    root.appendChild(div);
  }
});
