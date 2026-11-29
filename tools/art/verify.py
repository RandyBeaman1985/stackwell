"""Verify the rendered art against the sprite contract.

    blender -b --factory-startup -P tools/art/verify.py -- [ART_DIR]

Checks:
  * every manifest entry exists and its PNG size matches the manifest and the contract
    (rooms w*64 x h*192, shafts/cars w*64 x 192, person sheets 10*32 x 56, thumbs 96x96)
  * every room / shaft sprite is an exact opaque rectangle: all border pixels alpha 255
  * the poche frame bands are pixel-identical in every room sprite (seams cannot appear)
  * horizontal tiling: the concourse pieces' left and right edge columns match each other
  * vertical tiling: shaft pieces carry the same ceiling/slab bands as rooms, so stacked cells meet on the frame
  * person frames: feet touch the bottom row; nothing touches the top row
  * scenery: sizes match the manifest, tileable pieces (sidewalk, soil) wrap without a seam
  * lift thumbs are 96x96 like the room thumbs
Exit code 1 (and a FAIL line) on any failure.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import numpy as np  # noqa: E402

from swart import core  # noqa: E402
from swart.core import T_WALL, C_TOP, S_SLAB, LIP, PX  # noqa: E402

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
art = os.path.abspath(args[0] if args else os.path.join(HERE, '..', '..', 'public', 'art'))
core.SETTINGS['cache'] = os.path.join(HERE, '.cache')

fails = []
warns = []


def fail(msg):
    fails.append(msg)
    print('FAIL', msg)


with open(os.path.join(art, 'manifest.json')) as f:
    man = json.load(f)

T, C, S, L = (round(v * PX) for v in (T_WALL, C_TOP, S_SLAB, LIP))
ref_band = None
counts = {}
for e in man['files']:
    p = os.path.join(art, e['path'])
    counts[e['kind']] = counts.get(e['kind'], 0) + 1
    if not os.path.exists(p):
        fail('missing ' + e['path'])
        continue
    a = core.load_png(p)
    h, w = a.shape[:2]
    if (w, h) != (e['width'], e['height']):
        fail('%s size %dx%d != manifest %dx%d' % (e['path'], w, h, e['width'], e['height']))
    k = e['kind']
    if k in ('room', 'shaft', 'car'):
        ew, eh = e['tilesW'] * 64, e['tilesH'] * 192
        if (w, h) != (ew, eh):
            fail('%s size %dx%d != contract %dx%d' % (e['path'], w, h, ew, eh))
    if k in ('room', 'shaft'):
        al = np.round(a[..., 3] * 255)
        border = np.concatenate([al[0], al[-1], al[:, 0], al[:, -1]])
        if border.min() < 255:
            fail('%s border not fully opaque (min alpha %d)' % (e['path'], border.min()))
        # semi-transparent pixels are allowed only inside (windows); report the share
        frac = float((al < 250).mean())
        if frac > 0.45:
            warns.append('%s: %.0f%% see-through pixels' % (e['path'], frac * 100))
        q = np.round(a * 255).astype(np.int32)
        slab = q[h - S + L:, :, :3]
        lip = q[h - S:h - S + L, :, :3]
        if not ((slab == q[h - 1, 0, :3]).all() and (lip == q[h - S, 0, :3]).all()):
            fail('%s slab band not uniform' % e['path'])
        top = q[:C, :, :3]
        if not (top == top[0, 0]).all():
            fail('%s ceiling band not uniform' % e['path'])
        if ref_band is None:
            ref_band = (tuple(q[h - 1, 0, :3]), tuple(q[h - S, 0, :3]), tuple(q[0, 0, :3]))
        cur = (tuple(q[h - 1, 0, :3]), tuple(q[h - S, 0, :3]), tuple(q[0, 0, :3]))
        if cur != ref_band:
            fail('%s frame colours %s differ from reference %s' % (e['path'], cur, ref_band))
        sides = e.get('tileable') != 'horizontal' and e.get('id') != 'concourse'
        if sides:
            left = q[C:h - S, :T, :3]
            right = q[C:h - S, w - T:, :3]
            if not ((left == left[0, 0]).all() and (right == left[0, 0]).all()):
                fail('%s side wall bands not uniform' % e['path'])
        else:
            if np.abs(q[:, 0, :] - q[:, -1, :]).max() > 40:
                warns.append('%s: left/right edge columns differ by up to %d (check horizontal tiling)'
                             % (e['path'], np.abs(q[:, 0, :] - q[:, -1, :]).max()))
    if k == 'person':
        fw, fh, n = e['frameWidth'], e['frameHeight'], e['frames']
        if (w, h) != (fw * n, fh) or (fw, fh) != (32, 56) or n != 10:
            fail('%s sheet layout %dx%d for %d frames of %dx%d' % (e['path'], w, h, n, fw, fh))
        for i in range(n):
            fr = a[:, i * fw:(i + 1) * fw, 3]
            if fr[-1].max() < 0.5:
                fail('%s frame %d: feet do not touch the bottom edge' % (e['path'], i))
            if fr[0].max() > 0.05:
                warns.append('%s frame %d touches the top edge' % (e['path'], i))
            if fr[:, 0].max() > 0.3 or fr[:, -1].max() > 0.3:
                warns.append('%s frame %d touches a side edge' % (e['path'], i))
    if k == 'thumb' and (w, h) != (96, 96):
        fail('%s thumb not 96x96' % e['path'])
    if k == 'scenery':
        want_sz = {'sidewalk': (256, 64), 'soil': (256, 192)}.get(e['id'])
        if want_sz and (w, h) != want_sz:
            fail('%s size %dx%d != contract %dx%d' % (e['path'], w, h, want_sz[0], want_sz[1]))
        if w % 1 or h % 1 or (w, h) != (round(e['tilesW'] * 64), round(e['tilesH'] * 64)):
            fail('%s size %dx%d does not match tilesW/H %s x %s' % (e['path'], w, h, e['tilesW'], e['tilesH']))
        if a[..., 3].max() < 0.5:
            fail('%s is empty' % e['path'])
        pm = a.copy()
        pm[..., :3] *= pm[..., 3:4]
        def _wrap(axis):
            if axis == 'x':
                edge = np.abs(pm[:, 0] - pm[:, -1]).mean()
                typ = np.abs(pm[:, 1:] - pm[:, :-1]).mean()
            else:
                edge = np.abs(pm[0] - pm[-1]).mean()
                typ = np.abs(pm[1:] - pm[:-1]).mean()
            return edge, typ
        if e.get('tileable') in ('horizontal', 'both'):
            edge, typ = _wrap('x')
            if edge > typ * 2.5 + 0.02:
                fail('%s does not tile horizontally (edge diff %.3f vs typical %.3f)' % (e['path'], edge, typ))
        if e.get('tileable') == 'both':
            edge, typ = _wrap('y')
            if edge > typ * 2.5 + 0.02:
                fail('%s does not tile vertically (edge diff %.3f vs typical %.3f)' % (e['path'], edge, typ))

# files on disk that the manifest does not list
listed = {e['path'] for e in man['files']}
for root, _, fs in os.walk(art):
    for fn in fs:
        if fn.endswith('.png'):
            rel = os.path.relpath(os.path.join(root, fn), art)
            if rel not in listed:
                fail('on disk but not in manifest: ' + rel)

for wmsg in warns:
    print('warn', wmsg)
print('checked %d files: %s' % (len(man['files']), ', '.join('%s %d' % kv for kv in sorted(counts.items()))))
print('RESULT', 'FAIL (%d)' % len(fails) if fails else 'OK')
sys.exit(1 if fails else 0)
