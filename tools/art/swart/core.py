"""Core helpers: scene reset, render settings, materials, primitives, warp, camera, PNG IO.

Coordinate system for every sprite scene (1 Blender unit = 1 tile = 64 px):
    x: 0..W  left to right (W = tiles)
    z: 0..H  bottom to top (H = 3 * floors)
    y: 0..D  depth into the screen (camera sits at -y looking toward +y)
"""
import math
import os
import random

import bmesh
import bpy
import numpy as np

from .palette import hex_rgb

PX = 64                     # pixels per Blender unit (per tile)
FLOOR_H = 3.0               # one floor = 192 px
T_WALL = 6 / PX             # side wall cut thickness (each side of each room)
C_TOP = 8 / PX              # ceiling cut band at the top of each floor
S_SLAB = 14 / PX            # slab cut band at the bottom of each floor (incl. 2px lip)
LIP = 2 / PX
DEPTH = 1.5                 # room depth (back wall plane)
FLOOR_Z = S_SLAB            # interior floor level

# Shallow-diorama warp: the back of the box is inset so inner side walls, floor and
# ceiling show as thin trapezoids even with a straight-on orthographic camera.
INSET_X = 12 / PX
INSET_BOTTOM = 22 / PX
INSET_TOP = 10 / PX

SETTINGS = {
    'quick': False,
    'ss': 2,               # supersampling factor (render at ss x, box-downsample)
    'samples': 64,
    'cache': None,         # temp dir
}

_MAT_CACHE = {}
TAG = {'shell': False}      # objects created while TAG['shell'] is set are not furniture-scaled


# --------------------------------------------------------------------------- scene

def reset_scene():
    """Remove every datablock we create so each sprite starts from a clean scene."""
    _MAT_CACHE.clear()
    scene = bpy.context.scene
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.materials, bpy.data.lights,
                 bpy.data.cameras, bpy.data.curves, bpy.data.images, bpy.data.node_groups):
        ids = [i for i in coll if not (coll is bpy.data.images and i.name in ('Render Result', 'Viewer Node'))]
        if ids:
            bpy.data.batch_remove(ids)
    for c in list(scene.collection.children):
        bpy.data.collections.remove(c)
    for w in list(bpy.data.worlds):
        bpy.data.worlds.remove(w)
    return scene


def setup_render(width_px, height_px, samples=None, transparent=True):
    scene = bpy.context.scene
    r = scene.render
    r.engine = 'CYCLES'
    r.resolution_x = int(width_px)
    r.resolution_y = int(height_px)
    r.resolution_percentage = 100
    r.pixel_aspect_x = r.pixel_aspect_y = 1
    r.film_transparent = transparent
    r.image_settings.file_format = 'PNG'
    r.image_settings.color_mode = 'RGBA'
    r.image_settings.color_depth = '8'
    r.use_border = False
    r.use_persistent_data = False
    cy = scene.cycles
    cy.device = 'GPU'
    cy.samples = samples or SETTINGS['samples']
    cy.use_adaptive_sampling = True
    cy.adaptive_threshold = 0.02
    cy.use_denoising = True
    try:
        cy.denoiser = 'OPENIMAGEDENOISE'
    except Exception:
        pass
    cy.max_bounces = 6
    cy.diffuse_bounces = 3
    cy.glossy_bounces = 2
    cy.transmission_bounces = 2
    cy.transparent_max_bounces = 8
    cy.pixel_filter_type = 'BLACKMAN_HARRIS'
    cy.filter_width = 1.2
    cy.sample_clamp_indirect = 4.0
    vs = scene.view_settings
    vs.view_transform = 'Standard'
    vs.look = 'None'
    vs.exposure = 0.0
    vs.gamma = 1.0
    scene.display_settings.display_device = 'sRGB'
    scene.sequencer_colorspace_settings.name = 'sRGB'
    return scene


