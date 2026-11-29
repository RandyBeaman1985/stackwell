"""Room roster (DESIGN.md section 3) and one builder per room id.

Every builder receives a Ctx (see ctx.py). Layout randomness uses ctx.rng, seeded by
(room id, variant) only, so day / night / vacant / dirty / closed of the same variant
share an identical layout.
"""
from . import kit
import math
from .core import box, cyl, sphere, torus, prism, beam, beam_mat, mat, text, FLOOR_Z, T_WALL, C_TOP
from .palette import N, FAMILY, PRODUCTS, mix
from .shell import Shell

Z = FLOOR_Z
M = mat

RENT = ['day', 'night', 'vacant']
FONT_ROUNDED = '/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf'


def _font():
    import os
    return FONT_ROUNDED if os.path.exists(FONT_ROUNDED) else None


def shell_for(ctx, wall=None, floor=None, floor_kind='wood', windows='auto', wainscot=None,
              win_kw=None, ceiling=None, side_walls=True, back_detail=True):
    """Build the shell. Windows are given in BUILDER space (x0, x1, z0, z1[, style]) and
    converted to true space; win_kw drives evenly spaced windows (also builder space):
    n, width, xs, z0, z1, margin, style."""
    fam = ctx.fam
    if ctx.state == 'vacant':
        # clean, empty, to let: fresh pale walls (a whisper of the family tint) and a light bare floor
        wall = mix('#f1eee6', wall or fam['wall'], 0.18)
        floor = mix('#d4c8b2' if floor_kind in ('wood', 'carpet') else '#cdc9c0', floor or fam['floor'], 0.12)
        if floor_kind == 'carpet':
            floor_kind = 'wood'
        wainscot = None
        ceiling = '#f4f2ee'
    sh = Shell(ctx.Wt, ctx.floors, wall=wall or fam['wall'], floor=floor or fam['floor'], floor_kind=floor_kind,
               wainscot=wainscot, ceiling=ceiling or N['ceiling'], side_walls=side_walls)
    if windows == 'auto':
        kw = dict(win_kw or {})
        z0 = kw.get('z0', Z + 0.62); z1 = kw.get('z1', Z + 1.62)
        width = kw.get('width', 1.0); margin = kw.get('margin', 0.45)
        style = kw.get('style', 'mullion')
        xs = kw.get('xs')
        if xs is None:
            usable = ctx.W - 2 * margin
            n = kw.get('n') or max(1, int(usable // (width + 0.7)))
            step = usable / n
            xs = [margin + step * (i + 0.5) for i in range(n)]
        wins = [(x - width / 2, x + width / 2, z0, z1, style) for x in xs]
    else:
        wins = list(windows or [])
    k = ctx.k
    tw = []
    for w in wins:
        x0, x1, z0, z1 = w[:4]
        tw.append((x0 * k, x1 * k, Z + (z0 - Z) * k, Z + (z1 - Z) * k) + tuple(w[4:]))
    sh.build(windows=tw, state=ctx.state, back_detail=back_detail)
    ctx.shell = sh
    ctx.windows = wins
    return sh


def lights_row(ctx, n=None, kind='panel', w=0.8, margin=0.8):
    W = ctx.W
    n = n or max(1, int(round(W / 3)))
    for i in range(n):
        x = margin + (W - 2 * margin) * (i + 0.5) / n
        ctx.ceiling_light(x, kind=kind, w=w)


# ---------------------------------------------------------------------------- vacant dressing
# Each family gets its own pool of "left behind" props so a row of vacant rooms is not cloned:
# work = sheeted desks / cable drums / boxes, live = rolled rugs / sheeted sofa / swatches,
# stay = wrapped mattresses / bare bed frames, eat = stacked chairs / covered counter, shop = empty
# shelving / bare rails, leisure = stacked mats / tarped kit, service = pallets / drums / cones.

def _sheet_col(rng):
    return rng.choice(['#ece7da', '#e3dfd3', '#f0ece2'])


def _dust_sheet(x, y, w, d, h, rng, scale=1.0):
    sphere(x, y, Z + h * 0.5, 0.5, M(_sheet_col(rng), rough=1.0, sheen=0.5), scale=(w / 1.0, d / 1.0, h / 1.0), seg=14)


def _v_boxes(ctx, x, rng, D):
    cm = M('#c9a273', rough=0.85)
    cm2 = M('#b78f5f', rough=0.85)
    n = rng.choice([2, 3, 4])
    for i in range(n):
        w = rng.uniform(0.28, 0.4)
        h = rng.uniform(0.2, 0.3)
        bx = x + (i % 2) * 0.12 - 0.1
        by = D * rng.uniform(0.3, 0.6)
        base = (i // 2) * 0.0
        z = Z + (0.0 if i < 2 else 0.0)
        z0 = Z + (0.22 if i >= 2 else 0.0)
        box(bx - w / 2 + (i % 2) * 0.28, by - 0.14, z0, bx + w / 2 + (i % 2) * 0.28, by + 0.14, z0 + h, cm if i % 2 else cm2, r=0.015)
        box(bx - 0.02 + (i % 2) * 0.28, by - 0.145, z0 + h * 0.4, bx + 0.02 + (i % 2) * 0.28, by - 0.14, z0 + h, M('#e8dcc4', rough=0.7))
    box(x - 0.08, D * 0.3 - 0.145, Z + 0.46, x + 0.1, D * 0.3 - 0.14, Z + 0.5, M('#e8e2d6'))


def _v_sheeted_desk(ctx, x, rng, D):
    box(x - 0.4, D * 0.4 - 0.2, Z + 0.3, x + 0.4, D * 0.4 + 0.2, Z + 0.34, M(N['wood_lt'], rough=0.6), r=0.01)
    for sx in (-1, 1):
        box(x + sx * 0.37 - 0.02, D * 0.4 - 0.18, Z, x + sx * 0.37 + 0.02, D * 0.4 + 0.18, Z + 0.3, M(N['steel_dk']))
    sphere(x, D * 0.4, Z + 0.4, 0.5, M(_sheet_col(rng), rough=1.0, sheen=0.5), scale=(0.9, 0.5, 0.35), seg=14)


def _v_cable_drum(ctx, x, rng, D):
    y = D * 0.45
    cyl(x, y, Z, Z + 0.04, 0.0, M('#5b4630'))  # no-op guard
    c = cyl(0, 0, 0, 0.24, 0.25, M('#8a6a45', rough=0.7), axis='Y', verts=28)
    c.location = (x, y, Z + 0.25)
    for sy in (-0.13, 0.13):
        cyl(0, 0, 0, 0.03, 0.27, M('#a8814f', rough=0.6), axis='Y', verts=28).location = (x, y + sy, Z + 0.25)
    cyl(0, 0, 0, 0.2, 0.2, M('#d9503c', rough=0.5), axis='Y', verts=24).location = (x, y, Z + 0.25)


def _v_trunking(ctx, x, rng, D):
    for i in range(3):
        cyl(x - 0.1 + i * 0.1, D * 0.6, ctx.ceil - 0.5 - i * 0.05, ctx.ceil, 0.006, M(N['ink']))
    sphere(x, D * 0.6, ctx.ceil - 0.55, 0.05, M('#f4efe0', rough=0.2))
    box(x - 0.45, D - 0.1, Z + 0.7, x + 0.45, D - 0.06, Z + 1.2, M('#fbfaf6', rough=0.6))     # blank board
    box(x - 0.47, D - 0.105, Z + 0.68, x + 0.47, D - 0.095, Z + 1.22, M(N['chrome'], metal=0.6), )


def _v_rolled_rug(ctx, x, rng, D):
    c = cyl(0, 0, 0, 0.8, 0.09, M(rng.choice(['#b2593e', '#6f8f7a', '#8d6e9a']), rough=0.95, sheen=0.5), axis='X', verts=18)
    c.location = (x, D * 0.55, Z + 0.09)
    c.rotation_euler[2] = 0.0
    box(x - 0.3, D * 0.55 - 0.1, Z + 0.1, x - 0.26, D * 0.55 + 0.1, Z + 0.17, M('#d8c8a0'))


def _v_sheeted_sofa(ctx, x, rng, D):
    sphere(x, D * 0.5, Z + 0.22, 0.5, M(_sheet_col(rng), rough=1.0, sheen=0.5), scale=(1.4, 0.7, 0.5), seg=14)
    sphere(x + 0.35, D * 0.55, Z + 0.4, 0.3, M(_sheet_col(rng), rough=1.0, sheen=0.5), scale=(0.7, 0.8, 0.9), seg=12)


def _v_swatches(ctx, x, rng, D):
    cols = ['#d9503c', '#f2c14e', '#8fd8bf', '#8fa8c0', '#e88fa6', '#f1e6d2']
    for i in range(5):
        box(x - 0.3 + i * 0.12, D - 0.07, Z + 0.9 + (i % 2) * 0.08, x - 0.2 + i * 0.12, D - 0.06, Z + 1.05 + (i % 2) * 0.08, M(rng.choice(cols), rough=0.6))
    box(x - 0.32, D - 0.075, Z + 0.88, x + 0.28, D - 0.07, Z + 1.18, M('#fbfaf6', rough=0.7))
    cyl(x + 0.5, D * 0.3, Z, Z + 0.17, 0.09, M('#e8e2d6', rough=0.4), r=0.01)


def _v_floor_lamp_bare(ctx, x, rng, D):
    cyl(x, D * 0.6, Z, Z + 1.0, 0.012, M(N['charcoal']))
    cyl(x, D * 0.6, Z, Z + 0.02, 0.08, M(N['charcoal']))
    sphere(x, D * 0.6, Z + 1.04, 0.045, M('#f4efe0', rough=0.2))


def _v_wrapped_mattress(ctx, x, rng, D):
    box(x - 0.3, D * 0.5 - 0.22, Z, x - 0.1, D * 0.5 + 0.22, Z + 0.95, M('#f2efe8', rough=0.7), r=0.04, rot=(0, -6, 0), pivot=(x - 0.2, D * 0.5, Z))
    box(x - 0.28, D * 0.5 - 0.225, Z + 0.1, x - 0.1, D * 0.5 + 0.225, Z + 0.9, M('#dde8ee', rough=0.15, alpha=0.4, spec=0.8), r=0.04, rot=(0, -6, 0), pivot=(x - 0.2, D * 0.5, Z))
    box(x + 0.1, D * 0.45 - 0.2, Z + 0.1, x + 0.7, D * 0.45 + 0.2, Z + 0.19, M('#7d5a3a', rough=0.7), r=0.02)  # bare slats
    for sx in (0.12, 0.68):
        box(x + sx - 0.025, D * 0.45 - 0.2, Z, x + sx + 0.025, D * 0.45 + 0.2, Z + 0.1, M('#4a3a30'))


def _v_bare_bedframe(ctx, x, rng, D):
    wd = M('#6e5744', rough=0.7)
    box(x - 0.5, D * 0.5 - 0.3, Z + 0.1, x + 0.5, D * 0.5 + 0.3, Z + 0.17, wd, r=0.015)
    box(x - 0.52, D * 0.5 - 0.3, Z, x - 0.46, D * 0.5 + 0.3, Z + 0.6, wd, r=0.015)
    box(x + 0.46, D * 0.5 - 0.3, Z, x + 0.52, D * 0.5 + 0.3, Z + 0.3, wd, r=0.015)
    for i in range(7):
        box(x - 0.45 + i * 0.14, D * 0.5 - 0.29, Z + 0.17, x - 0.4 + i * 0.14, D * 0.5 + 0.29, Z + 0.2, M('#a58a68', rough=0.7))


def _v_linen_trolley(ctx, x, rng, D):
    box(x - 0.3, D * 0.5 - 0.2, Z + 0.1, x + 0.3, D * 0.5 + 0.2, Z + 0.55, M('#c7ccd1', metal=0.4, rough=0.5), r=0.03)
    box(x - 0.27, D * 0.5 - 0.17, Z + 0.16, x + 0.27, D * 0.5 + 0.17, Z + 0.56, M('#4a3a30'), r=0.02)
    for sx in (-0.25, 0.25):
        cyl(x + sx, D * 0.5, Z, Z + 0.1, 0.035, M(N['ink']))
    box(x - 0.31, D * 0.5 - 0.03, Z + 0.55, x - 0.27, D * 0.5 + 0.03, Z + 1.0, M(N['chrome'], metal=0.7))


def _v_stacked_chairs(ctx, x, rng, D):
    kit.table_round(x, D * 0.5, rad=0.32, h=0.4, top=N['wood_lt'], leg=N['charcoal'])
    for i, cx in enumerate((-0.14, 0.14)):
        # chairs upside-down on the table: legs up
        box(x + cx - 0.1, D * 0.5 - 0.1, Z + 0.42, x + cx + 0.1, D * 0.5 + 0.1, Z + 0.46, M(N['wood'], rough=0.6), r=0.01)
        for lx in (-0.08, 0.08):
            for ly in (-0.08, 0.08):
                box(x + cx + lx - 0.012, D * 0.5 + ly - 0.012, Z + 0.46, x + cx + lx + 0.012, D * 0.5 + ly + 0.012, Z + 0.78, M(N['wood_dk']))
    box(x + 0.45, D * 0.35 - 0.1, Z, x + 0.55, D * 0.35 + 0.1, Z + 0.3, M('#d9503c', rough=0.6), r=0.02)


def _v_covered_counter(ctx, x, rng, D):
    box(x - 0.55, D * 0.55 - 0.22, Z, x + 0.55, D * 0.55 + 0.22, Z + 0.5, M(N['wood'], rough=0.6), r=0.02)
    sphere(x, D * 0.55, Z + 0.52, 0.5, M(_sheet_col(rng), rough=1.0, sheen=0.5), scale=(1.1, 0.5, 0.25), seg=14)
    box(x + 0.7, D * 0.4 - 0.1, Z, x + 0.9, D * 0.4 + 0.1, Z + 0.18, M('#c9a273', rough=0.8), r=0.01)


def _v_chalkboard(ctx, x, rng, D):
    box(x - 0.4, D - 0.08, Z + 0.62, x + 0.4, D - 0.06, Z + 1.18, M('#2a2f2d', rough=0.9), r=0.01)
    box(x - 0.42, D - 0.085, Z + 0.6, x + 0.42, D - 0.07, Z + 1.2, M(N['wood'], rough=0.6))
    box(x - 0.36, D - 0.06, Z + 0.7, x - 0.1, D - 0.055, Z + 0.72, M('#d8d8d0'))
    box(x - 0.36, D - 0.06, Z + 0.78, x + 0.1, D - 0.055, Z + 0.8, M('#d8d8d0'))
    kit.crate(x + 0.55, D * 0.3, '#c9a273')


def _v_empty_shelf(ctx, x, rng, D):
    kit.shelf_unit(x - 0.4, x + 0.4, D - 0.12, Z, Z + 1.2, ctx, color=N['wood_lt'], rows=4, fill=None)
    box(x + 0.5, D * 0.4 - 0.12, Z, x + 0.7, D * 0.4 + 0.12, Z + 0.24, M('#c9a273', rough=0.85), r=0.015)


def _v_bare_rail(ctx, x, rng, D):
    for sx in (-0.4, 0.4):
        cyl(x + sx, D * 0.5, Z, Z + 0.95, 0.012, M(N['chrome'], metal=0.8))
        box(x + sx - 0.12, D * 0.5 - 0.03, Z, x + sx + 0.12, D * 0.5 + 0.03, Z + 0.02, M(N['chrome'], metal=0.8))
    cyl(0, 0, 0, 0.8, 0.012, M(N['chrome'], metal=0.8), axis='X').location = (x, D * 0.5, Z + 0.95)
    for i in range(5):
        hx = x - 0.3 + i * 0.15 + rng.uniform(-0.02, 0.02)
        box(hx - 0.07, D * 0.5 - 0.004, Z + 0.88, hx + 0.07, D * 0.5 + 0.004, Z + 0.93, M('#e8e2d6', rough=0.5), rot=(0, rng.uniform(-8, 8), 0))


def _v_bare_mannequin(ctx, x, rng, D):
    mm = M('#e8e2d6', rough=0.4)
    cyl(x, D * 0.5, Z, Z + 0.02, 0.1, M(N['charcoal']))
    cyl(x, D * 0.5, Z, Z + 0.55, 0.012, M(N['chrome'], metal=0.8))
    box(x - 0.1, D * 0.5 - 0.06, Z + 0.55, x + 0.1, D * 0.5 + 0.06, Z + 0.9, mm, r=0.04)
    sphere(x, D * 0.5, Z + 0.98, 0.055, mm)
    box(x + 0.45, D * 0.4 - 0.15, Z, x + 0.9, D * 0.4 + 0.15, Z + 0.3, M('#c9a273', rough=0.85), r=0.015)
    box(x + 0.5, D * 0.4 - 0.12, Z + 0.3, x + 0.82, D * 0.4 + 0.12, Z + 0.52, M('#b78f5f', rough=0.85), r=0.015)


def _v_stacked_mats(ctx, x, rng, D):
    for i, c in enumerate(('#5da843', '#3aa6a0', '#5da843', '#8fa8c0')):
        box(x - 0.35, D * 0.5 - 0.22, Z + i * 0.045, x + 0.35, D * 0.5 + 0.22, Z + (i + 1) * 0.045, M(c, rough=0.9), r=0.012)
    for i in range(3):
        c = cyl(0, 0, 0, 0.45, 0.07, M(rng.choice(['#5da843', '#8fa8c0', '#e88fa6']), rough=0.9), axis='Y', verts=14)
        c.location = (x + 0.65 + i * 0.16, D * 0.4, Z + 0.07)
    kit.ball(x - 0.7, D * 0.4, 0.1, '#ef8a3c')


def _v_tarp_gear(ctx, x, rng, D):
    box(x - 0.3, D * 0.5 - 0.2, Z, x + 0.3, D * 0.5 + 0.2, Z + 0.5, M('#2f3d5c', rough=0.5), r=0.02)
    sphere(x, D * 0.5, Z + 0.48, 0.45, M('#6aa0c8', rough=0.5, sheen=0.3), scale=(0.75, 0.55, 0.55), seg=14)
    box(x + 0.5, D * 0.35 - 0.1, Z, x + 0.6, D * 0.35 + 0.1, Z + 0.7, M('#d9503c', rough=0.5), r=0.02)


def _v_stacked_benches(ctx, x, rng, D):
    for i in range(3):
        box(x - 0.4, D * 0.45 - 0.14, Z + 0.04 + i * 0.1, x + 0.4, D * 0.45 + 0.14, Z + 0.1 + i * 0.1, M(N['wood_lt'], rough=0.6), r=0.01)
    for sx in (-0.34, 0.34):
        box(x + sx - 0.02, D * 0.45 - 0.12, Z, x + sx + 0.02, D * 0.45 + 0.12, Z + 0.04, M(N['charcoal']))
    sphere(x + 0.7, D * 0.5, Z + 0.1, 0.09, M('#5da843', rough=0.6), scale=(1, 1, 0.9))


def _v_pallet_drums(ctx, x, rng, D):
    pm = M('#a8814f', rough=0.8)
    for i in range(3):
        box(x - 0.4, D * 0.45 - 0.25, Z + 0.02 + i * 0.0, x + 0.4, D * 0.45 + 0.25, Z + 0.06, pm)
    for sx in (-0.34, 0, 0.34):
        box(x + sx - 0.03, D * 0.45 - 0.25, Z, x + sx + 0.03, D * 0.45 + 0.25, Z + 0.02, pm)
    box(x - 0.3, D * 0.45 - 0.18, Z + 0.06, x + 0.0, D * 0.45 + 0.18, Z + 0.32, M('#c9a273', rough=0.85), r=0.015)
    d = cyl(x + 0.25, D * 0.5, Z + 0.06, Z + 0.4, 0.14, M('#2f3d5c', metal=0.3, rough=0.5), r=0.01)
    cyl(x + 0.25, D * 0.5, Z + 0.2, Z + 0.215, 0.145, M('#f2c14e', rough=0.5))


def _v_cones_tape(ctx, x, rng, D):
    for i in range(3):
        cx = x - 0.25 + i * 0.3
        cyl(cx, D * (0.3 + 0.08 * i), Z, Z + 0.3, 0.1, M('#ef8a3c', rough=0.5), rad2=0.03, r=0.01)
        cyl(cx, D * (0.3 + 0.08 * i), Z + 0.1, Z + 0.15, 0.075, M('#f4f1ea', rough=0.5), rad2=0.065)
        box(cx - 0.12, D * (0.3 + 0.08 * i) - 0.12, Z, cx + 0.12, D * (0.3 + 0.08 * i) + 0.12, Z + 0.02, M('#2e2f36'), r=0.005)
    box(x - 0.35, D * 0.34 - 0.004, Z + 0.22, x + 0.45, D * 0.34 + 0.004, Z + 0.26, M('#f2c14e', rough=0.5))


def _v_tool_trolley(ctx, x, rng, D):
    box(x - 0.3, D * 0.5 - 0.18, Z + 0.1, x + 0.3, D * 0.5 + 0.18, Z + 0.7, M('#d9503c', rough=0.5), r=0.025)
    for k in range(3):
        box(x - 0.27, D * 0.5 - 0.185, Z + 0.15 + k * 0.17, x + 0.27, D * 0.5 - 0.18, Z + 0.28 + k * 0.17, M('#b8402f', rough=0.5))
        box(x - 0.08, D * 0.5 - 0.195, Z + 0.2 + k * 0.17, x + 0.08, D * 0.5 - 0.185, Z + 0.22 + k * 0.17, M(N['chrome'], metal=0.8))
    for sx in (-0.25, 0.25):
        cyl(x + sx, D * 0.5, Z, Z + 0.1, 0.04, M(N['ink']))


VAC_POOLS = {
    'work': [_v_sheeted_desk, _v_boxes, _v_cable_drum, _v_trunking, _v_floor_lamp_bare],
    'live': [_v_rolled_rug, _v_sheeted_sofa, _v_swatches, _v_boxes, _v_floor_lamp_bare],
    'stay': [_v_wrapped_mattress, _v_bare_bedframe, _v_linen_trolley, _v_boxes, _v_swatches],
    'eat': [_v_stacked_chairs, _v_covered_counter, _v_chalkboard, _v_boxes, _v_stacked_chairs],
    'shop': [_v_empty_shelf, _v_bare_rail, _v_bare_mannequin, _v_boxes, _v_empty_shelf],
    'leisure': [_v_stacked_mats, _v_tarp_gear, _v_stacked_benches, _v_boxes],
    'service': [_v_pallet_drums, _v_cones_tape, _v_tool_trolley, _v_boxes],
}


def _to_let_sign(ctx, x, rng, D, label, style):
    """Estate-agent board, solid in the family accent colour so it reads at thumbnail size:
    free-standing a-frame, wall-mounted board or hanging banner."""
    acc = ctx.fam['accent']
    pm = M('#fbfaf6', rough=0.6)
    am = M(acc, rough=0.5)
    white = M('#ffffff', rough=0.5)
    size = 0.2 if len(label) <= 6 else 0.12
    if style == 'frame':
        sy = D * 0.3
        fm = M(N['wood'], rough=0.6)
        piv = (x, sy, Z)
        box(x - 0.52, sy - 0.03, Z, x - 0.46, sy + 0.03, Z + 1.1, fm, rot=(8, 0, 0), pivot=piv)
        box(x + 0.46, sy - 0.03, Z, x + 0.52, sy + 0.03, Z + 1.1, fm, rot=(8, 0, 0), pivot=piv)
        box(x - 0.6, sy - 0.04, Z + 0.5, x + 0.6, sy + 0.0, Z + 1.18, am, r=0.02, rot=(8, 0, 0), pivot=piv)
        box(x - 0.54, sy - 0.045, Z + 0.54, x + 0.54, sy - 0.04, Z + 0.62, pm, rot=(8, 0, 0), pivot=piv)
        t = text(label, x, sy - 0.05, Z + 0.8, size, white, font=_font())
        t.rotation_euler[0] += 0.14
        for i in range(3):
            box(x - 0.3 + i * 0.22, sy - 0.046, Z + 0.565, x - 0.12 + i * 0.22, sy - 0.044, Z + 0.59, M(N['charcoal']), rot=(8, 0, 0), pivot=piv)
    elif style == 'wall':
        box(x - 0.65, D - 0.07, Z + 0.95, x + 0.65, D - 0.04, Z + 1.7, am, r=0.015)
        box(x - 0.58, D - 0.075, Z + 1.0, x + 0.58, D - 0.07, Z + 1.1, pm)
        text(label, x, D - 0.085, Z + 1.4, size * 1.2, white, font=_font())
        for i in range(3):
            box(x - 0.4 + i * 0.28, D - 0.078, Z + 1.04, x - 0.2 + i * 0.28, D - 0.075, Z + 1.07, M(N['charcoal']))
    else:
        zt = ctx.ceil - 0.3
        for sx in (-0.5, 0.5):
            cyl(x + sx, D * 0.35, zt, ctx.ceil, 0.004, M(N['ink']))
        box(x - 0.6, D * 0.35 - 0.02, zt - 0.5, x + 0.6, D * 0.35 + 0.02, zt, am, r=0.015)
        box(x - 0.54, D * 0.35 - 0.025, zt - 0.48, x + 0.54, D * 0.35 - 0.02, zt - 0.4, pm)
        text(label, x, D * 0.35 - 0.03, zt - 0.22, size * 1.1, white, font=_font())


def vacant_props(ctx, label='TO LET', ladder=True, span=None):
    """Empty shell dressing. Props are drawn from a pool specific to the room family (and picked by the
    room id/variant seed, so each room looks different); every vacant room also gets a bare bulb or
    tube light and a 'TO LET' board in the family accent colour."""
    import random
    rng = random.Random('vac|%s|%s' % (ctx.id, ctx.variant))
    W, D = ctx.W, ctx.D
    a, b = span if span else (0.2, W - 0.2)
    if label is None and ctx.family == 'stay':
        label = 'TO LET'
    pool = list(VAC_POOLS.get(ctx.family, VAC_POOLS['service']))
    rng.shuffle(pool)
    pool = pool + pool[:2]
    wspan = b - a
    n = max(1, min(8, int(wspan / 1.5)))
    slots = [a + wspan * (i + 0.5) / n for i in range(n)]
    sign_slot = rng.randrange(n) if label and wspan >= 2.0 else -1
    for i, sx in enumerate(slots):
        fn = pool[i % len(pool)]
        if i == sign_slot:
            sx_item = sx - 0.25 if n > 1 else sx - 0.5
        else:
            sx_item = sx + rng.uniform(-0.12, 0.12)
        if wspan < 1.4:
            fn = _v_boxes
        if i != sign_slot and rng.random() < 0.55:
            # paint-spattered floor sheet under the props
            fw = rng.uniform(0.9, 1.5)
            box(sx_item - fw / 2, D * 0.2, Z, sx_item + fw / 2, D * 0.85, Z + 0.006, M('#ddd9cc', rough=1.0), r=0.003)
            for _ in range(5):
                px_ = sx_item + rng.uniform(-fw / 2 + 0.05, fw / 2 - 0.05)
                cyl(px_, D * rng.uniform(0.3, 0.75), Z + 0.005, Z + 0.009, rng.uniform(0.02, 0.05), M(ctx.fam['accent'], rough=0.6), verts=10)
        fn(ctx, sx_item, rng, D)
    # step ladder + paint tins on some rooms
    if ladder and wspan >= 2.5 and ctx.family in ('work', 'live', 'shop', 'eat') and rng.random() < 0.7:
        x = a + wspan * rng.choice([0.2, 0.85])
        lm = M('#e0b45a', rough=0.55)
        y0, y1 = D * 0.45, D * 0.55
        box(x - 0.26, y0, Z, x - 0.2, y1, Z + 0.95, lm, r=0.01, rot=(0, 10, 0), pivot=(x, D * 0.5, Z))
        box(x + 0.2, y0, Z, x + 0.26, y1, Z + 0.95, lm, r=0.01, rot=(0, -10, 0), pivot=(x, D * 0.5, Z))
        for k in range(4):
            box(x - 0.22 + k * 0.02, y0, Z + 0.18 + k * 0.2, x + 0.22 - k * 0.02, y1, Z + 0.23 + k * 0.2, lm, r=0.008)
        cyl(x + 0.5, D * 0.3, Z, Z + 0.16, 0.09, M('#e8e2d6', rough=0.4), r=0.01)
        cyl(x + 0.7, D * 0.38, Z, Z + 0.16, 0.09, M(ctx.fam['accent'], rough=0.4), r=0.01)
    # light: bare bulb on a cord, or an exposed fluorescent tube
    bx = a + wspan * rng.uniform(0.3, 0.7)
    if rng.random() < 0.6:
        cyl(bx, D * 0.5, ctx.ceil - 0.45, ctx.ceil, 0.006, M(N['ink']))
        sphere(bx, D * 0.5, ctx.ceil - 0.5, 0.05, M('#f4efe0', rough=0.2))
    else:
        box(bx - 0.4, D * 0.5 - 0.04, ctx.ceil - 0.1, bx + 0.4, D * 0.5 + 0.04, ctx.ceil - 0.06, M('#d8d8d0', rough=0.4))
        cyl(0, 0, 0, 0.7, 0.014, M('#f4f1ea', rough=0.3), axis='X').location = (bx, D * 0.5, ctx.ceil - 0.115)
        cyl(bx - 0.3, D * 0.5, ctx.ceil - 0.1, ctx.ceil, 0.004, M(N['ink']))
    if label and wspan >= 2.0:
        style = rng.choice(['frame', 'wall', 'banner'])
        sx = slots[sign_slot] + (0.4 if n > 1 else 0.5)
        _to_let_sign(ctx, min(sx, b - 0.5), rng, D, label, style)


def poche_strip(x0, x1, z0, z1):
    """Flat cut-face strip on the front plane (for interior partitions / mezzanines)."""
    from .core import emit_mat
    box(x0, -0.006, z0, x1, 0.0, z1, emit_mat(N['poche']), name='poche')


# ============================================================================ WORK

def build_office_s(ctx):
    v = ctx.variant
    fam = ctx.fam
    W, D = ctx.W, ctx.D
    acc = fam['accent']
    if v == 'a':
        shell_for(ctx, wall='#d5dde5', floor='#8e99a4', floor_kind='carpet', win_kw=dict(n=2, width=1.2),
                  wainscot='#b9c6d2')
    else:
        shell_for(ctx, wall='#e9e0cf', floor=N['wood_lt'], floor_kind='wood',
                  windows=[(1.55, 3.15, Z + 0.62, Z + 1.62)])
    lights_row(ctx, 2)
    if not ctx.furnished:
        vacant_props(ctx)
        return
    if v == 'a':
        for i, x in enumerate((0.85, 2.05)):
            zt = kit.desk(x, 0.5, w=0.95, d=0.42, top=N['wood_lt'])
            kit.monitor(x - 0.12, 0.58, zt, ctx)
            kit.cup(x + 0.3, 0.45, zt, '#ffffff')
            kit.office_chair(x - 0.05, 0.82, acc if i == 0 else fam['accent2'], facing='front')
        zt = kit.desk(3.25, 0.5, w=0.95, d=0.42, top=N['wood_lt'])
        kit.laptop(3.2, 0.5, zt, ctx)
        kit.office_chair(3.25, 0.82, acc, facing='front')
        kit.plant(3.95, 0.75, 1.05, kind='tall', pot=N['pot_b'])
        kit.clock(3.5, Z + 1.75, D, rim=acc)
        kit.wall_art(1.45, Z + 1.85, 0.6, 0.3, ['#f4f1ea', acc, '#f2c14e'], ctx=ctx)
        # filing cabinet with a little plant
        box(0.12, D - 0.36, Z, 0.42, D - 0.02, Z + 0.45, M(N['steel'], metal=0.3, rough=0.45), r=0.02)
        for k in range(3):
            box(0.14, D - 0.365, Z + 0.04 + k * 0.14, 0.4, D - 0.36, Z + 0.16 + k * 0.14, M('#b8bec4', metal=0.3, rough=0.4), r=0.01)
        kit.plant(0.27, D - 0.2, 0.45, kind='bush', pot='#ffffff')
    else:
        zt = kit.desk(1.15, 0.5, w=1.75, d=0.45, top='#f4f1ea', legs=acc)
        kit.monitor(0.75, 0.6, zt, ctx, color='#f4f1ea')
        kit.monitor(1.55, 0.6, zt, ctx, color='#f4f1ea')
        kit.office_chair(0.75, 0.85, '#e8c27a', facing='front')
        kit.office_chair(1.6, 0.85, acc, facing='front')
        zt2 = kit.table_round(2.95, 0.45, rad=0.3, top='#f4f1ea')
        kit.cup(2.88, 0.42, zt2)
        kit.chair(2.5, 0.5, acc, facing='right')
        kit.chair(3.4, 0.5, mix(acc, '#ffffff', 0.3), facing='left')
        kit.shelf_unit(3.6, 4.15, D - 0.15, Z, Z + 1.3, ctx, color=N['wood_lt'], rows=4, fill='books')
        kit.plant(0.3, 0.7, 1.0, kind='palm', pot='#e6dccb')
        kit.pendant(2.95, 0.5, ctx, drop=0.55, shade=acc)
        kit.whiteboard(0.6, Z + 1.3, 0.8, 0.55, D, ctx)
        kit.floor_lamp(2.1, 0.85, ctx)




def build_office_l(ctx):
    v = ctx.variant
    fam = ctx.fam
    W, D = ctx.W, ctx.D
    acc = fam['accent']
    if v == 'a':
        shell_for(ctx, wall='#d3dbe3', floor='#8692a0', floor_kind='carpet', wainscot='#b4c2cf',
                  win_kw=dict(xs=[1.3, 3.3, 5.3], width=1.3))
    else:
        shell_for(ctx, wall='#ebe3d4', floor=N['wood_lt'], floor_kind='wood',
                  win_kw=dict(xs=[1.6, 4.3, 7.0], width=1.6))
    lights_row(ctx, 4)
    if not ctx.furnished:
        vacant_props(ctx)
        return
    if v == 'a':
        for i, x in enumerate((1.1, 3.05)):
            zt = kit.desk(x, 0.5, w=1.6, d=0.45, top=N['wood_lt'])
            kit.monitor(x - 0.4, 0.6, zt, ctx)
            kit.monitor(x + 0.4, 0.6, zt, ctx)
            kit.office_chair(x - 0.4, 0.85, acc, facing='front')
            kit.office_chair(x + 0.4, 0.85, fam['accent2'], facing='front')
            kit.cup(x, 0.42, zt)
        # printer + water cooler
        box(4.35, D - 0.4, Z, 4.85, D - 0.05, Z + 0.4, M('#e8e6e1', rough=0.5), r=0.03)
        box(4.4, D - 0.38, Z + 0.4, 4.8, D - 0.08, Z + 0.5, M('#d0cec8', rough=0.5), r=0.02)
        box(4.45, D - 0.42, Z + 0.25, 4.75, D - 0.38, Z + 0.3, M(N['charcoal']))
        box(5.05, D - 0.3, Z, 5.35, D - 0.05, Z + 0.45, M(N['white'], rough=0.4), r=0.03)
        cyl(5.2, D - 0.18, Z + 0.45, Z + 0.75, 0.11, M('#9fd4ff', rough=0.1, alpha=0.7))
        kit.plant(4.0, 0.75, 0.9, kind='bush')
        # meeting room behind a partition
        kit.partition(5.75, ctx, '#c9d3dd', door=1.3)
        zt = kit.table_rect(7.15, 0.5, 1.5, 0.55, h=0.42, top='#f4f1ea', leg=N['steel_dk'])
        for x in (6.7, 7.6):
            kit.chair(x, 0.88, acc, facing='front', leg=N['steel_dk'])
        kit.chair(6.25, 0.5, acc, facing='right', leg=N['steel_dk'])
        kit.chair(8.05, 0.5, acc, facing='left', leg=N['steel_dk'])
        kit.tv(7.15, Z + 0.95, 1.0, D, ctx)
        kit.laptop(7.0, 0.45, zt, ctx)
        kit.plant(8.3, D - 0.2, 0.8, kind='tall')
        kit.pendant(7.15, 0.5, ctx, drop=0.6, shade=acc, style='cone', size=0.2)
    else:
        zt = kit.desk(2.3, 0.5, w=3.8, d=0.5, top='#f4f1ea', legs=acc)
        for i in range(4):
            x = 0.85 + i * 0.97
            kit.monitor(x, 0.62, zt, ctx, color='#f4f1ea')
            kit.office_chair(x, 0.88, ['#e8c27a', acc, '#d9503c', fam['accent2']][i], facing='front')
            kit.pendant(x, 0.5, ctx, drop=0.75, shade=acc, style='cone', size=0.14)
        kit.plant(4.45, 0.7, 1.1, kind='palm', pot='#e6dccb')
        # lounge corner
        kit.rug(5.05, 7.6, 0.05, D - 0.1, '#c9b48f', border='#b39c74')
        kit.sofa(5.3, 7.0, D - 0.3, '#5b7a99', cushion='#f2c14e')
        kit.coffee_table(6.15, 0.3, w=0.9)
        kit.cup(6.0, 0.3, Z + 0.2)
        kit.floor_lamp(7.35, 0.6, ctx)
        kit.shelf_unit(7.65, 8.45, D - 0.16, Z, Z + 1.55, ctx, color=N['wood_lt'], rows=4, fill='books')
        kit.wall_art(6.15, Z + 1.3, 0.7, 0.45, ['#f4f1ea', '#d9503c', '#5b7a99'], ctx=ctx, style='stripes')


# ============================================================================ LIVE

def build_apartment(ctx):
    v = ctx.variant
    W, D = ctx.W, ctx.D
    if v == 'a':
        shell_for(ctx, wall='#f1e3c8', floor='#b98a5e', floor_kind='wood',
                  windows=[(2.1, 3.3, Z + 0.78, Z + 1.62), (4.45, 5.35, Z + 0.78, Z + 1.62)])
    else:
        shell_for(ctx, wall='#e8dcc6', floor='#9a6b47', floor_kind='wood', wainscot='#d6c19f',
                  windows=[(0.55, 1.95, Z + 0.72, Z + 1.7)])
    ctx.ceiling_light(1.5 if v == 'a' else 3.2, kind='down')
    ctx.ceiling_light(4.8 if v == 'a' else 1.2, kind='down')
    if not ctx.furnished:
        vacant_props(ctx)
        return
    if v == 'a':
        kit.kitchen(0.12, 1.75, ctx, cab='#f4efe4', top=N['wood_dk'], accent='#e8c27a', fridge='left')
        kit.rug(1.95, 3.6, 0.08, D - 0.1, '#d49a3a', border='#e8c27a')
        kit.sofa(2.05, 3.4, D - 0.3, '#5f8a8b', cushion='#f2c14e')
        kit.coffee_table(2.72, 0.32, w=0.75)
        kit.cup(2.6, 0.32, Z + 0.2)
        kit.floor_lamp(3.65, 0.75, ctx)
        kit.partition(3.92, ctx, '#e9d9bb', door=1.35)
        kit.bed_front(4.9, 1.0, ctx, '#d49a3a', head='#8a5a3a', throw='#f4f1ea')
        kit.nightstand(4.2, D - 0.25, ctx=ctx)
        kit.plant(5.5, 0.35, 0.7, kind='bush')
    else:
        kit.bed(0.25, 1.7, 0.55, '#c96f4a', head='#6e4630', throw='#f2c14e', side='left')
        kit.shelf_unit(2.05, 2.85, D - 0.15, Z, Z + 1.5, ctx, color=N['wood'], rows=4, fill='books')
        kit.armchair(3.25, 0.5, '#d49a3a')
        kit.floor_lamp(2.2, 0.35, ctx)
        kit.plant(2.75, 0.35, 0.8, kind='palm')
        zt = kit.counter(3.9, 5.5, 0.45, '#e8dcc6', top='#f4f1ea', front='#c96f4a')
        kit.stool(4.3, 0.12, '#6e4630')
        kit.stool(5.05, 0.12, '#6e4630')
        kit.cup(4.4, 0.45, zt)
        # open shelving over the counter
        for zz in (Z + 1.0, Z + 1.35):
            box(3.9, D - 0.22, zz, 5.5, D, zz + 0.03, M(N['wood'], rough=0.6))
            for i in range(6):
                kit.cup(4.0 + i * 0.25, D - 0.11, zz + 0.03, ['#ffffff', '#c96f4a', '#f2c14e'][i % 3])
        kit.pendant(4.3, 0.45, ctx, drop=0.7, shade='#c96f4a')
        kit.pendant(5.1, 0.45, ctx, drop=0.7, shade='#c96f4a')


def build_penthouse(ctx):
    v = ctx.variant
    W, D = ctx.W, ctx.D
    big = Z + 0.12, Z + 1.86
    if v == 'a':
        shell_for(ctx, wall='#efe4cf', floor='#c79a68', floor_kind='wood',
                  windows=[(0.5, 2.7, *big, 'dark'), (3.0, 5.2, *big, 'dark'), (5.5, 7.7, *big, 'dark')])
    else:
        shell_for(ctx, wall='#3d5a5c', floor='#6e4630', floor_kind='wood', wainscot='#2f4648',
                  windows=[(2.6, 4.6, Z + 0.62, Z + 1.86, 'dark'), (5.0, 7.0, Z + 0.62, Z + 1.86, 'dark')])
    for x in (1.6, 4.1, 6.6, 9.0):
        ctx.ceiling_light(x, kind='down')
    if not ctx.furnished:
        vacant_props(ctx)
        return
    if v == 'a':
        # grand piano (side view)
        pm = M(N['ink'], rough=0.2, coat=1.0)
        box(0.3, 0.3, Z + 0.42, 1.55, 0.85, Z + 0.62, pm, r=0.08)
        box(0.35, 0.32, Z + 0.62, 1.2, 0.83, Z + 0.64, pm, r=0.01, rot=(0, -22, 0), pivot=(0.35, 0.5, Z + 0.62))
        for x in (0.4, 1.45):
            box(x - 0.04, 0.5, Z, x + 0.04, 0.58, Z + 0.42, pm, r=0.02)
        box(1.45, 0.32, Z + 0.5, 1.62, 0.83, Z + 0.53, M('#f4f1ea'), r=0.004)
        kit.stool(1.85, 0.55, N['ink'], h=0.3, leg=N['ink'])
        kit.rug(2.5, 5.0, 0.05, D - 0.05, '#e8c27a', border='#d49a3a')
        kit.sofa(2.7, 4.8, D - 0.3, '#f4efe4', cushion='#d49a3a')
        kit.coffee_table(3.75, 0.25, w=1.0, top=N['ink'])
        zt = kit.table_rect(6.15, 0.5, 1.3, 0.55, h=0.42, top=N['wood_dk'], leg=N['ink'])
        for x in (5.75, 6.55):
            kit.chair(x, 0.88, '#d49a3a', facing='front', leg=N['ink'])
        kit.chair(5.3, 0.5, '#d49a3a', facing='right', leg=N['ink'])
        kit.chair(7.0, 0.5, '#d49a3a', facing='left', leg=N['ink'])
        kit.pendant(6.15, 0.5, ctx, drop=0.75, style='globe', size=0.22)
        kit.plate(5.85, 0.45, zt); kit.plate(6.45, 0.45, zt)
        kit.plant(7.6, 0.75, 1.3, kind='palm', pot='#e6dccb')
        kit.partition(8.0, ctx, '#e9dcc3', door=1.4)
        kit.bed_front(9.05, 1.2, ctx, '#f4efe4', head='#d49a3a', throw='#d49a3a')
        kit.nightstand(8.25, D - 0.25, ctx=ctx)
        kit.wall_art(9.05, Z + 1.35, 0.9, 0.42, ['#f4f1ea', '#d49a3a', '#5f8a8b'], ctx=ctx, style='landscape')
    else:
        kit.bed_front(0.95, 1.2, ctx, '#f2c14e', head='#c9a24a', throw='#3d5a5c')
        kit.wall_art(0.95, Z + 1.4, 0.8, 0.45, ['#f4f1ea', '#c9a24a', '#c96f4a'], ctx=ctx)
        kit.partition(2.15, ctx, '#355052', door=1.4)
        kit.rug(2.5, 5.6, 0.05, D - 0.05, '#c96f4a', border='#d49a3a')
        kit.sofa(2.9, 4.4, D - 0.3, '#d49a3a', cushion='#f4efe4')
        kit.armchair(5.05, 0.55, '#f4efe4')
        kit.coffee_table(3.65, 0.25, w=0.9, top=N['brass'])
        # fireplace with glow
        fx = 6.15
        box(fx - 0.55, D - 0.25, Z, fx + 0.55, D, Z + 0.9, M('#e8e2d6', rough=0.5), r=0.02)
        box(fx - 0.35, D - 0.26, Z + 0.1, fx + 0.35, D - 0.1, Z + 0.5, M(N['ink'], rough=0.9))
        if ctx.lit:
            sphere(fx, D - 0.18, Z + 0.18, 0.18, ctx.glow('#ff9a3c', 8.0), scale=(1.4, 0.6, 0.7))
            ctx.lamp(fx, D - 0.35, Z + 0.3, power=45, color='#ff9a4a')
        box(fx - 0.6, D - 0.3, Z + 0.9, fx + 0.6, D, Z + 0.95, M(N['brass'], metal=0.7, rough=0.3), r=0.01)
        cyl(fx + 0.3, D - 0.15, Z + 0.95, Z + 1.15, 0.05, M('#c96f4a', rough=0.3), rad2=0.03)
        zt = kit.table_round(7.85, 0.5, rad=0.45, top=N['wood_dk'], leg=N['brass'])
        kit.chair(7.25, 0.5, '#3d5a5c', facing='right', leg=N['brass'])
        kit.chair(8.45, 0.5, '#3d5a5c', facing='left', leg=N['brass'])
        kit.chair(7.85, 0.9, '#3d5a5c', facing='front', leg=N['brass'])
        kit.pendant(7.85, 0.5, ctx, drop=0.8, shade=N['brass'], style='dome', size=0.22)
        kit.shelf_unit(8.95, 9.85, D - 0.15, Z, Z + 1.7, ctx, color=N['wood_dk'], rows=5, fill='objects',
                       palette=['#c9a24a', '#f4efe4', '#c96f4a', '#5f8a8b'])
        kit.plant(9.5, 0.4, 1.0, kind='tall')


# ============================================================================ STAY

def _hotel_shell(ctx, wall, floor, wains, wins):
    shell_for(ctx, wall=wall, floor=floor, floor_kind='carpet', wainscot=wains, windows=wins)


def build_hotel_room(ctx):
    v = ctx.variant
    W, D = ctx.W, ctx.D
    dirty = ctx.state == 'dirty'
    acc = ctx.fam['accent']
    if v == 'a':
        _hotel_shell(ctx, '#efe0e8', '#7e6a74', '#d8bfcf', [(2.35, 3.2, Z + 0.75, Z + 1.6)])
        ctx.ceiling_light(1.2, kind='down'); ctx.ceiling_light(2.8, kind='down')
    else:
        _hotel_shell(ctx, '#e8dcd2', '#8a6f6a', None, [(2.55, 3.35, Z + 0.75, Z + 1.6)])
        ctx.ceiling_light(1.3, kind='down'); ctx.ceiling_light(2.9, kind='down')
    if not ctx.furnished:
        vacant_props(ctx, label=None)
        return
    if v == 'a':
        kit.nightstand(0.24, 0.45, ctx=ctx)
        kit.bed(0.45, 1.95, 0.5, acc, head='#5a3550', throw='#f2c14e', messy=dirty, side='left')
        kit.wall_art(1.2, Z + 1.25, 0.8, 0.4, ['#f4f1ea', '#b98bb4', '#f2c14e'], ctx=ctx, style='landscape')
        zt = kit.desk(2.75, 0.55, w=0.8, d=0.42, top=N['wood'], legs=N['wood_dk'])
        kit.chair(2.75, 0.85, acc, facing='front')
        kit.table_lamp(3.0, 0.65, zt, ctx)
        kit.suitcase(3.37, 0.5, '#5b7a99', h=0.3, w=0.2)
        if dirty:
            kit.tray(2.6, 0.55, zt)
            kit.towel(1.0, 0.15, '#ffffff')
            kit.towel(2.2, 0.3, '#f4f1ea')
            kit.bin_(2.15, D - 0.15, '#8a8f96', h=0.22, w=0.18, lid=False)
            sphere(2.15, D - 0.15, Z + 0.25, 0.09, M('#f4f1ea', rough=1.0))
            sphere(2.05, D - 0.25, Z + 0.04, 0.05, M('#f4f1ea', rough=1.0))
        else:
            cyl(2.55, 0.55, zt, zt + 0.06, 0.05, M('#ffffff', rough=0.3))
    else:
        kit.bed_front(1.3, 1.25, ctx, '#f4f1ea', head=acc, throw=acc, messy=dirty)
        kit.nightstand(0.3, D - 0.25, ctx=ctx, lamp_col='#f3d9e8')
        kit.nightstand(2.3, D - 0.25, ctx=ctx, lamp_col='#f3d9e8')
        kit.armchair(3.05, 0.45, '#b98bb4', w=0.6)
        kit.wall_art(1.3, Z + 1.35, 0.9, 0.3, ['#f4f1ea', '#8a4f86', '#e8c27a'], ctx=ctx, style='stripes')
        if dirty:
            kit.towel(0.6, 0.15, '#ffffff')
            kit.towel(2.6, 0.2, '#ffffff')
            kit.tray(3.05, 0.45, Z + 0.3)
            kit.suitcase(2.55, 0.25, '#d9503c', h=0.12, w=0.4)
        else:
            kit.suitcase(2.6, 0.2, '#d9503c', h=0.3, w=0.2)


def build_hotel_suite(ctx):
    v = ctx.variant
    W, D = ctx.W, ctx.D
    dirty = ctx.state == 'dirty'
    acc = ctx.fam['accent']
    if v == 'a':
        _hotel_shell(ctx, '#f0e2ea', '#7e6a74', '#dcc4d3',
                     [(3.1, 4.3, Z + 0.78, Z + 1.62), (4.6, 5.8, Z + 0.78, Z + 1.62)])
        for x in (1.2, 3.7, 5.3):
            ctx.ceiling_light(x, kind='down')
    else:
        _hotel_shell(ctx, '#e7d6dc', '#6e5560', None,
                     [(0.6, 1.8, Z + 0.78, Z + 1.62), (4.4, 5.8, Z + 0.78, Z + 1.62)])
        for x in (1.2, 3.0, 5.0):
            ctx.ceiling_light(x, kind='down')
    if not ctx.furnished:
        vacant_props(ctx, label=None)
        return
    if v == 'a':
        kit.bed_front(1.25, 1.35, ctx, '#f4f1ea', head='#5a3550', throw=acc, messy=dirty)
        kit.nightstand(0.28, D - 0.25, ctx=ctx)
        kit.nightstand(2.22, D - 0.25, ctx=ctx)
        kit.wall_art(1.25, Z + 1.45, 0.9, 0.35, ['#f4f1ea', '#b98bb4', '#f2c14e'], ctx=ctx)
        kit.partition(2.6, ctx, '#e6d3df', door=1.35)
        kit.rug(2.9, 5.2, 0.05, D - 0.1, '#b98bb4', border='#8a4f86')
        kit.sofa(3.05, 4.45, D - 0.3, acc, cushion='#f2c14e')
        kit.coffee_table(3.75, 0.25, w=0.8, top=N['wood_dk'])
        kit.armchair(5.15, 0.45, '#f2c14e')
        # minibar cabinet
        box(5.65, D - 0.3, Z, 6.3, D - 0.02, Z + 0.5, M(N['wood_dk'], rough=0.5), r=0.02)
        for i in range(3):
            cyl(5.8 + i * 0.16, D - 0.15, Z + 0.5, Z + 0.68, 0.035, M(['#3fb592', '#d9503c', '#c9a24a'][i], rough=0.2), rad2=0.02)
        if dirty:
            kit.towel(0.5, 0.12, '#ffffff'); kit.towel(3.5, 0.2, '#ffffff')
            kit.tray(3.75, 0.25, Z + 0.2)
            kit.suitcase(2.25, 0.25, '#5b7a99', h=0.12, w=0.4)
    else:
        kit.rug(0.3, 2.6, 0.05, D - 0.1, '#e8c27a', border='#c9a24a')
        kit.sofa(0.45, 1.95, D - 0.3, '#5a3550', cushion='#e8c27a')
        kit.coffee_table(1.2, 0.25, w=0.8, top=N['brass'])
        zt = kit.desk(2.95, 0.55, w=0.8, d=0.42, top=N['wood_dk'], legs=N['brass'])
        kit.chair(2.95, 0.85, '#e8c27a', facing='front', leg=N['brass'])
        kit.table_lamp(3.15, 0.65, zt, ctx, shade='#e8c27a')
        kit.partition(3.6, ctx, '#dcc6cf', door=1.35)
        kit.nightstand(3.9, 0.5, ctx=ctx, lamp_col='#e8c27a')
        kit.bed(4.15, 5.95, 0.5, '#8a4f86', head='#c9a24a', throw='#e8c27a', messy=dirty, side='left')
        if dirty:
            kit.towel(4.0, 0.12, '#ffffff'); kit.towel(1.9, 0.15, '#ffffff')
            kit.tray(1.2, 0.25, Z + 0.2)
            kit.suitcase(6.15, 0.3, '#d9503c', h=0.12, w=0.35)
        else:
            kit.suitcase(6.2, 0.3, '#d9503c', h=0.3, w=0.2)


def build_housekeeping(ctx):
    W, D = ctx.W, ctx.D
    shell_for(ctx, wall='#dfd6df', floor='#9a9aa0', floor_kind='tile', windows=[], wainscot='#c9bcc9')
    ctx.ceiling_light(1.4, kind='panel', w=0.8)
    if not ctx.furnished:
        vacant_props(ctx, label=None)
        return
    kit.shelf_unit(0.12, 1.25, D - 0.17, Z, Z + 1.65, ctx, color='#c8cdd2', rows=4, fill='linen',
                   palette=['#f4f1ea', '#ffffff', '#e8dce6', '#b98bb4', '#dfe8f0'])
    kit.washer(1.55, ctx)
    kit.washer(2.1, ctx)
    box(1.31, D - 0.47, Z + 0.58, 2.36, D - 0.02, Z + 0.62, M('#c8cdd2'))
    box(1.4, D - 0.3, Z + 0.62, 1.7, D - 0.05, Z + 0.72, M('#f4f1ea', rough=1.0, sheen=0.5), r=0.03)
    kit.laundry_cart(1.2, 0.3, color='#8a4f86')
    kit.sign(2.1, Z + 1.35, 0.8, 0.26, D, '#8a4f86', label='LINEN', font=_font(), ctx=ctx)
    kit.bin_(2.6, 0.45, '#5f6f7e', h=0.4, w=0.3)


# ============================================================================ EAT

def build_cafe(ctx):
    v = ctx.variant
    W, D = ctx.W, ctx.D
    closed = ctx.state == 'closed'
    acc = ctx.fam['accent']
    if v == 'a':
        shell_for(ctx, wall='#f4e2d2', floor='#c9b8a4', floor_kind='tile', wainscot='#e7a28c',
                  windows=[(2.25, 3.95, Z + 0.72, Z + 1.62)])
    else:
        shell_for(ctx, wall='#e1ece6', floor=N['wood'], floor_kind='wood', wainscot='#3aa6a0',
                  windows=[(0.35, 2.15, Z + 0.72, Z + 1.62)])
    ctx.ceiling_light(1.0, kind='down'); ctx.ceiling_light(3.3, kind='down')
    if not ctx.furnished:
        vacant_props(ctx)
        return
    chairs_up = closed
    if v == 'a':
        zt = kit.counter(0.12, 1.05, 0.55, acc, top=N['wood_lt'], front='#e7a28c')
        kit.espresso(0.55, 0.62, zt)
        kit.cake_case(1.05, 1.85, 0.55, ctx if not closed else _Unlit(ctx))
        kit.menu_board(0.95, Z + 1.45, 1.4, 0.55, D, ctx, accent='#f2c14e')
        for x in (2.55, 3.65):
            _cafe_table(ctx, x, 0.48, acc, chairs_up)
            kit.pendant(x, 0.48, ctx, drop=0.55, shade=acc, style='dome', size=0.14)
        kit.plant(4.08, 0.8, 0.7, kind='bush')
    else:
        # window bar with stools on the left, counter on the right
        box(0.3, D - 0.3, Z + 0.55, 2.2, D - 0.02, Z + 0.59, M(N['wood_lt'], rough=0.4), r=0.01)
        for x in (0.65, 1.25, 1.85):
            if chairs_up:
                box(x - 0.12, 0.42, Z, x + 0.12, 0.66, Z + 0.04, M('#c96f4a', rough=0.5), r=0.02)
            else:
                kit.stool(x, 0.55, '#c96f4a', h=0.42)
                if not closed:
                    kit.cup(x, D - 0.16, Z + 0.59)
        zt = kit.counter(2.6, 4.15, 0.5, '#3aa6a0', top='#f4f1ea', front='#2f8a85')
        kit.espresso(3.0, 0.58, zt, color='#e8e2d6')
        for i in range(3):
            cyl(3.45 + i * 0.22, 0.5, zt, zt + 0.12, 0.08, M(['#f2c14e', '#c98a5a', '#e88fa6'][i], rough=0.6), rad2=0.06)
        kit.menu_board(3.38, Z + 1.35, 1.3, 0.6, D, ctx, bg='#2f4a48', accent='#f08a6c')
        kit.pendant(3.0, 0.5, ctx, drop=0.6, shade='#c96f4a', style='cone', size=0.16)
        kit.pendant(3.75, 0.5, ctx, drop=0.6, shade='#c96f4a', style='cone', size=0.16)
        kit.plant(2.35, 0.8, 0.6, kind='tall')
    if closed:
        _closed_sign(ctx, 3.1 if v == 'a' else 1.25)


class _Unlit:
    """Proxy ctx that reports lights off (for display cases in closed shops)."""
    def __init__(self, ctx):
        self._c = ctx
        self.lit = False
        self.night = False

    def __getattr__(self, k):
        return getattr(self._c, k)

    def glow(self, color, strength=3.0, dim_color=None):
        from .palette import mix as _mix
        return M(dim_color or _mix(color, '#555555', 0.55), rough=0.5)

    def lamp(self, *a, **kw):
        pass


def _cafe_table(ctx, x, y, acc, chairs_up):
    zt = kit.table_round(x, y, rad=0.26, h=0.42, top='#f4f1ea', leg=N['charcoal'])
    if chairs_up:
        for dx, f in ((-0.12, 'right'), (0.12, 'left')):
            # chair upside down on the table
            c0 = len(bpy_objects())
            kit.chair(x + dx, y, acc, facing=f)
            _flip_last(c0, (x + dx, y, zt))
    else:
        kit.chair(x - 0.42, y, acc, facing='right')
        kit.chair(x + 0.42, y, acc, facing='left')
        kit.cup(x - 0.08, y - 0.05, zt)
        kit.cup(x + 0.1, y + 0.03, zt, '#f2c14e')


def bpy_objects():
    import bpy
    return list(bpy.context.scene.objects)


def _flip_last(c0, pivot):
    """Turn objects created since index c0 upside down onto `pivot` (chairs on tables)."""
    import bpy
    from mathutils import Matrix
    bpy.context.view_layer.update()
    objs = list(bpy.context.scene.objects)[c0:]
    px, py, pz = pivot
    m = Matrix.Translation((px, py, pz + 0.3)) @ Matrix.Rotation(3.14159, 4, 'Y') @ Matrix.Translation((-px, -py, -Z))
    for o in objs:
        o.matrix_world = m @ o.matrix_world


def _closed_sign(ctx, x):
    D = ctx.D
    zz = Z + 1.25
    cyl(x - 0.18, D - 0.05, zz + 0.12, zz + 0.4, 0.004, M(N['ink']))
    cyl(x + 0.18, D - 0.05, zz + 0.12, zz + 0.4, 0.004, M(N['ink']))
    box(x - 0.3, D - 0.06, zz - 0.1, x + 0.3, D - 0.04, zz + 0.13, M('#d9503c', rough=0.5), r=0.02)
    text('CLOSED', x, D - 0.065, zz + 0.01, 0.12, M('#ffffff'), font=_font())


def build_diner(ctx):
    v = ctx.variant
    W, D = ctx.W, ctx.D
    closed = ctx.state == 'closed'
    if v == 'a':
        main, trim, seat = '#d9503c', '#f2c14e', '#d9503c'
        shell_for(ctx, wall='#f5e6d3', floor='#efe9df', floor_kind='tile', wainscot='#d9503c',
                  windows=[(0.35, 1.7, Z + 0.78, Z + 1.6), (2.0, 3.35, Z + 0.78, Z + 1.6)])
    else:
        main, trim, seat = '#3fb592', '#f4f1ea', '#d9503c'
        shell_for(ctx, wall='#e6f2ec', floor='#c9c3b6', floor_kind='tile', wainscot='#3fb592',
                  windows=[(3.85, 5.2, Z + 0.78, Z + 1.6), (5.5, 6.85, Z + 0.78, Z + 1.6)])
    for x in (1.2, 3.5, 5.8):
        ctx.ceiling_light(x, kind='down')
    if not ctx.furnished:
        vacant_props(ctx)
        return
    xs_booth = (0.15, 1.85) if v == 'a' else (3.75, 5.45)
    for bx in xs_booth:
        kit.booth(bx, bx + 0.32, 0.5, seat, facing='right')
        zt = kit.table_rect(bx + 0.72, 0.5, 0.65, 0.5, h=0.42, top='#f4f1ea', leg=N['chrome'])
        kit.booth(bx + 1.12, bx + 1.44, 0.5, seat, facing='left')
        if not closed:
            kit.plate(bx + 0.58, 0.45, zt, '#c98a5a'); kit.plate(bx + 0.86, 0.55, zt, '#5da843')
            cyl(bx + 0.72, 0.62, zt, zt + 0.1, 0.025, M('#d9503c', rough=0.3))
        kit.pendant(bx + 0.72, 0.5, ctx, drop=0.5, shade=main, style='dome', size=0.15)
    # counter + stools + kitchen hatch
    cx0, cx1 = (3.85, 6.95) if v == 'a' else (0.2, 3.3)
    zt = kit.counter(cx0, cx1, 0.6, main, top='#f4f1ea', front=trim)
    for i in range(4):
        sx = cx0 + 0.4 + i * (cx1 - cx0 - 0.8) / 3
        if closed:
            kit.stool(sx, 0.22, seat, h=0.4)
        else:
            kit.stool(sx, 0.22, seat, h=0.4)
    hx = (cx0 + cx1) / 2
    box(hx - 0.85, D - 0.05, Z + 0.78, hx + 0.85, D + 0.02, Z + 1.3, M('#3a3534', rough=0.9))
    box(hx - 0.92, D - 0.12, Z + 0.74, hx + 0.92, D - 0.0, Z + 0.78, M(N['chrome'], metal=0.7, rough=0.25))
    if not closed:
        for i in range(3):
            kit.plate(hx - 0.5 + i * 0.5, D - 0.07, Z + 0.78, ['#c98a5a', '#f2c14e', '#5da843'][i])
        for i in range(4):
            box(hx - 0.7 + i * 0.4, D - 0.06, Z + 1.18, hx - 0.58 + i * 0.4, D - 0.055, Z + 1.28, M('#fbfaf6'))
    # neon sign
    nx = hx
    sign_txt = 'EATS' if v == 'a' else 'DINER'
    col = '#ff6f61' if v == 'a' else '#7ef0c8'
    mat_neon = M(col, emit=col, emit_strength=(6.0 if ctx.night else 2.5)) if ctx.lit else M(mix(col, '#666666', 0.5), rough=0.4)
    box(nx - 0.75, D - 0.03, Z + 1.42, nx + 0.75, D, Z + 1.82, M('#2e2f36', rough=0.6), r=0.03)
    text(sign_txt, nx, D - 0.05, Z + 1.62, 0.26, mat_neon, font=_font(), extrude=0.01)
    if ctx.lit:
        ctx.lamp(nx, D - 0.3, Z + 1.6, power=25, color=col)
    if closed:
        _closed_sign(ctx, 2.7 if v == 'a' else 4.5)


# ============================================================================ SHOP

def build_shop(ctx):
    v = ctx.variant
    W, D = ctx.W, ctx.D
    closed = ctx.state == 'closed'
    acc = ctx.fam['accent']
    if v == 'a':
        shell_for(ctx, wall='#e1efe8', floor='#d9cdb8', floor_kind='wood',
                  windows=[(1.75, 3.95, Z + 0.95, Z + 1.75)])
    else:
        shell_for(ctx, wall='#f1ece2', floor='#b9a58a', floor_kind='wood', wainscot='#3fb592',
                  windows=[(0.4, 1.8, Z + 0.95, Z + 1.75)])
    for x in (1.2, 2.85, 4.5):
        ctx.ceiling_light(x, kind='down')
    if not ctx.furnished:
        vacant_props(ctx)
        return
    lc = _Unlit(ctx) if closed else ctx
    clothes = ['#3fb592', '#f4f1ea', '#e88fa6', '#5b7a99', '#f2c14e', '#2f3d5c']
    if v == 'a':
        kit.clothes_rack(0.85, 0.55, 1.05, ctx, clothes)
        kit.mannequin(2.15, 0.5, '#3fb592', ctx)
        kit.mannequin(2.75, 0.62, '#e88fa6', ctx)
        kit.display_table(3.65, 0.45, 0.9, ctx, colors=clothes)
        kit.clothes_rack(4.85, 0.6, 0.95, ctx, ['#f2c14e', '#d9503c', '#f4f1ea', '#8a4f86'])
        kit.shelf_unit(4.3, 5.6, D - 0.15, Z + 0.9, Z + 1.85, ctx, color='#f4f1ea', rows=2, fill='linen', palette=clothes)
        kit.shelf_unit(0.12, 1.5, D - 0.15, Z + 0.9, Z + 1.85, ctx, color='#f4f1ea', rows=2, fill='linen', palette=clothes)
        for x in (1.6, 4.1):
            kit.pendant(x, 0.5, ctx if not closed else lc, drop=0.5, style='globe', size=0.18)
    else:
        zt = kit.counter(0.15, 1.35, 0.5, '#3fb592', top='#f4f1ea')
        kit.register(0.6, 0.55, zt)
        kit.plant(1.1, 0.5, 0.35, kind='flowers', pot='#ffffff')
        kit.shelf_unit(2.1, 3.7, D - 0.16, Z, Z + 1.7, ctx, color='#f4f1ea', rows=4, fill='objects',
                       palette=['#3fb592', '#e88fa6', '#f2c14e', '#5b7a99', '#f4f1ea', '#c96f4a'])
        kit.shelf_unit(3.85, 5.55, D - 0.16, Z, Z + 1.7, ctx, color='#f4f1ea', rows=4, fill='objects',
                       palette=['#3fb592', '#e88fa6', '#f2c14e', '#5b7a99', '#f4f1ea', '#c96f4a'])
        zt2 = kit.table_round(2.9, 0.4, rad=0.35, h=0.38, top=N['wood_lt'])
        for i, c in enumerate(['#e88fa6', '#3fb592', '#f2c14e']):
            cyl(2.72 + i * 0.18, 0.4, zt2, zt2 + 0.12 + i * 0.04, 0.05, M(c, rough=0.3), rad2=0.03)
        zt3 = kit.table_round(4.6, 0.4, rad=0.35, h=0.3, top=N['wood_lt'])
        kit.table_lamp(4.5, 0.4, zt3, lc, shade='#8fd8bf')
        for x in (1.5, 3.8):
            kit.pendant(x, 0.5, lc, drop=0.5, shade='#3fb592', style='cone', size=0.15)
    if closed:
        _closed_sign(ctx, 2.85 if v == 'a' else 1.1)


def build_grocer(ctx):
    v = ctx.variant
    W, D = ctx.W, ctx.D
    closed = ctx.state == 'closed'
    acc = ctx.fam['accent']
    shell_for(ctx, wall='#e3f1ea' if v == 'a' else '#f3efe3', floor='#d6d2c8', floor_kind='tile',
              wainscot='#3fb592' if v == 'b' else None, windows=[])
    lights_row(ctx, 4)
    if not ctx.furnished:
        vacant_props(ctx)
        return
    lc = _Unlit(ctx) if closed else ctx
    if v == 'a':
        kit.shelf_unit(0.12, 1.5, D - 0.17, Z, Z + 1.5, ctx, color='#e8e6e1', rows=4, fill='products')
        kit.shelf_unit(1.55, 2.95, D - 0.17, Z, Z + 1.5, ctx, color='#e8e6e1', rows=4, fill='products')
        kit.fridge_case(3.1, 5.0, lc, h=1.45)
        kit.produce_stand(0.6, 2.4, 0.3, ctx)
        kit.crate(3.4, 0.25, '#ef8a3c', w=0.45, fruit='#ef8a3c')
        kit.crate(3.95, 0.25, '#5da843', w=0.45, fruit='#5da843')
        zt = kit.counter(6.6, 8.3, 0.5, acc, top='#f4f1ea')
        box(6.7, 0.35, zt, 7.5, 0.65, zt + 0.02, M(N['ink'], rough=0.8))
        kit.register(7.85, 0.55, zt)
        for i in range(3):
            box(5.6, 0.3, Z + i * 0.12, 6.1, 0.65, Z + 0.1 + i * 0.12, M('#d9503c' if i % 2 else '#3fb592', rough=0.5), r=0.02)
        kit.shelf_unit(5.15, 6.4, D - 0.17, Z + 0.8, Z + 1.5, ctx, color='#e8e6e1', rows=2, fill='products')
        kit.sign(4.05, Z + 1.75, 1.4, 0.26, D, '#3fb592', label='FRESH', font=_font(), ctx=ctx)
    else:
        kit.fridge_case(0.12, 1.9, lc, h=1.45)
        kit.produce_stand(2.2, 4.2, 0.55, ctx)
        kit.shelf_unit(4.5, 5.95, D - 0.17, Z, Z + 1.5, ctx, color='#f4f1ea', rows=4, fill='products')
        kit.shelf_unit(6.0, 7.45, D - 0.17, Z, Z + 1.5, ctx, color='#f4f1ea', rows=4, fill='products')
        kit.crate(5.0, 0.25, '#d9503c', w=0.45, fruit='#d9503c')
        kit.crate(5.6, 0.25, '#f2c14e', w=0.45, fruit='#f2c14e')
        zt = kit.counter(7.6, 8.45, 0.45, '#3fb592', top='#f4f1ea')
        kit.register(8.05, 0.5, zt)
        kit.sign(3.2, Z + 1.6, 1.6, 0.3, D, '#d9503c', label='MARKET', font=_font(), ctx=ctx)
        for x in (2.7, 3.7):
            kit.pendant(x, 0.55, lc, drop=0.5, shade='#3fb592', style='dome', size=0.15)
    if closed:
        _closed_sign(ctx, 5.4 if v == 'a' else 2.0)


# ============================================================================ LEISURE

def build_gym(ctx):
    W, D = ctx.W, ctx.D
    acc = ctx.fam['accent']
    shell_for(ctx, wall='#e6eedb', floor='#5e6266', floor_kind='carpet', wainscot='#cfe0bd',
              windows=[(5.55, 6.75, Z + 0.78, Z + 1.62), (7.05, 8.25, Z + 0.78, Z + 1.62)])
    lights_row(ctx, 4)
    if not ctx.furnished:
        vacant_props(ctx, label='OPENING SOON')
        return
    # two framed mirrors + a bold accent stripe
    for x0, x1 in ((0.35, 2.45), (2.75, 4.85)):
        box(x0 - 0.04, D - 0.03, Z + 0.3, x1 + 0.04, D, Z + 1.6, M(N['charcoal'], rough=0.4), r=0.01)
        box(x0, D - 0.035, Z + 0.34, x1, D - 0.03, Z + 1.56, M('#a9c4cf', rough=0.1, spec=0.9, metal=0.3))
        box(x0 + 0.25, D - 0.04, Z + 1.1, x0 + 0.3, D - 0.035, Z + 1.5, M('#f4f8fa', rough=0.1))
        box(x0 + 0.38, D - 0.04, Z + 1.2, x0 + 0.41, D - 0.035, Z + 1.5, M('#f4f8fa', rough=0.1))
    box(0.0, D - 0.025, Z + 1.7, W, D, Z + 1.8, M(acc, rough=0.6))
    for i, x in enumerate((0.85, 2.0, 3.15)):
        kit.treadmill(x, 0.55, ctx, color='#3a3f44')
    kit.exercise_bike(4.2, 0.45, ctx, accent=acc)
    kit.exercise_bike(4.85, 0.45, ctx, accent=acc)
    # punch bag hanging from the ceiling
    cyl(5.45, 0.55, Z + 1.3, ctx.ceil, 0.008, M(N['ink']))
    cyl(5.45, 0.55, Z + 0.55, Z + 1.3, 0.16, M('#d9503c', rough=0.5, coat=0.3), r=0.06, verts=20)
    kit.weight_rack(5.9, 7.4, ctx)
    kit.bench_press(6.75, 0.35, pad=acc)
    kit.yoga_mat(7.8, 0.3, '#3aa6a0')
    kit.ball(8.25, 0.7, 0.18, acc)
    kit.ball(7.9, 0.82, 0.13, '#f2c14e')
    kit.sign(2.6, Z + 1.92, 1.6, 0.17, D, acc, label='STACKWELL FIT', font=_font(), ctx=ctx)


def build_garden(ctx):
    W, D = ctx.W, ctx.D
    shell_for(ctx, wall='#dfeccf', floor='#7fae5a', floor_kind='carpet', ceiling='#f2f5ea',
              windows=[(0.35, 1.95, Z + 0.25, Z + 1.85, 'mullion'), (2.25, 4.85, Z + 0.25, Z + 1.85, 'mullion'),
                       (5.15, 6.75, Z + 0.25, Z + 1.85, 'mullion')])
    for x in (1.2, 3.55, 5.9):
        ctx.ceiling_light(x, kind='panel', w=1.2)
    ctx.key_scale = 1.1
    if not ctx.furnished:
        vacant_props(ctx, label='OPENING SOON')
        return
    # stepping-stone path
    for i in range(9):
        x = 0.6 + i * 0.72
        box(x - 0.2, 0.18, Z, x + 0.2, 0.42, Z + 0.02, M('#d8d2c4', rough=0.9), r=0.02)
    kit.tree(0.9, 0.75, h=1.85, crown=0.42)
    kit.tree(6.25, 0.7, h=1.7, crown=0.4, leaf='#6aa84f')
    kit.planter(1.6, 2.9, D - 0.22, h=0.32, ctx=ctx)
    kit.planter(4.3, 5.6, D - 0.22, h=0.32, ctx=ctx, leaf='#5da843')
    # fountain
    fx = 3.55
    cyl(fx, 0.55, Z, Z + 0.18, 0.45, M('#d8d2c4', rough=0.7), r=0.03, verts=32)
    cyl(fx, 0.55, Z + 0.17, Z + 0.185, 0.4, M('#7fc4d8', rough=0.05, coat=1.0), verts=32)
    cyl(fx, 0.55, Z + 0.18, Z + 0.55, 0.06, M('#d8d2c4', rough=0.7))
    cyl(fx, 0.55, Z + 0.52, Z + 0.58, 0.2, M('#d8d2c4', rough=0.7), r=0.02)
    sphere(fx, 0.55, Z + 0.66, 0.06, M('#9fd8e8', rough=0.05, alpha=0.7))
    kit.bench(2.25, 0.4, 0.8, color=N['wood'], back=True)
    kit.bench(4.85, 0.4, 0.8, color=N['wood'], back=True)
    for x, k, s in ((0.25, 'flowers', 0.6), (1.55, 'bush', 0.5), (5.6, 'flowers', 0.55), (6.9, 'bush', 0.6)):
        kit.plant(x, 0.2, s, kind=k, pot='#c96f4a')
    # hanging planters
    for x in (2.3, 4.8):
        cyl(x, 0.6, Z + 1.4, ctx.ceil, 0.004, M(N['ink']))
        sphere(x, 0.6, Z + 1.35, 0.13, M('#f4f1ea', rough=0.5), scale=(1, 1, 0.7))
        sphere(x, 0.6, Z + 1.27, 0.15, M(N['leaf'], rough=0.8), scale=(1.2, 1, 0.8))


def _hall_seat(x, y, h, wine, dk, wood, rot=0.0):
    """One theatre seat in profile (viewer sees it from the side): pedestal, cushion, raked back with
    a headrest roll, and a wooden armrest."""
    box(x - 0.06, y - 0.14, Z + h, x + 0.06, y + 0.14, Z + h + 0.1, dk, r=0.01)
    box(x - 0.24, y - 0.15, Z + h + 0.1, x + 0.1, y + 0.15, Z + h + 0.2, wine, r=0.045)
    box(x + 0.06, y - 0.15, Z + h + 0.14, x + 0.19, y + 0.15, Z + h + 0.58, wine, r=0.055,
        rot=(0, -7, 0), pivot=(x + 0.12, y, Z + h + 0.14))
    box(x + 0.02, y - 0.12, Z + h + 0.5, x + 0.17, y + 0.12, Z + h + 0.62, wine, r=0.05)
    box(x - 0.2, y - 0.17, Z + h + 0.26, x + 0.1, y - 0.12, Z + h + 0.3, wood, r=0.012)


def _hall_chandelier(x, ztop, size, ctx):
    gold = M(N['brass'], metal=0.75, rough=0.25)
    glow = ctx.glow('#fff0c4', 4.0, '#d8c8a0')
    crystal = M('#e8f4ff', rough=0.05, spec=0.9, emit='#ffefc8' if ctx.lit else None,
                emit_strength=0.8 if ctx.lit else 0.0)
    cyl(x, 0.55, ztop, ztop + 0.4, 0.008, M(N['ink']))
    z0 = ztop - 0.0
    for ring, (rr, dz) in enumerate(((0.34 * size, 0.0), (0.22 * size, -0.2 * size), (0.11 * size, -0.36 * size))):
        torus(x, 0.55, z0 + dz, rr, 0.015, gold, axis='Z', seg=28)
        n = 8 - ring * 2
        for i in range(n):
            a = 2 * math.pi * i / n
            bx, by = x + math.cos(a) * rr, 0.55 + math.sin(a) * rr * 0.9
            cyl(bx, by, z0 + dz, z0 + dz + 0.06, 0.012, M('#f4efe0', rough=0.5))
            sphere(bx, by, z0 + dz + 0.085, 0.022, glow, scale=(1, 1, 1.4))
            if ring < 2:
                for j in range(2):
                    cyl(bx, by, z0 + dz - 0.1 - j * 0.04, z0 + dz - 0.01, 0.007, crystal, rad2=0.001, verts=6)
    cyl(x, 0.55, z0 - 0.4 * size, z0, 0.012, gold)
    sphere(x, 0.55, z0 - 0.42 * size, 0.04, gold)


def build_hall(ctx):
    W, D = ctx.W, ctx.D
    ceil = ctx.ceil
    furn = ctx.furnished
    night = ctx.night
    wall_c, ceil_c = '#2d4a3f', '#2a3a33'
    shell_for(ctx, wall=wall_c, floor='#5a3a28', floor_kind='wood', ceiling=ceil_c, windows=[],
              wainscot='#3b2a20')
    for x in (2.0, 5.0, 8.6, 11.0, 13.6, 16.0):
        ctx.ceiling_light(x, kind='down')
    ctx.fixture_scale = 2.0
    gold = M(N['brass'], metal=0.75, rough=0.28)
    wood = M('#6b4430', rough=0.55, coat=0.2)
    wood_dk = M('#40291c', rough=0.6)
    wine = M('#9c2d38', rough=0.8, sheen=0.8)
    wine_dk = M('#6c1f2a', rough=0.85, sheen=0.6)
    velvet = M('#a8323a', rough=0.9, sheen=0.7)
    xr = 6.3                                    # stage right edge

    # ------------------------------------------------------------ upper wall: pilasters, acoustic panels
    bays = [7.0 + i * 1.7 for i in range(7)]    # bay edges 7.0 .. 17.1
    for i in range(len(bays)):
        px = bays[i]
        box(px - 0.1, D - 0.1, Z, px + 0.1, D, ceil, wood, r=0.02)
        box(px - 0.13, D - 0.13, Z + 0.0, px + 0.13, D, Z + 0.12, gold, r=0.012)
        box(px - 0.13, D - 0.13, ceil - 0.2, px + 0.13, D, ceil, gold, r=0.012)
        for fl in (-0.04, 0.0, 0.04):                           # fluting
            box(px + fl - 0.006, D - 0.115, Z + 0.15, px + fl + 0.006, D - 0.1, ceil - 0.22, wood_dk)
    slat_c = (M('#9a6a45', rough=0.5), M('#85583a', rough=0.5))
    fab = (M('#2c5e5a', rough=0.95, sheen=0.4), M('#6c1f2a', rough=0.95, sheen=0.4))
    for i in range(len(bays) - 1):
        a, b = bays[i] + 0.15, bays[i + 1] - 0.15
        cxm = (a + b) / 2
        under_balcony = cxm > 11.0
        # upper slatted diffuser (fills the big empty wall)
        zlo = Z + 2.95 if under_balcony else Z + 2.55
        zhi = ceil - 0.35
        box(a - 0.02, D - 0.07, zlo - 0.03, b + 0.02, D - 0.04, zhi + 0.03, gold, r=0.01)
        box(a, D - 0.075, zlo, b, D - 0.04, zhi, wood_dk)
        ns = int((b - a) / 0.075)
        for s in range(ns):
            sx = a + 0.02 + s * ((b - a - 0.04) / ns)
            hh = 0.0 if (s % 3) else 0.012
            box(sx, D - 0.1 - hh, zlo + 0.02, sx + (b - a - 0.04) / ns * 0.62, D - 0.07, zhi - 0.02, slat_c[(s + i) % 2], r=0.006)
        # mid fabric baffle with a gold frame (lower on the open side)
        if not under_balcony:
            zlo2, zhi2 = Z + 1.45, Z + 2.35
            fm = fab[i % 2]
            box(a - 0.02, D - 0.07, zlo2 - 0.03, b + 0.02, D - 0.04, zhi2 + 0.03, gold, r=0.01)
            box(a, D - 0.085, zlo2, b, D - 0.04, zhi2, fm, r=0.025)
            for r_ in range(3):
                cyl(a + (b - a) * (r_ + 0.5) / 3, D - 0.09, zlo2 + 0.1, zhi2 - 0.1, 0.012, M('#d8c8a0', metal=0.4, rough=0.4))
        if under_balcony:
            fm = fab[(i + 1) % 2]
            box(a - 0.02, D - 0.07, Z + 1.28, b + 0.02, D - 0.04, Z + 2.02, gold, r=0.01)
            box(a, D - 0.085, Z + 1.31, b, D - 0.04, Z + 1.99, fm, r=0.02)
        # wainscot behind seats
        box(a, D - 0.06, Z, b, D - 0.02, Z + 1.2, wood_dk, r=0.01)

    # ------------------------------------------------------------ ceiling coffers
    for i in range(9):
        x = 6.9 + i * 1.2
        box(x - 0.05, 0.0, ceil - 0.12, x + 0.05, D, ceil, wood_dk)
    box(6.7, 0.0, ceil - 0.15, W + 0.05, 0.05, ceil, gold)

    # ------------------------------------------------------------ stage
    box(0.0, 0.0, Z, xr, D, Z + 0.45, M('#74482e', rough=0.5, coat=0.15), r=0.02)
    for i in range(int(xr / 0.35)):                                        # boards
        box(i * 0.35 + 0.168, -0.001, Z + 0.449, i * 0.35 + 0.172, D, Z + 0.4525, M('#4a2e1d'))
    box(0.0, -0.003, Z + 0.405, xr, 0.06, Z + 0.47, gold)
    # stage steps down at the right end
    for k in range(3):
        box(xr, 0.0, Z, xr + 0.7 - k * 0.2 + 0.0, D * 0.55, Z + 0.15 * (3 - k), M('#6e4630', rough=0.6), r=0.01)
    for sx in (xr + 0.02, ):
        cyl(sx + 0.55, 0.05, Z + 0.45, Z + 0.95, 0.012, gold)
    # cyclorama / backdrop (night sky skyline, always painted)
    back_z0, back_z1 = Z + 0.45, ceil - 1.1
    box(0.12, D - 0.07, back_z0, xr - 0.05, D - 0.04, back_z1,
        M('#16294a', rough=0.9, emit='#5f86c8' if ctx.lit else None, emit_strength=(0.45 if night else 0.25) if ctx.lit else 0.0))
    sk = M('#0b1a33', rough=0.9)
    rng = ctx.rng
    bx = 0.2
    while bx < xr - 0.45:
        bw = rng.uniform(0.25, 0.55)
        bh = rng.uniform(0.3, 0.9)
        box(bx, D - 0.1, back_z0, min(bx + bw, xr - 0.1), D - 0.07, back_z0 + bh, sk)
        for _ in range(int(bw * 8)):
            if rng.random() < 0.5:
                wx = rng.uniform(bx + 0.04, min(bx + bw, xr - 0.1) - 0.05)
                wz = rng.uniform(back_z0 + 0.06, back_z0 + bh - 0.05)
                box(wx, D - 0.105, wz, wx + 0.035, D - 0.1, wz + 0.045,
                    M('#ffd88a', emit='#ffd88a', emit_strength=3.0 if ctx.lit else 0.2))
        bx += bw + 0.03
    sphere(4.7, D - 0.11, back_z1 - 0.35, 0.2, M('#fff4d0', emit='#fff4d0', emit_strength=2.0 if ctx.lit else 0.3), scale=(1, 0.2, 1))
    # ------------------------------------------------------------ proscenium arch and crest
    box(0.0, 0.0, Z + 3.0, xr + 0.05, 0.38, ceil, M('#4e1a24', rough=0.8), r=0.03)
    box(0.0, -0.002, Z + 2.92, xr + 0.12, 0.07, Z + 3.04, gold, r=0.01)
    box(0.0, -0.003, ceil - 0.12, xr + 0.12, 0.07, ceil - 0.02, gold, r=0.01)
    box(xr - 0.12, 0.0, Z + 0.45, xr + 0.42, 0.38, ceil, M('#4e1a24', rough=0.8), r=0.03)
    box(xr + 0.38, -0.002, Z + 0.45, xr + 0.46, 0.07, ceil, gold)
    box(xr - 0.14, -0.002, Z + 0.45, xr - 0.06, 0.07, Z + 3.0, gold)
    # sunburst medallion over the stage + laurel
    mcx, mcz = xr / 2, Z + 3.5
    cyl(mcx, 0.04, mcz - 0.01, mcz + 0.01, 0.34, gold, axis='Y', verts=40).location = (mcx, 0.03, mcz)
    for i in range(16):
        a = i * math.pi / 8
        box(mcx - 0.02, 0.0, mcz + 0.3, mcx + 0.02, 0.06, mcz + 0.48, gold, rot=(0, math.degrees(a), 0), pivot=(mcx, 0.03, mcz))
    cyl(mcx, 0.04, mcz, mcz, 0.2, wine, axis='Y', verts=32).location = (mcx, 0.01, mcz)
    text('SW', mcx, -0.05, mcz, 0.2, gold, extrude=0.01, font=_font())
    for sgn in (-1, 1):
        for i in range(7):
            lx = mcx + sgn * (0.95 + i * 0.28)
            sphere(lx, 0.06, mcz - 0.05 + 0.04 * math.sin(i), 0.06, M(N['leaf_dk'], rough=0.7), scale=(1.4, 0.6, 0.8))
            box(lx - 0.05, 0.02, mcz - 0.07, lx + 0.05, 0.05, mcz - 0.04, gold)
    # ------------------------------------------------------------ lighting rig over the stage
    truss = M(N['charcoal'], metal=0.6, rough=0.4)
    for zb in (ceil - 0.5, ceil - 1.0):
        box(0.25, 0.12, zb - 0.05, xr - 0.1, 0.2, zb + 0.05, truss)
        for x in [0.25 + i * 0.4 for i in range(15)]:
            box(x, 0.12, zb - 0.05, x + 0.012, 0.2, zb + 0.12, truss)
    cans = [(0.8, ceil - 1.0), (1.8, ceil - 1.0), (2.8, ceil - 1.0), (3.8, ceil - 1.0), (4.8, ceil - 1.0), (5.7, ceil - 1.0),
            (1.3, ceil - 0.5), (3.3, ceil - 0.5), (5.2, ceil - 0.5)]
    gels = ['#ffd38a', '#f6a0c8', '#8ad4ff', '#ffd38a', '#8cffb0', '#ffd38a', '#ff9a6a', '#bfa0ff', '#ffd38a']
    lens_on = night
    for (x, z), gcol in zip(cans, gels):
        ang = 18 if x < xr / 2 else -18
        cyl(x, 0.16, z - 0.36, z - 0.06, 0.11, M(N['ink'], metal=0.4, rough=0.4), rad2=0.07, verts=16,
            rot=(0, ang, 0), pivot=(x, 0.16, z - 0.06))
        # lens: faces the stage floor, emissive in lit states
        lens = ctx.glow(gcol, 8.0 if night else 3.0, '#c8c0b0') if furn else M('#c8c0b0', rough=0.3)
        box(x - 0.09, 0.07, z - 0.4, x + 0.09, 0.27, z - 0.36, lens, r=0.01, rot=(0, ang, 0), pivot=(x, 0.16, z - 0.06))
        if furn and night:
            xt = x + (1.6 if ang > 0 else -1.6) * 0.0 + (0.4 if ang > 0 else -0.4)
            beam(x, z - 0.4, x + (0.55 if ang > 0 else -0.55), Z + 0.46, 0.16, 0.05, 0.36,
                 beam_mat(gcol, 3.0, 0.32))
    # FOH spot bar over the audience + a follow-spot booth beam
    box(7.0, 0.1, ceil - 0.6, 16.6, 0.2, ceil - 0.55, truss)
    for x in (8.2, 10.2, 12.2, 14.2):
        cyl(x, 0.16, ceil - 0.92, ceil - 0.6, 0.1, M(N['ink'], metal=0.4, rough=0.4), rad2=0.06, verts=16,
            rot=(0, 35, 0), pivot=(x, 0.16, ceil - 0.6))
        lens = ctx.glow('#fff0c8', 7.0 if night else 2.5, '#c8c0b0') if furn else M('#c8c0b0', rough=0.3)
        box(x - 0.08, 0.08, ceil - 0.96, x + 0.08, 0.24, ceil - 0.92, lens, r=0.01, rot=(0, 35, 0), pivot=(x, 0.16, ceil - 0.6))
        if furn and night:
            beam(x - 0.2, ceil - 0.9, 3.4 + (x - 8.2) * 0.12, Z + 0.8, 0.16, 0.04, 0.26, beam_mat('#fff0c8', 2.0, 0.07, power=2.2))

    if furn:
        # --- main curtain: drawn open, tied back, with a scalloped valance and fringe
        kit.curtain(0.14, 1.55, 0.26, Z + 0.45, Z + 2.9, '#a8323a', folds=9)
        kit.curtain(4.75, 6.15, 0.26, Z + 0.45, Z + 2.9, '#a8323a', folds=9)
        for a, b in ((0.14, 1.55), (4.75, 6.15)):
            box(a - 0.02, 0.18, Z + 1.35, b + 0.02, 0.36, Z + 1.48, gold, r=0.03)
            sphere((a + b) / 2, 0.19, Z + 1.2, 0.07, gold)
            cyl((a + b) / 2, 0.19, Z + 0.95, Z + 1.18, 0.035, gold, rad2=0.05)
        for i in range(8):
            sphere(0.38 + i * 0.77, 0.28, Z + 2.8, 0.26, velvet, scale=(1.5, 0.6, 0.5))
            for fr in range(4):
                sphere(0.38 + i * 0.77 - 0.3 + fr * 0.2, 0.3, Z + 2.58, 0.022, gold)
        box(0.1, 0.05, Z + 2.62, xr, 0.38, Z + 2.72, gold)
        # --- piano, mic stand, music stands on stage
        pm = M(N['ink'], rough=0.15, coat=1.0)
        box(3.2, 0.35, Z + 0.95, 4.8, 0.95, Z + 1.07, pm, r=0.06)
        box(3.3, 0.3, Z + 0.88, 4.6, 0.6, Z + 0.95, M('#f4f1ea', rough=0.4), r=0.01)
        for x in (3.3, 4.7):
            box(x - 0.04, 0.5, Z + 0.45, x + 0.04, 0.58, Z + 0.95, pm)
        box(3.7, 0.15, Z + 0.45, 4.3, 0.3, Z + 0.7, wine, r=0.03)
        cyl(2.0, 0.4, Z + 0.45, Z + 1.35, 0.012, M(N['chrome'], metal=0.9))
        sphere(2.0, 0.4, Z + 1.38, 0.04, M(N['charcoal']))
        cyl(1.2, 0.5, Z + 0.45, Z + 1.0, 0.01, M(N['charcoal']))
        box(1.1, 0.45, Z + 0.98, 1.3, 0.55, Z + 1.13, M(N['charcoal']), rot=(-20, 0, 0))
        # footlights
        for i in range(14):
            fx = 0.3 + i * 0.4
            sphere(fx, 0.03, Z + 0.5, 0.032, ctx.glow('#ffd38a', 6.0, '#c9a24a'), scale=(1, 0.6, 0.8))
        # --- stage light pools
        if ctx.lit:
            for x, c in ((1.4, '#ffd9a0'), (3.2, '#ffc890' if not night else '#f6b0d0'), (5.0, '#ffd9a0')):
                ctx.lamp(x, 0.55, Z + 2.0, power=360 if night else 90, color=c, radius=0.25)
            box(0.5, 0.2, Z + 0.451, 5.9, 0.95, Z + 0.456, M('#7a5238', rough=0.5, emit='#ffcf8a',
                emit_strength=0.5 if night else 0.12))
        # --- orchestra pit rail with music stands
        box(xr + 0.55, 0.0, Z, xr + 1.1, 0.04, Z + 0.4, M('#241810', rough=0.6))
        box(xr + 0.5, -0.003, Z + 0.38, xr + 1.12, 0.07, Z + 0.43, gold)
        for i, mx in enumerate((xr + 0.62, xr + 0.85, xr + 1.0)):
            cyl(mx, 0.3 + 0.1 * (i % 2), Z, Z + 0.55, 0.01, M(N['charcoal']))
            box(mx - 0.06, 0.25 + 0.1 * (i % 2), Z + 0.52, mx + 0.06, 0.32 + 0.1 * (i % 2), Z + 0.62, M('#f4f1ea', rough=0.6), rot=(-18, 0, 0))
        # --- raked stalls
        rows = 10
        x0 = 7.45
        pitch = 0.95
        rake = 0.14
        for r_ in range(rows):
            xs = x0 + r_ * pitch
            h = r_ * rake
            box(xs - 0.05, 0.0, Z, xs + pitch + 0.0, D, Z + h + 0.002, M('#3a2418', rough=0.9))
            box(xs - 0.05, 0.0, Z + max(h - 0.07, 0.0), xs - 0.0, D, Z + h + 0.002, M('#5a1f26', rough=0.9))
            if r_:
                box(xs - 0.052, -0.003, Z + h - 0.02, xs + 0.01, 0.05, Z + h + 0.005, gold)
                box(xs - 0.05, 0.1, Z + h - 0.06, xs + 0.015, 0.2, Z + h - 0.02, gold, r=0.005)   # row plate
                sphere(xs - 0.0, 0.0, Z + h - 0.06, 0.012, ctx.glow('#ffc878', 4.0, '#b8a07a'))   # step light
            for yy in (0.2, 0.54, 0.88):
                _hall_seat(xs + 0.4, yy, h, wine if yy < 0.7 else wine_dk, wood_dk, wood)
        # --- balcony
        bz = Z + 2.45
        bx0 = 11.4
        box(bx0, 0.0, bz - 0.28, W + 0.1, D, bz, M('#3a2418', rough=0.6))
        box(bx0 - 0.04, -0.003, bz - 0.28, W + 0.1, 0.07, bz - 0.2, gold)
        for i in range(int((W + 0.1 - bx0) / 0.36)):            # soffit coffers with lights
            lx = bx0 + 0.25 + i * 0.36
            sphere(lx, 0.55, bz - 0.29, 0.03, ctx.glow('#ffc878', 3.0, '#b8a07a'), scale=(1, 1, 0.5))
        box(bx0 - 0.04, 0.0, bz, bx0 + 0.04, D, bz + 0.5, wine_dk, r=0.03)
        box(bx0 - 0.07, -0.003, bz + 0.46, W + 0.1, 0.08, bz + 0.52, gold, r=0.01)
        box(bx0 - 0.07, -0.003, bz - 0.01, W + 0.1, 0.07, bz + 0.03, gold)
        n = int((W + 0.1 - bx0) / 0.3)
        for i in range(n):                                       # gilded relief rosettes on the fascia
            rx = bx0 + 0.18 + i * 0.3
            if rx < W - 0.1:
                cyl(rx, 0.0, bz + 0.18, bz + 0.18, 0.07, gold, axis='Y', verts=14).location = (rx, 0.0, bz + 0.25)
        box(bx0 + 0.05, 0.0, bz + 0.03, W + 0.1, 0.07, bz + 0.45, M('#7a2230', rough=0.8, sheen=0.7), r=0.02)
        for r_ in range(3):
            hb = bz + r_ * 0.16
            xb0 = bx0 + 0.6 + r_ * 1.5
            box(xb0, 0.05, bz, W + 0.1, D - 0.05, hb + 0.001, M('#2a1a12'))
            for k in range(int((W - xb0) / 0.62)):
                sx = xb0 + 0.3 + k * 0.62
                for yy in (0.3, 0.7):
                    if sx < W - 0.2:
                        _hall_seat(sx, yy, hb - Z, wine if r_ % 2 else wine_dk, wood_dk, wood)
        for lx in (12.5, 15.2):
            ctx.lamp(lx, 0.5, Z + 1.6, power=60 if night else 18, color='#ffcf94', radius=0.2)
        # --- chandeliers + sconces
        _hall_chandelier(9.3, ceil - 0.35, 1.0, ctx)
        _hall_chandelier(14.4, ceil - 0.35, 0.85, ctx)
        for x in bays[1:-1]:
            box(x - 0.07, D - 0.14, Z + 1.35, x + 0.07, D - 0.1, Z + 1.4, M(N['brass'], metal=0.7, rough=0.3), r=0.01)
            sphere(x, D - 0.14, Z + 1.52, 0.09, ctx.glow('#ffc878', 2.4, '#b8a07a'), scale=(1, 0.5, 1.4))
            ctx.lamp(x, D - 0.3, Z + 1.52, power=18)
        # --- aisle carpet strip and a velvet rope at the front
        for rx in (6.95, 7.15):
            sphere(rx, 0.02, Z + 0.3, 0.025, gold)
        cyl(7.05, 0.02, Z + 0.0, Z + 0.3, 0.012, gold)
    else:
        # vacant: dust-sheeted stalls, bare stage, stacked chairs and a covered piano
        sheet = M('#e9e6dc', rough=1.0, sheen=0.5)
        sheet2 = M('#d8d5ca', rough=1.0, sheen=0.5)
        rows = 10
        x0 = 7.45
        pitch = 0.95
        rake = 0.14
        for r_ in range(rows):
            xs = x0 + r_ * pitch
            h = r_ * rake
            box(xs - 0.05, 0.0, Z, xs + pitch + 0.0, D, Z + h + 0.002, M('#3a2418', rough=0.9))
            box(xs - 0.05, 0.0, Z + max(h - 0.07, 0.0), xs - 0.0, D, Z + h + 0.002, M('#5a1f26', rough=0.9))
            if r_ % 3 != 2:
                sphere(xs + 0.35, D / 2, Z + h + 0.22, 0.4, sheet if r_ % 2 else sheet2, scale=(0.75, 1.15, 0.65), seg=14)
            else:
                for yy in (0.25, 0.75):
                    box(xs + 0.15, yy - 0.12, Z + h, xs + 0.4, yy + 0.12, Z + h + 0.22, M('#40291c', rough=0.6), r=0.02)
        box(0.0, 0.0, Z, xr, D, Z + 0.45, M('#74482e', rough=0.5), r=0.02)
        box(0.0, -0.003, Z + 0.405, xr, 0.06, Z + 0.47, gold)
        box(0.12, D - 0.07, Z + 0.45, xr - 0.05, D - 0.04, ceil - 1.1, M('#2a3447', rough=0.9))
        sphere(4.0, 0.6, Z + 0.88, 0.7, sheet, scale=(1.2, 0.6, 0.65))
        bz = Z + 2.45
        bx0 = 11.4
        box(bx0, 0.0, bz - 0.28, W + 0.1, D, bz, M('#3a2418', rough=0.6))
        box(bx0 - 0.04, 0.0, bz, bx0 + 0.04, D, bz + 0.5, wine_dk, r=0.03)
        box(bx0 + 0.05, 0.0, bz + 0.03, W + 0.1, 0.07, bz + 0.45, M('#7a2230', rough=0.8), r=0.02)
        vacant_props(ctx, label='TO LET', span=(1.0, 6.0), ladder=True)
        # stack of folding chairs under a drop-cloth, tarp on the balcony
        sphere(13.5, 0.6, bz + 0.2, 0.55, sheet, scale=(2.0, 1.2, 0.5))


def _telescope(x, y, z, dirn, size, gold, ink):
    """Brass telescope on a tripod, aimed up and out (dirn = +1 right, -1 left)."""
    for a in (-24, 0, 24):
        box(x - 0.014, y - 0.014, z, x + 0.014, y + 0.014, z + 0.8 * size, M(N['charcoal']), rot=(0, a, 0), pivot=(x, y, z + 0.8 * size))
    cyl(x, y, z + 0.76 * size, z + 0.86 * size, 0.045 * size, gold)
    t = cyl(0, 0, 0, 0.8 * size, 0.06 * size, gold, axis='X', rad2=0.045 * size, rot=(0, -26 * dirn, 0))
    t.location = (x + 0.28 * size * dirn, y, z + 0.98 * size)
    cyl(0, 0, 0, 0.09 * size, 0.068 * size, M(ink, rough=0.4), axis='X', rot=(0, -26 * dirn, 0)).location = (x + 0.62 * size * dirn, y, z + 1.14 * size)
    box(x - 0.05 * size, y - 0.02, z + 0.86 * size, x + 0.05 * size, y + 0.02, z + 0.93 * size, M('#8a6a2a', metal=0.6))


def _bench(x, y, z, w, wood, leg):
    box(x - w / 2, y - 0.15, z + 0.22, x + w / 2, y + 0.15, z + 0.26, wood, r=0.02)
    box(x - w / 2, y + 0.12, z + 0.26, x + w / 2, y + 0.16, z + 0.55, wood, r=0.02, rot=(-8, 0, 0), pivot=(x, y + 0.14, z + 0.26))
    for sx in (-1, 1):
        box(x + sx * (w / 2 - 0.08) - 0.03, y - 0.13, z, x + sx * (w / 2 - 0.08) + 0.03, y + 0.13, z + 0.22, leg, r=0.01)
        box(x + sx * (w / 2 - 0.05) - 0.025, y - 0.14, z + 0.26, x + sx * (w / 2 - 0.05) + 0.025, y + 0.12, z + 0.33, leg, r=0.01)


def _railing(x0, x1, y, z, h, gold, glass, n=None):
    """Brass-and-glass railing along x0..x1 standing on height z."""
    cyl(0, 0, 0, x1 - x0, 0.022, gold, axis='X').location = ((x0 + x1) / 2, y, z + h)
    cyl(0, 0, 0, x1 - x0, 0.012, gold, axis='X').location = ((x0 + x1) / 2, y, z + 0.08)
    box(x0, y - 0.008, z + 0.09, x1, y + 0.008, z + h - 0.02, glass)
    n = n or max(2, int((x1 - x0) / 0.45))
    for i in range(n + 1):
        xx = x0 + (x1 - x0) * i / n
        cyl(xx, y, z, z + h, 0.016, gold)
        sphere(xx, y, z + h + 0.02, 0.026, gold)


def build_beacon(ctx):
    W, D = ctx.W, ctx.D
    ceil = ctx.ceil
    furn = ctx.furnished
    lit = ctx.lit and furn
    night = ctx.night
    shell_for(ctx, wall='#22344a', floor='#d8d2c4', floor_kind='tile', ceiling='#1a2736',
              windows=[(0.5, 4.3, Z + 0.55, Z + 3.7, 'dark'), (4.6, 9.7, Z + 2.55, Z + 3.7, 'dark'), (10.0, 13.8, Z + 0.55, Z + 3.7, 'dark')])
    for x in (1.6, 3.6, 10.7, 12.7):
        ctx.ceiling_light(x, kind='down')
    gold = M(N['brass'], metal=0.78, rough=0.24)
    gold_hi = M('#ecd48a', metal=0.8, rough=0.2)
    navy = M('#33506b', rough=0.5)
    marble = M('#e8e2d6', rough=0.35, coat=0.3)
    wood = M('#8a5a38', rough=0.55, coat=0.2)
    wood_dk = M('#4a3022', rough=0.6)
    glassr = M('#cfe8f2', rough=0.05, spec=0.9, alpha=0.18)
    cx = W / 2
    ly = 0.55

    # ---------------------------------------------------------------- architecture
    pil = (0.25, 4.45, 9.85, W - 0.25)
    for px in pil:
        box(px - 0.12, D - 0.16, Z, px + 0.12, D, ctx.ceil, navy, r=0.02)
        for fl in (-0.06, 0.0, 0.06):
            box(px + fl - 0.008, D - 0.17, Z + 0.25, px + fl + 0.008, D - 0.15, ctx.ceil - 0.3, M('#243a52', rough=0.5))
        box(px - 0.16, D - 0.2, Z, px + 0.16, D, Z + 0.22, gold, r=0.012)
        box(px - 0.16, D - 0.2, ctx.ceil - 0.28, px + 0.16, D, ctx.ceil, gold, r=0.012)
        box(px - 0.2, D - 0.22, ctx.ceil - 0.34, px + 0.2, D, ctx.ceil - 0.28, gold_hi, r=0.012)
    box(0.0, D - 0.07, Z + 3.82, W, D, Z + 3.92, gold)
    box(0.0, D - 0.07, Z + 0.1, W, D, Z + 0.15, gold)
    box(0.0, D - 0.09, Z + 3.92, W, D, Z + 3.96, gold_hi)
    # stained-glass transoms along the top of the three windows
    stain = ['#d9503c', '#f2c14e', '#3fb592', '#5b8fd0', '#8a4f86', '#ef8a3c']
    for (a, b) in ((0.5, 4.3), (4.6, 9.7), (10.0, 13.8)):
        n = int((b - a) / 0.42)
        for i in range(n):
            xa = a + (b - a) * i / n
            xb = a + (b - a) * (i + 1) / n
            c = stain[(i * 5 + int(a)) % len(stain)]
            sm = M(c, rough=0.15, emit=c if lit else None, emit_strength=(2.2 if night else 0.5) if lit else 0.0, alpha=0.7)
            box(xa + 0.012, D - 0.03, Z + 3.4, xb - 0.012, D - 0.015, Z + 3.7, sm)
        box(a, D - 0.045, Z + 3.37, b, D - 0.02, Z + 3.4, gold)
        for i in range(n + 1):
            xx = a + (b - a) * i / n
            box(xx - 0.008, D - 0.045, Z + 3.37, xx + 0.008, D - 0.02, Z + 3.7, gold)
    # halo ring + sunburst behind the lantern
    hz = Z + 1.9
    torus(cx, D - 0.1, hz, 1.62, 0.04, gold, axis='Y', seg=64)
    torus(cx, D - 0.1, hz, 1.38, 0.016, gold, axis='Y', seg=64)
    torus(cx, D - 0.1, hz, 1.9, 0.012, gold, axis='Y', seg=64)
    for i in range(32):
        a_ = i * math.pi / 16
        r0, r1 = (1.66, 1.88) if i % 2 else (1.66, 2.1)
        box(cx - 0.012, D - 0.12, hz + r0, cx + 0.012, D - 0.1, hz + r1, gold, rot=(0, math.degrees(a_), 0), pivot=(cx, D - 0.1, hz))
    for i in range(16):
        a_ = i * math.pi / 8 + math.pi / 16
        sphere(cx + math.sin(a_) * 1.5, D - 0.11, hz + math.cos(a_) * 1.5, 0.036,
               ctx.glow('#fff1c4', 5.0, '#c9a24a') if ctx.lit else gold)
    # constellation map in the centre window
    rng = ctx.rng
    stars = [(rng.uniform(4.9, 9.4), rng.uniform(Z + 2.7, Z + 3.35)) for _ in range(14)]
    stars.sort()
    glow = ctx.glow('#fff4d0', 6.0, '#8090a0')
    lm = M('#b8c8e0', emit='#b8c8e0', emit_strength=1.5 if ctx.lit else 0.2)
    for i, (x, z) in enumerate(stars):
        sphere(x, D + 0.06, z, 0.022 if i % 3 else 0.03, glow)
        if i and i % 5 != 0:
            xa, za = stars[i - 1]
            L = math.hypot(x - xa, z - za)
            ang = math.degrees(math.atan2(z - za, x - xa))
            box((x + xa) / 2 - L / 2, D + 0.058, (z + za) / 2 - 0.004, (x + xa) / 2 + L / 2, D + 0.062, (z + za) / 2 + 0.004, lm,
                rot=(0, -ang, 0), pivot=((x + xa) / 2, D + 0.06, (z + za) / 2))

    # ---------------------------------------------------------------- observation decks (upper level) + stairs
    bz = Z + 2.0
    for (a, b, face) in ((2.4, 4.45, 1), (9.85, 11.9, -1)):
        box(a, 0.0, bz - 0.14, b, D, bz, M('#2a3e56', rough=0.6))
        box(a - 0.02, -0.004, bz - 0.14, b + 0.02, 0.07, bz - 0.0, gold)
        for i in range(int((b - a) / 0.2)):
            box(a + 0.02 + i * 0.2, -0.002, bz - 0.12, a + 0.03 + i * 0.2, 0.066, bz - 0.02, M('#1c2c40'))
        _railing(a, b - 0.05 if face > 0 else b, 0.05, bz, 0.62, gold, glassr)
        for xx in (a + 0.1, b - 0.1):
            box(xx - 0.05, 0.02, Z + 0.05, xx + 0.05, 0.14, bz - 0.14, navy, r=0.01)         # support columns
            cyl(xx, 0.08, bz - 0.2, bz - 0.14, 0.08, gold)
    # stairs: left rises left->right to the deck, right rises right->left
    nst = 10
    for (xs, xe, face) in ((0.45, 2.4, 1), (13.84, 11.9, -1)):
        for i in range(nst):
            xa = xs + (xe - xs) * i / nst
            xb = xs + (xe - xs) * (i + 1) / nst
            zt = Z + (bz - Z) * (i + 1) / nst
            # open stair: thin tread, thin riser, and a stepped stringer plate along the front edge
            box(min(xa, xb), 0.1, zt - 0.04, max(xa, xb) + 0.02 * face, 0.55, zt, M('#e2dccb', rough=0.5), r=0.008)
            box(min(xa, xb), 0.1, zt - (bz - Z) / nst, min(xa, xb) + 0.015, 0.55, zt - 0.03, M('#33506b', rough=0.6))
            box(min(xa, xb), 0.06, zt - 0.2, max(xa, xb), 0.1, zt - 0.04, M('#2a3e56', rough=0.6))
        L = math.hypot(xe - xs, bz - Z)
        ang = math.degrees(math.atan2(bz - Z, xe - xs))
        mid = ((xs + xe) / 2, 0.08, Z + (bz - Z) / 2 + 0.5)
        cyl(0, 0, 0, L, 0.02, gold, axis='X', rot=(0, -ang, 0), pivot=mid).location = mid
        for i in range(0, nst + 1, 2):
            xx = xs + (xe - xs) * i / nst
            zz = Z + (bz - Z) * i / nst
            cyl(xx, 0.08, zz, zz + 0.5, 0.014, gold)

    # ---------------------------------------------------------------- the great lantern (Fresnel lens)
    # plinth
    cyl(cx, ly, Z, Z + 0.08, 1.45, M('#c9b48f', rough=0.5), verts=56, r=0.02)
    cyl(cx, ly, Z + 0.08, Z + 0.22, 1.25, marble, verts=56, r=0.02)
    cyl(cx, ly, Z + 0.22, Z + 0.72, 1.0, marble, verts=48, r=0.04)
    cyl(cx, ly, Z + 0.72, Z + 0.8, 1.05, gold, verts=48, r=0.02)
    for i in range(7):
        a_ = -1.2 + i * 0.4
        box(cx + math.sin(a_) * 0.97 - 0.02, ly - math.cos(a_) * 0.97 - 0.02, Z + 0.28, cx + math.sin(a_) * 0.97 + 0.02, ly - math.cos(a_) * 0.97 + 0.02, Z + 0.7, gold_hi)
    text('THE BEACON', cx, ly - 1.01, Z + 0.46, 0.115, gold, extrude=0.012, font=_font())
    # lens drum profile
    zl0, zl1 = Z + 0.85, Z + 3.05
    nseg = 14
    def prof(t):
        return 0.34 + 0.5 * (math.sin(math.pi * t) ** 0.55)
    if lit:
        lens_m = glass_lens = mat('#ffe3a0', rough=0.05, spec=0.9, emit='#ffc65a', emit_strength=(2.4 if night else 0.8), alpha=0.55)
        lens_m2 = mat('#fff0c8', rough=0.05, spec=0.9, emit='#ffd27a', emit_strength=(3.6 if night else 1.2), alpha=0.5)
    else:
        lens_m = mat('#cfe0e8', rough=0.05, spec=0.9, alpha=0.42)
        lens_m2 = mat('#dce8ee', rough=0.05, spec=0.9, alpha=0.42)
    for i in range(nseg):
        t0, t1 = i / nseg, (i + 1) / nseg
        za, zb = zl0 + (zl1 - zl0) * t0, zl0 + (zl1 - zl0) * t1
        cyl(cx, ly, za, zb, prof(t0), lens_m if i % 2 else lens_m2, verts=40, rad2=prof(t1))
        torus(cx, ly, zb, prof(t1) + 0.012, 0.016, gold, axis='Z', seg=40)
    torus(cx, ly, zl0, prof(0) + 0.015, 0.025, gold, axis='Z', seg=40)
    # inner prism rings (bullseye) around the middle of the drum
    for k in range(5):
        zz = zl0 + (zl1 - zl0) * (0.38 + 0.06 * k)
        torus(cx, ly - 0.0, zz, prof(0.38 + 0.06 * k) * 0.96, 0.018, M('#fff0c8', rough=0.1, emit='#ffe2a0' if lit else None, emit_strength=2.0 if lit else 0.0), axis='Z', seg=40)
    # lamp core
    core_m = M('#fff2c4', rough=0.2, emit='#ffe08a', emit_strength=(30.0 if night else 5.0)) if lit else M('#d8dcd8', rough=0.3)
    sphere(cx, ly, Z + 2.05, 0.3, core_m, seg=16, scale=(1, 1, 1.5))
    cyl(cx, ly, Z + 1.55, Z + 2.6, 0.05, M('#6a5a30', metal=0.6), verts=10)
    # brass posts (front four) following the drum
    for a_ in (-0.62, -0.25, 0.25, 0.62):
        zs = [zl0 + (zl1 - zl0) * i / 8 for i in range(9)]
        for i in range(8):
            t0, t1 = i / 8, (i + 1) / 8
            r0, r1 = prof(t0) + 0.02, prof(t1) + 0.02
            x0_, x1_ = cx + math.sin(a_ * 1.3) * r0, cx + math.sin(a_ * 1.3) * r1
            y0_, y1_ = ly - math.cos(a_ * 1.3) * r0, ly - math.cos(a_ * 1.3) * r1
            L = math.hypot(x1_ - x0_, zs[i + 1] - zs[i])
            ang = math.degrees(math.atan2(x1_ - x0_, zs[i + 1] - zs[i]))
            cyl((x0_ + x1_) / 2, (y0_ + y1_) / 2, (zs[i] + zs[i + 1]) / 2 - L / 2, (zs[i] + zs[i + 1]) / 2 + L / 2, 0.016, gold, verts=8,
                rot=(0, ang, 0), pivot=((x0_ + x1_) / 2, (y0_ + y1_) / 2, (zs[i] + zs[i + 1]) / 2))
    # crown: gallery ring, verdigris dome, finial
    cyl(cx, ly, zl1, zl1 + 0.1, 0.9, gold, verts=44, r=0.02)
    cyl(cx, ly, zl1 + 0.1, zl1 + 0.18, 0.8, navy, verts=44, rad2=0.74)
    sphere(cx, ly, zl1 + 0.18, 0.78, M('#3f8f78', rough=0.35, metal=0.4), seg=24, scale=(1, 1, 0.52))
    for a_ in range(-2, 3):
        torus(cx, ly - 0.0, zl1 + 0.2, 0.0001, 0.0001, gold)
    cyl(cx, ly, zl1 + 0.55, zl1 + 0.7, 0.07, gold, rad2=0.02)
    sphere(cx, ly, zl1 + 0.72, 0.06, gold_hi)
    box(cx - 0.012, ly - 0.01, zl1 + 0.75, cx + 0.012, ly + 0.01, zl1 + 1.05, gold)
    box(cx - 0.18, ly - 0.01, zl1 + 0.92, cx + 0.18, ly + 0.01, zl1 + 0.96, gold)
    # base machinery: clockwork drum with gear teeth
    cyl(cx, ly, Z + 0.8, Z + 0.88, 0.5, M('#3c424a', metal=0.6, rough=0.4), verts=30)
    for i in range(10):
        a_ = (i + 0.5) * math.pi / 10 - math.pi / 2
        box(cx + math.sin(a_) * 0.5 - 0.02, ly - math.cos(a_) * 0.5 - 0.02, Z + 0.8, cx + math.sin(a_) * 0.5 + 0.02, ly - math.cos(a_) * 0.5 + 0.02, Z + 0.86, gold)

    if lit:
        ctx.lamp(cx, 0.0, Z + 2.05, power=900 if night else 150, color='#ffd27a', radius=0.4)
        ctx.lamp(cx, 1.0, Z + 2.05, power=420 if night else 70, color='#ffd27a', radius=0.4)
        ctx.lamp(cx, 0.2, Z + 3.6, power=260 if night else 40, color='#ffe0a0', radius=0.3)
        if night:
            # light beams sweeping out through the side windows + a faint upward fan
            bm = beam_mat('#ffe3a0', 3.0, 0.2, power=2.0)
            beam(cx, Z + 1.95, 0.7, Z + 2.35, ly, 0.05, 0.6, bm, verts=24)
            beam(cx, Z + 1.95, W - 0.7, Z + 2.35, ly, 0.05, 0.6, bm, verts=24)
            beam(cx, Z + 1.95, 1.4, Z + 1.2, ly + 0.05, 0.04, 0.32, bm, verts=24)
            beam(cx, Z + 1.95, W - 1.4, Z + 1.2, ly + 0.05, 0.04, 0.32, bm, verts=24)
            halo = M('#ffe3a0', rough=1.0, emit='#ffd27a', emit_strength=2.0, alpha=0.1)
            sphere(cx, ly + 0.2, Z + 2.05, 1.35, halo, seg=20, scale=(1, 0.3, 1.2)).visible_shadow = False

    # ---------------------------------------------------------------- visitors' kit
    if furn:
        # lower wings
        for x0_, x1_ in ((0.4, 2.3), (4.4 - 0.3, 4.4)):
            pass
        _railing(0.45, 2.35, D - 0.22, Z, 0.55, gold, glassr)
        _railing(11.95, 13.85, D - 0.22, Z, 0.55, gold, glassr)
        _railing(2.45, 4.35, D - 0.22, Z, 0.55, gold, glassr)
        _railing(9.95, 11.85, D - 0.22, Z, 0.55, gold, glassr)
        _telescope(3.1, 0.4, Z, 1, 1.0, gold, N['ink'])
        _telescope(11.2, 0.4, Z, -1, 1.0, gold, N['ink'])
        _bench(3.9, 0.35, Z, 0.9, wood, M(N['charcoal']))
        _bench(10.4, 0.35, Z, 0.9, wood, M(N['charcoal']))
        _bench(1.4, D - 0.4, Z, 0.8, wood, M(N['charcoal']))
        _bench(12.9, D - 0.4, Z, 0.8, wood, M(N['charcoal']))
        # coin-operated binoculars on a pole
        for bx_, d_ in ((1.9, 1), (12.4, -1)):
            cyl(bx_, 0.4, Z, Z + 0.62, 0.025, M('#5a6a78', metal=0.5))
            box(bx_ - 0.1, 0.34, Z + 0.62, bx_ + 0.1, 0.46, Z + 0.78, M('#5a6a78', metal=0.5), r=0.03)
            for sx in (-0.05, 0.05):
                cyl(bx_ + sx, 0.3, Z + 0.64, Z + 0.78, 0.04, M(N['ink']), verts=12, axis='Y').location = (bx_ + sx, 0.3, Z + 0.7)
            box(bx_ - 0.03, 0.455, Z + 0.7, bx_ + 0.03, 0.47, Z + 0.74, M('#f2c14e', metal=0.6))
        # upper deck furniture
        _telescope(3.0, 0.4, bz, 1, 1.0, gold, N['ink'])
        _telescope(10.8, 0.4, bz, -1, 1.0, gold, N['ink'])
        _bench(3.95, 0.4, bz, 0.7, wood, M(N['charcoal']))
        _bench(9.9 + 1.0, 0.4, bz, 0.7, wood, M(N['charcoal']))
        kit.plant(2.65, 0.8, 0.8, kind='tall', pot='#e6dccb')
        kit.plant(11.5, 0.8, 0.8, kind='tall', pot='#e6dccb')
        # visitors' info board + logbook stand on the upper decks
        for bx_ in (2.9, 11.1):
            pass
        # plants around the lantern + brass floor lamps
        for x in (cx - 1.7, cx + 1.7):
            kit.plant(x, 0.5, 1.1, kind='palm', pot='#e6dccb')
        for x in (0.55, 13.7):
            kit.plant(x, 0.3, 0.95, kind='tall')
        for x in (5.2, 9.1):
            cyl(x, 0.35, Z, Z + 0.95, 0.014, gold)
            sphere(x, 0.35, Z + 1.0, 0.1, ctx.glow('#ffe0a0', 4.0, '#d8c8a0'))
            ctx.lamp(x, 0.35, Z + 1.0, power=25)
        # pennants along the cornice
        for i in range(9):
            px = 0.9 + i * 1.55
            if abs(px - cx) < 1.2:
                continue
            prism([(px - 0.1, Z + 3.78), (px + 0.1, Z + 3.78), (px, Z + 3.5)], D - 0.05, D - 0.045, M(stain[i % len(stain)], rough=0.7))
        # hanging globe lights
        for x in (1.6, 3.6, 10.7, 12.7):
            cyl(x, D * 0.6, ceil - 0.5, ceil, 0.006, M(N['ink']))
            sphere(x, D * 0.6, ceil - 0.56, 0.1, ctx.glow('#ffe0a0', 4.0, '#d8c8a0'))
            ctx.lamp(x, D * 0.6, ceil - 0.56, power=22)
    else:
        vacant_props(ctx, label='OPENING SOON', span=(0.5, 4.2))
        # unlit lantern is draped for the winter: a sheet over the plinth steps
        sphere(cx + 1.0, 0.3, Z + 0.1, 0.4, M('#e9e6dc', rough=1.0, sheen=0.5), scale=(1.4, 0.8, 0.35))
        sphere(11.2, 0.45, Z + 0.2, 0.5, M('#e9e6dc', rough=1.0, sheen=0.5), scale=(1.4, 0.8, 0.5))


# ============================================================================ SERVICE

def build_security(ctx):
    W, D = ctx.W, ctx.D
    acc = '#5f6f7e'
    shell_for(ctx, wall='#d3d9de', floor='#7d848b', floor_kind='tile', windows=[], wainscot='#b7c0c8')
    ctx.ceiling_light(1.8, kind='panel', w=1.0)
    if not ctx.furnished:
        vacant_props(ctx, label=None)
        return
    kit.cctv_wall(0.35, 2.35, Z + 0.85, Z + 1.65, ctx, cols=4, rows=3)
    zt = kit.counter(0.35, 2.3, 0.45, acc, top='#e8e6e1', front='#3a4752')
    kit.monitor(0.8, 0.55, zt, ctx)
    kit.monitor(1.4, 0.55, zt, ctx)
    kit.cup(2.0, 0.45, zt)
    kit.office_chair(1.1, 0.85, '#2f3d5c', facing='front')
    kit.locker_bank(2.55, 3.45, ctx, color='#5f6f7e')
    # shield badge
    from .core import emit_mat
    sh = [(0, 0.18), (0.15, 0.13), (0.13, -0.08), (0, -0.2), (-0.13, -0.08), (-0.15, 0.13)]
    kit.prism([(1.35 + x, Z + 1.85 + z) for x, z in sh], D - 0.05, D - 0.01, M('#2f3d5c', rough=0.4))
    kit.prism([(1.35 + x * 0.6, Z + 1.85 + z * 0.6) for x, z in sh], D - 0.06, D - 0.05, M(N['brass'], metal=0.7, rough=0.3))
    # walkie-talkie charger + cap on hook
    box(2.95, D - 0.42, Z + 1.32, 3.25, D - 0.38, Z + 1.36, M(N['charcoal']))


def build_clinic(ctx):
    W, D = ctx.W, ctx.D
    shell_for(ctx, wall='#e2eef0', floor='#cfd8da', floor_kind='tile', wainscot='#9fcfd6',
              windows=[(4.15, 5.25, Z + 0.85, Z + 1.6)])
    for x in (1.2, 4.3):
        ctx.ceiling_light(x, kind='panel', w=0.9)
    if not ctx.furnished:
        vacant_props(ctx, label='OPENING SOON')
        return
    zt = kit.counter(0.15, 1.35, 0.5, '#f4f1ea', top='#9fcfd6', front='#e2eef0')
    kit.monitor(0.55, 0.6, zt, ctx, color='#f4f1ea')
    kit.plant(1.15, 0.5, 0.3, kind='flowers', pot='#ffffff')
    kit.medical_cross(0.75, Z + 1.4, D, ctx, s=0.4)
    for x in (1.75, 2.2, 2.65):
        kit.chair(x, 0.75, '#3aa6a0', facing='front', leg=N['chrome'])
    kit.plant(3.0, 0.7, 0.8, kind='tall')
    # curtained exam bay
    kit.curtain(3.35, 4.0, 0.15, Z + 0.1, Z + 1.75, '#9fcfd6', folds=4)
    cyl(0, 0, 0, 2.2, 0.012, M(N['chrome'], metal=0.8), axis='X').location = (4.45, 0.15, Z + 1.75)
    kit.exam_bed(4.6, 0.55)
    # supply cabinet with glass doors
    box(5.15, D - 0.32, Z, 5.6, D - 0.02, Z + 1.3, M('#f4f1ea', rough=0.4), r=0.02)
    for zz in (Z + 0.45, Z + 0.8, Z + 1.1):
        box(5.18, D - 0.3, zz, 5.57, D - 0.04, zz + 0.02, M(N['steel']))
        for i in range(3):
            cyl(5.25 + i * 0.12, D - 0.17, zz + 0.02, zz + 0.12, 0.035, M(['#f4f1ea', '#9fcfd6', '#d9503c'][i], rough=0.3))
    box(5.16, D - 0.33, Z + 0.4, 5.59, D - 0.32, Z + 1.28, M(N['glass'], rough=0.05, alpha=0.3))
    # drip stand
    cyl(4.0, 0.7, Z, Z + 1.25, 0.01, M(N['chrome'], metal=0.8))
    box(3.95, 0.68, Z + 1.05, 4.05, 0.72, Z + 1.2, M('#dfeef2', rough=0.2, alpha=0.8), r=0.02)


def build_plant(ctx):
    W, D = ctx.W, ctx.D
    shell_for(ctx, wall='#c9d0d6', floor='#80868c', floor_kind='stripe', windows=[], wainscot='#aab4bd')
    ctx.ceiling_light(1.4, kind='panel', w=0.7); ctx.ceiling_light(4.3, kind='panel', w=0.7)
    # vents on the back wall (architecture)
    for x in (3.1, 4.5):
        box(x - 0.45, D - 0.02, Z + 1.3, x + 0.45, D, Z + 1.75, M('#9aa3ab', metal=0.3), r=0.01)
        for i in range(5):
            box(x - 0.42, D - 0.04, Z + 1.34 + i * 0.08, x + 0.42, D - 0.02, Z + 1.37 + i * 0.08, M('#646b72'))
    if not ctx.furnished:
        vacant_props(ctx, label=None)
        return
    kit.tank(0.75, 0.55, 0.38, 1.25, '#d9503c', ctx)
    kit.tank(1.75, 0.55, 0.38, 1.25, '#5f6f7e', ctx)
    for x in (0.75, 1.75):
        kit.vpipe(x, 0.55, Z + 1.25, ctx.ceil, 0.06, '#9aa1a8')
    kit.pipe_run(0.3, 5.6, ctx.ceil - 0.12, 0.7, 0.07, '#5b7a99')
    kit.pipe_run(0.3, 5.6, ctx.ceil - 0.3, 0.4, 0.05, '#f2c14e')
    for x in (2.6, 3.3, 4.0):
        kit.panel_box(x, Z + 0.25, 0.6, 0.9, D, ctx)
    kit.fan_unit(5.0, Z + 0.55, D - 0.25, rad=0.33)
    box(4.6, D - 0.45, Z, 5.4, D - 0.05, Z + 0.15, M(N['charcoal']), r=0.02)
    # pump
    cyl(0, 0, 0, 0.4, 0.13, M('#3fb592', metal=0.3, rough=0.4), axis='X', r=0.02).location = (2.9, 0.35, Z + 0.17)
    box(2.65, 0.25, Z, 3.15, 0.45, Z + 0.05, M(N['charcoal']))
    kit.sign(1.25, Z + 1.75, 1.0, 0.22, D, '#f2c14e', fg=N['ink'], label='PLANT', font=_font(), ctx=ctx)
    # hazard stripes on the floor edge
    for i in range(12):
        box(0.2 + i * 0.45, 0.06, Z, 0.42 + i * 0.45, 0.14, Z + 0.004, M('#f2c14e', rough=0.7))


def build_waste(ctx):
    W, D = ctx.W, ctx.D
    ctx.underground = True
    shell_for(ctx, wall='#c9cfc6', floor='#7a7f80', floor_kind='stripe', windows=[], wainscot='#a9b2a5')
    ctx.ceiling_light(1.4, kind='panel', w=0.8); ctx.ceiling_light(4.3, kind='panel', w=0.8)
    if not ctx.furnished:
        vacant_props(ctx, label=None)
        return
    cols = [('#3fb592', 'GLASS'), ('#5b7a99', 'PAPER'), ('#f2c14e', 'CANS'), ('#646b72', 'GENERAL')]
    for i, (c, lbl) in enumerate(cols):
        x = 0.45 + i * 0.62
        kit.bin_(x, 0.55, c, h=0.62, w=0.48)
        text(lbl, x, 0.33, Z + 0.4, 0.075, M('#ffffff'), font=_font(), extrude=0.003)
    # compactor
    cm = M('#5f6f7e', metal=0.3, rough=0.45)
    box(3.2, 0.3, Z, 4.9, D - 0.05, Z + 1.05, cm, r=0.04)
    box(3.35, 0.28, Z + 0.15, 4.2, 0.3, Z + 0.85, M('#4a5560'), r=0.01)
    for i in range(6):
        box(3.2 + i * 0.28, 0.27, Z + 1.0, 3.34 + i * 0.28, 0.29, Z + 1.05, M(N['ink'] if i % 2 else '#f2c14e'))
    box(3.6, 0.5, Z + 1.05, 4.0, 0.9, ctx.ceil, M('#9aa1a8', metal=0.4), r=0.02)
    kit.panel_box(4.6, Z + 0.45, 0.35, 0.45, 0.3, ctx, color='#c8cdd2')
    # bales
    for i, c in enumerate(('#b8c4a8', '#c8b89a')):
        box(5.05 + i * 0.32 - 0.15, 0.3, Z, 5.05 + i * 0.32 + 0.15, 0.75, Z + 0.32, M(c, rough=0.95), r=0.02)
    kit.sign(1.4, Z + 1.55, 1.6, 0.26, D, '#3fb592', label='RECYCLING', font=_font(), ctx=ctx)


def build_ramp(ctx):
    W, D = ctx.W, ctx.D
    ctx.underground = True
    shell_for(ctx, wall='#c4c8cb', floor='#6f7478', floor_kind='stripe', windows=[], wainscot='#a6acb1')
    ctx.ceiling_light(4.6, kind='panel', w=0.7)
    # the ramp slab: rises from the floor at x=4.0 up to the ceiling at the left edge
    rm = M('#80868c', rough=0.85)
    xa, xb = 0.0, 4.1
    z_top = ctx.ceil
    kit.prism([(xa, z_top - 0.12), (xb, Z), (xb, Z + 0.001), (xa, z_top)], 0.08, D - 0.05, rm)
    kit.prism([(xa, z_top - 0.12), (xb, Z), (xb - 0.25, Z), (xa, z_top - 0.35)], 0.06, D - 0.03, M('#6a7075', rough=0.9))
    # painted chevrons on the slope
    import math
    ang = math.degrees(math.atan2(z_top - Z, xb - xa))
    for i in range(5):
        t = 0.15 + i * 0.17
        x = xb - t * (xb - xa)
        z = Z + t * (z_top - Z)
        box(x - 0.14, 0.2, z + 0.005, x + 0.14, D - 0.25, z + 0.02, M('#f2c14e', rough=0.6), rot=(0, ang, 0), pivot=(x, 0.5, z))
    # barrier gate at the foot of the ramp
    box(4.35, 0.25, Z, 4.6, 0.5, Z + 0.55, M('#f2c14e', rough=0.5), r=0.03)
    for i in range(6):
        box(4.6 + i * 0.16, 0.34, Z + 0.45, 4.68 + i * 0.16, 0.4, Z + 0.52, M('#d9503c' if i % 2 else '#f4f1ea'))
    box(4.7, D - 0.3, Z, 4.9, D - 0.1, Z + 0.65, M('#5f6f7e'), r=0.02)
    box(4.72, D - 0.32, Z + 0.45, 4.88, D - 0.3, Z + 0.58, ctx.screen('#9fe0c8'))
    for x in (5.2, 5.5):
        kit.bollard(x, 0.2)
    kit.sign(5.0, Z + 1.55, 0.5, 0.5, D, '#2f6db5', label='P', font=_font(), ctx=ctx, size=0.38)
    if ctx.lit:
        for lx_, lz_ in ((1.2, 0.8), (2.6, 0.5)):
            ctx.lamp(lx_ + 0.3, 0.1, Z + 1.0 + lz_ * 0.6, power=42 if ctx.night else 10, color='#ffe2b0', radius=0.2)
        ctx.lamp(3.6, 0.2, Z + 1.2, power=30 if ctx.night else 6, color='#ffe2b0', radius=0.2)
    if ctx.furnished:
        # a car rolling down the ramp
        import bpy
        c0 = len(bpy.context.scene.objects)
        kit.car(0, 0.55, '#3fb592', facing='right', ctx=ctx)
        objs = list(bpy.context.scene.objects)[c0:]
        from mathutils import Matrix
        bpy.context.view_layer.update()
        t = 0.45
        px = xb - t * (xb - xa)
        pz = Z + t * (z_top - Z)
        m = Matrix.Translation((px, 0, pz)) @ Matrix.Rotation(math.radians(ang), 4, 'Y') @ Matrix.Translation((0, 0, -Z + 0.01))
        for o in objs:
            o.matrix_world = m @ o.matrix_world


def build_parking(ctx):
    W, D = ctx.W, ctx.D
    ctx.underground = True
    shell_for(ctx, wall='#c4c8cb', floor='#6f7478', floor_kind='carpet', windows=[], wainscot='#a6acb1')
    ctx.ceiling_light(1.43, kind='panel', w=0.9)
    # bay lines + pillar + wheel stop + number (architecture)
    for x in (0.12, W - 0.12):
        box(x - 0.03, 0.05, Z, x + 0.03, D - 0.05, Z + 0.004, M('#f4f1ea', rough=0.6))
    box(0.3, D - 0.3, Z, 2.56, D - 0.2, Z + 0.06, M('#f2c14e', rough=0.6), r=0.02)
    pm = M('#b5b9bc', rough=0.8)
    box(0.0, 0.25, Z, 0.18, 0.55, ctx.ceil, pm, r=0.02)
    for i in range(4):
        box(-0.002, 0.24, Z + i * 0.12, 0.182, 0.56, Z + 0.06 + i * 0.12, M('#f2c14e' if i % 2 == 0 else N['ink']))
    v = ctx.variant
    num = {'a': 'P1', 'b': 'P2'}.get(v, 'P')
    kit.sign(1.43, Z + 1.55, 0.6, 0.3, D, '#2f6db5', label=num, font=_font(), ctx=ctx)
    if ctx.furnished:
        kit.car(1.45, 0.55, '#d9503c' if v == 'a' else '#5b7a99', facing='right' if v == 'a' else 'left', ctx=ctx,
                length=1.6)


def build_tram(ctx):
    W, D = ctx.W, ctx.D
    ctx.underground = True
    shell_for(ctx, wall='#e8e2d2', floor='#bdb4a2', floor_kind='tile', windows=[], wainscot='#3aa6a0',
              ceiling='#d8d2c4')
    for x in (2.5, 6.0, 9.5, 13.0, 16.0):
        ctx.ceiling_light(x, kind='panel', w=1.0)
    # arched tunnel mouths at both ends, with a far signal light
    import math as _m
    for x0, x1 in ((0.15, 1.25), (W - 1.25, W - 0.15)):
        c = (x0 + x1) / 2
        r = (x1 - x0) / 2
        pts = [(x0, Z), (x1, Z), (x1, Z + 0.9)] + [(c + r * _m.cos(t), Z + 0.9 + r * _m.sin(t))
                                                    for t in [i * _m.pi / 12 for i in range(1, 12)]] + [(x0, Z + 0.9)]
        kit.prism(pts, D - 0.03, D + 0.01, M('#16181c', rough=1.0))
        ring = [(c + (r + 0.08) * _m.cos(t), Z + 0.9 + (r + 0.08) * _m.sin(t)) for t in [i * _m.pi / 16 for i in range(17)]]
        for (ax, az), (bx, bz) in zip(ring, ring[1:]):
            kit.prism([(ax, az), (bx, bz), (bx * 0.0 + c + (r) * (bx - c) / (r + 0.08), Z + 0.9 + r * (bz - Z - 0.9) / (r + 0.08)),
                       (c + r * (ax - c) / (r + 0.08), Z + 0.9 + r * (az - Z - 0.9) / (r + 0.08))], D - 0.05, D - 0.02,
                      M('#3aa6a0', rough=0.5))
        sphere(c, D - 0.02, Z + 0.55, 0.05, ctx.glow('#ff6f61', 4.0, '#7a3a34'))
    # track bed at the back, platform edge stripe at the front
    box(0.0, 0.62, Z - 0.08, W, D, Z + 0.001, M('#4a4642', rough=0.9))
    for yy in (0.72, 0.95):
        box(0.0, yy - 0.02, Z, W, yy + 0.02, Z + 0.04, M(N['chrome'], metal=0.9, rough=0.3))
    box(0.0, 0.55, Z, W, 0.62, Z + 0.006, M('#f2c14e', rough=0.6))
    kit.sign(W / 2, Z + 1.72, 2.2, 0.32, D, '#2f3d5c', label='TRAM', font=_font(), ctx=ctx)
    kit.clock(W / 2 + 2.0, Z + 1.72, D, rim='#2f3d5c')
    if ctx.furnished:
        # the tram: long rounded body with lit windows
        tx0, tx1 = 2.4, 14.8
        body = M('#3aa6a0', rough=0.3, coat=0.8)
        box(tx0, 0.65, Z + 0.06, tx1, D - 0.02, Z + 1.2, body, r=0.18)
        box(tx0 + 0.05, 0.64, Z + 0.06, tx1 - 0.05, 0.66, Z + 0.25, M('#f4f1ea', rough=0.4))
        win = (M('#3a4652', rough=0.2, emit='#ffd9a0', emit_strength=0.8 if ctx.night else 0.3)
               if ctx.lit else M('#5d6b78', rough=0.1))
        n = 9
        for i in range(n):
            a = tx0 + 0.4 + i * (tx1 - tx0 - 0.8) / n
            box(a + 0.08, 0.63, Z + 0.6, a + (tx1 - tx0 - 0.8) / n - 0.08, 0.66, Z + 1.0, win, r=0.04)
        for dx in (4.6, 8.6, 12.6):
            box(dx - 0.3, 0.625, Z + 0.1, dx + 0.3, 0.64, Z + 1.02, M('#2f8a85', rough=0.3), r=0.03)
            box(dx - 0.005, 0.62, Z + 0.1, dx + 0.005, 0.625, Z + 1.02, M(N['ink']))
        box(tx0 + 1.5, 0.75, Z + 1.2, tx1 - 1.5, 0.85, Z + 1.27, M(N['charcoal']), r=0.02)
        if ctx.lit:
            ctx.lamp(8.6, 0.5, Z + 0.8, power=60, color='#fff1cc', radius=0.5)
        for x in (1.4, 16.0):
            kit.bench(x, 0.3, 1.0, color=N['wood'], back=False)
    else:
        vacant_props(ctx, label=None)


def build_stairs(ctx):
    W, D = ctx.W, ctx.D
    shell_for(ctx, wall='#e2e6e9', floor='#a9b0b6', floor_kind='tile', windows=[], wainscot='#c9d1d8')
    ctx.ceiling_light(W / 2, kind='down')
    acc = '#d9503c'
    tread = M('#eef0f1', rough=0.6)
    riser = M('#c3c9ce', rough=0.7)
    tread2 = M('#d7dbde', rough=0.6)
    stringer = M('#5f6f7e', rough=0.5)
    top = ctx.ceil + 0.12      # reaches up into the slab above
    mid = Z + (top - Z) / 2
    n = 8
    xl, xr = 0.06, W - 0.06
    land = 0.3
    run = (xr - land) - xl
    import math
    # flight 2 (behind): mid landing on the right -> up to the top on the left
    for i in range(n):
        x1 = (xr - land) - run * i / n
        z1 = mid + (top - mid) * (i + 1) / n
        box(x1 - run / n, 0.55, z1 - 0.05, x1, 0.98, z1, tread2)
        box(x1 - run / n, 0.55, z1 - (top - mid) / n, x1 - run / n + 0.012, 0.98, z1, riser)
    kit.prism([(xr - land, mid - 0.1), (xr - land, mid), (xl, top), (xl, top - 0.12)], 0.53, 0.55, stringer)
    # landing
    box(xr - land, 0.08, mid - 0.06, xr, 0.98, mid, tread)
    box(xr - land, 0.07, mid - 0.07, xr, 0.08, mid, stringer)
    # flight 1 (front): floor at the left -> landing on the right
    for i in range(n):
        x0 = xl + run * i / n
        z1 = Z + (mid - Z) * (i + 1) / n
        box(x0, 0.08, z1 - 0.05, x0 + run / n, 0.5, z1, tread)
        box(x0, 0.08, z1 - (mid - Z) / n, x0 + 0.012, 0.5, z1, riser)
    kit.prism([(xl, Z), (xl + run / n, Z), (xr - land, mid - 0.06), (xr - land, mid - 0.16), (xl, Z - 0.02)], 0.07, 0.08, stringer)
    # handrails (front flight + back flight) with posts
    rm = M(acc, rough=0.35)
    for (xa, za, xb, zb, yy) in ((xl, Z, xr - land, mid, 0.075), (xr - land, mid, xl, top, 0.56)):
        L = math.hypot(xb - xa, zb - za)
        ang = math.degrees(math.atan2(zb - za, xb - xa))
        box(xa, yy - 0.015, za + 0.42 - 0.015, xa + L, yy + 0.015, za + 0.42 + 0.015, rm, r=0.01,
            rot=(0, -ang, 0), pivot=(xa, yy, za + 0.42))
        for k in range(4):
            t = (k + 0.5) / 4
            x = xa + (xb - xa) * t
            zb_ = za + (zb - za) * t
            box(x - 0.012, yy - 0.01, zb_, x + 0.012, yy + 0.01, zb_ + 0.42, M(N['steel_dk']))
    kit.sign(W * 0.32, Z + 0.95, 0.34, 0.14, D, '#3fb592', label='EXIT', font=_font(), ctx=ctx, glow=True, size=0.085)


def build_escalator(ctx):
    W, D = ctx.W, ctx.D
    shell_for(ctx, wall='#dfe3e6', floor='#c9c3b6', floor_kind='tile', windows=[], wainscot='#c3ccd3')
    ctx.ceiling_light(0.7, kind='down'); ctx.ceiling_light(2.2, kind='down')
    import math
    top = ctx.ceil + 0.12
    xa, xb = 0.35, W - 0.35          # bottom landing end, top landing start
    za, zb = Z + 0.05, top
    truss = M('#9aa1a8', metal=0.5, rough=0.35)
    # truss body
    kit.prism([(0.0, Z), (xa, Z), (xb, zb - 0.02), (W, zb - 0.02), (W, zb - 0.35), (xb - 0.25, zb - 0.45), (0.25, Z - 0.0)],
              0.12, 0.92, truss)
    # steps (teeth)
    n = 14
    for i in range(n):
        t0 = i / n
        x0 = xa + (xb - xa) * t0
        z0 = za + (zb - za) * t0
        box(x0, 0.22, z0 - 0.04, x0 + (xb - xa) / n, 0.82, z0 + (zb - za) / n, M('#5a6067', metal=0.4, rough=0.4))
    box(0.0, 0.22, Z - 0.002, xa, 0.82, Z + 0.05, M('#7a8188', metal=0.4))
    box(xb, 0.22, zb - 0.05, W, 0.82, zb, M('#7a8188', metal=0.4))
    # glass balustrade + black handrail (front)
    ang = math.degrees(math.atan2(zb - za, xb - xa))
    L = math.hypot(xb - xa, zb - za)
    gl = M('#bfe0ee', rough=0.05, alpha=0.35)
    kit.prism([(xa - 0.2, Z + 0.05), (xa, Z + 0.05), (xb, zb), (xb + 0.15, zb), (xb + 0.15, zb + 0.55), (xb, zb + 0.55),
               (xa, za + 0.55), (xa - 0.2, Z + 0.55)], 0.15, 0.17, gl)
    hr = M(N['ink'], rough=0.4)
    box(xa, 0.13, za + 0.55, xa + L, 0.19, za + 0.6, hr, r=0.02, rot=(0, -ang, 0), pivot=(xa, 0.16, za + 0.55))
    box(xa - 0.25, 0.13, Z + 0.55, xa + 0.01, 0.19, Z + 0.6, hr, r=0.02)
    box(xb - 0.01, 0.13, zb + 0.55, xb + 0.2, 0.19, zb + 0.6, hr, r=0.02)
    # accent skirt light strip
    box(xa, 0.115, za + 0.02, xa + L, 0.125, za + 0.06, ctx.glow('#8fd8ff', 3.0, '#9ab0bf'),
        rot=(0, -ang, 0), pivot=(xa, 0.12, za + 0.02))
    kit.sign(0.55, Z + 1.55, 0.6, 0.2, D, '#2f3d5c', label='UP', font=_font(), ctx=ctx, size=0.12)


# ============================================================================ CONCOURSE

def build_concourse(ctx):
    """Built 12 tiles wide (three 4-tile periods); the sprite crops the middle period so the
    piece tiles horizontally with matching lighting. Variants: a (ground), entrance, sky."""
    v = ctx.variant
    W, D = ctx.W, ctx.D
    P = 4.0 / ctx.k                   # one 4-tile period in builder space
    sky = v == 'sky'
    wall = '#efe6d8' if not sky else '#e4ecef'
    wins = []
    for p in range(3):
        c = p * P + P / 2
        if v == 'entrance' and p == 1:
            continue
        if sky:
            wins.append((c - P / 2 + 0.25, c + P / 2 - 0.25, Z + 0.2, Z + 1.75, 'dark'))
        else:
            wins.append((c - 0.85, c + 0.85, Z + 0.8, Z + 1.7))
    shell_for(ctx, wall=wall, floor='#d8cfc0' if not sky else '#cfd6da', floor_kind='tile', windows=wins,
              side_walls=False, wainscot='#cdbfa8' if not sky else None, ceiling='#f1ece3')
    gold = M(N['brass'], metal=0.7, rough=0.3)
    col = M('#e6dccb' if not sky else '#f4f1ea', rough=0.6)
    for p in range(3):
        x0 = p * P
        c = x0 + P / 2
        # columns on the period boundaries (half a column at each edge of the cropped sprite)
        for bx in (x0, x0 + P):
            box(bx - 0.14, D - 0.32, Z, bx + 0.14, D - 0.02, ctx.ceil, col)
            box(bx - 0.17, D - 0.35, Z, bx + 0.17, D, Z + 0.12, gold)
            box(bx - 0.17, D - 0.35, ctx.ceil - 0.12, bx + 0.17, D, ctx.ceil, gold)
        ctx.ceiling_light(c - 0.7, kind='down')
        ctx.ceiling_light(c + 0.7, kind='down')
        kit.pendant(c, 0.55, ctx, drop=0.45, style='globe', size=0.17)
        if v == 'entrance' and p == 1:
            # glazed double doors with a canopy and a sign
            dx0, dx1 = c - 0.8, c + 0.8
            box(dx0 - 0.08, D - 0.06, Z, dx1 + 0.08, D, Z + 1.45, gold, r=0.01)
            box(dx0, D - 0.07, Z, c - 0.02, D - 0.05, Z + 1.36, M('#bfe0ee', rough=0.05, alpha=0.45))
            box(c + 0.02, D - 0.07, Z, dx1, D - 0.05, Z + 1.36, M('#bfe0ee', rough=0.05, alpha=0.45))
            for hx in (c - 0.1, c + 0.1):
                box(hx - 0.015, D - 0.1, Z + 0.5, hx + 0.015, D - 0.07, Z + 0.9, gold)
            box(dx0 - 0.25, D - 0.5, Z + 1.5, dx1 + 0.25, D, Z + 1.58, M('#2f3d5c', rough=0.4), r=0.02)
            text('STACKWELL', c, D - 0.06, Z + 1.75, 0.17, gold, font=_font(), extrude=0.01)
            box(dx0, 0.2, Z, dx1, D - 0.12, Z + 0.006, M('#8a4f3a', rough=0.95))
            kit.plant(dx0 - 0.35, 0.65, 0.8, kind='tall', pot='#2f3d5c')
            kit.plant(dx1 + 0.35, 0.65, 0.8, kind='tall', pot='#2f3d5c')
        elif sky:
            # lit-interior dressing: brass wall sconces on the columns, a floor runner and warm pools of light
            for bx in (x0, x0 + P):
                box(bx - 0.07, D - 0.42, Z + 1.18, bx + 0.07, D - 0.34, Z + 1.5, gold, r=0.01)
                box(bx - 0.05, D - 0.5, Z + 1.24, bx + 0.05, D - 0.4, Z + 1.44, ctx.glow('#ffe4b0', 5.0, '#e8dcc0'), r=0.02)
                ctx.lamp(bx, D - 0.7, Z + 1.34, power=9.0, color='#ffd49a', radius=0.12)
            box(c - 1.3, 0.25, Z, c + 1.3, D - 0.4, Z + 0.006, M('#9a4f3d', rough=0.95))
            kit.bench(c, 0.55, 1.0, color=N['wood_lt'], leg=N['chrome'], back=False)
            kit.plant(c - 0.95, 0.75, 0.55, kind='bush', pot='#f4f1ea')
            kit.plant(c + 0.95, 0.75, 0.55, kind='bush', pot='#f4f1ea')
        else:
            kit.bench(c, 0.6, 1.0, color=N['wood'], back=True)
            kit.plant(c - 0.92, 0.8, 0.7, kind='palm', pot='#c96f4a')

ROOMS = {}


def _reg(rid, name, w, family, build, floors=1, variants=('a', 'b'), states=RENT, **kw):
    d = dict(id=rid, name=name, w=w, floors=floors, family=family, build=build,
             variants=list(variants), states=list(states))
    d.update(kw)
    ROOMS[rid] = d


ONE = ('a',)
SVC = ['day', 'night', 'vacant']
INFRA = ['day', 'night']

_reg('concourse', 'Concourse', 12, 'service', build_concourse, variants=('a', 'entrance', 'sky'), states=INFRA,
     warp='tile_x', frame_x=(4.0, 8.0), frame={'sides': False, 'top': True, 'bottom': True}, tile_w=4,
     note='Per-tile lobby. Sprites are 4 tiles wide and tile horizontally (no end walls). '
          'a = ground floor run, entrance = ground-floor street entrance piece (same edges as a), '
          'sky = sky-concourse run (floors 12/24/36/48).')
_reg('stairs', 'Stairwell', 2, 'service', build_stairs, variants=ONE, states=INFRA,
     note='One floor tall; the switchback flight climbs from floor f (bottom) to the slab of floor f+1 (top edge).')
_reg('escalator', 'Escalator', 4, 'service', build_escalator, variants=ONE, states=INFRA,
     note='One floor tall; rises left to right from floor f to the slab of floor f+1 (top edge). Mirror for down.')
_reg('office_s', 'Studio office', 6, 'work', build_office_s)
_reg('office_l', 'Open-plan office', 12, 'work', build_office_l)
_reg('apartment', 'Apartment', 8, 'live', build_apartment)
_reg('penthouse', 'Penthouse', 14, 'live', build_penthouse)
_reg('hotel_room', 'Guest room', 5, 'stay', build_hotel_room, states=RENT + ['dirty'])
_reg('hotel_suite', 'Guest suite', 9, 'stay', build_hotel_suite, states=RENT + ['dirty'])
_reg('housekeeping', 'Linen room', 4, 'stay', build_housekeeping, variants=ONE, states=SVC)
_reg('cafe', 'Cafe', 6, 'eat', build_cafe, states=RENT + ['closed'])
_reg('diner', 'Diner', 10, 'eat', build_diner, states=RENT + ['closed'])
_reg('shop', 'Boutique', 8, 'shop', build_shop, states=RENT + ['closed'])
_reg('grocer', 'Grocer', 12, 'shop', build_grocer, states=RENT + ['closed'])
_reg('gym', 'Gym', 12, 'leisure', build_gym, variants=ONE, states=SVC)
_reg('garden', 'Sky garden', 10, 'leisure', build_garden, variants=ONE, states=SVC)
_reg('hall', 'Concert hall', 24, 'leisure', build_hall, floors=2, variants=ONE, states=SVC)
_reg('security', 'Security desk', 5, 'service', build_security, variants=ONE, states=SVC)
_reg('clinic', 'Clinic', 8, 'service', build_clinic, variants=ONE, states=SVC)
_reg('plant', 'Plant room', 8, 'service', build_plant, variants=ONE, states=SVC)
_reg('waste', 'Recycling room', 8, 'service', build_waste, variants=ONE, states=SVC, underground=True)
_reg('ramp', 'Car ramp', 8, 'service', build_ramp, variants=ONE, states=INFRA, underground=True)
_reg('parking', 'Parking bay', 4, 'service', build_parking, variants=('a', 'b'), states=['day', 'night', 'vacant'],
     underground=True, note='vacant = empty bay.')
_reg('tram', 'Tram stop', 24, 'service', build_tram, variants=ONE, states=INFRA, underground=True)
_reg('beacon', 'The Beacon', 20, 'leisure', build_beacon, floors=2, variants=ONE, states=SVC,
     note='Lantern is unlit in vacant (before the final charter); glows in day, blazes at night.')
