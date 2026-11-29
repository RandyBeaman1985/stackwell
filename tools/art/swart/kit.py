"""Shared kit of rounded, bevelled furniture and props.

Scale: 1 BU = 1 tile = 64 px. People are ~0.85 BU tall, so furniture is built at
roughly 0.6 BU per real-world metre (desk top 0.45, chair seat 0.27, door 1.3).
All functions take floor-plan positions (x across, y depth) and stand on FLOOR_Z.
"""
import math

from .core import box, cyl, sphere, torus, prism, text, mat, emit_mat, FLOOR_Z
from .palette import N, PRODUCTS, mix

Z = FLOOR_Z


def M(c, **kw):
    return mat(c, **kw)


# ----------------------------------------------------------------- basic furniture

def rug(x0, x1, y0, y1, color, border=None, r=0.03):
    box(x0, y0, Z, x1, y1, Z + 0.012, M(color, rough=0.95, sheen=0.4), r=0.006, name='rug')
    if border:
        box(x0 + 0.06, y0 + 0.05, Z + 0.012, x1 - 0.06, y1 - 0.05, Z + 0.016, M(border, rough=0.95), name='rugb')


def desk(x, y, w=1.1, d=0.5, top=N['wood_lt'], legs=N['steel_dk'], h=0.45, modesty=None):
    zt = Z + h
    box(x - w / 2, y - d / 2, zt - 0.035, x + w / 2, y + d / 2, zt, M(top, rough=0.45), r=0.012, name='desk')
    for sx in (-1, 1):
        box(x + sx * (w / 2 - 0.05) - 0.022, y - d / 2 + 0.04, Z, x + sx * (w / 2 - 0.05) + 0.022, y + d / 2 - 0.04, zt - 0.035,
            M(legs, rough=0.4, metal=0.3), r=0.008, name='leg')
    if modesty:
        box(x - w / 2 + 0.05, y + d / 2 - 0.05, Z + 0.15, x + w / 2 - 0.05, y + d / 2 - 0.02, zt - 0.04, M(modesty), r=0.01)
    return zt


def monitor(x, y, z, ctx, w=0.36, h=0.22, color=N['ink']):
    box(x - 0.05, y - 0.04, z, x + 0.05, y + 0.04, z + 0.012, M(color), r=0.005)
    box(x - 0.012, y + 0.0, z, x + 0.012, y + 0.02, z + 0.12, M(color), r=0.004)
    box(x - w / 2, y - 0.015, z + 0.08, x + w / 2, y + 0.02, z + 0.08 + h, M(color, rough=0.3), r=0.012, name='mon')
    box(x - w / 2 + 0.018, y - 0.02, z + 0.098, x + w / 2 - 0.018, y - 0.014, z + 0.062 + h, ctx.screen(), name='scr')


def laptop(x, y, z, ctx, color=N['chrome']):
    box(x - 0.14, y - 0.09, z, x + 0.14, y + 0.05, z + 0.012, M(color, metal=0.4, rough=0.35), r=0.004)
    box(x - 0.14, y + 0.04, z, x + 0.14, y + 0.055, z + 0.17, M(color, metal=0.4, rough=0.35), r=0.004, rot=(-12, 0, 0), pivot=(x, y + 0.05, z))
    box(x - 0.12, y + 0.033, z + 0.02, x + 0.12, y + 0.036, z + 0.155, ctx.screen(), rot=(-12, 0, 0), pivot=(x, y + 0.05, z))


def office_chair(x, y, color, facing='back', base=N['charcoal']):
    seat = Z + 0.27
    cyl(x, y, Z + 0.02, Z + 0.035, 0.16, M(base), verts=5, name='base')
    cyl(x, y, Z + 0.03, seat - 0.02, 0.02, M(N['steel'], metal=0.6, rough=0.3))
    box(x - 0.16, y - 0.15, seat - 0.04, x + 0.16, y + 0.15, seat + 0.03, M(color, rough=0.7, sheen=0.3), r=0.04)
    if facing == 'back':     # backrest toward viewer (sitting at desk facing the back wall)
        box(x - 0.15, y - 0.2, seat + 0.03, x + 0.15, y - 0.13, seat + 0.36, M(color, rough=0.7, sheen=0.3), r=0.05)
    elif facing == 'front':
        box(x - 0.15, y + 0.13, seat + 0.03, x + 0.15, y + 0.2, seat + 0.36, M(color, rough=0.7, sheen=0.3), r=0.05)
    elif facing == 'left':
        box(x + 0.12, y - 0.15, seat + 0.03, x + 0.19, y + 0.15, seat + 0.36, M(color, rough=0.7, sheen=0.3), r=0.05)
    else:
        box(x - 0.19, y - 0.15, seat + 0.03, x - 0.12, y + 0.15, seat + 0.36, M(color, rough=0.7, sheen=0.3), r=0.05)


def chair(x, y, color, facing='right', leg=N['wood_dk'], seat_h=0.27, back_h=0.3):
    seat = Z + seat_h
    for dx in (-0.11, 0.11):
        for dy in (-0.1, 0.1):
            box(x + dx - 0.015, y + dy - 0.015, Z, x + dx + 0.015, y + dy + 0.015, seat - 0.02, M(leg), r=0.006)
    box(x - 0.14, y - 0.13, seat - 0.03, x + 0.14, y + 0.13, seat + 0.01, M(color), r=0.02)
    if facing == 'right':      # back on the left side
        box(x - 0.15, y - 0.12, seat, x - 0.11, y + 0.12, seat + back_h, M(color), r=0.02)
    elif facing == 'left':
        box(x + 0.11, y - 0.12, seat, x + 0.15, y + 0.12, seat + back_h, M(color), r=0.02)
    elif facing == 'front':
        box(x - 0.13, y + 0.1, seat, x + 0.13, y + 0.14, seat + back_h, M(color), r=0.02)
    elif facing == 'back':
        box(x - 0.13, y - 0.14, seat, x + 0.13, y - 0.1, seat + back_h * 0.6, M(color), r=0.02)


def stool(x, y, color, h=0.36, leg=N['chrome']):
    cyl(x, y, Z, Z + h - 0.03, 0.02, M(leg, metal=0.7, rough=0.25))
    cyl(x, y, Z, Z + 0.015, 0.1, M(leg, metal=0.7, rough=0.25))
    cyl(x, y, Z + h - 0.04, Z + h, 0.12, M(color, rough=0.5), r=0.02)


def table_round(x, y, rad=0.3, h=0.42, top=N['wood_lt'], leg=N['charcoal']):
    cyl(x, y, Z, Z + 0.02, rad * 0.55, M(leg), r=0.008)
    cyl(x, y, Z, Z + h, 0.025, M(leg))
    cyl(x, y, Z + h - 0.03, Z + h, rad, M(top, rough=0.4), r=0.012)
    return Z + h


def table_rect(x, y, w, d, h=0.42, top=N['wood_lt'], leg=N['wood_dk'], r=0.015):
    zt = Z + h
    box(x - w / 2, y - d / 2, zt - 0.04, x + w / 2, y + d / 2, zt, M(top, rough=0.45), r=r)
    for sx in (-1, 1):
        for sy in (-1, 1):
            box(x + sx * (w / 2 - 0.06) - 0.022, y + sy * (d / 2 - 0.06) - 0.022, Z,
                x + sx * (w / 2 - 0.06) + 0.022, y + sy * (d / 2 - 0.06) + 0.022, zt - 0.04, M(leg), r=0.008)
    return zt


def sofa(x0, x1, y, color, cushion=None, depth=0.5, arm=True, legs=N['wood_dk'], back_h=0.52):
    c = M(color, rough=0.85, sheen=0.6)
    y0, y1 = y - depth / 2, y + depth / 2
    box(x0, y0, Z + 0.05, x1, y1, Z + 0.25, c, r=0.06, name='sofa')
    box(x0, y1 - 0.16, Z + 0.2, x1, y1, Z + back_h, c, r=0.07)
    if arm:
        box(x0 - 0.02, y0, Z + 0.05, x0 + 0.13, y1, Z + 0.38, c, r=0.06)
        box(x1 - 0.13, y0, Z + 0.05, x1 + 0.02, y1, Z + 0.38, c, r=0.06)
    n = max(1, int(round((x1 - x0 - 0.26) / 0.55)))
    cw = (x1 - x0 - 0.26) / n
    cc = M(mix(color, '#ffffff', 0.12), rough=0.85, sheen=0.6)
    for i in range(n):
        a = x0 + 0.13 + i * cw
        box(a + 0.01, y0 + 0.02, Z + 0.22, a + cw - 0.01, y1 - 0.15, Z + 0.3, cc, r=0.04)
    if cushion:
        box(x0 + 0.15, y1 - 0.24, Z + 0.28, x0 + 0.38, y1 - 0.14, Z + 0.48, M(cushion, rough=0.9, sheen=0.5), r=0.05, rot=(0, 12, 0))
        box(x1 - 0.38, y1 - 0.24, Z + 0.28, x1 - 0.15, y1 - 0.14, Z + 0.48, M(cushion, rough=0.9, sheen=0.5), r=0.05, rot=(0, -12, 0))
    for xx in (x0 + 0.06, x1 - 0.06):
        box(xx - 0.02, y0 + 0.05, Z, xx + 0.02, y0 + 0.09, Z + 0.05, M(legs))


