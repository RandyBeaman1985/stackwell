"""Street-level and underground kit: tileable pavement + soil, and free-standing street props.

All pieces are transparent PNGs at the sprite scale (1 tile = 64 px), lit with the same neutral
daylight rig as the rooms. Colours are kept muted/neutral so the renderer can tint them for
night. Free-standing props are straight-on orthographic (no diorama warp) and stand on the
bottom edge of the image; cars face right.

  scenery/sidewalk.png    256 x  64   tiles horizontally. paving surface (top) + kerb + slab face
  scenery/soil.png        256 x 192   tiles both ways (4 tiles x 1 floor): layered earth, pipes, rocks
  scenery/streetlamp.png   64 x 192
  scenery/tree.a.png      128 x 208   broadleaf street tree in a tree grate
  scenery/tree.b.png       96 x 224   slim conifer
  scenery/bench.png        96 x  44
  scenery/busstop.png     192 x 160   shelter + pole sign
  scenery/car.{a,b,c}.png 192 x 72 / 192 x 68 / 208 x 88   hatchback, saloon, van (facing right)
  scenery/car.{d,e,f,g,h}.png 192x72 / 320x112 / 208x88 / 200x72 / 160x64   taxi, city bus, pickup, estate, city car
"""
import math
import random

from . import core
from .core import box, cyl, sphere, torus, prism, mat, text, PX
from .palette import N, mix

NAMES = {
    'sidewalk': dict(w=256, h=64, tileable='horizontal'),
    'soil': dict(w=256, h=192, tileable='both'),
    'streetlamp': dict(w=64, h=192),
    'tree.a': dict(w=128, h=208),
    'tree.b': dict(w=96, h=224),
    'bench': dict(w=96, h=44),
    'busstop': dict(w=192, h=160),
    'car.a': dict(w=192, h=72),
    'car.b': dict(w=192, h=68),
    'car.c': dict(w=208, h=88),
    'car.d': dict(w=192, h=72),     # taxi
    'car.e': dict(w=320, h=112),    # city bus
    'car.f': dict(w=208, h=88),     # pickup
    'car.g': dict(w=200, h=72),     # estate
    'car.h': dict(w=160, h=64),     # city car
}


# ----------------------------------------------------------------------------- lighting

def _day_lights(w, h, depth_y=-3.0, strength=20.0):
    core.world('#e4ecf3', 0.38)
    core.area_light(w / 2, depth_y, h * 0.95 + 1.0, strength * max(w, 2.0), size=(w + 2.5, 2.0), color='#fff1df', rot=(58, 0, 0), name='key')
    core.sun_light(1.6, rot=(-58, -16, 0), color='#fff0d4', angle=6)


def _finish(w, h, out_path, ss=None, samples=None):
    core.camera_ortho(0, w, 0, h)
    return core.render_to(out_path, int(round(w * PX)), int(round(h * PX)), ss=ss, samples=samples)


# ----------------------------------------------------------------------------- sidewalk

def _build_sidewalk(period=4.0, reps=3):
    """Three periods side by side; the middle one is rendered, so lighting wraps exactly."""
    H = 1.0
    core.reset_scene()
    concrete = mat('#b3aea4', rough=0.85)
    kerb_m = mat('#d3cfc4', rough=0.7)
    kerb_dk = mat('#a39f95', rough=0.8)
    joint = mat('#7d796f', rough=0.95)
    z_slab = 0.40            # top of the front face (kerb moulding starts here)
    z_top = 0.60             # pavement surface level
    D = 1.0
    xs0, xs1 = -period * 0.5, period * (reps + 0.5)
    # core slab
    box(xs0, 0.0, -0.5, xs1, D, z_top, concrete)
    rng = random.Random('sidewalk')
    for p in range(reps):
        ox = p * period
        # front face: slab with a pour joint every 2 tiles and chamfered kerb stones
        for i in range(8):
            x0 = ox + i * 0.5
            c = kerb_m if i % 2 == 0 else mat(mix('#d3cfc4', '#b8b4a8', 0.35), rough=0.7)
            box(x0 + 0.004, -0.06, z_slab, x0 + 0.5 - 0.004, 0.2, z_top - 0.006, c, r=0.025)
        for i in range(2):
            box(ox + i * 2.0 - 0.006, -0.012, 0.0, ox + i * 2.0 + 0.006, 0.0, z_slab, joint)
        box(ox, -0.01, z_slab - 0.012, ox + period, 0.02, z_slab, kerb_dk)
        # pavement flags (2 tiles of 0.5 x 0.5 look), each slightly different in tone
        for j in range(4):
            for i in range(8):
                x0 = ox + i * 0.5 + (0.25 if j % 2 else 0.0)
                x1 = x0 + 0.5
                tone = mix('#c9c4b8', '#b0ab9f', rng.random() * 0.55)
                if (x0 - ox) >= period - 1e-6:
                    x0 -= period; x1 -= period
                xa, xb = x0, min(x1, ox + period)
                # wrap: a flag crossing the period end is drawn as two parts
                parts = [(xa, xb)]
                if x1 > ox + period + 1e-6:
                    parts = [(xa, ox + period)]
                    box(ox, 0.2 + j * 0.2 + 0.006, z_top - 0.002, ox + (x1 - (ox + period)), 0.2 + (j + 1) * 0.2 - 0.006, z_top + 0.004,
                        mat(tone, rough=0.85), r=0.004)
                for (pa, pb) in parts:
                    box(pa + 0.006, 0.2 + j * 0.2 + 0.006, z_top - 0.002, pb - 0.006, 0.2 + (j + 1) * 0.2 - 0.006, z_top + 0.004,
                        mat(tone, rough=0.85), r=0.004)
        # manhole cover and a drain grate (once per period)
        c = cyl(ox + 1.45, 0.6, z_top - 0.001, z_top + 0.012, 0.17, mat('#5d5a54', metal=0.4, rough=0.55), verts=32)
        for k in range(3):
            box(ox + 1.45 - 0.14, 0.6 - 0.006 + (k - 1) * 0.07, z_top + 0.01, ox + 1.45 + 0.14, 0.6 + 0.006 + (k - 1) * 0.07, z_top + 0.016, mat('#3f3d39'))
        for k in range(6):
            box(ox + 3.25 + k * 0.05, 0.2, z_top - 0.002, ox + 3.28 + k * 0.05, 0.38, z_top + 0.008, mat('#403e3a', metal=0.5, rough=0.5))
    _day_lights(period * reps, H, strength=14.0)
    core.warp_scene(period * reps, H, depth=D, inset_x=0.0, inset_b=0.92, inset_t=0.0, x_range=(xs0, xs1))
    return H