def enable_gpu():
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = (d.type == 'METAL')
        return any(d.use for d in prefs.devices)
    except Exception as e:  # pragma: no cover
        print('GPU setup failed, using CPU:', e)
        return False


# --------------------------------------------------------------------------- materials

def _principled(mat):
    nt = mat.node_tree
    p = nt.nodes.get('Principled BSDF')
    if p is None:
        nt.nodes.clear()
        p = nt.nodes.new('ShaderNodeBsdfPrincipled')
        out = nt.nodes.new('ShaderNodeOutputMaterial')
        nt.links.new(p.outputs[0], out.inputs[0])
    return p


def mat(color, rough=0.62, metal=0.0, emit=None, emit_strength=0.0, alpha=1.0, sheen=0.0,
        coat=0.0, spec=0.35, name=None):
    """Cached Principled material. `color` is sRGB hex."""
    key = (color, round(rough, 3), metal, emit, round(emit_strength, 3), alpha, sheen, coat, spec)
    m = _MAT_CACHE.get(key)
    if m is not None:
        return m
    m = bpy.data.materials.new(name or ('m_' + color.lstrip('#')))
    p = _principled(m)
    p.inputs['Base Color'].default_value = (*hex_rgb(color), 1.0)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    p.inputs['Specular IOR Level'].default_value = spec
    if sheen:
        p.inputs['Sheen Weight'].default_value = sheen
    if coat:
        p.inputs['Coat Weight'].default_value = coat
        p.inputs['Coat Roughness'].default_value = 0.15
    if emit:
        p.inputs['Emission Color'].default_value = (*hex_rgb(emit), 1.0)
        p.inputs['Emission Strength'].default_value = emit_strength
    if alpha < 1.0:
        p.inputs['Alpha'].default_value = alpha
        try:
            m.surface_render_method = 'BLENDED'
        except Exception:
            pass
    m.diffuse_color = (*hex_rgb(color), 1.0)
    _MAT_CACHE[key] = m
    return m


def emit_mat(color, strength=1.0):
    """Pure emission (unlit) material: exact sRGB output at strength 1 with Standard view."""
    key = ('EMIT', color, strength)
    m = _MAT_CACHE.get(key)
    if m is not None:
        return m
    m = bpy.data.materials.new('e_' + color.lstrip('#'))
    nt = m.node_tree
    nt.nodes.clear()
    e = nt.nodes.new('ShaderNodeEmission')
    e.inputs['Color'].default_value = (*hex_rgb(color), 1.0)
    e.inputs['Strength'].default_value = strength
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    nt.links.new(e.outputs[0], out.inputs[0])
    _MAT_CACHE[key] = m
    return m


def glass_mat(tint='#cfe8f2', alpha=0.28, glow=None, glow_strength=0.0):
    """See-through window pane: partially transparent so the renderer's sky shows."""
    key = ('GLASS', tint, alpha, glow, glow_strength)
    m = _MAT_CACHE.get(key)
    if m is not None:
        return m
    m = bpy.data.materials.new('glass')
    p = _principled(m)
    p.inputs['Base Color'].default_value = (*hex_rgb(tint), 1.0)
    p.inputs['Roughness'].default_value = 0.08
    p.inputs['Alpha'].default_value = alpha
    p.inputs['Specular IOR Level'].default_value = 0.6
    if glow:
        p.inputs['Emission Color'].default_value = (*hex_rgb(glow), 1.0)
        p.inputs['Emission Strength'].default_value = glow_strength
    try:
        m.surface_render_method = 'BLENDED'
    except Exception:
        pass
    _MAT_CACHE[key] = m
    return m


# --------------------------------------------------------------------------- objects

def _link(obj):
    bpy.context.scene.collection.objects.link(obj)
    if TAG['shell']:
        obj['shell'] = 1
    return obj


def _obj_from_bm(bm, name, material):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    if material is not None:
        me.materials.append(material)
    return _link(ob)


