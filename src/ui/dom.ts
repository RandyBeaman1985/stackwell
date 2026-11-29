// Minimal DOM helpers: hyperscript, tooltips, change-only text updates.
export type Child = Node | string | number | null | undefined | false;
type Props = {
  class?: string;
  text?: string;
  style?: string;
  on?: Partial<{ [K in keyof HTMLElementEventMap]: (e: HTMLElementEventMap[K]) => void }>;
  [attr: string]: unknown;
};

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props | null, ...kids: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'text') el.textContent = String(v);
      else if (k === 'style') el.setAttribute('style', String(v));
      else if (k === 'on') {
        for (const [ev, fn] of Object.entries(v as Record<string, EventListener>)) el.addEventListener(ev, fn);
      } else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected' || k === 'indeterminate') {
        (el as unknown as Record<string, unknown>)[k] = v;
      } else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, kids);
  return el;
}

export function append(el: Node, kids: (Child | Child[])[]): void {
  for (const k of kids) {
    if (Array.isArray(k)) append(el, k);
    else if (k === null || k === undefined || k === false) continue;
    else el.appendChild(typeof k === 'object' ? k : document.createTextNode(String(k)));
  }
}

export function clear(el: Node): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function setChildren(el: Node, ...kids: (Child | Child[])[]): void {
  clear(el);
  append(el, kids);
}

/** Write text only if it changed (avoids layout churn). */
export function setText(el: Node, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

export function setAttr(el: Element, name: string, value: string | null): void {
  if (value === null) { if (el.hasAttribute(name)) el.removeAttribute(name); return; }
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

export function toggleClass(el: Element, name: string, on: boolean): void {
  if (el.classList.contains(name) !== on) el.classList.toggle(name, on);
}

export function setStyle(el: HTMLElement, prop: string, value: string): void {
  if (el.style.getPropertyValue(prop) !== value) el.style.setProperty(prop, value);
}

/** Re-render `host` only when `sig` differs from the last render. Returns true if it re-rendered. */
export function patch(host: HTMLElement & { _sig?: string }, sig: string, build: () => (Child | Child[])): boolean {
  if (host._sig === sig) return false;
  host._sig = sig;
  setChildren(host, build());
  return true;
}

export function svg(markup: string, cls = 'icon'): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  const el = t.content.firstElementChild as SVGSVGElement;
  el.setAttribute('class', cls);
  el.setAttribute('aria-hidden', 'true');
  return el;
}

// ── tooltip ──
let tipEl: HTMLElement | null = null;
let tipOwner: HTMLElement | null = null;
let tipHideTimer = 0;

export function mountTooltip(root: HTMLElement): void {
  tipEl = h('div', { class: 'tooltip', role: 'tooltip', id: 'sw-tooltip' });
  root.appendChild(tipEl);
}

function placeTip(anchor: HTMLElement): void {
  if (!tipEl) return;
  const r = anchor.getBoundingClientRect();
  tipEl.style.left = '0px';
  tipEl.style.top = '0px';
  const t = tipEl.getBoundingClientRect();
  const pad = 8;
  let x = r.right + 10;
  let y = r.top + r.height / 2 - t.height / 2;
  if (x + t.width > window.innerWidth - pad) x = Math.max(pad, r.left - t.width - 10);
  if (r.width > window.innerWidth * 0.4 || x < r.right && x + t.width > r.left && Math.abs(y - r.top) < 1) {
    x = Math.min(Math.max(pad, r.left), window.innerWidth - t.width - pad);
    y = r.bottom + 8;
    if (y + t.height > window.innerHeight - pad) y = r.top - t.height - 8;
  }
  y = Math.min(Math.max(pad, y), window.innerHeight - t.height - pad);
  tipEl.style.left = `${Math.round(x)}px`;
  tipEl.style.top = `${Math.round(y)}px`;
}

export type TipContent = string | Node | (() => string | Node | null);

/** Show a tooltip on hover and keyboard focus. */
export function tip(el: HTMLElement, content: TipContent, below = false): HTMLElement {
  const show = (): void => {
    if (!tipEl) return;
    const c = typeof content === 'function' ? content() : content;
    if (c === null || c === '') return;
    window.clearTimeout(tipHideTimer);
    tipOwner = el;
    setChildren(tipEl, typeof c === 'string' ? c : c);
    tipEl.classList.add('show');
    el.setAttribute('aria-describedby', 'sw-tooltip');
    if (below) tipEl.dataset['below'] = '1'; else delete tipEl.dataset['below'];
    placeTip(el);
  };
  const hide = (): void => {
    if (tipOwner !== el) return;
    tipHideTimer = window.setTimeout(() => { tipEl?.classList.remove('show'); tipOwner = null; }, 40);
  };
  el.addEventListener('pointerenter', show);
  el.addEventListener('pointerleave', hide);
  el.addEventListener('focus', show);
  el.addEventListener('blur', hide);
  el.addEventListener('pointerdown', () => { if (tipOwner === el) hide(); });
  return el;
}

export function hideTip(): void {
  tipEl?.classList.remove('show');
  tipOwner = null;
}

export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter((e) => e.offsetParent !== null || e === document.activeElement);
}

/** Trap Tab inside a dialog element. */
export function trapFocus(dialog: HTMLElement, e: KeyboardEvent): void {
  if (e.key !== 'Tab') return;
  const list = focusables(dialog);
  if (!list.length) { e.preventDefault(); return; }
  const first = list[0]!, last = list[list.length - 1]!;
  const active = document.activeElement as HTMLElement | null;
  if (e.shiftKey && (active === first || !dialog.contains(active))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (active === last || !dialog.contains(active))) { e.preventDefault(); first.focus(); }
}