def armchair(x, y, color, w=0.55):
    sofa(x - w / 2, x + w / 2, y, color, depth=0.48)


def coffee_table(x, y, w=0.7, d=0.35, top=N['wood'], h=0.2):
    box(x - w / 2, y - d / 2, Z + h - 0.04, x + w / 2, y + d / 2, Z + h, M(top, rough=0.4), r=0.03)
    box(x - w / 2 + 0.05, y - d / 2 + 0.05, Z, x + w / 2 - 0.05, y + d / 2 - 0.05, Z + 0.03, M(mix(top, '#000000', 0.2)), r=0.02)
    for sx in (-1, 1):
        box(x + sx * (w / 2 - 0.06) - 0.02, y - 0.02, Z, x + sx * (w / 2 - 0.06) + 0.02, y + 0.02, Z + h - 0.04, M(mix(top, '#000000', 0.25)))
    return Z + h


def bed_front(x, w, ctx, duvet, head=N['wood'], pillow=N['white'], messy=False, throw=None, head_h=0.75):
    """Bed with its headboard on the back wall, seen from the foot end."""
    D = ctx.D
    y1 = D - 0.02
    y0 = y1 - 0.95
    frame = M(head, rough=0.6)
    box(x - w / 2 - 0.06, y1 - 0.08, Z, x + w / 2 + 0.06, y1, Z + head_h, frame, r=0.05, name='headboard')
    box(x - w / 2, y0, Z + 0.03, x + w / 2, y1 - 0.05, Z + 0.17, frame, r=0.03)
    box(x - w / 2 + 0.02, y0 + 0.02, Z + 0.17, x + w / 2 - 0.02, y1 - 0.06, Z + 0.28, M(N['white'], rough=0.9), r=0.05)
    dv = M(duvet, rough=0.95, sheen=0.7)
    pm = M(pillow, rough=0.95, sheen=0.5)
    if not messy:
        n = 2 if w > 0.9 else 1
        for i in range(n):
            px = x - w / 2 + (i + 0.5) * w / n
            box(px - w / (2 * n) + 0.05, y1 - 0.32, Z + 0.27, px + w / (2 * n) - 0.05, y1 - 0.1, Z + 0.42, pm, r=0.06, rot=(-20, 0, 0))
        box(x - w / 2 - 0.02, y0 - 0.02, Z + 0.22, x + w / 2 + 0.02, y1 - 0.36, Z + 0.33, dv, r=0.05, name='duvet')
        box(x - w / 2 - 0.03, y0 - 0.03, Z + 0.06, x + w / 2 + 0.03, y0 + 0.03, Z + 0.33, dv, r=0.03)
        if throw:
            box(x - w / 2 - 0.03, y0 + 0.1, Z + 0.325, x + w / 2 + 0.03, y0 + 0.32, Z + 0.345, M(throw, rough=0.9, sheen=0.6), r=0.01)
            box(x - w / 2 - 0.035, y0 + 0.1, Z + 0.18, x - w / 2 - 0.015, y0 + 0.32, Z + 0.34, M(throw, rough=0.9, sheen=0.6))
            box(x + w / 2 + 0.015, y0 + 0.1, Z + 0.18, x + w / 2 + 0.035, y0 + 0.32, Z + 0.34, M(throw, rough=0.9, sheen=0.6))
    else:
        box(x - w / 2 + 0.05, y1 - 0.35, Z + 0.27, x - 0.02, y1 - 0.12, Z + 0.4, pm, r=0.06, rot=(-10, 30, 15))
        box(x + 0.1, y0 + 0.1, Z + 0.28, x + w / 2 + 0.1, y0 + 0.35, Z + 0.4, pm, r=0.06, rot=(10, -25, 30))
        sphere(x - w * 0.1, (y0 + y1) / 2, Z + 0.33, w * 0.32, dv, scale=(1.3, 1.0, 0.45))
        sphere(x + w * 0.25, y0 + 0.2, Z + 0.3, w * 0.25, dv, scale=(1.2, 1.1, 0.5))
        box(x + w / 2 - 0.05, y0 + 0.05, Z + 0.0, x + w / 2 + 0.12, y0 + 0.55, Z + 0.3, dv, r=0.05, rot=(0, -12, 0))


def partition(x, ctx, color, door=None, t=0.06, top=None):
    """Interior wall running front-to-back at x (builder space). Its front edge is a
    poche cut face. door: (z_top) leaves a doorway gap near the front."""
    from .palette import N as _N
    D = ctx.D
    zt = top or ctx.ceil
    wm = M(color, rough=0.9)
    if door:
        box(x - t / 2, 0.45, Z, x + t / 2, D, zt, wm)
        box(x - t / 2, 0.0, Z + door, x + t / 2, 0.45, zt, wm)
        box(x - t / 2, -0.005, Z + door, x + t / 2, 0.0, zt, emit_mat(_N['poche']))
    else:
        box(x - t / 2, 0.0, Z, x + t / 2, D, zt, wm)
        box(x - t / 2, -0.005, Z, x + t / 2, 0.0, zt, emit_mat(_N['poche']))


def bed(x0, x1, y, duvet, head=N['wood'], pillow=N['white'], length=None, messy=False, throw=None, side='left'):
    """Bed seen side-on: headboard on `side`, mattress running across the room."""
    d = 0.75
    y0, y1 = y - d / 2, y + d / 2
    frame = M(head, rough=0.6)
    box(x0, y0, Z + 0.04, x1, y1, Z + 0.17, frame, r=0.03, name='bedframe')
    box(x0 + 0.03, y0 + 0.02, Z + 0.17, x1 - 0.03, y1 - 0.02, Z + 0.29, M(N['white'], rough=0.9), r=0.05)
    hx = x0 if side == 'left' else x1
    box(hx - 0.06, y0 - 0.02, Z, hx + 0.06, y1 + 0.02, Z + 0.62, frame, r=0.04, name='headboard')
    dv = M(duvet, rough=0.95, sheen=0.7)
    if side == 'left':
        px0, px1 = x0 + 0.08, x0 + 0.38
        dx0, dx1 = x0 + 0.33, x1 + 0.02
    else:
        px0, px1 = x1 - 0.38, x1 - 0.08
        dx0, dx1 = x0 - 0.02, x1 - 0.33
    if not messy:
        for (a, b) in ((y0 + 0.05, y - 0.02), (y + 0.02, y1 - 0.05)):
            box(px0, a, Z + 0.28, px1, b, Z + 0.4, M(pillow, rough=0.95, sheen=0.5), r=0.05, rot=(0, -18 if side == 'left' else 18, 0))
        box(dx0, y0 - 0.01, Z + 0.25, dx1, y1 + 0.01, Z + 0.34, dv, r=0.05, name='duvet')
        if throw:
            tx0 = dx1 - 0.45 if side == 'left' else dx0
            box(tx0, y0 - 0.02, Z + 0.33, tx0 + 0.45, y1 + 0.02, Z + 0.355, M(throw, rough=0.9, sheen=0.6), r=0.01)
    else:
        # rumpled: duvet bunched and dragged off one side, pillows askew
        box(px0, y0 + 0.05, Z + 0.28, px1, y - 0.04, Z + 0.38, M(pillow, rough=0.95), r=0.05, rot=(25, -40, 10))
        box(px0 + 0.4, y - 0.05, Z + 0.3, px1 + 0.45, y1 - 0.0, Z + 0.4, M(pillow, rough=0.95), r=0.05, rot=(-15, 30, 25))
        mid = (dx0 + dx1) / 2
        sphere(mid, y - 0.05, Z + 0.36, 0.26, dv, scale=(1.5, 1.1, 0.55))
        sphere(mid + 0.35, y + 0.15, Z + 0.33, 0.2, dv, scale=(1.3, 1.2, 0.5))
        edge = dx1 if side == 'left' else dx0
        box(edge - 0.05, y0 - 0.06, Z + 0.02, edge + 0.05, y1 + 0.04, Z + 0.3, dv, r=0.04, rot=(0, 15 if side == 'left' else -15, 0))


