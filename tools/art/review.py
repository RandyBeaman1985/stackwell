"""Review helper: build a labelled contact sheet from any folder of room sprites.

    blender -b --factory-startup -P tools/art/review.py -- ROOMS_DIR OUT.png [STATE] [SCALE]
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from swart import core, sheets  # noqa: E402
from swart.rooms import ROOMS  # noqa: E402

args = sys.argv[sys.argv.index('--') + 1:]
rooms_dir, out = args[0], args[1]
state = args[2] if len(args) > 2 else 'day'
scale = float(args[3]) if len(args) > 3 else 0.5
core.SETTINGS['cache'] = os.path.join(HERE, '.cache')
entries = []
for rid, spec in ROOMS.items():
    for v in spec['variants']:
        for st in (spec['states'] if state == 'all' else [state]):
            p = os.path.join(rooms_dir, '%s.%s.%s.png' % (rid, v, st))
            if os.path.exists(p):
                entries.append(('%s.%s.%s' % (rid, v, st), p))
sky = ('#0f1530', '#2a3358') if state in ('night', 'closed') else ('#8ec3e6', '#e3f0f6')
print(sheets.contact_sheet(out, entries, scale=scale, title='review: %s' % state, sky=sky))
