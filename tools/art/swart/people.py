"""People sprite sheets: 8-frame walk + 2-frame idle in one row, 32x56 px per frame.

Figures face right (the game mirrors them for walking left), shown three-quarter so
both legs and the face read. Clothing is neutral light grey (renderer tints it);
skin, hair, shoes and props keep their colours. Feet touch the bottom edge.
"""
import math
import os

import bpy

from . import core, compose
from .core import box, cyl, sphere, mat, emit_mat
from .palette import N, mix

FW, FH = 32, 56
FRAMES_WALK = 8
FRAMES_IDLE = 2
U = 1.0 / 64          # 1 px in BU at 64 px/BU (frame = 0.5 x 0.875 BU)

CLOTH = '#c8c8c8'
CLOTH2 = '#b2b2b2'    # trousers / skirt: a touch darker grey so shirt and legs separate

ROLES = {
    #            skin          hair          hair style  extra
    'worker':   (N['skin1'], N['hair1'], 'short', 'briefcase'),
    'resident': (N['skin3'], N['hair4'], 'bun', 'tote'),
    'guest':    (N['skin2'], N['hair3'], 'bob', 'suitcase'),
    'visitor':  (N['skin4'], N['hair4'], 'curly', 'shopping'),
    'cleaner':  (N['skin2'], N['hair2'], 'cap', 'bucket'),
    'guard':    (N['skin3'], N['hair1'], 'peaked', 'radio'),
    'porter':   (N['skin1'], N['hair5'], 'pillbox', 'box'),
}


