// Small inline-SVG charts with hover/keyboard readouts. No dependencies.
import { h, setText } from './dom';

export interface Series { values: number[]; labels: string[] }

export interface ChartHandle { el: HTMLElement; update(s: Series, extra?: Record<string, number[]>): void }

const NS = 'http://www.w3.org/2000/svg';

function readoutWiring(wrap: HTMLElement, readout: HTMLElement, cursor: SVGElement, count: () => number, slots: () => number, w: number, text: (i: number) => string): void {
  let idx = -1;
  const show = (i: number): void => {
    const n = count();
    if (n === 0) return;
    idx = Math.max(0, Math.min(n - 1, i));
    const x = (slots() - n + idx + 0.5) * (w / slots());
    cursor.setAttribute('x1', String(x)); cursor.setAttribute('x2', String(x));
    cursor.style.display = '';
    readout.hidden = false;
    setText(readout, text(idx));
    readout.style.left = `${(x / w) * 100}%`;
    readout.dataset['side'] = x > w * 0.6 ? 'left' : 'right';
  };
  const hide = (): void => { idx = -1; cursor.style.display = 'none'; readout.hidden = true; };
  wrap.addEventListener('pointermove', (e) => {
    const r = wrap.getBoundingClientRect();
    const n = count();
    if (!n || r.width === 0) return;
    show(Math.floor(((e.clientX - r.left) / r.width) * slots()) - (slots() - n));
  });
  wrap.addEventListener('pointerleave', hide);
  wrap.addEventListener('blur', hide);
  wrap.addEventListener('focus', () => show(count() - 1));
  wrap.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); show((idx < 0 ? count() : idx) - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); show((idx < 0 ? -1 : idx) + 1); }
    else if (e.key === 'Escape' && idx >= 0) { e.stopPropagation(); hide(); }
  });
}