def render_sidewalk(out_path, period=4.0):
    _build_sidewalk(period)
    core.camera_ortho(period, 2 * period, 0.0, 1.0)
    return core.render_to(out_path, int(period * PX), PX)


# ----------------------------------------------------------------------------- soil

def _build_soil(period_x=4.0, period_z=3.0):
    core.reset_scene()
    rng = random.Random('soil-v1')
    D = 0.5
    # back plate so nothing is see-through
    box(-period_x * 1.1, D, -period_z * 1.1, period_x * 2.1, D + 0.1, period_z * 2.1, mat('#6b5238', rough=1.0))
    layers = [  # (z top boundary within [0,3), colour, amplitude, k, phase)
        (0.0, '#8b6b4b', 0.07, 2, 0.4),
        (0.52, '#b08c5a', 0.06, 3, 1.1),
        (1.02, '#8c867a', 0.09, 2, 2.0),
        (1.72, '#a98456', 0.06, 4, 0.2),
        (2.22, '#5f4833', 0.07, 2, 1.7),
        (2.68, '#8b6b4b', 0.05, 3, 0.9),
    ]
    step = 0.0625
    nsteps = int(period_x / step)

    def edge(i, x):
        z0, _, a, k, ph = layers[i % len(layers)]
        z = z0 + a * math.sin(2 * math.pi * k * x / period_x + ph)
        return z + (period_z if i >= len(layers) else 0.0)

    for oz in (-1, 0, 1):
        for ox in (-1, 0, 1):
            for si in range(nsteps):
                x = si * step
                for li in range(len(layers)):
                    z_lo = edge(li, x + step / 2)
                    z_hi = edge(li + 1, x + step / 2) if li + 1 < len(layers) else edge(0, x + step / 2) + period_z
                    col = layers[li][1]
                    jit = random.Random('s%d_%d' % (si, li)).uniform(-0.06, 0.06)
                    c = mix(col, '#000000', -jit) if jit < 0 else mix(col, '#ffffff', jit)
                    box(ox * period_x + x, 0.0, oz * period_z + z_lo, ox * period_x + x + step + 0.002, D, oz * period_z + z_hi + 0.004, mat(c, rough=1.0))
    # periodic content, placed on all 9 copies
    items = []
    # pebbles / grit
    for _ in range(170):
        x, z = rng.uniform(0, period_x), rng.uniform(0, period_z)
        r = rng.uniform(0.018, 0.05)
        tone = rng.choice(['#6e5a44', '#a89878', '#c9bba0', '#4a3a2a', '#8c867a', '#b8a888'])
        items.append(('peb', x, z, r, tone))
    # rocks
    for _ in range(11):
        x, z = rng.uniform(0, period_x), rng.uniform(0, period_z)
        r = rng.uniform(0.09, 0.2)
        items.append(('rock', x, z, r, rng.choice(['#8d8f92', '#777a7e', '#a0a2a4', '#9a8f84'])))
    # roots (curved thin cylinders) in the dark topsoil band
    for k in range(5):
        items.append(('root', rng.uniform(0, period_x), 2.45 + rng.uniform(-0.1, 0.1), rng.uniform(0.25, 0.5), '#8c6a43'))
    # a buried boot and a bone for charm
    items.append(('bone', 3.1, 1.28, 0.1, '#e8dfc8'))
    items.append(('bone', 0.65, 2.52, 0.09, '#e0d6bc'))
    for ox in (-1, 0, 1):
        for oz in (-1, 0, 1):
            for it in items:
                kind, x, z, r, col = it
                X, Z_ = x + ox * period_x, z + oz * period_z
                if X < -0.6 or X > period_x * 2 + 0.6 or Z_ < -0.6 or Z_ > period_z * 2 + 0.6:
                    continue
                if kind == 'peb':
                    sphere(X, 0.0, Z_, r, mat(col, rough=1.0), seg=8, scale=(1.3, 0.5, 0.9))
                elif kind == 'rock':
                    s = sphere(X, 0.0, Z_, r, mat(col, rough=0.9), seg=10, scale=(1.35, 0.7, 1.0))
                    s.rotation_euler[1] = (x * 7.3) % 1.0
                    sphere(X + r * 0.2, -0.02, Z_ + r * 0.3, r * 0.55, mat(mix(col, '#ffffff', 0.25), rough=0.9), seg=8, scale=(1.2, 0.5, 0.9))
                elif kind == 'root':
                    cyl(0, 0, 0, r, 0.014, mat(col, rough=0.9), axis='X', verts=6, rot=(0, rng.uniform(-14, 14), 0), pivot=(X, 0.0, Z_)).location = (X, 0.0, Z_)
                elif kind == 'bone':
                    cyl(0, 0, 0, r * 2.2, 0.018, mat(col, rough=0.7), axis='X', verts=8, rot=(0, 18, 0), pivot=(X, -0.04, Z_)).location = (X, -0.04, Z_)
                    for sx in (-1, 1):
                        sphere(X + sx * r * 1.0, -0.04, Z_ + sx * r * 0.34, 0.032, mat(col, rough=0.7))
    # pipes across the full width (periodic: collars every 2 tiles)
    for oz in (-1, 0, 1):
        z = oz * period_z
        c = cyl(0, 0, 0, period_x * 3.2, 0.11, mat('#5b7184', metal=0.5, rough=0.45), axis='X', verts=24)
        c.location = (period_x * 0.5, -0.12, z + 1.4)
        for i in range(-2, 8):
            cyl(0, 0, 0, 0.07, 0.135, mat('#3f4f5e', metal=0.6, rough=0.4), axis='X', verts=24).location = (0.5 + i * 2.0, -0.12, z + 1.4)
        # clay drain pipe with socket joints
        d = cyl(0, 0, 0, period_x * 3.2, 0.075, mat('#b8693f', rough=0.7), axis='X', verts=20)
        d.location = (period_x * 0.5, -0.12, z + 0.52)
        for i in range(-2, 8):
            cyl(0, 0, 0, 0.12, 0.092, mat('#9c5632', rough=0.7), axis='X', verts=20).location = (1.0 + i * 2.0, -0.12, z + 0.52)
        # cable duct (yellow) with a few ties
        cyl(0, 0, 0, period_x * 3.2, 0.04, mat('#d9b13c', rough=0.6), axis='X', verts=12).location = (period_x * 0.5, -0.06, z + 2.0)
    # parallel light only (a sun and a flat sky): no falloff, so the cell tiles in both directions
    core.world('#efe8dc', 0.75)
    core.sun_light(3.2, rot=(-58, -24, 0), color='#fff0d4', angle=5)


