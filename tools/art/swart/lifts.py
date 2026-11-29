"""Lift shaft pieces and cars (day + night).

Shaft pieces are one floor tall (w*64 x 192) and tile vertically:
  mid    - any served floor between the ends: landing door frame, call panel, floor indicator,
           guide rails, counterweight column, hoist cables, caged work lamp
  top    - topmost floor of the shaft: same landing + hoist beam, sheave wheel and motor overhead
  bottom - lowest floor of the shaft: same landing + pit buffers below the sill
Cars are drawn by the game inside the shaft cell; car sprites are the same size as one
shaft cell (w*64 x 192) with transparent surroundings, so they can be placed at the
cell's origin (or anywhere between floors while moving).

Every piece exists in a `day` and a `night` flavour (`*.night.png`). The car interior is kept
clear (plain wainscot, nothing across the doors) so the game can draw small people inside.
"""
import math

from . import core
from .core import box, cyl, sphere, mat, emit_mat, torus, text, prism, FLOOR_Z, T_WALL, C_TOP, PX
from .palette import N, mix
from .shell import paint_frame

Z = FLOOR_Z

KINDS = {
    'local':   {'w': 2, 'frame': '#7f93a8', 'frame_hi': '#a9bccd', 'door': '#c9d0d6', 'accent': '#5b7a99', 'cab': '#efe3cd',
                'dado': '#a9825f', 'back': '#8a9db0', 'trim': '#5b7a99', 'floor': '#8a7a68', 'lamp': '#fff0d0'},
    'express': {'w': 3, 'frame': '#c9a24a', 'frame_hi': '#ecd48a', 'door': '#d8c08a', 'accent': '#2f3d5c', 'cab': '#f1e2c0',
                'dado': '#6e4630', 'back': '#8d93ad', 'trim': '#c9a24a', 'floor': '#5a4636', 'lamp': '#ffe8bd'},
    'service': {'w': 2, 'frame': '#7a8794', 'frame_hi': '#a6b1bb', 'door': '#8d959c', 'accent': '#f2c14e', 'cab': '#d9d4c6',
                'dado': '#7a8086', 'back': '#9aa098', 'trim': '#f2c14e', 'floor': '#6a6e72', 'lamp': '#fff3dc'},
}

DOOR_H = 1.95          # true-space landing opening height (people 0.875 tall)


def _car_box(W):
    """Car body extents in true space."""
    x0, x1 = T_WALL + 0.14, W - T_WALL - 0.14
    return x0, x1, Z + 0.01, Z + DOOR_H + 0.05


def _lit_mat(color, night, day_s=0.8, night_s=5.0, dim=None):
    """Lamp material: glows at night, softly lit in the day."""
    return mat(color, rough=0.4, emit=color, emit_strength=night_s if night else day_s)


# ============================================================================ shaft