/** Single series as an area/line or bars. */
export function simpleChart(opts: { slots?: number; kind: 'line' | 'bars'; fmt: (n: number) => string; aria: string; height?: number; color?: string; zeroBase?: boolean }): ChartHandle {
  const W = 300, H = opts.height ?? 64;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'chart-svg');
  svg.setAttribute('aria-hidden', 'true');
  const body = document.createElementNS(NS, 'g');
  const cursor = document.createElementNS(NS, 'line');
  cursor.setAttribute('y1', '0'); cursor.setAttribute('y2', String(H)); cursor.setAttribute('class', 'chart-cursor');
  cursor.style.display = 'none';
  svg.append(body, cursor);
  const readout = h('div', { class: 'chart-readout', hidden: true });
  const minL = h('span', { class: 'chart-min' });
  const maxL = h('span', { class: 'chart-max' });
  const wrap = h('div', { class: 'chart', tabindex: 0, role: 'img', 'aria-label': opts.aria, style: `--chart-h:${H}px;${opts.color ? `--chart-color:${opts.color}` : ''}` }, svg, readout, h('div', { class: 'chart-scale' }, maxL, minL));
  let cur: Series = { values: [], labels: [] };
  readoutWiring(wrap, readout, cursor as unknown as SVGElement, () => cur.values.length, () => Math.max(opts.slots ?? 0, cur.values.length), W, (i) => `${cur.labels[i] ?? `#${i + 1}`}: ${opts.fmt(cur.values[i] ?? 0)}`);
  return {
    el: wrap,
    update(s) {
      cur = s;
      const v = s.values;
      body.replaceChildren();
      if (!v.length) { setText(minL, ''); setText(maxL, ''); return; }
      const lo = opts.zeroBase === false ? Math.min(...v) : Math.min(0, ...v);
      let hi = Math.max(...v);
      if (hi === lo) hi = lo + 1;
      const y = (n: number): number => H - 3 - ((n - lo) / (hi - lo)) * (H - 6);
      const slots = Math.max(opts.slots ?? 0, v.length);
      const step = W / slots;
      const off = slots - v.length;
      if (opts.kind === 'bars') {
        const zeroY = y(0 < lo ? lo : 0);
        v.forEach((n, i) => {
          const r = document.createElementNS(NS, 'rect');
          const yy = y(n);
          r.setAttribute('x', String((i + off) * step + step * 0.12));
          r.setAttribute('width', String(Math.max(1, step * 0.76)));
          r.setAttribute('y', String(Math.min(yy, zeroY)));
          r.setAttribute('height', String(Math.max(1, Math.abs(zeroY - yy))));
          r.setAttribute('class', n < 0 ? 'bar neg' : 'bar');
          body.appendChild(r);
        });
      } else {
        const pts = v.map((n, i) => `${(i + off + 0.5) * step},${y(n)}`);
        if (v.length === 1) { const c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', String((off + 0.5) * step)); c.setAttribute('cy', String(y(v[0]!))); c.setAttribute('r', '3'); c.setAttribute('fill', 'var(--chart-color, var(--info))'); body.appendChild(c); }
        const area = document.createElementNS(NS, 'polygon');
        area.setAttribute('points', `${(off + 0.5) * step},${H} ${pts.join(' ')} ${(slots - 0.5) * step},${H}`);
        area.setAttribute('class', 'area');
        const line = document.createElementNS(NS, 'polyline');
        line.setAttribute('points', pts.join(' '));
        line.setAttribute('class', 'line');
        line.setAttribute('vector-effect', 'non-scaling-stroke');
        body.append(area, line);
      }
      setText(maxL, opts.fmt(hi));
      setText(minL, opts.fmt(lo));
    },
  };
}

/** Income up, expenses down, net as a line. */
export function flowChart(opts: { slots?: number; fmt: (n: number) => string; aria: string; height?: number }): ChartHandle {
  const W = 600, H = opts.height ?? 150;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'chart-svg');
  svg.setAttribute('aria-hidden', 'true');
  const body = document.createElementNS(NS, 'g');
  const cursor = document.createElementNS(NS, 'line');
  cursor.setAttribute('y1', '0'); cursor.setAttribute('y2', String(H)); cursor.setAttribute('class', 'chart-cursor');
  cursor.style.display = 'none';
  svg.append(body, cursor);
  const readout = h('div', { class: 'chart-readout', hidden: true });
  const minL = h('span', { class: 'chart-min' });
  const maxL = h('span', { class: 'chart-max' });
  const wrap = h('div', { class: 'chart chart-flow', tabindex: 0, role: 'img', 'aria-label': opts.aria, style: `--chart-h:${H}px` }, svg, readout, h('div', { class: 'chart-scale' }, maxL, minL));
  let cur: Series = { values: [], labels: [] };
  let income: number[] = [], expense: number[] = [];
  readoutWiring(wrap, readout, cursor as unknown as SVGElement, () => cur.values.length, () => Math.max(opts.slots ?? 0, cur.values.length), W, (i) =>
    `${cur.labels[i] ?? ''}: in ${opts.fmt(income[i] ?? 0)}, out ${opts.fmt(expense[i] ?? 0)}, net ${opts.fmt(cur.values[i] ?? 0)}`);
  return {
    el: wrap,
    update(s, extra) {
      cur = s;
      income = extra?.['income'] ?? [];
      expense = extra?.['expense'] ?? [];
      body.replaceChildren();
      const n = s.values.length;
      if (!n) { setText(minL, ''); setText(maxL, ''); return; }
      const hi = Math.max(1, ...income);
      const lo = -Math.max(1, ...expense);
      const y = (v: number): number => 4 + ((hi - v) / (hi - lo)) * (H - 8);
      const slots = Math.max(opts.slots ?? 0, n);
      const step = W / slots;
      const off = slots - n;
      const zero = y(0);
      const axis = document.createElementNS(NS, 'line');
      axis.setAttribute('x1', '0'); axis.setAttribute('x2', String(W)); axis.setAttribute('y1', String(zero)); axis.setAttribute('y2', String(zero)); axis.setAttribute('class', 'axis');
      body.appendChild(axis);
      for (let i = 0; i < n; i++) {
        const inc = document.createElementNS(NS, 'rect');
        inc.setAttribute('x', String((i + off) * step + step * 0.12)); inc.setAttribute('width', String(Math.max(1, step * 0.76)));
        inc.setAttribute('y', String(y(income[i] ?? 0))); inc.setAttribute('height', String(Math.max(0, zero - y(income[i] ?? 0)))); inc.setAttribute('class', 'bar');
        const exp = document.createElementNS(NS, 'rect');
        exp.setAttribute('x', String((i + off) * step + step * 0.12)); exp.setAttribute('width', String(Math.max(1, step * 0.76)));
        exp.setAttribute('y', String(zero)); exp.setAttribute('height', String(Math.max(0, y(-(expense[i] ?? 0)) - zero))); exp.setAttribute('class', 'bar neg');
        body.append(inc, exp);
      }
      const pts = s.values.map((v, i) => `${(i + off + 0.5) * step},${y(Math.max(lo, Math.min(hi, v)))}`).join(' ');
      const line = document.createElementNS(NS, 'polyline');
      line.setAttribute('points', pts); line.setAttribute('class', 'line net'); line.setAttribute('vector-effect', 'non-scaling-stroke');
      body.appendChild(line);
      setText(maxL, `+${opts.fmt(hi)}`);
      setText(minL, `-${opts.fmt(-lo)}`);
    },
  };
}