def render_soil(out_path, period_x=4.0, period_z=3.0):
    _build_soil(period_x, period_z)
    core.camera_ortho(period_x, 2 * period_x, period_z, 2 * period_z)
    return core.render_to(out_path, int(period_x * PX), int(period_z * PX))


# ----------------------------------------------------------------------------- props

def _build_streetlamp():
    w, h = 1.0, 3.0
    core.reset_scene()
    iron = mat('#3f464d', metal=0.5, rough=0.4)
    iron_hi = mat('#59626b', metal=0.5, rough=0.35)
    gold = mat('#a89055', metal=0.7, rough=0.35)
    px = 0.3
    cyl(px, 0.0, 0.0, 0.08, 0.17, iron, verts=24, r=0.01)
    cyl(px, 0.0, 0.08, 0.42, 0.11, iron, rad2=0.075, verts=24, r=0.01)
    for zz in (0.42, 0.78, 2.7):
        torus(px, 0.0, zz, 0.062, 0.016, iron_hi, axis='Z', seg=20)
    cyl(px, 0.0, 0.42, 2.78, 0.04, iron, rad2=0.03, verts=18)
    box(px - 0.065, -0.012, 0.9, px + 0.065, 0.012, 0.95, iron_hi, r=0.008)           # ladder bar
    # scrolled arm: a quarter-ring then a short rail
    torus(px + 0.14, 0.0, 2.64, 0.14, 0.014, iron_hi, axis='Y', seg=28)
    box(px, -0.012, 2.77, px + 0.5, 0.012, 2.8, iron_hi, r=0.008)
    # lantern head at the end of the arm
    hx = px + 0.5
    cyl(hx, 0.0, 2.76, 2.8, 0.05, iron, verts=18)
    cyl(hx, 0.0, 2.45, 2.74, 0.13, mat('#f3ecd8', rough=0.15, alpha=0.88, spec=0.9), verts=20, rad2=0.1)
    cyl(hx, 0.0, 2.72, 2.82, 0.19, iron, verts=20, rad2=0.1)
    cyl(hx, 0.0, 2.82, 2.94, 0.08, iron, verts=14, rad2=0.014)
    sphere(hx, 0.0, 2.96, 0.03, gold)
    cyl(hx, 0.0, 2.4, 2.46, 0.06, iron, verts=14)
    # hanging flower basket
    cyl(px + 0.14, 0.0, 2.35, 2.62, 0.004, iron)
    sphere(px + 0.14, 0.0, 2.3, 0.09, mat('#6a5a46', rough=0.9), scale=(1, 1, 0.65))
    for i, c in enumerate(('#e88fa6', '#f2c14e', '#ffffff', '#b98bb4', '#f08a6c')):
        a = i * 1.26
        sphere(px + 0.14 + math.cos(a) * 0.06, math.sin(a) * 0.05, 2.38 + (i % 2) * 0.03, 0.035, mat(c, rough=0.6))
    sphere(px + 0.14, 0.0, 2.36, 0.085, mat('#5d9a45', rough=0.8), scale=(1.05, 0.9, 0.5))
    _day_lights(w, h)
    return w, h