def _bevel(ob, r, seg=3, smooth=True):
    if r and r > 0:
        mod = ob.modifiers.new('bev', 'BEVEL')
        mod.width = r
        mod.segments = seg
        mod.limit_method = 'ANGLE'
        mod.angle_limit = math.radians(40)
        mod.harden_normals = smooth
        mod.miter_outer = 'MITER_ARC'
        mod.use_clamp_overlap = True
        if smooth:
            for p in ob.data.polygons:
                p.use_smooth = True
    return ob


def box(x0, y0, z0, x1, y1, z1, material, r=0.0, seg=3, name='box', rot=None, pivot=None):
    """Axis-aligned box between two corners, optional bevel radius r, optional rotation
    (rx, ry, rz) in degrees about `pivot` (defaults to box centre)."""
    if x1 < x0: x0, x1 = x1, x0
    if y1 < y0: y0, y1 = y1, y0
    if z1 < z0: z0, z1 = z1, z0
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    sx, sy, sz = max(x1 - x0, 1e-4), max(y1 - y0, 1e-4), max(z1 - z0, 1e-4)
    for v in bm.verts:
        v.co.x *= sx; v.co.y *= sy; v.co.z *= sz
    ob = _obj_from_bm(bm, name, material)
    cx, cy, cz = (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2
    ob.location = (cx, cy, cz)
    r = min(r, sx / 2.05, sy / 2.05, sz / 2.05) if r else 0
    _bevel(ob, r, seg)
    if rot:
        _rotate(ob, rot, pivot)
    return ob


def _rotate(ob, rot, pivot=None):
    from mathutils import Euler, Matrix, Vector
    e = Euler(tuple(math.radians(a) for a in rot), 'XYZ')
    piv = Vector(pivot) if pivot is not None else ob.location.copy()
    m = Matrix.Translation(piv) @ e.to_matrix().to_4x4() @ Matrix.Translation(-piv)
    # matrix_basis is computed from loc/rot/scale right away (matrix_world may be stale
    # until the next depsgraph update)
    ob.matrix_world = m @ ob.matrix_basis
    return ob


def cyl(cx, cy, z0, z1, rad, material, verts=20, r=0.0, name='cyl', axis='Z', rad2=None, rot=None, pivot=None):
    """Cylinder (or cone if rad2 given). axis Z: from z0..z1 at (cx,cy).
    axis X: cx..? -> uses (z0,z1) as x range, (cx,cy) as (y,z) centre. axis Y likewise."""
    bm = bmesh.new()
    depth = abs(z1 - z0)
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=verts,
                          radius1=rad, radius2=rad if rad2 is None else rad2, depth=max(depth, 1e-4))
    ob = _obj_from_bm(bm, name, material)
    mid = (z0 + z1) / 2
    if axis == 'Z':
        ob.location = (cx, cy, mid)
    elif axis == 'X':
        ob.rotation_euler = (0, math.radians(90), 0)
        ob.location = (mid, cx, cy)
    else:
        ob.rotation_euler = (math.radians(90), 0, 0)
        ob.location = (cx, mid, cy)
    for p in ob.data.polygons:
        p.use_smooth = True
    if r:
        _bevel(ob, min(r, rad * 0.45, depth * 0.45), 2)
    if rot:
        bpy.context.view_layer.update()
        _rotate(ob, rot, pivot)
    return ob


