"""Per-sprite build context: dimensions, state, variant, palette and lighting hooks.

Two coordinate spaces:
  * true space (Wt, Ht, Dt): the sprite's real box, 1 BU = 64 px. The shell (walls,
    slab, windows, ceiling fixtures) is built here.
  * builder space (W, D, ceil): furniture space, scaled up by K about the floor line
    after building so props read clearly next to the game's small 56 px people.
    x_true = x * K, y_true = y * K, z_true = Z + (z - Z) * K.
"""
from . import core
from .core import box, cyl, mat, FLOOR_Z, C_TOP
from .palette import N, FAMILY, mix

K = 1.4


class Ctx:
    def __init__(self, rid, W, floors, family, variant, state, seed_extra='', k=K):
        self.id = rid
        self.k = k
        self.floors = floors
        self.Wt = W
        self.Ht = core.FLOOR_H * floors
        self.Dt = core.DEPTH
        self.W = W / k
        self.D = core.DEPTH / k
        self.ceil = FLOOR_Z + (self.Ht - C_TOP - FLOOR_Z) / k
        self.H = self.ceil + C_TOP          # kept for convenience in builder space
        self.family = family
        self.fam = FAMILY[family]
        self.variant = variant
        self.state = state
        self.rng = core.rng_for(rid, variant, seed_extra)  # same layout for every state
        self.lamps = []          # true-space (x, y, z, power, color, radius)
        self.fixtures = []       # true-space ceiling fixtures (x, y, kind, w)
        self.shell = None
        self.underground = False
        self.ambient_scale = 1.0
        self.key_scale = 1.0
        self.fixture_scale = 1.0
        self.windows = []

    # coordinate conversion
    def to_true(self, x, y, z):
        return (x * self.k, y * self.k, FLOOR_Z + (z - FLOOR_Z) * self.k)

    def tx(self, x):
        return x * self.k

    def vx(self, x_true):
        return x_true / self.k

    # state helpers
    @property
    def lit(self):
        """Interior lights on?"""
        return self.state in ('day', 'night', 'dirty')

    @property
    def night(self):
        return self.state == 'night'

    @property
    def furnished(self):
        return self.state != 'vacant'

    def accent(self, which='accent'):
        return self.fam[which]

    # light hooks (builders call these in builder space)
    def lamp(self, x, y, z, power=25.0, color=None, radius=0.08):
        tx, ty, tz = self.to_true(x, y, z)
        self.lamps.append((tx, ty, tz, power, color or N['warm_light'], radius * self.k))

    def glow(self, color, strength=3.0, dim_color=None):
        """Emissive material that is lit only when the room's lights are on."""
        if self.lit:
            s = strength * (1.0 if self.night else 0.5)
            return mat(color, rough=0.4, emit=color, emit_strength=s)
        return mat(dim_color or mix(color, '#555555', 0.55), rough=0.5)

    def screen(self, on_color=None):
        c = on_color or N['screen_on']
        if self.lit:
            return mat('#1e2a3a', rough=0.3, emit=c, emit_strength=1.3 if self.night else 0.8)
        return mat('#2a3038', rough=0.25, spec=0.6)

    def ceiling_light(self, x, kind='panel', w=0.8, y=None):
        """Recessed panel / downlight in the ceiling (+ its light). x, w in builder space."""
        xt = x * self.k
        wt = w * self.k
        yt = self.Dt * 0.42 if y is None else y * self.k
        self.fixtures.append((xt, yt, kind, wt))
        z = self.Ht - C_TOP
        core.TAG['shell'] = True
        try:
            if kind == 'panel':
                box(xt - wt / 2, yt - 0.22, z - 0.03, xt + wt / 2, yt + 0.22, z + 0.01,
                    self.glow('#fff6e6', 3.0, '#d8d4cc'), r=0.012, name='panel')
            else:
                cyl(xt, yt, z - 0.04, z + 0.01, 0.1, self.glow('#fff1d6', 4.0, '#d0cdc6'), name='downlight')
        finally:
            core.TAG['shell'] = False
