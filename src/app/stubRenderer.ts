// A renderer that draws nothing. Used by unit tests and as a guarded fallback if the real renderer is absent.
import type { App, Renderer } from './contract';

export function createStubRenderer(host?: HTMLElement, app?: App): Renderer {
  let vp = { x0: 30, x1: 90, floor0: -2, floor1: 14, zoom: 1 };
  let el: HTMLElement | null = null;
  if (host) {
    el = document.createElement('div');
    el.setAttribute('data-stub-renderer', '');
    el.style.cssText = 'position:absolute;inset:0;background:linear-gradient(#8fb8d8,#e9d6b5 70%,#4b5a3c);';
    host.appendChild(el);
  }
  const r: Renderer = {
    viewport: () => ({ ...vp }),
    centerOn(floor, x, o) {
      const w = vp.x1 - vp.x0, h = vp.floor1 - vp.floor0;
      vp = { x0: x - w / 2, x1: x + w / 2, floor0: floor - h / 2, floor1: floor + h / 2, zoom: o?.zoom ?? vp.zoom };
    },
    frame() { /* nothing to draw */ },
    screenshot: () => '',
    destroy() { el?.remove(); },
  };
  app?.on('jumpTo', (e) => r.centerOn(e.floor, e.x));
  return r;
}