def nightstand(x, y, color=N['wood'], ctx=None, lamp_col='#f3e2c4'):
    box(x - 0.15, y - 0.16, Z, x + 0.15, y + 0.16, Z + 0.3, M(color), r=0.025)
    box(x - 0.12, y - 0.165, Z + 0.17, x + 0.12, y - 0.16, Z + 0.26, M(mix(color, '#000000', 0.18)), r=0.005)
    if ctx is not None:
        table_lamp(x, y + 0.02, Z + 0.3, ctx, shade=lamp_col)


def table_lamp(x, y, z, ctx, shade='#f3e2c4', base=N['brass'], h=0.2):
    cyl(x, y, z, z + 0.02, 0.05, M(base, metal=0.6, rough=0.35))
    cyl(x, y, z, z + h * 0.6, 0.012, M(base, metal=0.6, rough=0.35))
    sh = ctx.glow(shade, 2.2, shade) if ctx.lit else M(shade, rough=0.8)
    cyl(x, y, z + h * 0.5, z + h, 0.09, sh, rad2=0.06, verts=20)
    ctx.lamp(x, y - 0.1, z + h * 0.7, power=18)


def floor_lamp(x, y, ctx, shade='#f3e2c4', pole=N['charcoal'], h=1.05):
    cyl(x, y, Z, Z + 0.025, 0.11, M(pole), r=0.008)
    cyl(x, y, Z, Z + h, 0.014, M(pole))
    sh = ctx.glow(shade, 2.0, shade) if ctx.lit else M(shade, rough=0.8)
    cyl(x, y, Z + h - 0.05, Z + h + 0.14, 0.15, sh, rad2=0.1, verts=20)
    ctx.lamp(x, y - 0.12, Z + h, power=35)


def pendant(x, y, ctx, drop=0.55, shade='#2e2f36', glow_col='#ffd9a0', style='dome', size=0.16):
    top = ctx.ceil
    zb = top - drop
    cyl(x, y, zb + size * 0.6, top, 0.006, M(N['ink']))
    if style == 'dome':
        sphere(x, y, zb + size * 0.35, size, M(shade, rough=0.35, metal=0.2), scale=(1, 1, 0.65))
        sphere(x, y, zb + size * 0.12, size * 0.45, ctx.glow(glow_col, 6.0, '#d8d2c6'))
    elif style == 'globe':
        sphere(x, y, zb + size * 0.5, size * 0.8, ctx.glow('#ffe0b0', 1.3, '#e8e2d6') if ctx.lit else M('#e6e0d4', rough=0.3))
    else:  # cone
        cyl(x, y, zb, zb + size, size * 0.9, M(shade, rough=0.4), rad2=size * 0.25)
        sphere(x, y, zb + 0.02, size * 0.35, ctx.glow(glow_col, 6.0, '#d8d2c6'))
    ctx.lamp(x, y - 0.05, zb - 0.06, power=30)


def plant(x, y, size=1.0, pot=N['pot'], leaf=N['leaf'], kind='bush', rng=None):
    s = size
    cyl(x, y, Z, Z + 0.24 * s, 0.13 * s, M(pot, rough=0.7), rad2=0.16 * s, r=0.015)
    cyl(x, y, Z + 0.22 * s, Z + 0.245 * s, 0.14 * s, M('#5a4030', rough=1.0))
    lm = M(leaf, rough=0.75, sheen=0.3)
    lm2 = M(mix(leaf, '#ffffff', 0.18), rough=0.75, sheen=0.3)
    if kind == 'bush':
        sphere(x, y, Z + 0.42 * s, 0.2 * s, lm)
        sphere(x - 0.12 * s, y - 0.02, Z + 0.34 * s, 0.14 * s, lm2)
        sphere(x + 0.13 * s, y + 0.02, Z + 0.36 * s, 0.15 * s, lm)
        sphere(x + 0.02 * s, y - 0.05, Z + 0.55 * s, 0.13 * s, lm2)
    elif kind == 'tall':
        cyl(x, y, Z + 0.2 * s, Z + 0.8 * s, 0.018 * s, M(N['wood_dk']))
        sphere(x, y, Z + 0.95 * s, 0.24 * s, lm, scale=(1, 1, 1.25))
        sphere(x - 0.14 * s, y, Z + 0.78 * s, 0.15 * s, lm2)
        sphere(x + 0.15 * s, y, Z + 0.84 * s, 0.14 * s, lm2)
    elif kind == 'palm':
        cyl(x, y, Z + 0.2 * s, Z + 0.62 * s, 0.02 * s, M(N['wood_dk']))
        for i in range(6):
            a = math.radians(i * 60 + 15)
            # fronds: flattened spheres pushed outward and drooping
            sphere(x + math.cos(a) * 0.16 * s, y + math.sin(a) * 0.08 * s, Z + 0.66 * s - abs(math.cos(a)) * 0.05 * s,
                   0.11 * s, lm if i % 2 else lm2, scale=(1.6 if abs(math.cos(a)) > 0.5 else 1.0, 0.8, 0.45))
        sphere(x, y, Z + 0.72 * s, 0.1 * s, lm2, scale=(1, 1, 0.8))
    elif kind == 'cactus':
        cyl(x, y, Z + 0.22 * s, Z + 0.7 * s, 0.07 * s, lm, r=0.05 * s)
        cyl(x + 0.1 * s, y, Z + 0.4 * s, Z + 0.58 * s, 0.04 * s, lm2, r=0.03 * s)
    elif kind == 'flowers':
        sphere(x, y, Z + 0.36 * s, 0.15 * s, lm)
        cols = ['#f08a6c', '#f2c14e', '#e88fa6', '#ffffff']
        for i in range(6):
            a = i * 1.05
            sphere(x + math.cos(a) * 0.1 * s, y + math.sin(a) * 0.06, Z + 0.43 * s + (i % 2) * 0.05 * s, 0.045 * s,
                   M(cols[i % len(cols)], rough=0.6))


def tree(x, y, h=1.9, leaf=N['leaf'], trunk=N['wood_dk'], crown=0.55):
    cyl(x, y, Z, Z + h * 0.6, 0.05, M(trunk, rough=0.9), rad2=0.035)
    lm = M(leaf, rough=0.8, sheen=0.3)
    lm2 = M(mix(leaf, '#ffffff', 0.2), rough=0.8, sheen=0.3)
    lm3 = M(mix(leaf, '#000000', 0.15), rough=0.8, sheen=0.3)
    sphere(x, y, Z + h * 0.72, crown, lm, scale=(1, 0.8, 0.9))
    sphere(x - crown * 0.6, y - 0.05, Z + h * 0.62, crown * 0.6, lm3, scale=(1, 0.8, 0.9))
    sphere(x + crown * 0.62, y + 0.02, Z + h * 0.66, crown * 0.62, lm2, scale=(1, 0.8, 0.9))
    sphere(x + 0.1, y - 0.1, Z + h * 0.9, crown * 0.55, lm2, scale=(1, 0.8, 0.9))


def shelf_unit(x0, x1, y, z0, z1, ctx, color=N['wood'], rows=4, fill='books', depth=0.3, back=True, palette=None):
    rng = ctx.rng
    c = M(color, rough=0.6)
    box(x0, y - depth / 2, z0, x0 + 0.04, y + depth / 2, z1, c, r=0.008)
    box(x1 - 0.04, y - depth / 2, z0, x1, y + depth / 2, z1, c, r=0.008)
    if back:
        box(x0, y + depth / 2 - 0.02, z0, x1, y + depth / 2, z1, M(mix(color, '#000000', 0.2), rough=0.8))
    pal = palette or PRODUCTS
    for i in range(rows + 1):
        zz = z0 + (z1 - z0) * i / rows
        box(x0, y - depth / 2, zz - 0.02, x1, y + depth / 2, zz + 0.01, c, r=0.005)
        if i == rows:
            continue
        top = z0 + (z1 - z0) * (i + 1) / rows - 0.03
        x = x0 + 0.06
        while x < x1 - 0.1:
            if fill == 'books':
                bw = rng.uniform(0.03, 0.06)
                bh = rng.uniform(0.6, 0.92) * (top - zz - 0.01)
                if rng.random() < 0.12:
                    x += 0.07
                    continue
                box(x, y - depth / 2 + 0.04, zz + 0.01, x + bw, y + depth / 2 - 0.04, zz + 0.01 + bh,
                    M(rng.choice(pal), rough=0.7), r=0.004)
                x += bw + 0.006
            elif fill == 'products':
                bw = rng.uniform(0.08, 0.14)
                bh = rng.uniform(0.45, 0.8) * (top - zz - 0.01)
                col = rng.choice(pal)
                if rng.random() < 0.35:
                    cyl(x + bw / 2, y - 0.02, zz + 0.01, zz + 0.01 + bh, bw / 2.2, M(col, rough=0.45), verts=12)
                else:
                    box(x, y - depth / 2 + 0.03, zz + 0.01, x + bw, y + depth / 2 - 0.06, zz + 0.01 + bh, M(col, rough=0.5), r=0.01)
                x += bw + 0.015
            elif fill == 'linen':
                bw = rng.uniform(0.22, 0.3)
                col = rng.choice(pal)
                n = rng.randint(3, 5)
                for k in range(n):
                    box(x, y - depth / 2 + 0.03, zz + 0.01 + k * 0.045, x + bw, y + depth / 2 - 0.04, zz + 0.05 + k * 0.045,
                        M(col, rough=0.95, sheen=0.5), r=0.015)
                x += bw + 0.04
            elif fill == 'boxes':
                bw = rng.uniform(0.18, 0.3)
                bh = rng.uniform(0.5, 0.85) * (top - zz - 0.01)
                box(x, y - depth / 2 + 0.03, zz + 0.01, x + bw, y + depth / 2 - 0.04, zz + 0.01 + bh,
                    M(rng.choice(pal), rough=0.8), r=0.01)
                x += bw + 0.03
            elif fill == 'objects':
                k = rng.random()
                col = rng.choice(pal)
                if k < 0.3:
                    cyl(x + 0.06, y, zz + 0.01, zz + 0.16, 0.05, M(col, rough=0.3), rad2=0.035, verts=12)
                    x += 0.16
                elif k < 0.55:
                    sphere(x + 0.06, y, zz + 0.07, 0.06, M(col, rough=0.4))
                    x += 0.17
                elif k < 0.8:
                    for b in range(4):
                        box(x + b * 0.04, y - 0.1, zz + 0.01, x + b * 0.04 + 0.035, y + 0.1, zz + 0.2 - b * 0.01, M(rng.choice(pal)), r=0.004)
                    x += 0.22
                else:
                    x += 0.15
            else:
                break


