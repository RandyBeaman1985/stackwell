"""3D Stackwell wordmark + emblem, rendered transparent (~1024 px wide)."""
import math
import os

import bpy

from . import core
from .core import box, cyl, sphere, mat, text
from .palette import N

FONT = '/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf'


def render_logo(out_path, width=1024, height=400):
    core.reset_scene()
    font = FONT if os.path.exists(FONT) else None
    # emblem: three stacked rounded blocks (a little tower) with lit windows
    cols = [('#5b7a99', 0.0), ('#d49a3a', 1.0), ('#8a4f86', 2.0)]
    ex = -3.05
    for i, (c, k) in enumerate(cols):
        w = 1.25 - i * 0.18
        z0 = -0.95 + i * 0.66
        box(ex - w / 2, -0.35, z0, ex + w / 2, 0.35, z0 + 0.6, mat(c, rough=0.35, coat=0.6), r=0.12)
        for j in range(3 - (i == 2)):
            n = 3 - (i == 2)
            wx = ex - w / 2 + (j + 0.5) * w / n
            box(wx - 0.09, -0.37, z0 + 0.2, wx + 0.09, -0.34, z0 + 0.42,
                mat('#ffe7a8', emit='#ffd27a', emit_strength=2.5), r=0.02)
    # beacon on top
    cyl(ex, 0, 1.03, 1.1, 0.22, mat(N['brass'], metal=0.8, rough=0.25), r=0.02)
    sphere(ex, 0, 1.28, 0.17, mat('#ffd27a', emit='#ffc04a', emit_strength=2.0))
    cyl(ex, 0, 1.42, 1.55, 0.16, mat(N['brass'], metal=0.8, rough=0.25), rad2=0.02)
    # wordmark
    t = text('Stackwell', -2.15, 0.0, -0.08, 1.45, mat('#263456', rough=0.3, coat=0.8), align='LEFT',
             extrude=0.18, bevel=0.035, font=font, valign='CENTER')
    t.data.space_character = 0.98
    # accent underline swoosh in the family colours
    accents = ['#5b7a99', '#d49a3a', '#8a4f86', '#d9503c', '#3fb592', '#5da843', '#5f6f7e']
    for i, c in enumerate(accents):
        box(-2.1 + i * 0.86, -0.15, -0.92, -2.1 + i * 0.86 + 0.78, 0.15, -0.78, mat(c, rough=0.4, coat=0.5), r=0.06)
    core.world('#eef2f6', 0.8)
    core.area_light(-1.0, -6.0, 4.0, 900, size=(8, 4), color='#fff4e6', rot=(60, 0, -10))
    core.area_light(5.0, -3.0, 0.0, 200, size=(3, 3), color='#dfe8ff', rot=(80, 0, 60))
    # orthographic camera framed on the content's bounding box, a hair below eye level
    from mathutils import Vector
    bpy.context.view_layer.update()
    xs, zs = [], []
    for ob in bpy.context.scene.objects:
        if ob.type in ('MESH', 'FONT', 'CURVE'):
            for c in ob.bound_box:
                v = ob.matrix_world @ Vector(c)
                xs.append(v.x); zs.append(v.z)
    x0, x1, z0, z1 = min(xs), max(xs), min(zs), max(zs)
    margin = 0.06
    bw, bh = (x1 - x0) * (1 + 2 * margin), (z1 - z0) * (1 + 2 * margin)
    scale = max(bw, bh * width / height)
    cd = bpy.data.cameras.new('cam')
    cd.type = 'ORTHO'
    cd.ortho_scale = scale
    cam = bpy.data.objects.new('cam', cd)
    cam.location = ((x0 + x1) / 2, -20, (z0 + z1) / 2)
    cam.rotation_euler = (math.radians(90), 0, 0)
    bpy.context.scene.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    return core.render_to(out_path, width, height, ss=2, samples=96)