def _build_tree_a():
    w, h = 2.0, 3.25
    core.reset_scene()
    bark = mat('#7a5a3e', rough=0.95)
    g1, g2, g3 = mat('#5f9a45', rough=0.8, sheen=0.3), mat('#79b058', rough=0.8, sheen=0.3), mat('#4a8238', rough=0.8, sheen=0.3)
    cx = 1.0
    box(cx - 0.28, -0.2, 0.0, cx + 0.28, 0.2, 0.04, mat('#5a5651', metal=0.4, rough=0.6), r=0.01)      # tree grate
    for i in range(7):
        box(cx - 0.26 + i * 0.087, -0.2, 0.04, cx - 0.24 + i * 0.087, 0.2, 0.05, mat('#3d3a36', metal=0.5))
    cyl(cx, 0.0, 0.04, 1.35, 0.1, bark, rad2=0.06, verts=14)
    cyl(cx - 0.08, 0.0, 1.2, 1.85, 0.05, bark, rad2=0.03, verts=10, rot=(0, 24, 0), pivot=(cx - 0.05, 0, 1.2))
    cyl(cx + 0.08, 0.0, 1.2, 1.95, 0.05, bark, rad2=0.03, verts=10, rot=(0, -26, 0), pivot=(cx + 0.05, 0, 1.2))
    blobs = [(0.0, 2.15, 0.56, g1), (-0.42, 1.95, 0.42, g3), (0.44, 2.0, 0.45, g2), (-0.2, 2.55, 0.4, g2), (0.25, 2.6, 0.38, g1),
             (-0.58, 2.35, 0.3, g1), (0.6, 2.4, 0.3, g3), (0.0, 2.85, 0.28, g2), (-0.3, 1.75, 0.26, g2), (0.32, 1.75, 0.27, g1)]
    for dx, z, r, m in blobs:
        sphere(cx + dx, 0.0 + (0.05 if m is g3 else 0.0), z, r, m, seg=18, scale=(1.0, 0.85, 0.92))
    rng = random.Random('tree.a')
    for _ in range(26):
        a = rng.uniform(0, 2 * math.pi)
        d = rng.uniform(0.2, 0.62)
        sphere(cx + math.cos(a) * d * 1.05, -0.18, 2.3 + math.sin(a) * d * 0.62, rng.uniform(0.06, 0.1), rng.choice((g2, g1)), seg=8)
    _day_lights(w, h)
    return w, h


def _build_tree_b():
    w, h = 1.5, 3.5
    core.reset_scene()
    bark = mat('#6f5238', rough=0.95)
    cx = 0.75
    cyl(cx, 0.0, 0.0, 0.7, 0.07, bark, rad2=0.05, verts=12)
    cols = ['#3f7a4a', '#4e8d56', '#386f46', '#5b9b5f', '#3f7a4a']
    tiers = [(0.45, 1.25, 0.62), (0.95, 1.8, 0.52), (1.45, 2.35, 0.43), (1.95, 2.85, 0.34), (2.45, 3.4, 0.24)]
    for i, (z0, z1, r) in enumerate(tiers):
        cyl(cx, 0.0, z0, z1, r, mat(cols[i], rough=0.85, sheen=0.3), rad2=0.02, verts=22)
        torus(cx, 0.0, z0 + 0.01, r * 0.97, 0.03, mat(mix(cols[i], '#000000', 0.15), rough=0.9), axis='Z', seg=22)
    # a few lighter tufts so the silhouette is not a perfect cone
    rng = random.Random('tree.b')
    for _ in range(14):
        z = rng.uniform(0.6, 2.7)
        rr = 0.62 - (z - 0.45) * 0.19
        side = rng.choice((-1, 1))
        sphere(cx + side * max(rr * 0.8, 0.1), -0.05, z, rng.uniform(0.05, 0.09), mat(rng.choice(cols[1:4]), rough=0.9), seg=8)
    _day_lights(w, h)
    return w, h


