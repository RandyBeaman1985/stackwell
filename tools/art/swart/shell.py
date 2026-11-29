"""Room shell: slab, ceiling, side walls, back wall with window openings, and the
flat cut-face ("poche") frame that makes every sprite tile seamlessly."""
import numpy as np

from . import core
from .core import box, mat, emit_mat, glass_mat, T_WALL, C_TOP, S_SLAB, LIP, DEPTH, FLOOR_Z, PX
from .palette import N, mix

BACK_T = 0.12


def wall_with_openings(x0, x1, z0, z1, y0, y1, material, openings, name='wall'):
    """Solid wall rectangle minus rectangular openings (x0,x1,z0,z1). Openings must not overlap."""
    xs = sorted({x0, x1} | {o[0] for o in openings} | {o[1] for o in openings})
    xs = [x for x in xs if x0 <= x <= x1]
    parts = []
    for a, b in zip(xs, xs[1:]):
        if b - a < 1e-6:
            continue
        mid = (a + b) / 2
        holes = sorted([(o[2], o[3]) for o in openings if o[0] <= mid <= o[1]])
        z = z0
        for h0, h1 in holes:
            if h0 > z + 1e-6:
                parts.append(box(a, y0, z, b, y1, h0, material, name=name))
            z = max(z, h1)
        if z < z1 - 1e-6:
            parts.append(box(a, y0, z, b, y1, z1, material, name=name))
    return parts