class Rig:
    """Builds a posed figure. Units: BU; feet at z=0, figure centred at x=0.25."""

    def __init__(self, role):
        self.role = role
        self.skin, self.hair, self.style, self.extra = ROLES[role]
        self.m_cloth = mat(CLOTH, rough=0.85, sheen=0.2)
        self.m_cloth2 = mat(CLOTH2, rough=0.85, sheen=0.2)
        self.m_skin = mat(self.skin, rough=0.6)
        self.m_hair = mat(self.hair, rough=0.7)
        self.m_shoe = mat('#2e2a2a', rough=0.5)
        self.m_eye = mat('#1b1b22', rough=0.3)

    def limb(self, top, length, rad, angle_deg, m, end=None, end_m=None, y=0.0, rad2=None):
        """Capsule hanging down from `top` (x, z) rotated by angle (positive = swing forward)."""
        a = math.radians(angle_deg)
        dx, dz = math.sin(a) * length, -math.cos(a) * length
        x0, z0 = top
        x1, z1 = x0 + dx, z0 + dz
        mx, mz = (x0 + x1) / 2, (z0 + z1) / 2
        c = cyl(0, 0, -length / 2, length / 2, rad, m, verts=10, rad2=rad2)
        c.location = (mx, y, mz)
        c.rotation_euler = (0, -a, 0)
        sphere(x0, y, z0, rad, m, seg=10)
        sphere(x1, y, z1, rad2 if rad2 else rad, m, seg=10)
        if end:
            end(x1, z1, y, a)
        return (x1, z1)

    def build(self, phase, idle=False, t=0):
        """phase: walk cycle phase 0..1. idle: standing pose (t = idle frame index)."""
        cx = 0.25
        s = math.sin(2 * math.pi * phase)
        c2 = math.cos(4 * math.pi * phase)
        if idle:
            leg, arm, lean = 0.0, 3.0 * t, 0.0
            hip_z = 0.3 + (0.006 if t else 0.0)
        else:
            leg, arm, lean = 26.0 * s, 24.0 * s, 4.0
            # planted foot stays on the ground: hip height follows the stride
            hip_z = 0.03 + 0.27 * math.cos(math.radians(leg)) + 0.008 * max(0.0, -c2)
        # legs (far leg first, slightly behind)
        foot_l = 0.025
        for side, sign, yy in (('far', -1, 0.04), ('near', 1, -0.04)):
            ang = leg * sign
            knee = max(0.0, -ang) * 0.5 if not idle else 0.0
            def shoe(x, z, y, a):
                box(x - 0.035, y - 0.035, z - 0.03, x + 0.065, y + 0.035, z + 0.02, self.m_shoe, r=0.015)
            self.limb((cx + 0.0, hip_z), 0.27, 0.05, ang, self.m_cloth2, end=shoe, y=yy * 1.2, rad2=0.044)
        # torso (rounded), slight forward lean
        tm = self.m_cloth
        torso = box(cx - 0.1, -0.085, hip_z - 0.04, cx + 0.1, 0.085, hip_z + 0.26, tm, r=0.07)
        torso.rotation_euler = (0, math.radians(lean), 0)
        if self.role in ('resident', 'guest'):
            # skirt / coat flare
            cyl(cx, 0, hip_z - 0.1, hip_z + 0.04, 0.11, self.m_cloth2, rad2=0.085, verts=14)
        # neck + head
        hz = hip_z + 0.4
        cyl(cx + 0.01, 0, hip_z + 0.22, hip_z + 0.3, 0.03, self.m_skin)
        head = sphere(cx + 0.015, 0, hz, 0.118, self.m_skin, seg=18, scale=(1.0, 1.0, 1.04))
        # face: eyes, nose and cheeks on the facing side (pushed out of the head surface)
        for ey in (-0.055, 0.025):
            sphere(cx + 0.118, ey, hz + 0.015, 0.02, self.m_eye, seg=8, scale=(0.6, 1.0, 1.2))
        sphere(cx + 0.135, -0.02, hz - 0.02, 0.02, self.m_skin, seg=8)
        sphere(cx + 0.1, -0.08, hz - 0.035, 0.018, mat(mix(self.skin, '#e8707a', 0.35), rough=0.6), seg=8)
        self.hair_style(cx + 0.015, hz)
        # arms
        shoulder = (cx + 0.0, hip_z + 0.22)
        def hand(x, z, y, a):
            sphere(x, y, z, 0.036, self.m_skin, seg=10)
        for side, sign, yy in (('far', 1, 0.09), ('near', -1, -0.09)):
            a = arm * sign
            self.limb(shoulder, 0.22, 0.038, a, tm, end=hand, y=yy * 1.15, rad2=0.034)
        self.props(cx, hip_z, arm, idle)

    def hair_style(self, x, z):
        h = self.m_hair
        st = self.style
        if st == 'short':
            sphere(x - 0.045, 0, z + 0.045, 0.12, h, seg=16, scale=(1.0, 1.02, 0.85))
        elif st == 'bun':
            sphere(x - 0.045, 0, z + 0.045, 0.121, h, seg=16, scale=(1.0, 1.02, 0.88))
            sphere(x - 0.09, 0, z + 0.1, 0.05, h, seg=12)
        elif st == 'bob':
            sphere(x - 0.05, 0, z + 0.02, 0.125, h, seg=16, scale=(1.0, 1.05, 1.0))
        elif st == 'curly':
            for dx, dz in ((-0.06, 0.04), (0.0, 0.065), (-0.09, -0.02), (0.05, 0.05), (-0.04, 0.075)):
                sphere(x + dx, 0, z + dz, 0.065, h, seg=10)
        elif st == 'cap':
            sphere(x - 0.035, 0, z + 0.045, 0.121, self.m_cloth, seg=16, scale=(1.0, 1.02, 0.8))
            box(x + 0.04, -0.07, z + 0.03, x + 0.16, 0.07, z + 0.05, self.m_cloth, r=0.01)
        elif st == 'peaked':
            sphere(x - 0.045, 0, z + 0.035, 0.12, h, seg=16, scale=(1.0, 1.02, 0.8))
            cyl(x - 0.01, 0, z + 0.06, z + 0.13, 0.12, self.m_cloth, verts=16, rad2=0.13)
            box(x + 0.05, -0.08, z + 0.05, x + 0.17, 0.08, z + 0.07, mat('#2e2f36', rough=0.3), r=0.01)
            sphere(x + 0.1, -0.02, z + 0.1, 0.02, mat(N['brass'], metal=0.7, rough=0.3), seg=8)
        elif st == 'pillbox':
            sphere(x - 0.045, 0, z + 0.035, 0.12, h, seg=16, scale=(1.0, 1.02, 0.8))
            cyl(x, 0, z + 0.07, z + 0.15, 0.075, self.m_cloth, verts=16, r=0.01)
            cyl(x, 0, z + 0.07, z + 0.09, 0.078, mat(N['brass'], metal=0.6, rough=0.3), verts=16)

    def props(self, cx, hip_z, arm, idle):
        e = self.extra
        # where the near hand ends up
        a = math.radians(-arm)
        hx = cx + math.sin(a) * 0.25
        hz = hip_z + 0.22 - math.cos(a) * 0.25
        if e == 'briefcase':
            box(hx - 0.07, -0.13, hz - 0.13, hx + 0.07, -0.1, hz - 0.03, mat('#6e4630', rough=0.5), r=0.015)
        elif e == 'tote':
            box(cx - 0.12, -0.12, hip_z - 0.02, cx - 0.02, -0.09, hip_z + 0.12, mat('#d49a3a', rough=0.8), r=0.02)
        elif e == 'suitcase':
            # rolling case trailing behind
            bx = cx - 0.16
            box(bx - 0.06, 0.02, 0.02, bx + 0.06, 0.1, 0.24, mat('#8a4f86', rough=0.4, coat=0.5), r=0.02)
            cyl(bx, 0.06, 0.0, 0.03, 0.02, mat('#2e2a2a'))
            box(bx + 0.02, 0.05, 0.24, bx + 0.03, 0.07, 0.38, mat('#2e2a2a'))
        elif e == 'shopping':
            box(hx - 0.06, -0.13, hz - 0.15, hx + 0.06, -0.1, hz - 0.03, mat('#3fb592', rough=0.7), r=0.012)
        elif e == 'bucket':
            cyl(hx, -0.12, hz - 0.12, hz - 0.03, 0.05, mat('#3aa6a0', rough=0.4), rad2=0.06)
        elif e == 'radio':
            box(cx + 0.06, -0.09, hip_z + 0.13, cx + 0.09, -0.07, hip_z + 0.2, mat('#2e2f36'), r=0.006)
            sphere(cx + 0.03, -0.075, hip_z + 0.19, 0.018, mat(N['brass'], metal=0.7), seg=8)
        elif e == 'box':
            box(cx + 0.04, -0.1, hip_z + 0.06, cx + 0.2, 0.1, hip_z + 0.2, mat('#c98a5a', rough=0.8), r=0.01)