def beam_mat(color, strength=3.0, alpha=0.2, power=1.6):
    """Volumetric-looking light-shaft material for `beam()` cones: emission whose opacity fades
    along the cone (full at the source end, nothing at the far end, via generated Z) and toward
    the silhouette edges (|N.I|^power), so the shaft has soft falloff instead of a flat shape."""
    key = ('BEAM', color, round(strength, 3), round(alpha, 3), power)
    m = _MAT_CACHE.get(key)
    if m is not None:
        return m
    m = bpy.data.materials.new('beam_' + color.lstrip('#'))
    nt = m.node_tree
    nt.nodes.clear()
    N_ = nt.nodes
    em = N_.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = (*hex_rgb(color), 1.0)
    em.inputs['Strength'].default_value = strength
    tr = N_.new('ShaderNodeBsdfTransparent')
    mix_ = N_.new('ShaderNodeMixShader')
    out = N_.new('ShaderNodeOutputMaterial')
    geo = N_.new('ShaderNodeNewGeometry')
    dot = N_.new('ShaderNodeVectorMath'); dot.operation = 'DOT_PRODUCT'
    ab = N_.new('ShaderNodeMath'); ab.operation = 'ABSOLUTE'
    pw = N_.new('ShaderNodeMath'); pw.operation = 'POWER'; pw.inputs[1].default_value = power
    tc = N_.new('ShaderNodeTexCoord')
    sep = N_.new('ShaderNodeSeparateXYZ')
    ramp = N_.new('ShaderNodeMapRange')
    ramp.inputs[1].default_value = 0.0
    ramp.inputs[2].default_value = 1.0
    ramp.interpolation_type = 'SMOOTHSTEP'
    pw2 = N_.new('ShaderNodeMath'); pw2.operation = 'POWER'; pw2.inputs[1].default_value = 1.3
    mul = N_.new('ShaderNodeMath'); mul.operation = 'MULTIPLY'
    mul2 = N_.new('ShaderNodeMath'); mul2.operation = 'MULTIPLY'; mul2.inputs[1].default_value = alpha
    L = nt.links.new
    L(geo.outputs['Normal'], dot.inputs[0]); L(geo.outputs['Incoming'], dot.inputs[1])
    L(dot.outputs['Value'], ab.inputs[0]); L(ab.outputs[0], pw.inputs[0])
    L(tc.outputs['Generated'], sep.inputs[0]); L(sep.outputs['Z'], ramp.inputs[0]); L(ramp.outputs[0], pw2.inputs[0])
    L(pw.outputs[0], mul.inputs[0]); L(pw2.outputs[0], mul.inputs[1])
    L(mul.outputs[0], mul2.inputs[0])
    L(mul2.outputs[0], mix_.inputs[0])
    L(tr.outputs[0], mix_.inputs[1]); L(em.outputs[0], mix_.inputs[2])
    L(mix_.outputs[0], out.inputs[0])
    try:
        m.surface_render_method = 'BLENDED'
    except Exception:
        pass
    m.diffuse_color = (*hex_rgb(color), 0.2)
    _MAT_CACHE[key] = m
    return m


def beam(xa, za, xb, zb, y, r_a, r_b, material, verts=20):
    """Light-shaft cone from the point (xa, za) (radius r_a) to (xb, zb) (radius r_b) at depth y.
    Casts no shadows; use with a low-alpha emissive material."""
    L = math.hypot(xb - xa, zb - za)
    ang = math.degrees(math.atan2(xa - xb, za - zb))       # tilt of the b->a axis from +Z about Y
    mx, mz = (xa + xb) / 2, (za + zb) / 2
    ob = cyl(mx, y, mz - L / 2, mz + L / 2, r_b, material, verts=verts, rad2=r_a, rot=(0, ang, 0), pivot=(mx, y, mz), name='beam')
    ob['noshadow'] = 1
    ob.visible_shadow = False
    return ob