def _build_bench():
    w, h = 1.5, 0.69
    core.reset_scene()
    iron = mat('#3a4046', metal=0.5, rough=0.45)
    wood = mat('#9a6b43', rough=0.6, coat=0.1)
    wood2 = mat('#85593a', rough=0.6)
    for sx in (0.14, 1.36):
        box(sx - 0.03, -0.14, 0.0, sx + 0.03, 0.14, 0.08, iron, r=0.01)
        box(sx - 0.02, -0.12, 0.08, sx + 0.02, 0.12, 0.35, iron, r=0.01)
        box(sx - 0.03, -0.14, 0.34, sx + 0.03, 0.14, 0.38, iron, r=0.01)
        box(sx - 0.02, 0.10, 0.38, sx + 0.02, 0.14, 0.62, iron, r=0.01, rot=(0, 0, 0))
        torus(sx, 0.0, 0.5, 0.1, 0.012, iron, axis='Y', seg=20)          # decorative scroll
        cyl(sx, 0.0, 0.34, 0.45, 0.014, iron)
    for i in range(4):
        box(0.1, -0.14 + i * 0.07, 0.38, 1.4, -0.14 + i * 0.07 + 0.06, 0.42, wood if i % 2 else wood2, r=0.008)
    for i in range(3):
        box(0.1, 0.13, 0.42 + i * 0.07, 1.4, 0.17, 0.42 + i * 0.07 + 0.055, wood if i % 2 == 0 else wood2, r=0.008, rot=(-8, 0, 0))
    box(0.1, 0.1, 0.38, 1.4, 0.13, 0.47, iron, r=0.005)
    _day_lights(w, h)
    return w, h


def _build_busstop():
    w, h = 3.0, 2.5
    core.reset_scene()
    frame = mat('#4c555e', metal=0.5, rough=0.4)
    glass = mat('#cfe6ee', rough=0.05, spec=0.9, alpha=0.22)
    roof = mat('#d5d9dc', rough=0.5)
    accent = mat('#d9503c', rough=0.5)
    # shelter: posts, roof with overhang, glass back + end panels, bench, timetable
    for x in (0.12, 2.18):
        box(x - 0.035, -0.02, 0.0, x + 0.035, 0.05, 2.15, frame, r=0.01)
    box(0.0, -0.28, 2.15, 2.3, 0.35, 2.28, roof, r=0.025)
    box(0.0, -0.285, 2.25, 2.3, -0.2, 2.3, accent, r=0.01)
    box(0.04, 0.3, 0.16, 2.26, 0.34, 2.15, glass)
    box(0.05, -0.2, 0.2, 0.12, 0.3, 2.1, glass)
    for x in (0.7, 1.4):
        box(x - 0.015, 0.28, 0.16, x + 0.015, 0.34, 2.15, frame)
    box(0.04, 0.3, 0.16, 2.26, 0.34, 0.19, frame)
    box(0.04, 0.3, 1.1, 2.26, 0.34, 1.13, frame)
    # bench inside
    box(0.35, 0.08, 0.34, 1.75, 0.3, 0.38, mat('#8a6a48', rough=0.6), r=0.01)
    for x in (0.4, 1.7):
        box(x - 0.02, 0.1, 0.0, x + 0.02, 0.28, 0.34, frame)
    # timetable board on the right post + ad panel on the end
    box(1.55, -0.08, 1.15, 2.12, -0.03, 1.95, mat('#f1efe9', rough=0.6), r=0.01)
    box(1.55, -0.085, 1.82, 2.12, -0.08, 1.95, accent)
    for i in range(6):
        box(1.62, -0.09, 1.2 + i * 0.1, 2.05 - (i % 3) * 0.1, -0.085, 1.23 + i * 0.1, mat('#6a6e72'))
    sphere(0.45, -0.02, 1.55, 0.12, mat('#f2c14e', rough=0.5), scale=(1, 0.2, 1))
    # litter bin
    cyl(2.45, 0.0, 0.0, 0.62, 0.13, mat('#4a6a58', rough=0.5), verts=18, r=0.015)
    cyl(2.45, 0.0, 0.62, 0.68, 0.14, frame, verts=18)
    # round bus-stop pole sign
    cyl(2.8, 0.0, 0.0, 2.15, 0.028, frame, verts=14)
    cyl(0, 0, 0, 0.04, 0.2, mat('#d9503c', rough=0.45), axis='Y', verts=32).location = (2.8, -0.04, 2.2)
    cyl(0, 0, 0, 0.045, 0.15, mat('#f4f1ea', rough=0.45), axis='Y', verts=32).location = (2.8, -0.065, 2.2)
    box(2.72, -0.09, 2.14, 2.88, -0.07, 2.26, mat('#d9503c', rough=0.45), r=0.02)
    box(2.74, -0.1, 2.2, 2.78, -0.09, 2.24, mat('#f4f1ea'))
    box(2.82, -0.1, 2.2, 2.86, -0.09, 2.24, mat('#f4f1ea'))
    _day_lights(w, h)
    return w, h


def _wheel(x, z, r):
    t = cyl(0, 0, 0, 0.17, r, mat('#25272b', rough=0.85), axis='Y', verts=28, r=0.02)
    t.location = (x, 0.0, z)
    cyl(0, 0, 0, 0.175, r * 0.62, mat('#c9ced3', metal=0.8, rough=0.3), axis='Y', verts=22).location = (x, -0.012, z)
    cyl(0, 0, 0, 0.18, r * 0.2, mat('#6a7077', metal=0.7, rough=0.35), axis='Y', verts=12).location = (x, -0.02, z)
    for i in range(5):
        a = i * 72
        box(x - 0.012, -0.03, z, x + 0.012, -0.015, z + r * 0.58, mat('#9aa1a8', metal=0.8, rough=0.3), rot=(0, a, 0), pivot=(x, -0.02, z))