def wall_art(x, z, w, h, colors, frame=N['ink'], y=None, ctx=None, style='abstract'):
    y = (ctx.D if ctx else 1.5) - 0.02 if y is None else y
    box(x - w / 2, y - 0.03, z - h / 2, x + w / 2, y, z + h / 2, M(frame, rough=0.5), r=0.008, name='frame')
    box(x - w / 2 + 0.03, y - 0.035, z - h / 2 + 0.03, x + w / 2 - 0.03, y - 0.03, z + h / 2 - 0.03, M(colors[0], rough=0.8))
    if style == 'abstract':
        sphere(x - w * 0.12, y - 0.04, z + h * 0.08, min(w, h) * 0.2, M(colors[1 % len(colors)], rough=0.8), scale=(1, 0.08, 1))
        box(x, y - 0.042, z - h * 0.32, x + w * 0.32, y - 0.036, z + h * 0.02, M(colors[2 % len(colors)], rough=0.8))
    elif style == 'landscape':
        box(x - w / 2 + 0.03, y - 0.04, z - h / 2 + 0.03, x + w / 2 - 0.03, y - 0.036, z - h * 0.05, M(colors[1 % len(colors)], rough=0.8))
        sphere(x + w * 0.2, y - 0.042, z + h * 0.18, min(w, h) * 0.1, M(colors[2 % len(colors)]), scale=(1, 0.1, 1))
    elif style == 'stripes':
        n = 4
        for i in range(n):
            box(x - w / 2 + 0.03 + i * (w - 0.06) / n, y - 0.04, z - h / 2 + 0.03, x - w / 2 + 0.03 + (i + 0.5) * (w - 0.06) / n,
                y - 0.036, z + h / 2 - 0.03, M(colors[(i + 1) % len(colors)], rough=0.8))


def clock(x, z, y, color='#f4f1ea', rim=N['ink']):
    c = cyl(0, 0, 0, 0.03, 0.16, M(rim), verts=28, axis='Y')
    c.location = (x, y - 0.02, z)
    c2 = cyl(0, 0, 0, 0.032, 0.135, M(color), verts=28, axis='Y')
    c2.location = (x, y - 0.025, z)
    box(x - 0.006, y - 0.05, z, x + 0.006, y - 0.045, z + 0.1, M(rim))
    box(x, y - 0.05, z - 0.006, x + 0.075, y - 0.045, z + 0.006, M(rim))


def whiteboard(x, z, w, h, y, ctx, scribble=True):
    box(x - w / 2, y - 0.03, z - h / 2, x + w / 2, y, z + h / 2, M(N['steel'], metal=0.4, rough=0.35), r=0.01)
    box(x - w / 2 + 0.03, y - 0.035, z - h / 2 + 0.03, x + w / 2 - 0.03, y - 0.03, z + h / 2 - 0.03, M('#fbfbf8', rough=0.25))
    if scribble:
        rng = ctx.rng
        for i in range(4):
            yy = z + h / 2 - 0.12 - i * 0.12
            ww = rng.uniform(0.3, 0.8) * (w - 0.2)
            box(x - w / 2 + 0.1, y - 0.04, yy - 0.012, x - w / 2 + 0.1 + ww, y - 0.036, yy + 0.012,
                M(rng.choice(['#5b7a99', '#d9503c', '#3fb592', '#2e2f36']), rough=0.6))


def tv(x, z, w, y, ctx, h=None):
    h = h or w * 0.58
    box(x - w / 2, y - 0.05, z, x + w / 2, y - 0.01, z + h, M(N['ink'], rough=0.3), r=0.015)
    box(x - w / 2 + 0.025, y - 0.056, z + 0.025, x + w / 2 - 0.025, y - 0.05, z + h - 0.025,
        ctx.screen('#8ec9ff') if ctx.lit else M('#1f242c', rough=0.2, spec=0.7))


def tv_unit(x, y, w, ctx, color=N['wood'], tvw=0.8):
    box(x - w / 2, y - 0.18, Z + 0.02, x + w / 2, y + 0.18, Z + 0.24, M(color, rough=0.55), r=0.025)
    box(x - w / 2 + 0.04, y - 0.185, Z + 0.06, x - 0.02, y - 0.18, Z + 0.2, M(mix(color, '#000000', 0.15)), r=0.005)
    box(x + 0.02, y - 0.185, Z + 0.06, x + w / 2 - 0.04, y - 0.18, Z + 0.2, M(mix(color, '#000000', 0.15)), r=0.005)
    tv(x, Z + 0.42, tvw, ctx.D, ctx)


def kitchen(x0, x1, ctx, cab='#f4f1ea', top=N['charcoal'], upper=True, fridge='left', accent=None):
    """Kitchen run against the back wall: base cabinets, worktop, sink, hob, upper units, fridge."""
    D = ctx.D
    y0, y1 = D - 0.42, D - 0.01
    fx = None
    if fridge == 'left':
        fx = (x0, x0 + 0.48); x0 += 0.5
    elif fridge == 'right':
        fx = (x1 - 0.48, x1); x1 -= 0.5
    cm = M(cab, rough=0.5)
    box(x0, y0, Z, x1, y1, Z + 0.48, cm, r=0.012, name='cab')
    n = max(1, int(round((x1 - x0) / 0.4)))
    for i in range(n):
        a = x0 + (x1 - x0) * i / n
        b = x0 + (x1 - x0) * (i + 1) / n
        box(a + 0.015, y0 - 0.006, Z + 0.06, b - 0.015, y0, Z + 0.44, M(accent or mix(cab, '#000000', 0.06), rough=0.45), r=0.006)
        box((a + b) / 2 - 0.05, y0 - 0.02, Z + 0.39, (a + b) / 2 + 0.05, y0 - 0.006, Z + 0.405, M(N['steel'], metal=0.7, rough=0.3))
    box(x0 - 0.01, y0 - 0.02, Z + 0.48, x1 + 0.01, y1, Z + 0.52, M(top, rough=0.35), r=0.006)
    # sink + tap
    sx = x0 + (x1 - x0) * 0.3
    box(sx - 0.16, y0 + 0.06, Z + 0.515, sx + 0.16, y1 - 0.08, Z + 0.525, M(N['chrome'], metal=0.8, rough=0.25))
    cyl(sx, y1 - 0.06, Z + 0.52, Z + 0.68, 0.012, M(N['chrome'], metal=0.8, rough=0.25))
    box(sx - 0.012, y1 - 0.16, Z + 0.66, sx + 0.012, y1 - 0.05, Z + 0.68, M(N['chrome'], metal=0.8, rough=0.25))
    # hob + pan
    hx = x0 + (x1 - x0) * 0.72
    box(hx - 0.2, y0 + 0.06, Z + 0.52, hx + 0.2, y1 - 0.06, Z + 0.528, M(N['ink'], rough=0.2))
    cyl(hx - 0.08, y0 + 0.2, Z + 0.528, Z + 0.6, 0.08, M(N['charcoal'], metal=0.5, rough=0.4))
    # backsplash
    box(x0, y1 - 0.02, Z + 0.52, x1, y1, Z + 0.85, M(mix(cab, accent or '#9fc', 0.25) if accent else '#e7e3dc', rough=0.3))
    if upper:
        box(x0, D - 0.3, Z + 1.0, x1, D - 0.01, Z + 1.42, cm, r=0.012)
        for i in range(n):
            a = x0 + (x1 - x0) * i / n
            b = x0 + (x1 - x0) * (i + 1) / n
            box(a + 0.015, D - 0.306, Z + 1.02, b - 0.015, D - 0.3, Z + 1.4, M(accent or mix(cab, '#000000', 0.06), rough=0.45), r=0.006)
        box(hx - 0.22, D - 0.36, Z + 0.95, hx + 0.22, D - 0.01, Z + 1.02, M(N['steel'], metal=0.6, rough=0.35), r=0.01)
    if fx:
        fridge_unit((fx[0] + fx[1]) / 2, D - 0.24, ctx)


