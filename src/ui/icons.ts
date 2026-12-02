// Inline SVG icons (24x24, stroke based, currentColor).
import { svg } from './dom';

const P = (d: string): string => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

const PATHS = {
  pause: P('<path d="M8 5v14M16 5v14"/>'),
  play: P('<path d="M7 4.5v15l12-7.5z" fill="currentColor"/>'),
  fast: P('<path d="M4 5v14l8-7zM12 5v14l8-7z" fill="currentColor"/>'),
  faster: P('<path d="M2 5v14l6.5-7zM9 5v14l6.5-7zM16 5v14l6-7z" fill="currentColor" stroke-width="1"/>'),
  save: P('<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>'),
  menu: P('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  more: P('<circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none"/>'),
  ledger: P('<path d="M5 20V10M10 20V4M15 20v-7M20 20V8"/>'),
  charter: P('<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>'),
  list: P('<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'),
  bell: P('<path d="M6 17V11a6 6 0 0112 0v6l2 2H4zM10 21h4"/>'),
  search: P('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>'),
  close: P('<path d="M6 6l12 12M18 6L6 18"/>'),
  undo: P('<path d="M9 7L4 12l5 5M4 12h10a6 6 0 010 12" transform="translate(0 -4)"/>'),
  redo: P('<path d="M15 7l5 5-5 5M20 12H10a6 6 0 000 12" transform="translate(0 -4)"/>'),
  inspect: P('<path d="M5 3l14 8-6 2-2 6z"/>'),
  demolish: P('<path d="M4 20l9-9M12 5l3-2 6 6-2 3zM9 8l7 7"/>'),
  rent: P('<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.2"/>'),
  eyedropper: P('<path d="M14 6l4 4M17 3l4 4-3 3-4-4zM14 8l-9 9v3h3l9-9"/>'),
  layers: P('<path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5"/>'),
  settings: P('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>'),
  help: P('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 015 .5c0 1.7-2.5 2-2.5 3.5M12 17h.01"/>'),
  sound: P('<path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 010 6M18.5 6.5a8 8 0 010 11"/>'),
  mute: P('<path d="M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6"/>'),
  lock: P('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>'),
  warning: P('<path d="M12 3l10 18H2zM12 10v5M12 18h.01"/>'),
  jump: P('<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>'),
  eye: P('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  chevronL: P('<path d="M15 5l-7 7 7 7"/>'),
  chevronR: P('<path d="M9 5l7 7-7 7"/>'),
  chevronD: P('<path d="M5 9l7 7 7-7"/>'),
  plus: P('<path d="M12 5v14M5 12h14"/>'),
  minus: P('<path d="M5 12h14"/>'),
  sun: P('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M19 5l-1.5 1.5M6.5 17.5L5 19"/>'),
  sunrise: P('<path d="M4 18h16M7 18a5 5 0 0110 0M12 5v3M5 9l2 2M19 9l-2 2"/>'),
  moon: P('<path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z"/>'),
  sunset: P('<path d="M4 18h16M7 18a5 5 0 0110 0M12 8V4M9 7l3 3 3-3"/>'),
  coffee: P('<path d="M4 8h13v6a5 5 0 01-5 5H9a5 5 0 01-5-5zM17 9h2a2 2 0 010 5h-2M7 3v2M11 3v2"/>'),
  download: P('<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>'),
  upload: P('<path d="M12 16V5M7 9l5-5 5 5M5 20h14"/>'),
  trash: P('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  pin: P('<path d="M12 21s7-6 7-11a7 7 0 10-14 0c0 5 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>'),
  home: P('<path d="M4 11l8-7 8 7M6 10v10h12V10"/>'),
  filter: P('<path d="M3 5h18l-7 8v6l-4-2v-4z"/>'),
  info: P('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>'),
  check: P('<path d="M5 12l5 5 9-10"/>'),
  alert: P('<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5h.01"/>'),
  ring: P('<circle cx="12" cy="12" r="8"/>'),
  improve: P('<path d="M12 19V6M6.5 11.5L12 6l5.5 5.5M5 21h14"/>'),
  lantern: P('<path d="M9.5 3h5M10.5 3v2.2M13.5 3v2.2M7.5 9a4.5 4.5 0 019 0v5a4.5 4.5 0 01-9 0zM12 6.5v11M9.5 20.5h5"/>'),
  tower: P('<path d="M7 21V12h10v9M9 12V7h6v5M11 7V3h2v4M5 21h14"/>'),
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName, cls = 'icon'): SVGSVGElement {
  return svg(PATHS[name], cls);
}

/** Mood faces: different shapes per band so mood never relies on colour alone. */
export function moodFace(band: 'calm' | 'uneasy' | 'fuming', cls = 'icon'): SVGSVGElement {
  const mouth = band === 'calm' ? 'M8 14.5q4 3.5 8 0' : band === 'uneasy' ? 'M8.5 15.5h7' : 'M8 17q4-3.5 8 0';
  return svg(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M9 9.5h.01M15 9.5h.01" stroke-width="2.6"/><path d="${mouth}"/></svg>`, cls);
}
