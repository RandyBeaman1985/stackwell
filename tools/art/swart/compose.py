"""numpy image composition helpers (straight-alpha float RGBA, rows top-to-bottom)."""
import numpy as np

from . import core


def canvas(w, h, color=(0, 0, 0, 0)):
    a = np.zeros((h, w, 4), dtype=np.float32)
    a[...] = color
    return a


def sky(w, h, top='#7fb6e0', bottom='#dcecf5'):
    t = core.srgb01(top); b = core.srgb01(bottom)
    f = np.linspace(0, 1, h, dtype=np.float32)[:, None, None]
    a = np.ones((h, w, 4), dtype=np.float32)
    a[..., :3] = t * (1 - f) + b * f
    return a


def over(dst, src, x, y):
    """Alpha-composite src onto dst at integer (x, y) top-left. Clips to bounds."""
    H, W = dst.shape[:2]
    h, w = src.shape[:2]
    x0, y0 = max(0, x), max(0, y)
    x1, y1 = min(W, x + w), min(H, y + h)
    if x1 <= x0 or y1 <= y0:
        return dst
    s = src[y0 - y:y1 - y, x0 - x:x1 - x]
    d = dst[y0:y1, x0:x1]
    sa = s[..., 3:4]
    da = d[..., 3:4]
    oa = sa + da * (1 - sa)
    rgb = (s[..., :3] * sa + d[..., :3] * da * (1 - sa)) / np.maximum(oa, 1e-6)
    d[..., :3] = np.where(oa > 1e-6, rgb, 0)
    d[..., 3:4] = oa
    return dst


def fill(dst, x0, y0, x1, y1, color):
    c = np.append(core.srgb01(color), 1.0) if isinstance(color, str) else color
    dst[max(0, y0):y1, max(0, x0):x1] = c
    return dst
