"""Render one room sprite: shell + builder + lighting + warp + exact framing + poche frame."""
import os

from . import core, lighting
from .core import PX, FLOOR_H
from .ctx import Ctx
from .shell import Shell, paint_frame


def render_room(spec, variant, state, out_path, ss=None, samples=None):
    """spec: dict from rooms.ROOMS. Returns the final RGBA array."""
    core.reset_scene()
    W = spec['w']
    floors = spec.get('floors', 1)
    ctx = Ctx(spec['id'], W, floors, spec['family'], variant, state, k=spec.get('k', 1.4))
    ctx.underground = spec.get('underground', False)
    spec['build'](ctx)
    core.scale_furniture(ctx.k, core.FLOOR_Z)
    lighting.apply(ctx)
    warp = spec.get('warp', 'box')
    if warp == 'box':
        core.warp_scene(W, ctx.Ht)
    elif warp == 'tile_x':           # horizontally tileable: no horizontal inset
        core.warp_scene(W, ctx.Ht, inset_x=0.0, x_range=spec.get('x_range'))
    elif warp == 'tile_y':           # vertically tileable (shafts): no vertical inset
        core.warp_scene(W, ctx.Ht, inset_b=0.0, inset_t=0.0)
    x0, x1 = spec.get('frame_x', (0.0, W))
    core.camera_ortho(x0, x1, 0.0, ctx.Ht)
    w_px = int(round((x1 - x0) * PX))
    h_px = int(round(ctx.Ht * PX))
    frame = spec.get('frame', {'sides': True, 'top': True, 'bottom': True})

    def post(arr):
        if frame:
            paint_frame(arr, floors=floors, **frame)
        extra = spec.get('post')
        if extra:
            extra(arr, ctx)
    return core.render_to(out_path, w_px, h_px, ss=ss, samples=samples, post=post)
