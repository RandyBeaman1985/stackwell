"""Quick review helper: composite sprites over a sky gradient in a single column/row grid.

    blender -b --factory-startup -P tools/art/preview.py -- OUT.png [--cols N] [--scale F] A.png B.png ...
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from swart import core, compose  # noqa: E402


def main():
    args = sys.argv[sys.argv.index('--') + 1:]
    out = args.pop(0)
    cols, scale = 1, 1.0
    files = []
    i = 0
    while i < len(args):
        if args[i] == '--cols':
            cols = int(args[i + 1]); i += 2; continue
        if args[i] == '--scale':
            scale = float(args[i + 1]); i += 2; continue
        files.append(args[i]); i += 1
    imgs = [core.load_png(f) for f in files]
    if scale != 1.0:
        imgs = [core.resize(a, max(1, int(a.shape[1] * scale)), max(1, int(a.shape[0] * scale))) for a in imgs]
    pad = 8
    rows = (len(imgs) + cols - 1) // cols
    cw = max(a.shape[1] for a in imgs)
    rh = [max(a.shape[0] for a in imgs[r * cols:(r + 1) * cols]) for r in range(rows)]
    W = cols * (cw + pad) + pad
    H = sum(rh) + pad * (rows + 1)
    c = compose.sky(W, H)
    y = pad
    for r in range(rows):
        for k, a in enumerate(imgs[r * cols:(r + 1) * cols]):
            compose.over(c, a, pad + k * (cw + pad), y)
        y += rh[r] + pad
    core.save_png(out, c)
    print('preview ->', out)


main()