def build_shaft(kind, piece, night=False):
    k = KINDS[kind]
    W = k['w']
    H = core.FLOOR_H
    D = 1.0
    core.reset_scene()
    # ---- back wall: painted block with fine courses (period divides the 3-unit cell) so it tiles
    back_col = mix(k['back'], '#33428a', 0.3) if night else mix(k['back'], '#ffffff', 0.0)
    backm = mat(back_col, rough=0.9)
    box(-0.05, D, -0.5, W + 0.05, D + 0.1, H + 0.5, backm)
    course = mat(mix(back_col, '#000000', 0.22), rough=0.95)
    for i in range(0, 13):
        zz = i * 0.25
        box(T_WALL, D - 0.012, zz - 0.006, W - T_WALL, D, zz + 0.006, course)
    sidem = mat(mix(back_col, '#000000', 0.12), rough=0.85)
    box(-0.02, -0.02, -0.5, T_WALL, D + 0.1, H + 0.5, sidem)
    box(W - T_WALL, -0.02, -0.5, W + 0.02, D + 0.1, H + 0.5, sidem)

    # ---- floor markers: painted level stripe, hip-height tick marks and a warm pit-line on the back wall
    stripe = mat(mix(k['trim'], '#ffffff', 0.25), rough=0.7)
    box(T_WALL, D - 0.016, Z + 0.02, W - T_WALL, D - 0.004, Z + 0.07, stripe)
    for zz in (Z + 1.0, Z + 2.0):
        box(T_WALL, D - 0.012, zz - 0.006, W - T_WALL, D, zz + 0.006, mat(mix(back_col, '#ffffff', 0.35), rough=0.8))
    for x in (T_WALL + 0.12, W - T_WALL - 0.12):
        for zz in (Z + 0.45, Z + 1.5):
            box(x - 0.09, D - 0.016, zz - 0.02, x + 0.09, D - 0.004, zz + 0.02, stripe)

    # ---- guide rails (two, car side) with bracket clips every half unit
    railm = mat('#cfd6dc', metal=0.6, rough=0.3)
    clipm = mat('#5c636b', metal=0.5, rough=0.4)
    for x in (T_WALL + 0.12, W - T_WALL - 0.12):
        box(x - 0.025, D - 0.14, -0.5, x + 0.025, D - 0.02, H + 0.5, railm, r=0.006)
        box(x - 0.009, D - 0.14, -0.5, x + 0.009, D - 0.12, H + 0.5, mat('#d8dee3', metal=0.8, rough=0.2))
        for zz in [0.25 + i * 0.5 for i in range(6)]:
            box(x - 0.06, D - 0.08, zz - 0.04, x + 0.06, D, zz + 0.04, clipm, r=0.008)

    # ---- counterweight column (steel frame + stacked plates) on the right of centre
    cx = W / 2 + (0.34 if W < 3 else 0.5)
    cwf = mat('#7a828a', metal=0.6, rough=0.35)
    box(cx - 0.17, D - 0.2, -0.5, cx - 0.145, D - 0.06, H + 0.5, cwf)
    box(cx + 0.145, D - 0.2, -0.5, cx + 0.17, D - 0.06, H + 0.5, cwf)
    plate_a = mat('#59616a', metal=0.3, rough=0.7)
    plate_b = mat('#6a7179', metal=0.3, rough=0.7)
    for i in range(15):
        zz = 0.01 + i * 0.2
        box(cx - 0.14, D - 0.19, zz, cx + 0.14, D - 0.07, zz + 0.19, plate_a if i % 2 else plate_b, r=0.01)
    for zz in (0.0, 1.0, 2.0):
        box(cx - 0.175, D - 0.21, zz + 0.88, cx + 0.175, D - 0.05, zz + 0.93, mat(k['accent'], rough=0.5))

    # ---- hoist cables (car ropes + counterweight ropes), continuous
    cabm = mat('#262a2e', metal=0.7, rough=0.3)
    for i in range(3):
        x = W / 2 - 0.30 + i * 0.07
        cyl(x, D - 0.3, -0.5, H + 0.5, 0.011, cabm, verts=6)
    for i in range(2):
        cyl(cx - 0.05 + i * 0.1, D - 0.3, -0.5, H + 0.5, 0.011, cabm, verts=6)
    # travelling cable (flat tape) hanging at the left side wall
    box(T_WALL + 0.3, D - 0.05, -0.5, T_WALL + 0.36, D - 0.03, H + 0.5, mat('#33373c', rough=0.6))

    # ---- caged work lamp on the back wall (glows at night, dimly lit by day)
    lampy = D - 0.04
    lz = Z + 2.35
    lampx = T_WALL + 0.22
    box(lampx - 0.04, lampy, lz - 0.06, lampx + 0.04, lampy + 0.04, lz + 0.06, clipm, r=0.01)
    sphere(lampx, lampy - 0.03, lz, 0.045, mat('#fff2cf', rough=0.2, emit='#ffd890', emit_strength=14 if night else 2.2))
    for a in (-0.03, 0.0, 0.03):
        box(lampx + a - 0.003, lampy - 0.08, lz - 0.055, lampx + a + 0.003, lampy - 0.0, lz + 0.055, mat('#41464b', metal=0.6))
    core.point_light(lampx, lampy - 0.2, lz, 3.5 if night else 0.4, color='#ffcf8a', radius=0.1)

    # ---- landing: sill + door frame (portal proud of the shaft opening), per-kind trim
    fx0, fx1 = T_WALL, W - T_WALL
    jw = 0.09
    fm = k['frame']
    fr = mat(fm, metal=0.65 if kind == 'express' else 0.35, rough=0.3)
    fr_hi = mat(k['frame_hi'], metal=0.65 if kind == 'express' else 0.3, rough=0.25)
    sillm = mat(mix(fm, '#000000', 0.15), metal=0.5, rough=0.35)
    box(fx0, -0.02, Z - 0.03, fx1, 0.3, Z + 0.015, sillm)
    # sill grooves
    for i in range(int((fx1 - fx0) / 0.1)):
        box(fx0 + 0.04 + i * 0.1, -0.025, Z - 0.02, fx0 + 0.05 + i * 0.1, -0.015, Z + 0.012, mat(mix(fm, '#000000', 0.45), rough=0.5))
    # jambs and head
    box(fx0, -0.03, Z, fx0 + jw, 0.06, Z + DOOR_H + 0.12, fr, r=0.015)
    box(fx1 - jw, -0.03, Z, fx1, 0.06, Z + DOOR_H + 0.12, fr, r=0.015)
    box(fx0, -0.03, Z + DOOR_H, fx1, 0.06, Z + DOOR_H + 0.16, fr, r=0.015)
    # inner reveal highlight
    box(fx0 + jw - 0.012, -0.04, Z + 0.02, fx0 + jw, 0.0, Z + DOOR_H, fr_hi)
    box(fx1 - jw, -0.04, Z + 0.02, fx1 - jw + 0.012, 0.0, Z + DOOR_H, fr_hi)
    box(fx0 + jw, -0.04, Z + DOOR_H - 0.012, fx1 - jw, 0.0, Z + DOOR_H, fr_hi)
    if kind == 'local':
        # corner blocks and a slim cap moulding
        for xx in (fx0, fx1 - 0.13):
            box(xx, -0.045, Z + DOOR_H - 0.01, xx + 0.13, 0.065, Z + DOOR_H + 0.17, fr_hi, r=0.012)
        box(fx0 - 0.0, -0.04, Z + DOOR_H + 0.15, fx1, 0.07, Z + DOOR_H + 0.19, fr_hi, r=0.01)
        # small floor plate on the jamb foot
        for xx in (fx0, fx1 - jw):
            box(xx, -0.04, Z, xx + jw, 0.065, Z + 0.14, mat(mix(fm, '#000000', 0.25), metal=0.4, rough=0.4), r=0.01)
    elif kind == 'express':
        # fluted pilasters on the jambs
        for xx in (fx0, fx1 - jw):
            for i in range(3):
                box(xx + 0.012 + i * 0.025, -0.04, Z + 0.1, xx + 0.024 + i * 0.025, 0.065, Z + DOOR_H - 0.05,
                    fr_hi if i == 1 else mat(mix(fm, '#000000', 0.3), metal=0.5, rough=0.35))
            box(xx - 0.01, -0.045, Z, xx + jw + 0.01, 0.07, Z + 0.12, fr_hi, r=0.012)
            box(xx - 0.01, -0.045, Z + DOOR_H - 0.1, xx + jw + 0.01, 0.07, Z + DOOR_H, fr_hi, r=0.012)
        # stepped pediment with a cartouche
        box(fx0 - 0.04, -0.045, Z + DOOR_H + 0.12, fx1 + 0.04, 0.07, Z + DOOR_H + 0.2, fr_hi, r=0.012)
        mid = (fx0 + fx1) / 2
        box(mid - 0.45, -0.05, Z + DOOR_H + 0.2, mid + 0.45, 0.07, Z + DOOR_H + 0.3, fr, r=0.015)
        prism([(mid - 0.25, Z + DOOR_H + 0.3), (mid + 0.25, Z + DOOR_H + 0.3), (mid, Z + DOOR_H + 0.42)], -0.05, 0.07, fr_hi)
        # navy inlay on the head
        box(fx0 + jw + 0.05, -0.045, Z + DOOR_H + 0.045, fx1 - jw - 0.05, -0.036, Z + DOOR_H + 0.11, mat(k['accent'], rough=0.4))
    else:
        # steel frame with hazard-chevron jamb stripes and bump guards
        for xx in (fx0, fx1 - jw):
            n = int((DOOR_H) / 0.13)
            for i in range(n):
                if i % 2 == 0:
                    box(xx + 0.005, -0.04, Z + 0.06 + i * 0.13, xx + jw - 0.005, -0.03, Z + 0.06 + i * 0.13 + 0.07,
                        mat('#f2c14e', rough=0.6), rot=(0, 0, 0))
                else:
                    box(xx + 0.005, -0.04, Z + 0.06 + i * 0.13, xx + jw - 0.005, -0.03, Z + 0.06 + i * 0.13 + 0.07,
                        mat(N['ink'], rough=0.7))
        box(fx0 + jw, -0.045, Z + DOOR_H + 0.09, fx1 - jw, 0.065, Z + DOOR_H + 0.15, mat('#f2c14e', rough=0.55), r=0.01)
        for i in range(int((fx1 - fx0 - 0.3) / 0.14)):
            box(fx0 + 0.18 + i * 0.14, -0.048, Z + DOOR_H + 0.095, fx0 + 0.24 + i * 0.14, -0.04, Z + DOOR_H + 0.145, mat(N['ink']))
        # wheel stops / bump rails on the side walls
        box(fx0 - 0.0, -0.01, Z + 0.28, fx0 + 0.06, 0.4, Z + 0.34, mat('#f2c14e', rough=0.5), r=0.01)
        box(fx1 - 0.06, -0.01, Z + 0.28, fx1, 0.4, Z + 0.34, mat('#f2c14e', rough=0.5), r=0.01)

    # ---- floor indicator above the door
    ind = mat('#14171a', rough=0.35)
    iw = 0.27 if kind != 'express' else 0.34
    iz = Z + DOOR_H + 0.03
    ih = 0.1
    if kind == 'express':
        iz = Z + DOOR_H + 0.07
    mid = W / 2
    box(mid - iw, -0.04, iz, mid + iw, -0.02, iz + ih + 0.02, ind, r=0.012)
    up_on = '#7ef0b0'
    dn_on = '#ff9a7c'
    # arrows (up/down) as emissive triangles
    for dx, col in ((-iw * 0.55, up_on), (iw * 0.55, dn_on)):
        if dx < 0:
            tri = [(mid + dx - 0.045, iz + 0.03), (mid + dx + 0.045, iz + 0.03), (mid + dx, iz + 0.105)]
        else:
            tri = [(mid + dx - 0.045, iz + 0.105), (mid + dx, iz + 0.03), (mid + dx + 0.045, iz + 0.105)]
        prism(tri, -0.045, -0.04, _lit_mat(col, night, 1.6, 6.0))
    # centre lamp: round for local/service, dial segments for express
    if kind == 'express':
        for i in range(5):
            a = math.radians(160 - i * 35)
            xx = mid + math.cos(a) * 0.11
            zz = iz + 0.02 + math.sin(a) * 0.075 + 0.02
            sphere(xx, -0.047, zz, 0.014, _lit_mat('#ffcf6a' if i == 2 else '#6a5a30', night, 1.6, 7.0) if i == 2 else mat('#6a5a30', rough=0.5))
    else:
        for i in range(3):
            sphere(mid - 0.04 + i * 0.04, -0.047, iz + 0.07, 0.012, _lit_mat('#ffd890' if i == 1 else '#7a6840', night, 1.4, 7.0) if i == 1 else mat('#7a6840'))
    # landing lantern above the head for express, or a lit strip
    if kind == 'express':
        box(mid - 0.55, -0.04, Z + DOOR_H + 0.14, mid - 0.4, 0.0, Z + DOOR_H + 0.17, _lit_mat('#ffe8bd', night, 1.2, 6.0))
        box(mid + 0.4, -0.04, Z + DOOR_H + 0.14, mid + 0.55, 0.0, Z + DOOR_H + 0.17, _lit_mat('#ffe8bd', night, 1.2, 6.0))

    # ---- call-button panel on the left wall beside the door
    px = fx0 + 0.0
    box(px + 0.01, -0.05, Z + 0.95, px + 0.085, -0.03, Z + 1.3, mat('#22262b', metal=0.4), r=0.01)
    for zz in (Z + 1.05, Z + 1.19):
        cyl(0, 0, 0, 0.01, 0.018, _lit_mat('#ffe7a8', night, 1.2, 8.0), axis='Y').location = (px + 0.048, -0.055, zz)

    # ---- kind lettering
    if kind == 'service':
        text('STAFF', W / 2, -0.05, Z + DOOR_H + 0.3, 0.12, mat(k['accent']), extrude=0.004)
    if kind == 'express':
        text('EXPRESS', W / 2, -0.055, Z + DOOR_H + 0.245, 0.095, mat('#2b2210', rough=0.4), extrude=0.003)

    # ---- overhead / pit
    if piece == 'top':
        zt = H - C_TOP
        box(T_WALL, 0.25, zt - 0.24, W - T_WALL, D, zt, mat('#566069', metal=0.55, rough=0.4))
        box(T_WALL, 0.25, zt - 0.26, W - T_WALL, 0.32, zt - 0.22, mat(k['accent'], rough=0.5))
        sh_x = W / 2 + 0.02
        torus(sh_x - 0.26, 0.6, zt - 0.5, 0.22, 0.05, mat('#2a2d31', metal=0.6, rough=0.3), axis='Y')
        cyl(0, 0, 0, 0.1, 0.18, mat('#4a5058', metal=0.5), axis='Y').location = (sh_x - 0.26, 0.6, zt - 0.5)
        torus(cx, 0.6, zt - 0.42, 0.14, 0.04, mat('#2a2d31', metal=0.6, rough=0.3), axis='Y')
        box(sh_x + 0.55, 0.3, zt - 0.62, sh_x + 0.95 if W > 2 else sh_x + 0.8, 0.85, zt - 0.24, mat(k['accent'], rough=0.5), r=0.03)
        sphere(sh_x + 0.7, 0.28, zt - 0.45, 0.025, _lit_mat('#7ef0b0', night, 1.4, 6.0))
        # cable stops: cap the counterweight column
        box(cx - 0.19, D - 0.22, zt - 0.5, cx + 0.19, D - 0.04, zt - 0.4, mat('#3d444b', metal=0.5))
    if piece == 'bottom':
        for x in (W * 0.30, W * 0.70):
            cyl(x, 0.6, Z - 0.0, Z + 0.25, 0.07, mat('#f2c14e', rough=0.5), verts=12)
            for i in range(4):
                torus(x, 0.6, Z + 0.05 + i * 0.05, 0.075, 0.012, mat('#2a2d31', metal=0.6), axis='Z')
        box(cx - 0.15, D - 0.3, Z, cx + 0.15, D - 0.04, Z + 0.1, mat('#f2c14e', rough=0.5), r=0.01)

    # ---- lighting: identical for every piece of a given flavour so they tile
    if night:
        core.world('#3a4a82', 1.0)
        core.area_light(W / 2, -3, H * 0.9, 26 * W, size=(W + 2, 2), color='#a9baf5', rot=(58, 0, 0))
        core.area_light(W / 2, 0.5, H - 0.4, 1.5, size=(0.4, 0.4), color='#ffcf9a')
        core.area_light(W / 2, -0.4, Z + DOOR_H + 0.3, 6 * W, size=(W * 0.6, 0.25), color='#ffd9a0', rot=(90, 0, 0))
    else:
        core.world('#eef2f6', 0.7)
        core.area_light(W / 2, -3, H * 0.9, 34 * W, size=(W + 2, 2), color='#fff4e6', rot=(58, 0, 0))
        core.area_light(W / 2, 0.5, H - 0.4, 6.0, size=(0.4, 0.4), color='#e6eef8')
    core.warp_scene(W, H, depth=D, inset_b=0.0, inset_t=0.0, inset_x=8 / PX)
    core.camera_ortho(0, W, 0, H)
    return W, H