def _car(body_col, profile, windows, wheels, length, height, style, trim_col='#3c4046', roof_extra=None):
    core.reset_scene()
    paint = mat(body_col, rough=0.28, coat=0.8)
    paint_dk = mat(mix(body_col, '#000000', 0.18), rough=0.3, coat=0.6)
    glass = mat('#2f3d4c', rough=0.08, spec=0.9)
    trim = mat(trim_col, rough=0.6)
    # lower sill + body profile extruded in y, with a visible dark wheel well per wheel
    prism(profile, 0.0, 0.55, paint, r=0.05)
    # windows slightly proud of the body side
    for poly in windows:
        prism(poly, -0.015, 0.0, glass, r=0.008)
    for (x, z, r) in wheels:
        cyl(0, 0, 0, 0.1, r * 1.38, mat('#16181a', rough=0.9), axis='Y', verts=28).location = (x, -0.02, z)
        _wheel(x, z, r)
    # bumpers + lights + sill trim + door handle shutdown
    zb = 0.16
    box(0.0, -0.02, 0.17, 0.09, 0.57, 0.34, trim, r=0.04)
    box(length - 0.09, -0.02, 0.17, length, 0.57, 0.34, trim, r=0.04)
    box(0.12, -0.02, 0.16, length - 0.12, 0.0, 0.21, paint_dk, r=0.012)
    box(length - 0.05, -0.03, 0.4, length + 0.0, 0.12, 0.52, mat('#fdf6d8', rough=0.15, emit='#fff2c0', emit_strength=0.3), r=0.02)
    box(0.0, -0.03, 0.4, 0.05, 0.12, 0.5, mat('#c8402f', rough=0.2), r=0.02)
    return paint, paint_dk, glass, trim


def _build_car_a():
    L, H = 3.0, 1.125
    prof = [(0.04, 0.2), (0.04, 0.58), (0.14, 0.74), (0.82, 0.8), (1.22, 1.1), (1.98, 1.1), (2.34, 0.82), (2.88, 0.7), (2.96, 0.5), (2.92, 0.2)]
    wins = [[(1.0, 0.82), (1.28, 1.04), (1.54, 1.04), (1.54, 0.82)], [(1.62, 0.82), (1.62, 1.04), (1.95, 1.04), (2.2, 0.82)]]
    paint, dk, glass, trim = _car('#c4684f', prof, wins, [(0.66, 0.235, 0.215), (2.3, 0.235, 0.215)], L, H, 'hatch')
    box(1.568, -0.02, 0.2, 1.6, 0.0, 1.06, dk)
    box(1.04, -0.02, 0.5, 1.2, 0.0, 0.54, mat('#e8e2d6', metal=0.6, rough=0.3), r=0.005)   # handle
    box(1.9, -0.02, 0.5, 2.06, 0.0, 0.54, mat('#e8e2d6', metal=0.6, rough=0.3), r=0.005)
    _day_lights(L, H)
    return L, H


def _build_car_b():
    L, H = 3.0, 1.06
    prof = [(0.03, 0.2), (0.03, 0.6), (0.2, 0.76), (0.9, 0.78), (1.3, 1.04), (1.9, 1.04), (2.26, 0.82), (2.9, 0.72), (2.97, 0.5), (2.94, 0.2)]
    wins = [[(1.06, 0.82), (1.34, 0.98), (1.52, 0.98), (1.52, 0.82)], [(1.6, 0.82), (1.6, 0.98), (1.88, 0.98), (2.12, 0.82)]]
    paint, dk, glass, trim = _car('#6f93b5', prof, wins, [(0.7, 0.225, 0.205), (2.3, 0.225, 0.205)], L, H, 'saloon')
    box(1.54, -0.02, 0.2, 1.57, 0.0, 1.0, dk)
    box(1.08, -0.02, 0.5, 1.26, 0.0, 0.54, mat('#e8e2d6', metal=0.6, rough=0.3), r=0.005)
    box(1.88, -0.02, 0.5, 2.06, 0.0, 0.54, mat('#e8e2d6', metal=0.6, rough=0.3), r=0.005)
    # taxi-style roof light, off (neutral)
    box(1.45, 0.2, 1.04, 1.8, 0.4, 1.12, mat('#f4f1ea', rough=0.4), r=0.02)
    _day_lights(L, H)
    return L, H


def _build_car_c():
    L, H = 3.25, 1.375
    prof = [(0.04, 0.22), (0.04, 1.22), (0.14, 1.3), (2.2, 1.3), (2.72, 0.9), (3.14, 0.8), (3.2, 0.5), (3.18, 0.22)]
    wins = [[(0.2, 0.86), (0.2, 1.18), (0.9, 1.18), (0.9, 0.86)], [(1.05, 0.86), (1.05, 1.18), (1.75, 1.18), (1.75, 0.86)], [(2.05, 0.86), (2.05, 1.18), (2.2, 1.18), (2.62, 0.86)]]
    paint, dk, glass, trim = _car('#d6cfbd', prof, wins, [(0.72, 0.245, 0.225), (2.5, 0.245, 0.225)], L, H, 'van')
    box(0.96, -0.02, 0.24, 0.99, 0.0, 1.22, dk)
    box(1.8, -0.02, 0.24, 1.83, 0.0, 1.22, dk)
    box(1.1, -0.02, 0.62, 1.3, 0.0, 0.66, mat('#e8e2d6', metal=0.6, rough=0.3), r=0.005)
    box(0.12, -0.03, 0.25, 3.12, 0.0, 0.36, mat('#6a8aa4', rough=0.4, coat=0.5), r=0.01)    # livery stripe
    box(0.3, 0.1, 1.3, 2.0, 0.5, 1.37, trim, r=0.02)                                         # roof rack
    for x in (0.4, 1.0, 1.6):
        box(x - 0.015, 0.1, 1.3, x + 0.015, 0.5, 1.4, trim)
    box(0.3, 0.1, 1.4, 2.0, 0.14, 1.43, trim)
    _day_lights(L, H)
    return L, H


