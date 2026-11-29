"""Lighting rigs per state: day, night (lamps on, warm, darker ambient), vacant (lights off),
dirty (day light), closed (after hours: lights off, dim cool security light).
All positions here are in true space."""
from . import core
from .core import area_light, point_light, world, sun_light
from .palette import N

# global multipliers, tuned by eye on the contact sheet
DAY_KEY = 20.0
NIGHT_FILL = 3.2
VACANT_KEY = 24.0


def apply(ctx):
    W, H, D = ctx.Wt, ctx.Ht, ctx.Dt
    st = ctx.state
    ug = ctx.underground
    a = ctx.ambient_scale
    k = ctx.key_scale
    tall = 1.0 if H < 4 else 1.7
    if st in ('day', 'dirty'):
        world('#e4ecf3' if not ug else '#e0e2e4', 0.38 * a)
        # big soft key from the open front, above the viewer, slightly warm
        area_light(W / 2, -3.0, H * 0.95, DAY_KEY * W * k * tall, size=(W + 2.5, 2.0),
                   color='#fff1df', rot=(58, 0, 0), name='key')
        if not ug:
            # daylight from behind/above through the windows
            sun_light(2.0, rot=(-58, -16, 0), color='#fff0d4', angle=6)
        _fixtures(ctx, power=16 if not ug else 26, color='#fff2dc')
        _lamps(ctx, scale=0.35)
    elif st == 'night':
        world('#18203a', 0.07 * a)
        area_light(W / 2, -3.0, H * 0.95, NIGHT_FILL * W * k * tall, size=(W + 2.5, 2.0),
                   color='#aab8f0', rot=(58, 0, 0), name='fill')
        _fixtures(ctx, power=22, color=N['warm_light'])
        _lamps(ctx, scale=1.0)
    elif st == 'vacant':
        world('#f2f0ea', 0.6 * a)
        area_light(W / 2, -3.0, H * 0.95, VACANT_KEY * W * k * tall, size=(W + 2.5, 2.0),
                   color='#fff6ea', rot=(58, 0, 0), name='key')
        if not ug:
            sun_light(1.8, rot=(-58, -16, 0), color='#fff4e0', angle=10)
    elif st == 'closed':
        world('#34405e', 0.2 * a)
        area_light(W / 2, -3.0, H * 0.95, 8.0 * W * k * tall, size=(W + 2.5, 2.0),
                   color='#aebde0', rot=(58, 0, 0), name='fill')
        point_light(W * 0.5, D * 0.8, H - 0.7, 10 * max(1, W / 6), color='#cfe0ff', radius=0.3)
    ctx.fixture_scale = 1.0


def _fixtures(ctx, power, color):
    z = ctx.Ht - core.C_TOP - 0.06
    for (x, y, kind, w) in ctx.fixtures:
        if kind == 'panel':
            area_light(x, y, z, power * w * ctx.fixture_scale, size=(w, 0.4), color=color, rot=(0, 0, 0), name='fx')
        else:
            area_light(x, y, z, power * 0.8 * ctx.fixture_scale, size=(0.2, 0.2), color=color, rot=(0, 0, 0), name='fx', spread=120)


def _lamps(ctx, scale):
    for (x, y, z, p, c, r) in ctx.lamps:
        point_light(x, y, z, p * scale, color=c, radius=r)
