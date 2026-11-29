// Reusable small components: meters, segmented controls, sections, key-value rows.
import { h, setAttr, setStyle, setText, toggleClass } from './dom';

export interface Meter { el: HTMLElement; set(value: number, text?: string): void }

/** Horizontal meter 0..100 with a number; never colour alone: the value is printed. */
export function meter(opts: { label: string; tone?: 'mood' | 'plain'; max?: number }): Meter {
  const max = opts.max ?? 100;
  const fill = h('span', { class: 'meter-fill' });
  const val = h('span', { class: 'meter-val num' });
  const el = h('div', { class: 'meter', role: 'meter', 'aria-label': opts.label, 'aria-valuemin': 0, 'aria-valuemax': max }, h('span', { class: 'meter-track' }, fill), val);
  return {
    el,
    set(v, text) {
      const c = Math.max(0, Math.min(max, v));
      setStyle(fill, 'width', `${(c / max) * 100}%`);
      setAttr(el, 'aria-valuenow', String(Math.round(c)));
      setText(val, text ?? String(Math.round(c)));
      if (opts.tone === 'mood') {
        const band = c >= 55 ? 'calm' : c >= 30 ? 'uneasy' : 'fuming';
        if (el.dataset['band'] !== band) { el.dataset['band'] = band; fill.style.background = `var(--mood-${band})`; }
      }
    },
  };
}

export interface Segmented<T extends string> { el: HTMLElement; set(v: T): void }

export function segmented<T extends string>(label: string, options: { value: T; label: string; tip?: string }[], onPick: (v: T) => void): Segmented<T> {
  const el = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label });
  const btns = options.map((o) => {
    const b = h('button', { class: 'seg', type: 'button', role: 'radio', 'aria-checked': 'false', 'data-v': o.value, text: o.label });
    b.addEventListener('click', () => onPick(o.value));
    el.appendChild(b);
    return b;
  });
  el.addEventListener('keydown', (e) => {
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); btns[(i + 1) % btns.length]!.focus(); btns[(i + 1) % btns.length]!.click(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length]!.focus(); btns[(i - 1 + btns.length) % btns.length]!.click(); }
  });
  return {
    el,
    set(v) { for (const b of btns) { const on = b.dataset['v'] === v; setAttr(b, 'aria-checked', String(on)); toggleClass(b, 'on', on); b.tabIndex = on ? 0 : -1; } },
  };
}

export function section(title: string, ...kids: (Node | string | null | false)[]): HTMLElement {
  return h('section', { class: 'sec' }, h('h3', { class: 'sec-title', text: title }), ...kids);
}

export function kv(label: string, value: Node | string): HTMLElement {
  return h('div', { class: 'kv' }, h('span', { class: 'kv-k', text: label }), h('span', { class: 'kv-v' }, value));
}

export function button(label: string, onClick: () => void, opts: { cls?: string; icon?: Node; title?: string; primary?: boolean; danger?: boolean } = {}): HTMLButtonElement {
  const b = h('button', { class: `btn ${opts.primary ? 'primary' : ''} ${opts.danger ? 'danger' : ''} ${opts.cls ?? ''}`.trim(), type: 'button' });
  if (opts.icon) b.append(opts.icon);
  b.append(h('span', { text: label }));
  b.addEventListener('click', onClick);
  return b;
}

export function badge(text: string, tone: 'info' | 'good' | 'warn' | 'bad' | 'dim' = 'dim'): HTMLElement {
  return h('span', { class: `pill ${tone}`, text });
}

export function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  const id = `f${Math.random().toString(36).slice(2, 8)}`;
  control.id = control.id || id;
  return h('div', { class: 'field' }, h('label', { for: control.id, text: label }), control, hint ? h('p', { class: 'hint', text: hint }) : null);
}

/** Level pips: ●●○ with the level printed for screen readers (never colour alone). */
export function pips(level: number, max: number, label: string): HTMLElement {
  const el = h('span', { class: 'pips', role: 'img', 'aria-label': `${label}: level ${level} of ${max}` });
  for (let i = 0; i < max; i++) el.appendChild(h('span', { class: `pip ${i < level ? 'on' : ''}`, 'aria-hidden': 'true' }));
  return el;
}
