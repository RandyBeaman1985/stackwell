"""Stackwell sprite pipeline entry point.

    blender -b --factory-startup -P tools/art/build.py -- [options]

Options (after the `--`):
    --only ID[,ID...]   rebuild only these room ids (also: people, lifts, logo, thumbs, contact)
    --quick             fast low-sample pass (1x supersampling, 16 samples)
    --states S[,S...]   restrict room states (e.g. day)
    --variants V[,V]    restrict variants
    --out DIR           output dir (default public/art next to this repo)
    --no-extras         skip thumbs / contact sheet / manifest rebuild
See tools/art/README.md.
"""
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import bpy  # noqa: E402

from swart import core  # noqa: E402


def parse_args(argv):
    args = argv[argv.index('--') + 1:] if '--' in argv else []
    opts = {'only': None, 'quick': False, 'states': None, 'variants': None, 'out': None, 'extras': True}
    i = 0
    while i < len(args):
        a = args[i]
        if a == '--only':
            opts['only'] = set(args[i + 1].split(',')); i += 1
        elif a == '--quick':
            opts['quick'] = True
        elif a == '--states':
            opts['states'] = set(args[i + 1].split(',')); i += 1
        elif a == '--variants':
            opts['variants'] = set(args[i + 1].split(',')); i += 1
        elif a == '--out':
            opts['out'] = args[i + 1]; i += 1
        elif a == '--no-extras':
            opts['extras'] = False
        i += 1
    return opts


def main():
    opts = parse_args(sys.argv)
    repo = os.path.abspath(os.path.join(HERE, '..', '..'))
    out = os.path.abspath(opts['out'] or os.path.join(repo, 'public', 'art'))
    core.SETTINGS['cache'] = os.path.join(HERE, '.cache')
    if opts['quick']:
        core.SETTINGS['ss'] = 1
        core.SETTINGS['samples'] = 16
        core.SETTINGS['quick'] = True
    gpu = core.enable_gpu()
    print('[stackwell-art] Blender', bpy.app.version_string, '| GPU' if gpu else '| CPU', '| out', out)
    from swart import pipeline
    t0 = time.time()
    pipeline.run(out, opts)
    print('[stackwell-art] done in %.1fs' % (time.time() - t0))


if __name__ == '__main__':
    main()