def sphere(cx, cy, cz, rad, material, seg=16, scale=(1, 1, 1), name='sph'):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=max(8, seg // 2), radius=rad)
    ob = _obj_from_bm(bm, name, material)
    ob.location = (cx, cy, cz)
    ob.scale = scale
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


def torus(cx, cy, cz, R, r, material, axis='Y', seg=24, name='tor'):
    bm = bmesh.new()
    # build torus manually
    rings, sides = seg, 10
    verts = []
    for i in range(rings):
        a = 2 * math.pi * i / rings
        row = []
        for j in range(sides):
            b = 2 * math.pi * j / sides
            x = (R + r * math.cos(b)) * math.cos(a)
            y = (R + r * math.cos(b)) * math.sin(a)
            z = r * math.sin(b)
            row.append(bm.verts.new((x, y, z)))
        verts.append(row)
    for i in range(rings):
        for j in range(sides):
            bm.faces.new((verts[i][j], verts[(i + 1) % rings][j], verts[(i + 1) % rings][(j + 1) % sides], verts[i][(j + 1) % sides]))
    ob = _obj_from_bm(bm, name, material)
    if axis == 'Y':
        ob.rotation_euler = (math.radians(90), 0, 0)
    elif axis == 'X':
        ob.rotation_euler = (0, math.radians(90), 0)
    ob.location = (cx, cy, cz)
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


def prism(points_xz, y0, y1, material, r=0.0, name='prism'):
    """Extrude a 2D polygon in the x/z plane between depths y0..y1 (polygon CCW in x,z)."""
    bm = bmesh.new()
    front = [bm.verts.new((x, y0, z)) for x, z in points_xz]
    back = [bm.verts.new((x, y1, z)) for x, z in points_xz]
    n = len(points_xz)
    bm.faces.new(list(reversed(front)))
    bm.faces.new(back)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((front[i], front[j], back[j], back[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = _obj_from_bm(bm, name, material)
    _bevel(ob, r, 2)
    return ob


def text(s, x, y, z, size, material, align='CENTER', extrude=0.01, bevel=0.0, font=None,
         name='txt', rot=(90, 0, 0), valign='CENTER'):
    cu = bpy.data.curves.new(name, 'FONT')
    cu.body = s
    cu.size = size
    cu.extrude = extrude
    cu.bevel_depth = bevel
    cu.bevel_resolution = 2
    cu.align_x = align
    cu.align_y = valign
    if font:
        try:
            cu.font = bpy.data.fonts.load(font, check_existing=True)
        except Exception:
            pass
    ob = bpy.data.objects.new(name, cu)
    ob.data.materials.append(material)
    ob.location = (x, y, z)
    ob.rotation_euler = tuple(math.radians(a) for a in rot)
    return _link(ob)


def point_light(x, y, z, energy, color='#ffffff', radius=0.1, name='pt'):
    l = bpy.data.lights.new(name, 'POINT')
    l.energy = energy
    l.color = hex_rgb(color)
    l.shadow_soft_size = radius
    ob = bpy.data.objects.new(name, l)
    ob.location = (x, y, z)
    return _link(ob)


def area_light(x, y, z, energy, size=(1, 1), color='#ffffff', rot=(0, 0, 0), name='area', spread=180):
    l = bpy.data.lights.new(name, 'AREA')
    l.energy = energy
    l.color = hex_rgb(color)
    l.shape = 'RECTANGLE'
    l.size, l.size_y = size
    l.spread = math.radians(spread)
    ob = bpy.data.objects.new(name, l)
    ob.location = (x, y, z)
    ob.rotation_euler = tuple(math.radians(a) for a in rot)
    return _link(ob)


def sun_light(energy, rot, color='#ffffff', angle=8, name='sun'):
    l = bpy.data.lights.new(name, 'SUN')
    l.energy = energy
    l.color = hex_rgb(color)
    l.angle = math.radians(angle)
    ob = bpy.data.objects.new(name, l)
    ob.rotation_euler = tuple(math.radians(a) for a in rot)
    return _link(ob)


def world(color='#ffffff', strength=1.0):
    w = bpy.data.worlds.new('world')
    nt = w.node_tree
    bg = nt.nodes.get('Background')
    if bg is None:
        bg = nt.nodes.new('ShaderNodeBackground')
        out = nt.nodes.get('World Output') or nt.nodes.new('ShaderNodeOutputWorld')
        nt.links.new(bg.outputs[0], out.inputs[0])
    bg.inputs['Color'].default_value = (*hex_rgb(color), 1.0)
    bg.inputs['Strength'].default_value = strength
    bpy.context.scene.world = w
    return w


def camera_ortho(x0, x1, z0, z1, name='cam'):
    """Orthographic camera looking +y framing exactly the rectangle [x0,x1] x [z0,z1]."""
    cd = bpy.data.cameras.new(name)
    cd.type = 'ORTHO'
    w, h = x1 - x0, z1 - z0
    cd.ortho_scale = max(w, h)
    cd.sensor_fit = 'AUTO'
    cd.clip_start = 0.01
    cd.clip_end = 200
    ob = bpy.data.objects.new(name, cd)
    ob.location = ((x0 + x1) / 2, -50.0, (z0 + z1) / 2)
    ob.rotation_euler = (math.radians(90), 0, 0)
    _link(ob)
    bpy.context.scene.camera = ob
    return ob


# --------------------------------------------------------------------------- warp

def warp_scene(W, H, depth=DEPTH, inset_x=INSET_X, inset_b=INSET_BOTTOM, inset_t=INSET_TOP, x_range=None):
    """Bake every mesh/curve/text object (modifiers applied) and apply the diorama warp:
    content at depth y is mapped into a rectangle inset by (inset * y/depth) so the back
    of the box is slightly smaller than the front opening. Front plane (y<=0) untouched.
    x_range: optional (xa, xb) range to inset against (default 0..W)."""
    xa, xb = x_range if x_range else (0.0, W)
    dg = bpy.context.evaluated_depsgraph_get()
    objs = [o for o in bpy.context.scene.objects if o.type in ('MESH', 'CURVE', 'FONT')]
    for ob in objs:
        if ob.get('nowarp'):
            continue
        ev = ob.evaluated_get(dg)
        me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=dg)
        mw = np.array(ob.matrix_world)
        n = len(me.vertices)
        if n:
            co = np.empty(n * 3, dtype=np.float64)
            me.vertices.foreach_get('co', co)
            co = co.reshape(n, 3)
            co = co @ mw[:3, :3].T + mw[:3, 3]
            co = _warp_points(co, xa, xb, H, depth, inset_x, inset_b, inset_t)
            me.vertices.foreach_set('co', co.reshape(-1).astype(np.float32))
            me.update()
        mats = [s.material for s in ob.material_slots]
        new = bpy.data.objects.new(ob.name + '_w', me)
        if ob.get('shell'):
            new['shell'] = 1
        if ob.get('noshadow'):
            new['noshadow'] = 1
            new.visible_shadow = False
            new.visible_glossy = False
        if not me.materials and mats:
            for m_ in mats:
                me.materials.append(m_)
        _link(new)
        bpy.data.objects.remove(ob)
    for ob in [o for o in bpy.context.scene.objects if o.type == 'LIGHT']:
        p = np.array([list(ob.location)])
        ob.location = tuple(_warp_points(p, xa, xb, H, depth, inset_x, inset_b, inset_t)[0])


def _warp_points(co, xa, xb, H, depth, ix, ib, it):
    t = np.clip(co[:, 1] / depth, 0.0, 1.2)
    out = co.copy()
    W = xb - xa
    if ix:
        i = ix * t
        out[:, 0] = xa + i + (co[:, 0] - xa) * (W - 2 * i) / W
    ibt = ib * t
    itt = it * t
    out[:, 2] = ibt + co[:, 2] * (H - ibt - itt) / H
    return out


# --------------------------------------------------------------------------- render + PNG IO

def cache_dir():
    d = SETTINGS['cache']
    os.makedirs(d, exist_ok=True)
    return d


def render_to(path, w_px, h_px, ss=None, samples=None, post=None):
    """Render current scene (camera already framed) to `path` at exactly w_px x h_px.
    Renders at ss x and box-downsamples (premultiplied) for clean edges.
    `post(arr)` may modify the final float RGBA array (top-to-bottom rows) in place."""
    ss = ss or SETTINGS['ss']
    setup_render(w_px * ss, h_px * ss, samples=samples)
    tmp = os.path.join(cache_dir(), '_render_%d.png' % os.getpid())
    bpy.context.scene.render.filepath = tmp
    bpy.ops.render.render(write_still=True)
    arr = load_png(tmp)
    try:
        os.remove(tmp)
    except OSError:
        pass
    if ss > 1:
        arr = downsample(arr, ss)
    if post:
        post(arr)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    save_png(path, arr)
    return arr


def load_png(path):
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return a.reshape(h, w, 4)[::-1].copy()


def save_png(path, arr):
    h, w = arr.shape[:2]
    img = bpy.data.images.new('_save', w, h, alpha=True)
    img.alpha_mode = 'STRAIGHT'
    q = np.clip(np.round(arr * 255.0) / 255.0, 0, 1).astype(np.float32)
    img.pixels.foreach_set(q[::-1].reshape(-1))
    img.filepath_raw = path
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)


def downsample(arr, f):
    h, w = arr.shape[0] // f, arr.shape[1] // f
    a = arr[:h * f, :w * f]
    pm = a.copy()
    pm[..., :3] *= pm[..., 3:4]
    pm = pm.reshape(h, f, w, f, 4).mean(axis=(1, 3))
    out = pm.copy()
    al = out[..., 3:4]
    out[..., :3] = np.where(al > 1e-6, pm[..., :3] / np.maximum(al, 1e-6), 0)
    return out


def resize(arr, nw, nh):
    """High quality area/triangle resample (premultiplied alpha), any scale."""
    pm = arr.copy()
    pm[..., :3] *= pm[..., 3:4]
    h, w = arr.shape[:2]
    Ry = _resample_matrix(h, nh)
    Rx = _resample_matrix(w, nw)
    out = np.einsum('ij,jkc->ikc', Ry, pm)
    out = np.einsum('kj,ijc->ikc', Rx, out)
    al = out[..., 3:4]
    res = out.copy()
    res[..., :3] = np.where(al > 1e-6, out[..., :3] / np.maximum(al, 1e-6), 0)
    return np.clip(res, 0, 1)


def _resample_matrix(n_in, n_out):
    scale = n_in / n_out
    support = max(1.0, scale)
    M = np.zeros((n_out, n_in), dtype=np.float32)
    for i in range(n_out):
        c = (i + 0.5) * scale
        lo = int(math.floor(c - support)); hi = int(math.ceil(c + support))
        ws = []
        for j in range(lo, hi + 1):
            d = abs((j + 0.5) - c) / support
            wgt = max(0.0, 1.0 - d)
            if wgt > 0:
                ws.append((min(max(j, 0), n_in - 1), wgt))
        tot = sum(w_ for _, w_ in ws) or 1.0
        for j, w_ in ws:
            M[i, j] += w_ / tot
    return M


def srgb01(hexcol):
    h = hexcol.lstrip('#')
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)], dtype=np.float32)


def rng_for(*key):
    return random.Random('|'.join(str(k) for k in key))


def scale_furniture(k, z0):
    """Scale every non-shell object by k about the floor line (0, 0, z0)."""
    from mathutils import Matrix
    if abs(k - 1.0) < 1e-6:
        return
    bpy.context.view_layer.update()
    m = Matrix.Translation((0, 0, z0)) @ Matrix.Scale(k, 4) @ Matrix.Translation((0, 0, -z0))
    for ob in list(bpy.context.scene.objects):
        if ob.type in ('MESH', 'CURVE', 'FONT') and not ob.get('shell'):
            ob.matrix_world = m @ ob.matrix_world
    bpy.context.view_layer.update()