def _build_car_d():
    """Taxi: saloon body in cab yellow with a checker band and a roof sign."""
    L, H = 3.0, 1.18
    prof = [(0.03, 0.2), (0.03, 0.6), (0.2, 0.76), (0.9, 0.78), (1.3, 1.04), (1.9, 1.04), (2.26, 0.82), (2.9, 0.72), (2.97, 0.5), (2.94, 0.2)]
    wins = [[(1.06, 0.82), (1.34, 0.98), (1.52, 0.98), (1.52, 0.82)], [(1.6, 0.82), (1.6, 0.98), (1.88, 0.98), (2.12, 0.82)]]
    paint, dk, glass, trim = _car('#dcae38', prof, wins, [(0.7, 0.225, 0.205), (2.3, 0.225, 0.205)], L, H, 'saloon')
    box(1.54, -0.02, 0.2, 1.57, 0.0, 1.0, dk)
    box(1.08, -0.02, 0.5, 1.26, 0.0, 0.54, mat('#e8e2d6', metal=0.6, rough=0.3), r=0.005)
    box(1.88, -0.02, 0.5, 2.06, 0.0, 0.54, mat('#e8e2d6', metal=0.6, rough=0.3), r=0.005)
    ink, pale = mat('#26282b', rough=0.5), mat('#f1eee4', rough=0.5)
    for i in range(18):                                   # checker band along the doors
        x = 0.34 + i * 0.14
        box(x, -0.025, 0.58, x + 0.07, -0.0, 0.64, ink if i % 2 == 0 else pale)
        box(x + 0.07, -0.025, 0.64, x + 0.14, -0.0, 0.7, ink if i % 2 == 0 else pale)
    box(1.45, 0.17, 1.04, 1.85, 0.4, 1.17, mat('#f4f1ea', rough=0.4), r=0.02)        # roof sign
    box(1.5, 0.15, 1.08, 1.8, 0.17, 1.14, mat('#2a2d31', rough=0.5))
    _day_lights(L, H)
    return L, H


def _build_car_e():
    """City bus: long single-decker, teal with a cream waist band, glazed door at the front (right)."""
    L, H = 5.0, 1.72
    prof = [(0.04, 0.3), (0.04, 1.5), (0.16, 1.66), (4.78, 1.66), (4.94, 1.5), (4.98, 0.62), (4.94, 0.3)]
    wins = []
    x = 0.3
    while x + 0.5 < 3.75:
        wins.append([(x, 0.98), (x, 1.46), (x + 0.5, 1.46), (x + 0.5, 0.98)])
        x += 0.58
    wins.append([(3.95, 0.5), (3.95, 1.46), (4.3, 1.46), (4.3, 0.5)])                 # door leaf
    wins.append([(4.38, 0.5), (4.38, 1.46), (4.72, 1.46), (4.72, 0.5)])
    wins.append([(4.78, 1.0), (4.78, 1.5), (4.9, 1.5), (4.94, 1.0)])                  # windscreen edge
    paint, dk, glass, trim = _car('#4c8f86', prof, wins, [(1.0, 0.3, 0.28), (4.0, 0.3, 0.28)], L, H, 'bus')
    cream = mat('#ece3cc', rough=0.45, coat=0.4)
    box(0.12, -0.03, 0.62, 4.9, 0.0, 0.8, cream, r=0.01)                              # waist band
    box(3.9, -0.03, 0.42, 3.93, 0.0, 1.5, dk)                                          # door gaps
    box(4.34, -0.03, 0.42, 4.37, 0.0, 1.5, dk)
    box(4.74, -0.03, 0.42, 4.77, 0.0, 1.5, dk)
    for i in range(3):                                                                 # roof vents
        box(0.8 + i * 1.2, 0.15, 1.66, 1.5 + i * 1.2, 0.4, 1.74, trim, r=0.03)
    box(4.4, -0.03, 1.5, 4.9, 0.0, 1.62, mat('#2a2d31', rough=0.5))                    # destination blind
    box(4.45, -0.035, 1.53, 4.85, -0.01, 1.59, mat('#e8c04a', rough=0.5))
    _day_lights(L, H)
    return L, H