def fridge_unit(x, y, ctx, color=N['chrome'], h=1.15, w=0.46):
    box(x - w / 2, y - 0.22, Z, x + w / 2, y + 0.22, Z + h, M(color, metal=0.35, rough=0.3), r=0.04)
    box(x - w / 2 + 0.01, y - 0.225, Z + h * 0.62, x + w / 2 - 0.01, y - 0.22, Z + h * 0.625, M(N['steel_dk']))
    box(x + w / 2 - 0.07, y - 0.25, Z + h * 0.66, x + w / 2 - 0.05, y - 0.22, Z + h * 0.85, M(N['steel_dk'], metal=0.6))
    box(x + w / 2 - 0.07, y - 0.25, Z + h * 0.3, x + w / 2 - 0.05, y - 0.22, Z + h * 0.55, M(N['steel_dk'], metal=0.6))


def door(x, w, ctx, color='#f4f1ea', frame=None, h=1.3, glass=False, handle=N['brass'], sign=None):
    """Door on the back wall."""
    y = ctx.D
    fr = M(frame or mix(color, '#000000', 0.2), rough=0.5)
    box(x - w / 2 - 0.05, y - 0.04, Z, x + w / 2 + 0.05, y, Z + h + 0.05, fr, r=0.01)
    if glass:
        box(x - w / 2, y - 0.045, Z, x + w / 2, y - 0.04, Z + h, M(N['glass'], rough=0.1, spec=0.7))
    else:
        box(x - w / 2, y - 0.06, Z, x + w / 2, y - 0.04, Z + h, M(color, rough=0.5), r=0.008)
        box(x - w / 2 + 0.06, y - 0.065, Z + h * 0.55, x + w / 2 - 0.06, y - 0.06, Z + h - 0.08, M(mix(color, '#000000', 0.07)), r=0.006)
        box(x - w / 2 + 0.06, y - 0.065, Z + 0.1, x + w / 2 - 0.06, y - 0.06, Z + h * 0.48, M(mix(color, '#000000', 0.07)), r=0.006)
    box(x + w / 2 - 0.12, y - 0.09, Z + h * 0.48, x + w / 2 - 0.05, y - 0.06, Z + h * 0.5, M(handle, metal=0.7, rough=0.3), r=0.006)
    if sign:
        box(x - 0.14, y - 0.05, Z + h + 0.12, x + 0.14, y - 0.03, Z + h + 0.24, M(sign[0]), r=0.01)


def counter(x0, x1, y, color, top=N['wood_lt'], h=0.55, d=0.45, front=None):
    box(x0, y - d / 2, Z, x1, y + d / 2, Z + h - 0.04, M(color, rough=0.55), r=0.02, name='counter')
    box(x0 - 0.03, y - d / 2 - 0.03, Z + h - 0.04, x1 + 0.03, y + d / 2, Z + h, M(top, rough=0.35), r=0.012)
    box(x0, y - d / 2 - 0.004, Z, x1, y - d / 2 + 0.02, Z + 0.06, M(mix(color, '#000000', 0.35)))
    if front:
        n = max(1, int((x1 - x0) / 0.5))
        for i in range(n):
            a = x0 + (x1 - x0) * (i + 0.15) / n
            b = x0 + (x1 - x0) * (i + 0.85) / n
            box(a, y - d / 2 - 0.008, Z + 0.12, b, y - d / 2, Z + h - 0.1, M(front, rough=0.5), r=0.01)
    return Z + h


def register(x, y, z):
    box(x - 0.12, y - 0.1, z, x + 0.12, y + 0.1, z + 0.08, M(N['charcoal']), r=0.015)
    box(x - 0.1, y + 0.0, z + 0.08, x + 0.1, y + 0.04, z + 0.2, M(N['ink']), r=0.01, rot=(-15, 0, 0))


def espresso(x, y, z, color=N['chrome']):
    box(x - 0.2, y - 0.14, z, x + 0.2, y + 0.14, z + 0.3, M(color, metal=0.7, rough=0.25), r=0.03)
    box(x - 0.17, y - 0.15, z + 0.12, x + 0.17, y - 0.14, z + 0.26, M(N['ink']), r=0.01)
    for dx in (-0.09, 0.09):
        cyl(dx + x, y - 0.17, z + 0.06, z + 0.1, 0.03, M(N['ink']))
    cyl(x - 0.09, y - 0.17, z, z + 0.05, 0.025, M('#ffffff'))


def cake_case(x0, x1, y, ctx, h=0.55, d=0.42):
    box(x0, y - d / 2, Z, x1, y + d / 2, Z + 0.4, M('#f4f1ea', rough=0.5), r=0.02)
    box(x0, y - d / 2 - 0.004, Z + 0.4, x1, y + d / 2, Z + 0.42, M(N['wood_lt']))
    box(x0 + 0.02, y - d / 2 + 0.02, Z + 0.42, x1 - 0.02, y + d / 2 - 0.02, Z + h + 0.15, M(N['glass'], rough=0.05, alpha=0.35))
    rng = ctx.rng
    x = x0 + 0.1
    cols = ['#f08a6c', '#f2c14e', '#e88fa6', '#c98a5a', '#8a5a3a', '#f4f1ea']
    while x < x1 - 0.1:
        c = rng.choice(cols)
        cyl(x, y - 0.03, Z + 0.43, Z + 0.5, 0.06, M(c, rough=0.6))
        if rng.random() < 0.5:
            sphere(x, y - 0.03, Z + 0.52, 0.025, M('#d9503c'))
        x += 0.16
    if ctx.lit:
        box(x0 + 0.05, y - 0.05, Z + h + 0.12, x1 - 0.05, y + 0.05, Z + h + 0.13, ctx.glow('#fff4e0', 3.0))


def menu_board(x, z, w, h, y, ctx, bg=N['ink'], accent='#f2c14e', lines=5):
    box(x - w / 2, y - 0.04, z - h / 2, x + w / 2, y, z + h / 2, M(N['wood_dk'], rough=0.6), r=0.01)
    box(x - w / 2 + 0.03, y - 0.045, z - h / 2 + 0.03, x + w / 2 - 0.03, y - 0.04, z + h / 2 - 0.03, M(bg, rough=0.9))
    box(x - w / 2 + 0.08, y - 0.05, z + h / 2 - 0.13, x + w * 0.1, y - 0.045, z + h / 2 - 0.08, M(accent, rough=0.6))
    rng = ctx.rng
    for i in range(lines):
        yy = z + h / 2 - 0.2 - i * (h - 0.3) / lines
        box(x - w / 2 + 0.08, y - 0.05, yy - 0.012, x - w / 2 + 0.08 + rng.uniform(0.3, 0.6) * (w - 0.3), y - 0.045, yy + 0.012, M('#f4f1ea', rough=0.8))
        box(x + w / 2 - 0.2, y - 0.05, yy - 0.012, x + w / 2 - 0.08, y - 0.045, yy + 0.012, M(accent, rough=0.8))


def cup(x, y, z, color='#ffffff'):
    cyl(x, y, z, z + 0.05, 0.03, M(color, rough=0.3))


def plate(x, y, z, food=None):
    cyl(x, y, z, z + 0.008, 0.07, M('#ffffff', rough=0.3))
    if food:
        sphere(x, y, z + 0.02, 0.04, M(food, rough=0.7), scale=(1.2, 1, 0.6))


def booth(x0, x1, y, color, facing='right', back_h=0.55):
    c = M(color, rough=0.6, coat=0.3)
    box(x0, y - 0.25, Z, x1, y + 0.25, Z + 0.25, M(mix(color, '#000000', 0.3)), r=0.02)
    box(x0, y - 0.25, Z + 0.22, x1, y + 0.25, Z + 0.3, c, r=0.04)
    if facing == 'right':
        box(x0, y - 0.25, Z + 0.2, x0 + 0.14, y + 0.25, Z + back_h, c, r=0.05)
    else:
        box(x1 - 0.14, y - 0.25, Z + 0.2, x1, y + 0.25, Z + back_h, c, r=0.05)


