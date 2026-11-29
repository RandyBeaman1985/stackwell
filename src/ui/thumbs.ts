// Room thumbnails for the palette and the charter ladder: the rendered art from public/art/thumbs when it
// exists, otherwise a drawn icon (lifts) or a family-coloured monogram (anything else).
import type { BuildableId } from '../sim';
import { ROOM_DEFS } from '../sim';
import { h } from './dom';

const ART = `${import.meta.env.BASE_URL ?? './'}art/thumbs/`;

const initials = (name: string): string => name.split(/\s+/).map((w) => w[0] ?? '').join('').slice(0, 2).toUpperCase();

/** A small lift drawing: shaft rails, a car with closed doors and the kind's mark above it. */
export function liftIcon(id: 'lift_local' | 'lift_express' | 'lift_service'): SVGSVGElement {
  const mark = id === 'lift_express'
    // double chevron: fast, few stops
    ? '<path d="M14 9.5l6-4 6 4M14 13l6-4 6 4" stroke="#fff3d6" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'
    : id === 'lift_service'
      // a little crate: staff and goods
      ? '<rect x="15.5" y="5" width="9" height="7.5" rx="1" fill="#fff3d6"/><path d="M15.5 8.6h9M20 5v7.5" stroke="#3a4150" stroke-width="1.1"/>'
      // up and down arrows: the everyday lift
      : '<path d="M15.5 10.5l3-4 3 4z" fill="#fff3d6"/><path d="M21.5 6.5l3 4 3-4z" fill="#fff3d6" transform="translate(-2.5 0)"/>';
  const wide = id === 'lift_express';
  const carX = wide ? 9 : 11, carW = wide ? 22 : 18;
  const s = `<svg viewBox="0 0 40 40" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="40" height="40" rx="5" fill="#2b3140"/>
    <rect x="${carX - 3}" y="3" width="${carW + 6}" height="34" rx="2" fill="#1b1f2a"/>
    <path d="M${carX - 1.5} 3v34M${carX + carW + 1.5} 3v34" stroke="#59627a" stroke-width="1.2"/>
    ${mark}
    <rect x="${carX}" y="15" width="${carW}" height="19" rx="2" fill="#c9d1e0"/>
    <rect x="${carX + 1.6}" y="17" width="${carW / 2 - 2}" height="15.5" rx="0.8" fill="#8d97ad"/>
    <rect x="${carX + carW / 2 + 0.4}" y="17" width="${carW / 2 - 2}" height="15.5" rx="0.8" fill="#8d97ad"/>
    <rect x="${carX}" y="15" width="${carW}" height="2.2" fill="var(--fam-transit, #c9d1e0)" opacity="0.9"/>
  </svg>`;
  const tpl = document.createElement('template');
  tpl.innerHTML = s.trim();
  return tpl.content.firstElementChild as SVGSVGElement;
}

type LiftId = 'lift_local' | 'lift_express' | 'lift_service';
const isLift = (id: BuildableId): id is LiftId => id === 'lift_local' || id === 'lift_express' || id === 'lift_service';

/**
 * Thumbs listed in the art manifest. Lift thumbs are not rendered yet: they start as a drawn icon and
 * switch to the art once the manifest lists them, so a missing file is never requested (no 404 noise).
 */
let listed: Promise<Set<string>> | null = null;
function listedThumbs(): Promise<Set<string>> {
  // unit tests run the UI in a DOM shim with no server behind it
  if (import.meta.env.MODE === 'test') return Promise.resolve(new Set<string>());
  listed ??= fetch(`${import.meta.env.BASE_URL ?? './'}art/manifest.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((m: { files?: { path?: string }[] } | null) => new Set((m?.files ?? []).map((f) => f.path ?? '').filter((p) => p.startsWith('thumbs/'))))
    .catch(() => new Set<string>());
  return listed;
}

/** Thumbnail element for a buildable. `size` is the image size hint in px. */
export function roomThumb(id: BuildableId, size: number, extraClass = ''): HTMLElement {
  const def = ROOM_DEFS[id];
  const t = h('span', { class: `thumb ${extraClass}`.trim(), style: `--fam:var(--fam-${def.family})` });
  const image = (): HTMLImageElement => h('img', { src: `${ART}${id}.png`, alt: '', width: size, height: size, loading: 'lazy', draggable: 'false' }) as HTMLImageElement;
  if (isLift(id)) {
    t.classList.add('drawn');
    t.appendChild(liftIcon(id));
    void listedThumbs().then((set) => {
      if (!set.has(`thumbs/${id}.png`)) return;
      const img = image();
      img.loading = 'eager'; // not in the DOM until it has loaded, so lazy loading would never start
      img.addEventListener('load', () => { t.classList.remove('drawn'); t.replaceChildren(img); }, { once: true });
    });
    return t;
  }
  const img = image();
  img.addEventListener('error', () => { t.classList.add('swatch'); t.replaceChildren(initials(def.name)); });
  t.appendChild(img);
  return t;
}
