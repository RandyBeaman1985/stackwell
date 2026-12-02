// The room-family colour language shared by the views and the DOM UI (minimap, palette chips): one table, kept in step
// with --fam-* in src/ui/tokens.css (a test checks). No pixi imports, so the UI can use it too.
import type { Family } from '../sim';

/** Room family accents as 0xRRGGBB. */
export const FAMILY_COLOR: Record<Family, number> = {
  work: 0x7f9bb8, live: 0xf0b04a, stay: 0xb878bb, eat: 0xee6a58, shop: 0x4fd1b0, leisure: 0x86cf5c, service: 0x8f9bb0, transit: 0xa9b4cb,
};

/** The same colours as CSS hex strings ('#a9b4cb'). */
export const FAMILY_HEX = Object.fromEntries(
  Object.entries(FAMILY_COLOR).map(([k, v]) => [k, `#${v.toString(16).padStart(6, '0')}`]),
) as Record<Family, string>;