def clothes_rack(x, y, w, ctx, colors, h=0.95, pole=N['chrome']):
    pm = M(pole, metal=0.8, rough=0.25)
    for sx in (-1, 1):
        cyl(x + sx * w / 2, y, Z, Z + h, 0.015, pm)
        box(x + sx * w / 2 - 0.1, y - 0.012, Z, x + sx * w / 2 + 0.1, y + 0.012, Z + 0.02, pm)
    cyl(x - w / 2, y, Z + h - 0.01, Z + h + 0.01, 0.015, pm)
    bar = cyl(0, 0, 0, w, 0.014, pm, axis='X')
    bar.location = (x, y, Z + h)
    rng = ctx.rng
    n = int(w / 0.075)
    for i in range(n):
        xx = x - w / 2 + 0.06 + i * (w - 0.12) / max(1, n - 1)
        c = colors[(i // 2 + rng.randint(0, 1)) % len(colors)]
        long_ = rng.random() < 0.4
        box(xx - 0.018, y - 0.17, Z + h - (0.62 if long_ else 0.42), xx + 0.018, y + 0.17, Z + h - 0.03,
            M(c, rough=0.9, sheen=0.5), r=0.012)


def mannequin(x, y, color, ctx, base=N['charcoal']):
    cyl(x, y, Z, Z + 0.02, 0.12, M(base), r=0.006)
    cyl(x, y, Z, Z + 0.38, 0.012, M(N['chrome'], metal=0.8))
    body = M(color, rough=0.85, sheen=0.4)
    cyl(x, y, Z + 0.32, Z + 0.6, 0.13, body, rad2=0.1, r=0.03)
    cyl(x, y, Z + 0.58, Z + 0.86, 0.1, body, rad2=0.13, r=0.04)
    sphere(x, y, Z + 0.98, 0.075, M('#f1ebe2', rough=0.4))
    cyl(x, y, Z + 0.86, Z + 0.92, 0.03, M('#f1ebe2', rough=0.4))


def display_table(x, y, w, ctx, color=N['wood_lt'], colors=None):
    zt = table_rect(x, y, w, 0.5, h=0.38, top=color, leg=mix(color, '#000000', 0.3))
    rng = ctx.rng
    xx = x - w / 2 + 0.1
    cols = colors or PRODUCTS
    while xx < x + w / 2 - 0.15:
        c = rng.choice(cols)
        n = rng.randint(2, 4)
        for k in range(n):
            box(xx, y - 0.14, zt + k * 0.03, xx + 0.2, y + 0.14, zt + k * 0.03 + 0.028, M(c, rough=0.9, sheen=0.4), r=0.01)
        xx += 0.26


def crate(x, y, color, w=0.4, h=0.2, fruit=None):
    box(x - w / 2, y - 0.17, Z, x + w / 2, y + 0.17, Z + h, M(N['wood_lt'], rough=0.8), r=0.01)
    for i in range(3):
        box(x - w / 2 - 0.004, y - 0.174, Z + 0.03 + i * h / 3, x + w / 2 + 0.004, y - 0.17, Z + 0.03 + i * h / 3 + 0.03, M(N['wood'], rough=0.8))
    if fruit:
        n = int(w / 0.08)
        for i in range(n):
            for j in range(2):
                sphere(x - w / 2 + 0.05 + i * (w - 0.1) / max(1, n - 1), y - 0.07 + j * 0.14, Z + h + 0.02, 0.045, M(fruit, rough=0.5))


def produce_stand(x0, x1, y, ctx, fruits=('#d9503c', '#f2c14e', '#5da843', '#ef8a3c', '#8a4f86')):
    """Tiered produce display."""
    w = x1 - x0
    box(x0, y - 0.25, Z, x1, y + 0.25, Z + 0.3, M(N['wood'], rough=0.7), r=0.02)
    box(x0, y + 0.0, Z + 0.3, x1, y + 0.25, Z + 0.48, M(N['wood'], rough=0.7), r=0.02)
    n = max(1, int(w / 0.35))
    for i in range(n):
        f = fruits[i % len(fruits)]
        cx = x0 + (i + 0.5) * w / n
        for k in range(4):
            sphere(cx - 0.1 + k * 0.065, y - 0.12, Z + 0.33, 0.045, M(f, rough=0.45))
            sphere(cx - 0.07 + k * 0.065, y - 0.04, Z + 0.34, 0.045, M(f, rough=0.45))
        f2 = fruits[(i + 2) % len(fruits)]
        for k in range(3):
            sphere(cx - 0.07 + k * 0.07, y + 0.12, Z + 0.52, 0.048, M(f2, rough=0.45))


def fridge_case(x0, x1, ctx, h=1.2, colors=None):
    D = ctx.D
    y0, y1 = D - 0.4, D - 0.02
    box(x0, y0, Z, x1, y1, Z + h, M(N['white'], rough=0.4), r=0.02)
    box(x0 + 0.04, y0 + 0.02, Z + 0.12, x1 - 0.04, y1 - 0.02, Z + h - 0.08, M('#a9bcc8', rough=0.4))
    rng = ctx.rng
    cols = colors or PRODUCTS
    for r_ in range(3):
        zz = Z + 0.15 + r_ * (h - 0.3) / 3
        box(x0 + 0.04, y0 + 0.04, zz - 0.01, x1 - 0.04, y1 - 0.04, zz, M(N['steel']))
        x = x0 + 0.08
        while x < x1 - 0.1:
            c = rng.choice(cols)
            cyl(x + 0.035, y0 + 0.15, zz, zz + rng.uniform(0.15, 0.25), 0.035, M(c, rough=0.35), verts=12)
            x += 0.085
    box(x0 + 0.02, y0 - 0.01, Z + 0.1, x1 - 0.02, y0, Z + h - 0.06, M(N['glass'], rough=0.05, alpha=0.12))
    for xx in (x0 + 0.02, (x0 + x1) / 2 - 0.01, x1 - 0.04):
        box(xx, y0 - 0.02, Z + 0.1, xx + 0.02, y0, Z + h - 0.06, M(N['steel'], metal=0.5))
    if ctx.lit:
        box(x0 + 0.05, y0 + 0.02, Z + h - 0.1, x1 - 0.05, y0 + 0.05, Z + h - 0.08, ctx.glow('#e8f6ff', 2.0))
        ctx.lamp((x0 + x1) / 2, y0 + 0.15, Z + h * 0.6, power=5, color='#dff2ff', radius=0.3)


def treadmill(x, y, ctx, color=N['charcoal'], accent='#5da843'):
    box(x - 0.48, y - 0.2, Z, x + 0.36, y + 0.2, Z + 0.12, M(color, rough=0.5), r=0.04)
    box(x - 0.45, y - 0.17, Z + 0.12, x + 0.3, y + 0.17, Z + 0.135, M(N['ink'], rough=0.9))
    box(x - 0.5, y - 0.21, Z + 0.02, x - 0.4, y + 0.21, Z + 0.1, M(accent, rough=0.5), r=0.03)
    for sy in (-0.18, 0.18):
        box(x + 0.3, y + sy - 0.025, Z + 0.1, x + 0.36, y + sy + 0.025, Z + 0.7, M('#b8bec4', metal=0.6, rough=0.3), r=0.015)
        box(x + 0.05, y + sy - 0.02, Z + 0.6, x + 0.36, y + sy + 0.02, Z + 0.63, M('#b8bec4', metal=0.6, rough=0.3), r=0.01)
    box(x + 0.22, y - 0.2, Z + 0.66, x + 0.44, y + 0.2, Z + 0.8, M(color, rough=0.5), r=0.04, rot=(0, -25, 0))
    box(x + 0.27, y - 0.13, Z + 0.75, x + 0.42, y + 0.0, Z + 0.77, ctx.screen('#7ef0b0'), rot=(0, -25, 0))


def exercise_bike(x, y, ctx, color=N['charcoal'], accent='#5da843'):
    box(x - 0.25, y - 0.15, Z, x + 0.25, y + 0.15, Z + 0.04, M(color), r=0.015)
    box(x - 0.04, y - 0.03, Z, x + 0.04, y + 0.03, Z + 0.38, M(accent, rough=0.4), r=0.015, rot=(0, -15, 0))
    box(x - 0.2, y - 0.08, Z + 0.36, x + 0.0, y + 0.08, Z + 0.4, M(N['ink']), r=0.03)
    box(x + 0.12, y - 0.03, Z, x + 0.18, y + 0.03, Z + 0.55, M(accent, rough=0.4), r=0.015, rot=(0, 15, 0))
    box(x + 0.15, y - 0.15, Z + 0.52, x + 0.25, y + 0.15, Z + 0.56, M(N['ink']), r=0.015)
    w = cyl(0, 0, 0, 0.08, 0.14, M(color, metal=0.4), axis='Y', verts=24)
    w.location = (x + 0.1, y, Z + 0.17)


def weight_rack(x0, x1, ctx, color=N['charcoal']):
    D = ctx.D
    y = D - 0.3
    box(x0, y - 0.18, Z, x1, y + 0.18, Z + 0.06, M(color), r=0.015)
    for t in range(2):
        zz = Z + 0.2 + t * 0.22
        box(x0, y - 0.15 + t * 0.12, zz - 0.02, x1, y + 0.05 + t * 0.12, zz, M(color, metal=0.4), r=0.01)
        n = int((x1 - x0) / 0.14)
        for i in range(n):
            xx = x0 + 0.07 + i * 0.14
            cc = ['#d9503c', '#f2c14e', '#5b7a99', '#5da843', N['ink']][(i + t) % 5]
            sphere(xx, y - 0.05 + t * 0.12, zz + 0.05, 0.05, M(cc, rough=0.4), scale=(0.6, 1.0, 1.0))
    for sx in (x0 + 0.03, x1 - 0.03):
        box(sx - 0.02, y - 0.02, Z, sx + 0.02, y + 0.15, Z + 0.55, M(color), r=0.008)


def bench_press(x, y, color=N['charcoal'], pad='#5da843'):
    box(x - 0.35, y - 0.1, Z + 0.22, x + 0.25, y + 0.1, Z + 0.28, M(pad, rough=0.6), r=0.04)
    box(x - 0.3, y - 0.04, Z, x - 0.25, y + 0.04, Z + 0.22, M(color))
    box(x + 0.15, y - 0.04, Z, x + 0.2, y + 0.04, Z + 0.22, M(color))
    for sy in (-0.22, 0.22):
        box(x - 0.42, y + sy - 0.02, Z, x - 0.38, y + sy + 0.02, Z + 0.62, M(N['steel'], metal=0.6))
    bar = cyl(0, 0, 0, 0.7, 0.012, M(N['chrome'], metal=0.9, rough=0.2), axis='Y')
    bar.location = (x - 0.4, y, Z + 0.6)
    for sy in (-0.3, 0.3):
        p = cyl(0, 0, 0, 0.05, 0.13, M(N['ink'], rough=0.4), axis='Y', verts=24)
        p.location = (x - 0.4, y + sy, Z + 0.6)


def yoga_mat(x, y, color):
    box(x - 0.4, y - 0.15, Z, x + 0.4, y + 0.15, Z + 0.015, M(color, rough=0.8), r=0.006)
    cyl(0, 0, 0, 0.3, 0.05, M(color, rough=0.8), axis='Y').location = (x + 0.45, y, Z + 0.05)


def ball(x, y, rad, color):
    sphere(x, y, Z + rad, rad, M(color, rough=0.5, coat=0.4))


def bench(x, y, w, color=N['wood'], leg=N['charcoal'], back=False):
    box(x - w / 2, y - 0.14, Z + 0.22, x + w / 2, y + 0.14, Z + 0.26, M(color, rough=0.6), r=0.02)
    for sx in (-1, 1):
        box(x + sx * (w / 2 - 0.08) - 0.03, y - 0.12, Z, x + sx * (w / 2 - 0.08) + 0.03, y + 0.12, Z + 0.22, M(leg), r=0.01)
    if back:
        box(x - w / 2, y + 0.1, Z + 0.26, x + w / 2, y + 0.15, Z + 0.5, M(color, rough=0.6), r=0.02)


def planter(x0, x1, y, h=0.3, color=N['concrete'], leaf=N['leaf'], ctx=None, flowers=True):
    box(x0, y - 0.2, Z, x1, y + 0.2, Z + h, M(color, rough=0.8), r=0.03)
    box(x0 + 0.03, y - 0.17, Z + h - 0.02, x1 - 0.03, y + 0.17, Z + h + 0.005, M('#5a4030', rough=1.0))
    n = max(1, int((x1 - x0) / 0.22))
    lm = M(leaf, rough=0.8, sheen=0.3)
    lm2 = M(mix(leaf, '#ffffff', 0.2), rough=0.8, sheen=0.3)
    cols = ['#f08a6c', '#f2c14e', '#e88fa6', '#ffffff', '#b98bb4']
    for i in range(n):
        cx = x0 + (i + 0.5) * (x1 - x0) / n
        sphere(cx, y, Z + h + 0.08, 0.13, lm if i % 2 else lm2, scale=(1, 0.9, 0.8))
        if flowers and ctx is not None:
            for k in range(2):
                sphere(cx - 0.05 + k * 0.1, y - 0.08, Z + h + 0.15 + k * 0.03, 0.035, M(cols[(i + k) % len(cols)], rough=0.6))


def pipe_run(x0, x1, z, y, rad, color, axis='X'):
    p = cyl(0, 0, 0, abs(x1 - x0), rad, M(color, metal=0.5, rough=0.35), axis=axis, verts=14)
    if axis == 'X':
        p.location = ((x0 + x1) / 2, y, z)
    else:
        p.location = (x0, y, (z + x1) / 2)
    return p


def vpipe(x, y, z0, z1, rad, color):
    return cyl(x, y, z0, z1, rad, M(color, metal=0.5, rough=0.35), verts=14)


def tank(x, y, rad, h, color, ctx, gauge=True):
    cyl(x, y, Z + 0.06, Z + h, rad, M(color, metal=0.3, rough=0.4), verts=28, r=0.04)
    sphere(x, y, Z + h, rad * 0.98, M(color, metal=0.3, rough=0.4), scale=(1, 1, 0.35))
    for sx in (-1, 1):
        box(x + sx * rad * 0.6 - 0.03, y - 0.05, Z, x + sx * rad * 0.6 + 0.03, y + 0.05, Z + 0.08, M(N['charcoal']))
    box(x - rad, y - rad - 0.005, Z + h * 0.3, x + rad, y - rad + 0.02, Z + h * 0.34, M(mix(color, '#000000', 0.3)))
    if gauge:
        g = cyl(0, 0, 0, 0.03, 0.06, M(N['white']), axis='Y', verts=20)
        g.location = (x, y - rad - 0.01, Z + h * 0.65)


def panel_box(x, z, w, h, y, ctx, color=N['steel'], lights=True):
    box(x - w / 2, y - 0.18, z, x + w / 2, y, z + h, M(color, metal=0.3, rough=0.45), r=0.015)
    box(x - 0.005, y - 0.185, z + 0.03, x + 0.005, y - 0.18, z + h - 0.03, M(mix(color, '#000000', 0.3)))
    if lights:
        for i in range(3):
            c = ['#5da843', '#f2c14e', '#d9503c'][i]
            sphere(x - w / 2 + 0.08 + i * 0.07, y - 0.19, z + h - 0.08, 0.018,
                   ctx.glow(c, 6.0) if ctx.lit else M(mix(c, '#333333', 0.6)))


def bin_(x, y, color, h=0.5, w=0.36, lid=True):
    box(x - w / 2, y - 0.2, Z, x + w / 2, y + 0.2, Z + h, M(color, rough=0.55), r=0.03)
    if lid:
        box(x - w / 2 - 0.02, y - 0.22, Z + h, x + w / 2 + 0.02, y + 0.22, Z + h + 0.04, M(mix(color, '#000000', 0.2)), r=0.015)
    for sx in (-1, 1):
        cyl(x + sx * (w / 2 - 0.06), y - 0.21, Z + 0.0, Z + 0.06, 0.04, M(N['ink']))


def car(x, y, color, facing='right', length=1.35, h=0.48, ctx=None):
    """Rounded toy-like car, side view."""
    L = length
    c = M(color, rough=0.25, coat=0.8)
    s = 1 if facing == 'right' else -1
    box(x - L / 2, y - 0.3, Z + 0.09, x + L / 2, y + 0.3, Z + 0.28, c, r=0.08, name='carbody')
    box(x - L * 0.3 - s * 0.04, y - 0.27, Z + 0.26, x + L * 0.22 - s * 0.04, y + 0.27, Z + h, c, r=0.09)
    gl = M('#2f3d5c', rough=0.1, spec=0.8)
    box(x - L * 0.26 - s * 0.04, y - 0.275, Z + 0.3, x + L * 0.18 - s * 0.04, y + 0.275, Z + h - 0.05, gl, r=0.05)
    box(x - 0.02 - s * 0.04, y - 0.28, Z + 0.3, x + 0.02 - s * 0.04, y + 0.28, Z + h - 0.04, c)
    for wx in (x - L * 0.3, x + L * 0.3):
        w = cyl(0, 0, 0, 0.5, 0.11, M(N['ink'], rough=0.8), axis='Y', verts=20, r=0.02)
        w.location = (wx, y, Z + 0.11)
        h_ = cyl(0, 0, 0, 0.52, 0.05, M(N['chrome'], metal=0.8, rough=0.3), axis='Y', verts=16)
        h_.location = (wx, y, Z + 0.11)
    lx = x + s * L / 2
    hl = ctx.glow('#fff2c0', 3.0, '#f4eed8') if (ctx and ctx.night) else M('#f4eed8', rough=0.2)
    box(lx - 0.03, y - 0.29, Z + 0.17, lx + 0.03, y - 0.15, Z + 0.23, hl, r=0.015)
    box(x - s * L / 2 - 0.03, y - 0.29, Z + 0.17, x - s * L / 2 + 0.03, y - 0.15, Z + 0.22, M('#d9503c', rough=0.3), r=0.015)


def bollard(x, y, color='#f2c14e', h=0.4):
    cyl(x, y, Z, Z + h, 0.06, M(color, rough=0.5), r=0.03)
    cyl(x, y, Z + h * 0.6, Z + h * 0.72, 0.062, M(N['ink']))


def sign(x, z, w, h, y, bg, fg='#ffffff', label=None, ctx=None, glow=False, font=None, size=None):
    m = (ctx.glow(bg, 1.6) if (glow and ctx) else M(bg, rough=0.5))
    box(x - w / 2, y - 0.04, z - h / 2, x + w / 2, y, z + h / 2, m, r=0.02)
    if label:
        text(label, x, y - 0.05, z, size or h * 0.55, M(fg, rough=0.5) if not (glow and ctx and ctx.lit) else mat(fg, emit=fg, emit_strength=2.0),
             extrude=0.005, font=font)


def suitcase(x, y, color, h=0.32, w=0.22):
    box(x - w / 2, y - 0.08, Z + 0.03, x + w / 2, y + 0.08, Z + h, M(color, rough=0.4, coat=0.4), r=0.03)
    box(x - 0.04, y - 0.02, Z + h, x + 0.04, y + 0.02, Z + h + 0.08, M(N['ink']), r=0.01)
    for sx in (-1, 1):
        cyl(x + sx * (w / 2 - 0.03), y - 0.06, Z, Z + 0.03, 0.02, M(N['ink']))


def towel(x, y, color, z=None):
    z = Z if z is None else z
    sphere(x, y, z + 0.03, 0.13, M(color, rough=1.0, sheen=0.6), scale=(1.4, 1.0, 0.3))


def tray(x, y, z):
    box(x - 0.15, y - 0.1, z, x + 0.15, y + 0.1, z + 0.02, M(N['steel'], metal=0.6, rough=0.3), r=0.008)
    plate(x - 0.05, y, z + 0.02, '#c98a5a')
    cup(x + 0.08, y + 0.02, z + 0.02)


def laundry_cart(x, y, color='#8a4f86', linen='#f4f1ea'):
    box(x - 0.3, y - 0.2, Z + 0.08, x + 0.3, y + 0.2, Z + 0.55, M(color, rough=0.8, sheen=0.3), r=0.04)
    box(x - 0.32, y - 0.22, Z + 0.53, x + 0.32, y + 0.22, Z + 0.57, M(N['steel'], metal=0.6))
    sphere(x - 0.08, y, Z + 0.57, 0.16, M(linen, rough=1.0, sheen=0.5), scale=(1.4, 1, 0.55))
    sphere(x + 0.15, y, Z + 0.56, 0.12, M('#dfe8f0', rough=1.0, sheen=0.5), scale=(1.3, 1, 0.55))
    for sx in (-1, 1):
        cyl(x + sx * 0.24, y, Z, Z + 0.08, 0.04, M(N['ink']))


def washer(x, ctx, color='#f4f1ea'):
    y = ctx.D - 0.25
    box(x - 0.24, y - 0.22, Z, x + 0.24, y + 0.22, Z + 0.58, M(color, rough=0.4), r=0.035)
    d = cyl(0, 0, 0, 0.03, 0.15, M(N['steel_dk'], metal=0.6), axis='Y', verts=28)
    d.location = (x, y - 0.23, Z + 0.28)
    d2 = cyl(0, 0, 0, 0.032, 0.11, M('#9fc3dd', rough=0.1, spec=0.8), axis='Y', verts=28)
    d2.location = (x, y - 0.24, Z + 0.28)
    box(x - 0.2, y - 0.225, Z + 0.48, x + 0.2, y - 0.22, Z + 0.54, M(N['steel']))


def locker_bank(x0, x1, ctx, color='#5f6f7e', h=1.25):
    D = ctx.D
    y = D - 0.2
    n = max(1, int((x1 - x0) / 0.3))
    for i in range(n):
        a = x0 + i * (x1 - x0) / n
        b = x0 + (i + 1) * (x1 - x0) / n
        box(a + 0.005, y - 0.18, Z, b - 0.005, y + 0.18, Z + h, M(color, metal=0.3, rough=0.45), r=0.012)
        for k in range(3):
            box(a + 0.06, y - 0.185, Z + h - 0.14 - k * 0.03, b - 0.06, y - 0.18, Z + h - 0.13 - k * 0.03, M(mix(color, '#000000', 0.3)))
        box(b - 0.07, y - 0.2, Z + h * 0.5, b - 0.05, y - 0.18, Z + h * 0.6, M(N['chrome'], metal=0.8))


def cctv_wall(x0, x1, z0, z1, ctx, cols=4, rows=3):
    y = ctx.D
    box(x0 - 0.04, y - 0.06, z0 - 0.04, x1 + 0.04, y, z1 + 0.04, M(N['ink'], rough=0.4), r=0.01)
    rng = ctx.rng
    for i in range(cols):
        for j in range(rows):
            a = x0 + i * (x1 - x0) / cols
            b = x0 + (i + 1) * (x1 - x0) / cols
            c = z0 + j * (z1 - z0) / rows
            d = z0 + (j + 1) * (z1 - z0) / rows
            col = rng.choice(['#9fe0c8', '#a8c8ff', '#c8e8a8', '#bfe6ff'])
            box(a + 0.015, y - 0.07, c + 0.015, b - 0.015, y - 0.06, d - 0.015, ctx.screen(col))


def exam_bed(x, y, color='#9fd4e8'):
    box(x - 0.45, y - 0.2, Z, x + 0.45, y + 0.2, Z + 0.32, M(N['chrome'], metal=0.5, rough=0.3), r=0.02)
    box(x - 0.45, y - 0.22, Z + 0.32, x + 0.45, y + 0.22, Z + 0.4, M(color, rough=0.6), r=0.04)
    box(x - 0.45, y - 0.22, Z + 0.38, x - 0.15, y + 0.22, Z + 0.48, M(color, rough=0.6), r=0.04, rot=(0, -25, 0))
    box(x - 0.2, y - 0.23, Z + 0.4, x + 0.45, y + 0.23, Z + 0.405, M('#ffffff', rough=0.9))


def curtain(x0, x1, y, z0, z1, color, folds=8):
    rail = cyl(0, 0, 0, x1 - x0, 0.012, M(N['chrome'], metal=0.8), axis='X')
    rail.location = ((x0 + x1) / 2, y, z1)
    w = (x1 - x0) / folds
    cm = M(color, rough=0.9, sheen=0.6)
    for i in range(folds):
        cx = x0 + (i + 0.5) * w
        cyl(cx, y + (0.02 if i % 2 else -0.02), z0, z1 - 0.02, w * 0.6, cm, verts=12)


def medical_cross(x, z, y, ctx, s=0.25, color='#d9503c'):
    m = ctx.glow(color, 1.6) if ctx.lit else M(color)
    box(x - s / 2, y - 0.04, z - s * 0.17, x + s / 2, y, z + s * 0.17, m, r=0.01)
    box(x - s * 0.17, y - 0.04, z - s / 2, x + s * 0.17, y, z + s / 2, m, r=0.01)


def fan_unit(x, z, y, rad=0.3, color=N['steel']):
    c = cyl(0, 0, 0, 0.12, rad, M(color, metal=0.4, rough=0.4), axis='Y', verts=28)
    c.location = (x, y, z)
    t = torus(x, y - 0.065, z, rad * 0.95, 0.02, M(N['charcoal']))
    for i in range(5):
        box(x - 0.03, y - 0.07, z, x + 0.03, y - 0.06, z + rad * 0.85, M(N['charcoal'], metal=0.4), rot=(0, i * 72 + 10, 0), pivot=(x, y, z))
    sphere(x, y - 0.08, z, 0.05, M(N['ink']))