def render_shaft(kind, piece, out_path, night=False):
    W, H = build_shaft(kind, piece, night=night)

    def post(arr):
        paint_frame(arr, sides=True, top=True, bottom=True)
    return core.render_to(out_path, int(W * PX), int(H * PX), post=post)


# ============================================================================ car

def build_car(kind, state, night=False):
    k = KINDS[kind]
    W = k['w']
    H = core.FLOOR_H
    core.reset_scene()
    x0, x1, z0, z1 = _car_box(W)
    ins = x1 - x0
    D0, D1 = 0.05, 0.85
    cabcol = mix(k['cab'], '#ffb870', 0.12)                  # warm plaster above the dado
    cab = mat(cabcol, rough=0.55)
    dado = mat(k['dado'], rough=0.6, sheen=0.1) if kind != 'service' else mat(k['dado'], metal=0.3, rough=0.5)
    trim = mat(k['trim'], metal=0.6 if kind == 'express' else 0.2, rough=0.3)
    trim_hi = mat(k['frame_hi'], metal=0.6 if kind == 'express' else 0.2, rough=0.25)
    dark = mat(mix(cabcol, '#3a2010', 0.25), rough=0.6)

    # cabin shell: back wall, side walls, floor, roof (open front)
    box(x0, D1 - 0.05, z0, x1, D1, z1, cab, r=0.03)
    box(x0, D0, z0, x0 + 0.05, D1, z1, dark)
    box(x1 - 0.05, D0, z0, x1, D1, z1, dark)
    # dado (lower wall) kept plain so small people read against it; a thin cap rail above it
    dz = z0 + 0.78
    box(x0 + 0.04, D1 - 0.06, z0 + 0.02, x1 - 0.04, D1 - 0.045, dz, dado, r=0.004)
    box(x0 + 0.04, D1 - 0.075, dz - 0.012, x1 - 0.04, D1 - 0.04, dz + 0.02, trim_hi, r=0.006)
    # floor: finished surface per kind
    box(x0, D0, z0 - 0.06, x1, D1, z0 + 0.02, mat(k['floor'], rough=0.55 if kind != 'service' else 0.7))
    if kind == 'express':
        # inlaid border + centre medallion on the floor, seen edge-on as a faint line
        box(x0 + 0.02, D0 - 0.003, z0 + 0.012, x1 - 0.02, D0 + 0.02, z0 + 0.022, trim)
    if kind == 'service':
        for i in range(int(ins / 0.14)):
            box(x0 + 0.03 + i * 0.14, D0 - 0.003, z0 + 0.012, x0 + 0.06 + i * 0.14, D0 + 0.02, z0 + 0.024, mat('#f2c14e', rough=0.6))
    # ceiling panel (lit) and cove
    box(x0, D0, z1 - 0.06, x1, D1, z1 + 0.06, mat(mix(cabcol, '#000000', 0.2), rough=0.6), r=0.02)
    panel = mat('#fff6e6', emit=k['lamp'], emit_strength=6.0 if night else 2.2)
    box(x0 + 0.12, D0 + 0.08, z1 - 0.08, x1 - 0.12, D1 - 0.1, z1 - 0.055, panel, r=0.008)
    # upper back wall detail (above head height): mirror strip / sign plate / vents
    uz0, uz1 = z0 + 1.15, z1 - 0.24
    if kind == 'local':
        box(x0 + 0.2, D1 - 0.065, uz0, x1 - 0.2, D1 - 0.05, uz1, mat('#d6e4ea', metal=0.7, rough=0.1))
        box(x0 + 0.18, D1 - 0.07, uz0 - 0.02, x1 - 0.18, D1 - 0.045, uz0, trim_hi)
        box(x0 + 0.18, D1 - 0.07, uz1, x1 - 0.18, D1 - 0.045, uz1 + 0.02, trim_hi)
    elif kind == 'express':
        # three brass-framed mirror panels
        n = 3
        pw = (ins - 0.5) / n
        for i in range(n):
            xa = x0 + 0.25 + i * pw + 0.03
            box(xa, D1 - 0.065, uz0, xa + pw - 0.06, D1 - 0.05, uz1, mat('#d9e6ea', metal=0.8, rough=0.08))
            box(xa - 0.015, D1 - 0.07, uz0 - 0.02, xa + pw - 0.045, D1 - 0.045, uz0, trim_hi)
            box(xa - 0.015, D1 - 0.07, uz1, xa + pw - 0.045, D1 - 0.045, uz1 + 0.02, trim_hi)
    else:
        # vent grille + a stencilled load plate
        for i in range(5):
            box(x0 + ins * 0.5 - 0.22, D1 - 0.06, uz0 + 0.04 + i * 0.05, x0 + ins * 0.5 + 0.22, D1 - 0.05, uz0 + 0.065 + i * 0.05, mat('#4a4f55', rough=0.6))
        box(x0 + 0.12, D1 - 0.06, uz0 + 0.05, x0 + 0.5, D1 - 0.05, uz0 + 0.3, mat('#f2c14e', rough=0.6), r=0.008)
    # control panel on the right wall edge, above head height
    box(x1 - 0.2, D1 - 0.07, z0 + 0.98, x1 - 0.09, D1 - 0.05, z0 + 1.42, mat('#22262b', metal=0.4), r=0.012)
    for i in range(4):
        cyl(0, 0, 0, 0.01, 0.014, _lit_mat('#ffe7a8', night, 2.0, 5.0) if i % 2 == 0 else mat('#c9ced3', metal=0.6),
            axis='Y').location = (x1 - 0.145, D1 - 0.075, z0 + 1.07 + i * 0.09)
    # outer frame/border around the cabin face (car's own door frame trim, per kind)
    bw = 0.06
    box(x0 - bw, D0 - 0.02, z0 - 0.08, x0 + 0.02, D0 + 0.03, z1 + 0.1, trim, r=0.02)
    box(x1 - 0.02, D0 - 0.02, z0 - 0.08, x1 + bw, D0 + 0.03, z1 + 0.1, trim, r=0.02)
    box(x0 - bw, D0 - 0.02, z1 + 0.02, x1 + bw, D0 + 0.03, z1 + 0.12, trim, r=0.02)
    box(x0 - bw, D0 - 0.02, z0 - 0.1, x1 + bw, D0 + 0.03, z0 - 0.02, trim, r=0.02)
    # inner highlight line
    box(x0 + 0.02, D0 - 0.025, z0, x0 + 0.035, D0 + 0.0, z1, trim_hi)
    box(x1 - 0.035, D0 - 0.025, z0, x1 - 0.02, D0 + 0.0, z1, trim_hi)
    box(x0 + 0.02, D0 - 0.025, z1 - 0.015, x1 - 0.02, D0 + 0.0, z1, trim_hi)
    # car-top fascia: floor lamp lens + kind plate
    fx = (x0 + x1) / 2
    box(fx - 0.2, D0 - 0.035, z1 + 0.035, fx + 0.2, D0 + 0.0, z1 + 0.105, mat('#14171a', rough=0.35), r=0.01)
    sphere(fx - 0.1, D0 - 0.04, z1 + 0.07, 0.016, _lit_mat('#7ef0b0', night, 1.6, 7.0))
    sphere(fx, D0 - 0.04, z1 + 0.07, 0.016, _lit_mat('#ffd890', night, 1.6, 7.0))
    sphere(fx + 0.1, D0 - 0.04, z1 + 0.07, 0.016, mat('#6a3a30', rough=0.5))

    # doors
    dm = mat(k['door'], metal=0.65 if kind != 'service' else 0.3, rough=0.32)
    dm_in = mat(mix(k['door'], '#000000', 0.12), metal=0.6 if kind != 'service' else 0.3, rough=0.35)
    if state == 'closed':
        hw = ins / 2
        for sgn in (0, 1):
            xa = x0 + 0.01 if sgn == 0 else x0 + hw + 0.005
            xb = x0 + hw - 0.005 if sgn == 0 else x1 - 0.01
            box(xa, D0 - 0.01, z0, xb, D0 + 0.02, z1, dm, r=0.012)
            # inset panel (no element crosses the seam)
            if kind == 'local':
                box(xa + 0.07, D0 - 0.016, z0 + 0.18, xb - 0.07, D0 - 0.008, z1 - 0.2, dm_in, r=0.012)
            elif kind == 'express':
                # diamond etching: two stacked diamonds per leaf
                cxm = (xa + xb) / 2
                for dz_, s_ in ((0.55, 0.2), (1.35, 0.2)):
                    zc = z0 + dz_ + 0.05
                    prism([(cxm - s_ * 0.55, zc), (cxm, zc - s_), (cxm + s_ * 0.55, zc), (cxm, zc + s_)], D0 - 0.016, D0 - 0.009, trim)
                box(xa + 0.04, D0 - 0.014, z0 + 0.06, xb - 0.04, D0 - 0.01, z0 + 0.075, trim)
            else:
                # vertical corrugation ribs
                nrib = int((xb - xa - 0.1) / 0.09)
                for i in range(nrib):
                    box(xa + 0.07 + i * 0.09, D0 - 0.014, z0 + 0.1, xa + 0.095 + i * 0.09, D0 - 0.008, z1 - 0.12, dm_in)
                # yellow safety edge down the meeting stile
                edge_x = xb - 0.045 if sgn == 0 else xa
                box(edge_x, D0 - 0.016, z0, edge_x + 0.045, D0 - 0.008, z1, mat('#f2c14e', rough=0.55))
        # night: warm light leaking through the seam
        if night:
            seam = mat('#ffe2b0', emit='#ffdc9c', emit_strength=6.0)
            box(x0 + hw - 0.008, D0 - 0.02, z0 + 0.04, x0 + hw + 0.008, D0 - 0.012, z1 - 0.04, seam)
    else:
        # doors parked in the pockets at both sides, with a visible leading edge
        for xa, xb in ((x0 + 0.01, x0 + 0.1), (x1 - 0.1, x1 - 0.01)):
            box(xa, D0 - 0.01, z0, xb, D0 + 0.02, z1, dm, r=0.01)
            box(xa + 0.02, D0 - 0.016, z0 + 0.15, xb - 0.02, D0 - 0.008, z1 - 0.15, dm_in)
        if kind == 'service':
            box(x0 + 0.1, D0 - 0.012, z0, x0 + 0.13, D0 - 0.006, z1, mat('#f2c14e', rough=0.55))
            box(x1 - 0.13, D0 - 0.012, z0, x1 - 0.1, D0 - 0.006, z1, mat('#f2c14e', rough=0.55))

    # ---- lighting
    if night:
        core.world('#222c50', 0.3)
        core.area_light(W / 2, -3, H * 0.9, 10.0 * W, size=(W + 2, 2), color='#9fb2f0', rot=(58, 0, 0))
    else:
        core.world('#dfe5ea', 0.4)
        core.area_light(W / 2, -3, H * 0.9, 16 * W, size=(W + 2, 2), color='#fff4e6', rot=(58, 0, 0))
    # warm interior light (ceiling) and a front fill so the back wall glows warm
    core.area_light(W / 2, 0.45, z1 - 0.15, 24 if night else 7, size=(ins * 0.6, 0.4), color='#ffcf94')
    core.camera_ortho(0, W, 0, H)
    return W, H


def render_car(kind, state, out_path, night=False):
    W, H = build_car(kind, state, night=night)
    return core.render_to(out_path, int(W * PX), int(H * PX))
