// Save thumbnails: shrink the renderer's screenshot to a small JPEG data URL.
export const THUMB_W = 320;
export const THUMB_H = 180;

/** Size of the largest THUMB_W:THUMB_H crop of a w x h image, centred. Pure, for tests. */
export function coverCrop(w: number, h: number, tw = THUMB_W, th = THUMB_H): { sx: number; sy: number; sw: number; sh: number } {
  const target = tw / th;
  let sw = w, sh = h;
  if (w / h > target) sw = Math.round(h * target); else sh = Math.round(w / target);
  return { sx: Math.round((w - sw) / 2), sy: Math.round((h - sh) / 2), sw, sh };
}

/** Returns a JPEG data URL (about 10 to 20 KB), or null when there is no screenshot or no canvas to shrink it with. */
export async function makeThumb(dataUrl: string): Promise<string | null> {
  if (!dataUrl || !dataUrl.startsWith('data:image') || typeof document === 'undefined' || typeof Image === 'undefined') return null;
  try {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) return null;
    const c = document.createElement('canvas');
    c.width = THUMB_W; c.height = THUMB_H;
    const g = c.getContext('2d');
    if (!g) return null;
    const { sx, sy, sw, sh } = coverCrop(img.naturalWidth, img.naturalHeight);
    g.drawImage(img, sx, sy, sw, sh, 0, 0, THUMB_W, THUMB_H);
    const out = c.toDataURL('image/jpeg', 0.6);
    return out.startsWith('data:image/jpeg') ? out : null;
  } catch {
    return null;
  }
}
