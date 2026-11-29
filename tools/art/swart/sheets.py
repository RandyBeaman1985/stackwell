"""Contact sheet, thumbnails, and the seam test tower."""
import math
import os

import bpy

from . import core, compose
from .core import mat, emit_mat
from .palette import N

FONT = '/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf'


def render_labels(width, height, labels, size=13, color='#f4f1ea'):
    """Render text labels [(text, x, y_top)] in pixel coords into a transparent layer."""
    core.reset_scene()
    font = None
    if os.path.exists(FONT):
        font = bpy.data.fonts.load(FONT, check_existing=True)
    em = emit_mat(color)
    for (s, x, y) in labels:
        cu = bpy.data.curves.new('lbl', 'FONT')
        cu.body = s
        cu.size = size
        cu.align_x = 'LEFT'
        cu.align_y = 'TOP'
        if font:
            cu.font = font
        ob = bpy.data.objects.new('lbl', cu)
        ob.data.materials.append(em)
        # pixel space: x right, z up (y_top measured from top)
        ob.location = (x, 0, height - y)
        ob.rotation_euler = (math.radians(90), 0, 0)
        bpy.context.scene.collection.objects.link(ob)
    core.world('#000000', 0.0)
    core.camera_ortho(0, width, 0, height)
    tmp = os.path.join(core.cache_dir(), '_labels_%d.png' % os.getpid())
    core.setup_render(width, height, samples=16)
    bpy.context.scene.cycles.use_denoising = False
    bpy.context.scene.render.filepath = tmp
    bpy.ops.render.render(write_still=True)
    return core.load_png(tmp)


def contact_sheet(out_path, entries, scale=0.5, width=1680, title='STACKWELL - room sprites (day)', sky=('#8ec3e6', '#e3f0f6')):
    """entries: list of (label, png_path). Shelf-packs sprites at `scale` on a dark board
    with a sky band behind each sprite (windows are see-through)."""
    imgs = []
    for label, p in entries:
        a = core.load_png(p)
        if scale != 1.0:
            a = core.resize(a, max(1, round(a.shape[1] * scale)), max(1, round(a.shape[0] * scale)))
        imgs.append((label, a))
    pad, lab_h, top = 14, 20, 44
    x, y, row_h = pad, top, 0
    places = []
    for label, a in imgs:
        h, w = a.shape[:2]
        if x + w + pad > width and x > pad:
            x = pad
            y += row_h + lab_h + pad
            row_h = 0
        places.append((label, a, x, y + lab_h))
        x += w + pad
        row_h = max(row_h, h)
    H = y + row_h + lab_h + pad
    board = compose.canvas(width, H, (0, 0, 0, 1))
    compose.fill(board, 0, 0, width, H, '#22252b')
    labels = [(title, pad, 12)]
    for label, a, px, py in places:
        h, w = a.shape[:2]
        sk = compose.sky(w, h, *sky)
        compose.over(board, sk, px, py)
        compose.over(board, a, px, py)
        labels.append((label, px, py - lab_h + 3))
    lay = render_labels(width, H, labels[:1], size=20)
    compose.over(board, lay, 0, 0)
    lay = render_labels(width, H, labels[1:], size=12)
    compose.over(board, lay, 0, 0)
    core.save_png(out_path, board)
    return board.shape


def thumbnail(src_path, out_path, size=96, pad=6):
    return thumbnail_arr(core.load_png(src_path), out_path, size, pad)


def lift_thumbnail(shaft_path, car_path, out_path, size=96, pad=6):
    """Thumbnail of a lift kind: one shaft cell with the (open) car sitting in it."""
    a = core.load_png(shaft_path)
    compose.over(a, core.load_png(car_path), 0, 0)
    return thumbnail_arr(a, out_path, size, pad)


def thumbnail_arr(a, out_path, size=96, pad=6):
    h, w = a.shape[:2]
    s = min((size - 2 * pad) / w, (size - 2 * pad) / h)
    nw, nh = max(1, round(w * s)), max(1, round(h * s))
    r = core.resize(a, nw, nh)
    c = compose.canvas(size, size)
    compose.over(c, r, (size - nw) // 2, (size - nh) // 2)
    core.save_png(out_path, c)


def tower(out_path, layout, rooms_dir, extra_dirs=None):
    """Compose a test tower. layout: list of floors bottom->top, each a list of
    sprite file names placed left to right (None = 1-tile gap). Multi-floor sprites
    are placed with their bottom on the given floor."""
    PX, FH = 64, 192
    widths = []
    cache = {}

    def img(name):
        if name not in cache:
            p = os.path.join(rooms_dir, name)
            if not os.path.exists(p):
                for d in (extra_dirs or []):
                    if os.path.exists(os.path.join(d, name)):
                        p = os.path.join(d, name)
            cache[name] = core.load_png(p)
        return cache[name]

    for row in layout:
        w = 0
        for n in row:
            w += PX if n is None else img(n).shape[1]
        widths.append(w)
    W = max(widths) + 2 * PX
    nf = len(layout)
    H = nf * FH + FH
    c = compose.sky(W, H, '#7fb6e0', '#dcecf5')
    compose.fill(c, 0, H - FH // 2, W, H, '#6b6f62')
    for i, row in enumerate(layout):
        x = PX
        ybot = H - FH // 2 - i * FH
        for n in row:
            if n is None:
                x += PX
                continue
            a = img(n)
            compose.over(c, a, x, ybot - a.shape[0])
            x += a.shape[1]
    core.save_png(out_path, c)
    return c