def render_sheet(role, out_path, ss=4):
    frames = []
    seq = [(i / FRAMES_WALK, False, 0) for i in range(FRAMES_WALK)] + [(0.0, True, t) for t in range(FRAMES_IDLE)]
    for phase, idle, t in seq:
        core.reset_scene()
        rig = Rig(role)
        rig.build(phase, idle=idle, t=t)
        # three-quarter turn toward the viewer, facing right
        bpy.context.view_layer.update()
        from mathutils import Matrix
        m = Matrix.Translation((0.25, 0, 0)) @ Matrix.Rotation(math.radians(-28), 4, 'Z') @ Matrix.Translation((-0.25, 0, 0))
        for o in bpy.context.scene.objects:
            if o.type == 'MESH':
                o.matrix_world = m @ o.matrix_world
        core.world('#e8edf2', 0.7)
        core.area_light(-0.6, -2.0, 1.6, 9.0, size=(1.5, 1.5), color='#fff4e6', rot=(55, 0, -20))
        core.area_light(1.2, -1.0, 0.8, 2.0, size=(1, 1), color='#dfe8ff', rot=(70, 0, 40))
        core.camera_ortho(0, FW * U, 0, FH * U)
        tmp = core.cache_dir() + '/_person_%d.png' % os.getpid()
        a = core.render_to(tmp, FW, FH, ss=ss, samples=32)
        frames.append(a)
    sheet = compose.canvas(FW * len(frames), FH)
    for i, a in enumerate(frames):
        sheet[:, i * FW:(i + 1) * FW] = a
    core.save_png(out_path, sheet)
    return sheet