def _build_car_f():
    """Pickup: terracotta-red crew cab, open load bed with crates."""
    L, H = 3.25, 1.375
    prof = [(0.04, 0.22), (0.04, 0.86), (1.5, 0.88), (1.58, 1.26), (1.72, 1.33), (2.28, 1.33), (2.55, 0.98), (3.15, 0.9), (3.22, 0.5), (3.18, 0.22)]
    wins = [[(1.7, 0.94), (1.76, 1.24), (2.0, 1.24), (2.0, 0.94)], [(2.06, 0.94), (2.06, 1.24), (2.26, 1.24), (2.46, 0.94)]]
    paint, dk, glass, trim = _car('#46607a', prof, wins, [(0.7, 0.25, 0.23), (2.55, 0.25, 0.23)], L, H, 'pickup', trim_col='#3c4046')
    box(1.99, -0.02, 0.24, 2.02, 0.0, 1.2, dk)
    box(1.78, -0.02, 0.62, 1.94, 0.0, 0.66, mat('#e8e2d6', metal=0.6, rough=0.3), r=0.005)
    # load bed: rails, crates and a coil of rope
    box(0.08, 0.02, 0.86, 1.46, 0.53, 0.92, dk, r=0.01)
    wood = mat('#b58b5a', rough=0.7)
    box(0.25, 0.1, 0.92, 0.8, 0.45, 1.3, wood, r=0.015)
    box(0.9, 0.1, 0.92, 1.35, 0.45, 1.14, mat('#9a7448', rough=0.7), r=0.015)
    for z in (1.05, 1.2):
        box(0.25, -0.005, z, 0.8, 0.0, z + 0.025, mat('#7a5a38', rough=0.8))
    box(0.1, -0.02, 0.3, 3.15, 0.0, 0.34, dk)
    _day_lights(L, H)
    return L, H


def _build_car_g():
    """Estate wagon: sage green, long roof with rails and a tailgate."""
    L, H = 3.125, 1.2
    prof = [(0.04, 0.2), (0.04, 1.0), (0.14, 1.1), (1.9, 1.12), (2.3, 0.84), (2.98, 0.74), (3.06, 0.5), (3.02, 0.2)]
    wins = [[(0.2, 0.84), (0.2, 1.04), (0.95, 1.04), (0.95, 0.84)], [(1.05, 0.84), (1.05, 1.04), (1.8, 1.04), (2.1, 0.84)]]
    paint, dk, glass, trim = _car('#7f9c68', prof, wins, [(0.7, 0.235, 0.215), (2.45, 0.235, 0.215)], L, H, 'estate')
    box(0.98, -0.02, 0.2, 1.01, 0.0, 1.05, dk)
    box(1.76, -0.02, 0.2, 1.79, 0.0, 1.05, dk)
    for x in (1.1, 1.82):
        box(x, -0.02, 0.5, x + 0.16, 0.0, 0.54, mat('#e8e2d6', metal=0.6, rough=0.3), r=0.005)
    box(0.2, 0.08, 1.12, 1.9, 0.16, 1.16, trim, r=0.01)                                # roof rails
    box(0.2, 0.4, 1.12, 1.9, 0.48, 1.16, trim, r=0.01)
    for x in (0.5, 1.5):
        box(x, 0.08, 1.12, x + 0.04, 0.48, 1.2, trim)
    _day_lights(L, H)
    return L, H


def _build_car_h():
    """City car: short and tall-ish, lilac."""
    L, H = 2.5, 1.0
    prof = [(0.04, 0.2), (0.04, 0.62), (0.14, 0.74), (0.5, 0.8), (0.8, 1.0), (1.6, 1.0), (1.9, 0.8), (2.4, 0.7), (2.46, 0.5), (2.42, 0.2)]
    wins = [[(0.62, 0.84), (0.88, 0.97), (1.2, 0.97), (1.2, 0.84)], [(1.28, 0.84), (1.28, 0.97), (1.58, 0.97), (1.78, 0.84)]]
    paint, dk, glass, trim = _car('#9680b0', prof, wins, [(0.58, 0.22, 0.2), (1.95, 0.22, 0.2)], L, H, 'mini')
    box(1.24, -0.02, 0.2, 1.27, 0.0, 0.96, dk)
    box(0.88, -0.02, 0.5, 1.04, 0.0, 0.54, mat('#e8e2d6', metal=0.6, rough=0.3), r=0.005)
    box(1.44, -0.02, 0.5, 1.6, 0.0, 0.54, mat('#e8e2d6', metal=0.6, rough=0.3), r=0.005)
    box(0.8, 0.0, 1.0, 1.6, 0.55, 1.03, mat('#e8e2d6', rough=0.5), r=0.01)             # pale roof
    _day_lights(L, H)
    return L, H


BUILDERS = {
    'streetlamp': _build_streetlamp, 'tree.a': _build_tree_a, 'tree.b': _build_tree_b,
    'bench': _build_bench, 'busstop': _build_busstop,
    'car.a': _build_car_a, 'car.b': _build_car_b, 'car.c': _build_car_c,
    'car.d': _build_car_d, 'car.e': _build_car_e, 'car.f': _build_car_f, 'car.g': _build_car_g, 'car.h': _build_car_h,
}


def render_prop(name, out_path):
    spec = NAMES[name]
    wt, ht = BUILDERS[name]()
    # canvas is the sprite size in tiles; the model sits at the origin (bottom-left)
    w, h = spec['w'] / PX, spec['h'] / PX
    core.camera_ortho(0, w, 0, h)
    return core.render_to(out_path, spec['w'], spec['h'])


def render(name, out_path):
    if name == 'sidewalk':
        return render_sidewalk(out_path)
    if name == 'soil':
        return render_soil(out_path)
    return render_prop(name, out_path)