class Shell:
    """Builds the standard shell. Exposes useful coordinates for builders."""

    def __init__(self, W, floors=1, wall='#eeeeee', floor='#a08060', floor_kind='wood',
                 ceiling=N['ceiling'], side_walls=True, depth=DEPTH, accent=None,
                 wainscot=None, skirting=None):
        self.W = W
        self.floors = floors
        self.H = core.FLOOR_H * floors
        self.D = depth
        self.wall = wall
        self.floor_col = floor
        self.floor_kind = floor_kind
        self.ceiling = ceiling
        self.side_walls = side_walls
        self.accent = accent
        self.wainscot = wainscot
        self.skirting = skirting or mix(wall, '#000000', 0.25)
        self.x0 = T_WALL if side_walls else 0.0
        self.x1 = W - T_WALL if side_walls else W
        self.z0 = FLOOR_Z
        self.z1 = self.H - C_TOP

    # ---------------------------------------------------------------- pieces
    def build(self, windows=(), state='day', glass_alpha=0.28, ceiling_lights=None, wall_mat=None,
              back_detail=True):
        core.TAG['shell'] = True
        try:
            return self._build(windows, state, glass_alpha, wall_mat, back_detail)
        finally:
            core.TAG['shell'] = False

    def _build(self, windows, state, glass_alpha, wall_mat, back_detail):
        W, H, D = self.W, self.H, self.D
        wm = wall_mat or mat(self.wall, rough=0.9, spec=0.2)
        # floor slab (top surface visible as the receding floor band)
        self.build_floor()
        # ceiling slab
        box(-0.05, -0.02, self.z1, W + 0.05, D + 0.2, H + 0.05, mat(self.ceiling, rough=0.9), name='ceiling')
        # side walls
        if self.side_walls:
            box(-0.02, -0.02, 0, T_WALL, D + 0.2, H, wm, name='wallL')
            box(W - T_WALL, -0.02, 0, W + 0.02, D + 0.2, H, wm, name='wallR')
        # back wall with openings
        ops = [tuple(w[:4]) for w in windows]
        wall_with_openings(-0.05, W + 0.05, 0, H, D, D + BACK_T, wm, ops, name='back')
        if back_detail:
            self.build_skirting(ops)
        for w in windows:
            self.window(*w[:4], state=state, alpha=glass_alpha, style=(w[4] if len(w) > 4 else 'mullion'))
        return self

    def build_floor(self):
        W, D = self.W, self.D
        fk = self.floor_kind
        base = mat(self.floor_col, rough=0.55 if fk in ('tile', 'stone', 'polished') else 0.8, spec=0.3)
        box(-0.05, -0.02, 0, W + 0.05, D + 0.2, FLOOR_Z, base, name='slab')
        if fk == 'wood':
            # plank strips running into the depth: alternate tone stripes
            dk = mat(mix(self.floor_col, '#000000', 0.12), rough=0.75)
            x = 0.0
            i = 0
            while x < W:
                if i % 2 == 0:
                    box(x, 0.0, FLOOR_Z - 0.002, min(x + 0.18, W), D + 0.1, FLOOR_Z + 0.0015, dk, name='plank')
                x += 0.36
                i += 1
        elif fk == 'tile':
            dk = mat(mix(self.floor_col, '#000000', 0.08), rough=0.5)
            ty = 0.0
            j = 0
            while ty < D:
                x = 0.0 if j % 2 == 0 else 0.5
                while x < W:
                    box(x, ty, FLOOR_Z - 0.002, min(x + 0.5, W), min(ty + 0.375, D + 0.1), FLOOR_Z + 0.0015, dk, name='tile')
                    x += 1.0
                ty += 0.375
                j += 1
        elif fk == 'carpet':
            pass
        elif fk == 'stripe':
            ln = mat('#f2c14e', rough=0.7)
            box(0, 0.25, FLOOR_Z - 0.002, W, 0.33, FLOOR_Z + 0.002, ln, name='line')

    def build_skirting(self, ops):
        W, D = self.W, self.D
        sk = mat(self.skirting, rough=0.7)
        # skirting along back wall (split around floor-level openings)
        low_ops = [o for o in ops if o[2] <= FLOOR_Z + 0.1]
        segs = [(0, W)]
        for o in low_ops:
            nsegs = []
            for a, b in segs:
                if o[1] <= a or o[0] >= b:
                    nsegs.append((a, b))
                else:
                    if o[0] > a: nsegs.append((a, o[0]))
                    if o[1] < b: nsegs.append((o[1], b))
            segs = nsegs
        for a, b in segs:
            box(a, D - 0.04, FLOOR_Z, b, D, FLOOR_Z + 0.08, sk, name='skirt')
        if self.wainscot:
            wc = mat(self.wainscot, rough=0.8)
            for a, b in segs:
                # wainscot panel below window sills
                zt = FLOOR_Z + 0.62
                parts = [(a, b)]
                for o in ops:
                    if o[2] < zt:
                        np_ = []
                        for pa, pb in parts:
                            if o[1] <= pa or o[0] >= pb:
                                np_.append((pa, pb))
                            else:
                                if o[0] > pa: np_.append((pa, o[0]))
                                if o[1] < pb: np_.append((o[1], pb))
                        parts = np_
                for pa, pb in parts:
                    box(pa, D - 0.03, FLOOR_Z + 0.08, pb, D, zt, wc, name='wains')
                    box(pa, D - 0.05, zt - 0.01, pb, D, zt + 0.03, sk, name='rail')

    def window(self, x0, x1, z0, z1, state='day', alpha=0.28, style='mullion'):
        D = self.D
        fr = mat('#f4f1ea' if style != 'dark' else '#4a4f57', rough=0.5)
        t = 0.05
        y0, y1 = D - 0.03, D + BACK_T + 0.01
        # frame
        box(x0 - t, y0, z0 - t, x1 + t, y1, z0, fr, r=0.01, name='wf')
        box(x0 - t, y0, z1, x1 + t, y1, z1 + t, fr, r=0.01, name='wf')
        box(x0 - t, y0, z0, x0, y1, z1, fr, name='wf')
        box(x1, y0, z0, x1 + t, y1, z1, fr, name='wf')
        # sill
        if z0 > FLOOR_Z + 0.2:
            box(x0 - t * 2, D - 0.12, z0 - t - 0.035, x1 + t * 2, D + 0.02, z0 - t, fr, r=0.012, name='sill')
        # mullions
        n = max(1, int(round((x1 - x0) / 0.9)))
        if style in ('mullion', 'dark'):
            for i in range(1, n):
                x = x0 + (x1 - x0) * i / n
                box(x - 0.018, D + 0.02, z0, x + 0.018, D + 0.08, z1, fr, name='mul')
            if z1 - z0 > 1.2:
                zt = z1 - (z1 - z0) * 0.28
                box(x0, D + 0.02, zt - 0.015, x1, D + 0.08, zt + 0.015, fr, name='mul')
        # glass pane (see-through: the game's sky shows behind)
        if state == 'night':
            # dark outside: tinted, see-through, with a faint warm reflection of the room
            g = glass_mat('#3a4560', alpha=alpha + 0.1, glow='#ffcf8a', glow_strength=0.025)
        elif state in ('vacant', 'closed'):
            g = glass_mat('#c8d6de', alpha=alpha + 0.06)
        else:
            g = glass_mat('#d8eef7', alpha=alpha)
        box(x0, D + 0.05, z0, x1, D + 0.055, z1, g, name='glass')

    # ---------------------------------------------------------------- helpers
    def auto_windows(self, n=None, width=1.3, z0=None, z1=None, margin=0.6, xs=None, style='mullion'):
        """Evenly spaced windows. Returns list of (x0,x1,z0,z1,style)."""
        z0 = FLOOR_Z + 0.95 if z0 is None else z0
        z1 = FLOOR_Z + 2.05 if z1 is None else z1
        if xs is None:
            usable = self.W - 2 * margin
            if n is None:
                n = max(1, int(usable // (width + 0.9)))
            step = usable / n
            xs = [margin + step * (i + 0.5) for i in range(n)]
        return [(x - width / 2, x + width / 2, z0, z1, style) for x in xs]


def paint_frame(arr, floors=1, sides=True, top=True, bottom=True, ss=1):
    """Overwrite the cut-face bands with exact, unlit poche colours (seamless tiling)."""
    h, w = arr.shape[:2]
    pc = np.append(core.srgb01(N['poche']), 1.0)
    lip = np.append(core.srgb01(N['poche_lip']), 1.0)
    T = int(round(T_WALL * PX)) * ss
    C = int(round(C_TOP * PX)) * ss
    S = int(round(S_SLAB * PX)) * ss
    L = int(round(LIP * PX)) * ss
    if sides:
        arr[:, :T, :] = pc
        arr[:, w - T:, :] = pc
    if top:
        arr[:C, :, :] = pc
    if bottom:
        # slab runs continuously under the walls; a 2px lighter lip marks its top
        arr[h - S:, :, :] = pc
        arr[h - S:h - S + L, :, :] = lip
    return arr
