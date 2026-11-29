"""Orchestrates every render job, the review sheets and the manifest."""
import json
import os
import struct
import time

import bpy

from . import core
from .rooms import ROOMS
from .render_room import render_room

LIFT_KINDS = ('local', 'express', 'service')
SHAFT_PIECES = ('mid', 'top', 'bottom')
CAR_STATES = ('open', 'closed')
EXTRA_TARGETS = {'lifts', 'people', 'logo', 'thumbs', 'contact', 'tower', 'manifest', 'scenery'}


def want(opts, target):
    only = opts['only']
    return only is None or target in only


def room_jobs(opts):
    jobs = []
    for rid, spec in ROOMS.items():
        if not want(opts, rid):
            continue
        for v in spec['variants']:
            if opts['variants'] and v not in opts['variants']:
                continue
            for st in spec['states']:
                if opts['states'] and st not in opts['states']:
                    continue
                jobs.append((rid, v, st))
    return jobs


def run(out, opts):
    t_all = time.time()
    times = {}
    rooms_dir = os.path.join(out, 'rooms')
    lifts_dir = os.path.join(out, 'lifts')
    people_dir = os.path.join(out, 'people')
    thumbs_dir = os.path.join(out, 'thumbs')
    ui_dir = os.path.join(out, 'ui')
    for d in (rooms_dir, lifts_dir, people_dir, thumbs_dir, ui_dir):
        os.makedirs(d, exist_ok=True)

    # ------------------------------------------------------------------ rooms
    jobs = room_jobs(opts)
    t0 = time.time()
    for i, (rid, v, st) in enumerate(jobs):
        t = time.time()
        render_room(ROOMS[rid], v, st, os.path.join(rooms_dir, '%s.%s.%s.png' % (rid, v, st)))
        print('[room %d/%d] %s.%s.%s  %.1fs' % (i + 1, len(jobs), rid, v, st, time.time() - t), flush=True)
    times['rooms'] = time.time() - t0

    # ------------------------------------------------------------------ lifts
    if want(opts, 'lifts'):
        from . import lifts
        t0 = time.time()
        for kind in LIFT_KINDS:
            for night in (False, True):
                sfx = '.night' if night else ''
                for piece in SHAFT_PIECES:
                    lifts.render_shaft(kind, piece, os.path.join(lifts_dir, 'shaft.%s.%s%s.png' % (kind, piece, sfx)), night=night)
                for st in CAR_STATES:
                    lifts.render_car(kind, st, os.path.join(lifts_dir, 'car.%s.%s%s.png' % (kind, st, sfx)), night=night)
            print('[lifts] %s' % kind, flush=True)
        times['lifts'] = time.time() - t0

    # ------------------------------------------------------------------ scenery
    if want(opts, 'scenery'):
        from . import scenery
        t0 = time.time()
        sc_dir = os.path.join(out, 'scenery')
        os.makedirs(sc_dir, exist_ok=True)
        only_sc = [n for n in os.environ.get('SW_SCENERY', '').split(',') if n]
        for name in scenery.NAMES:
            if only_sc and name not in only_sc:
                continue
            scenery.render(name, os.path.join(sc_dir, '%s.png' % name))
            print('[scenery] %s' % name, flush=True)
        times['scenery'] = time.time() - t0

    # ------------------------------------------------------------------ people
    if want(opts, 'people'):
        from . import people
        t0 = time.time()
        for role in people.ROLES:
            people.render_sheet(role, os.path.join(people_dir, '%s.png' % role),
                                ss=2 if core.SETTINGS['quick'] else 4)
            print('[people] %s' % role, flush=True)
        times['people'] = time.time() - t0

    # ------------------------------------------------------------------ logo
    if want(opts, 'logo'):
        from . import logo
        t0 = time.time()
        logo.render_logo(os.path.join(ui_dir, 'logo.png'))
        print('[ui] logo', flush=True)
        times['logo'] = time.time() - t0

    if opts.get('extras', True):
        from . import sheets
        # -------------------------------------------------------------- thumbs
        t0 = time.time()
        touched = {j[0] for j in jobs}
        for rid, spec in ROOMS.items():
            if not (want(opts, 'thumbs') or rid in touched):
                continue
            src = os.path.join(rooms_dir, '%s.%s.day.png' % (rid, spec['variants'][0]))
            if os.path.exists(src):
                sheets.thumbnail(src, os.path.join(thumbs_dir, '%s.png' % rid))
        times['thumbs'] = time.time() - t0
        if want(opts, 'lifts') or want(opts, 'thumbs'):
            for kind in LIFT_KINDS:
                sp = os.path.join(lifts_dir, 'shaft.%s.mid.png' % kind)
                cp = os.path.join(lifts_dir, 'car.%s.open.png' % kind)
                if os.path.exists(sp) and os.path.exists(cp):
                    sheets.lift_thumbnail(sp, cp, os.path.join(thumbs_dir, 'lift_%s.png' % kind))
        # -------------------------------------------------------------- contact sheet
        if want(opts, 'contact') or jobs:
            t0 = time.time()
            entries = []
            for rid, spec in ROOMS.items():
                for v in spec['variants']:
                    p = os.path.join(rooms_dir, '%s.%s.day.png' % (rid, v))
                    if os.path.exists(p):
                        entries.append(('%s.%s' % (rid, v), p))
            if entries:
                sheets.contact_sheet(os.path.join(out, '_contact.png'), entries, scale=0.5,
                                     title='Stackwell room sprites - day (50%)')
                print('[contact] %d sprites' % len(entries), flush=True)
            times['contact'] = time.time() - t0
        # -------------------------------------------------------------- seam test tower
        if want(opts, 'tower') or jobs:
            t0 = time.time()
            if build_tower(out):
                print('[tower] _tower.png', flush=True)
            times['tower'] = time.time() - t0
    # ------------------------------------------------------------------ manifest
    m = write_manifest(out)
    times['total'] = time.time() - t_all
    print('[manifest] %d files' % len(m['files']))
    print('[timing] ' + ', '.join('%s %.1fs' % kv for kv in times.items()))


# ---------------------------------------------------------------------- tower

TOWER = [
    # bottom -> top. Each floor lists sprites left to right.
    ['parking.a.day.png', 'parking.b.day.png', 'ramp.a.day.png', 'waste.a.day.png', 'stairs.a.day.png', 'parking.a.vacant.png'],
    ['concourse.a.day.png', 'concourse.entrance.day.png', 'concourse.a.day.png', 'stairs.a.day.png', 'concourse.a.day.png', 'concourse.a.day.png'],
    ['office_s.a.day.png', 'office_s.b.day.png', 'stairs.a.day.png', 'cafe.a.day.png', 'cafe.b.closed.png'],
    ['apartment.a.day.png', 'apartment.b.night.png', 'stairs.a.day.png', 'hotel_room.a.day.png', 'hotel_room.b.dirty.png'],
    ['office_l.a.day.png', 'escalator.a.day.png', 'shop.a.day.png'],
    ['hotel_suite.a.day.png', 'housekeeping.a.day.png', 'security.a.day.png', 'clinic.a.vacant.png'],
]


def build_tower(out):
    from . import sheets
    rooms_dir = os.path.join(out, 'rooms')
    need = {n for row in TOWER for n in row if n}
    if not all(os.path.exists(os.path.join(rooms_dir, n)) for n in need):
        return False
    sheets.tower(os.path.join(out, '_tower.png'), TOWER, rooms_dir)
    return True


# ---------------------------------------------------------------------- manifest

def png_size(path):
    with open(path, 'rb') as f:
        head = f.read(24)
    return struct.unpack('>II', head[16:24])


def write_manifest(out):
    from . import lifts as lifts_mod
    from . import people as people_mod
    from .core import T_WALL, C_TOP, S_SLAB, LIP, PX, INSET_BOTTOM
    from .palette import N
    files = []

    def add(rel, **kw):
        p = os.path.join(out, rel)
        if not os.path.exists(p):
            return
        w, h = png_size(p)
        d = {'path': rel, 'width': w, 'height': h}
        d.update(kw)
        files.append(d)

    rooms_meta = {}
    for rid, spec in ROOMS.items():
        tw = spec.get('tile_w', spec['w'])
        rooms_meta[rid] = {
            'name': spec['name'], 'family': spec['family'], 'tilesW': tw, 'tilesH': spec['floors'],
            'variants': spec['variants'], 'states': spec['states'],
            'underground': bool(spec.get('underground', False)),
        }
        if spec.get('note'):
            rooms_meta[rid]['note'] = spec['note']
        if rid == 'concourse':
            rooms_meta[rid]['tileable'] = 'horizontal'
        for v in spec['variants']:
            for st in spec['states']:
                add('rooms/%s.%s.%s.png' % (rid, v, st), kind='room', id=rid, variant=v, state=st,
                    tilesW=tw, tilesH=spec['floors'])
    for kind in LIFT_KINDS:
        w = lifts_mod.KINDS[kind]['w']
        for lstate, sfx in (('day', ''), ('night', '.night')):
            for piece in SHAFT_PIECES:
                add('lifts/shaft.%s.%s%s.png' % (kind, piece, sfx), kind='shaft', id='lift_' + kind, lift=kind, piece=piece,
                    state=lstate, tilesW=w, tilesH=1, tileable='vertical')
            for st in CAR_STATES:
                add('lifts/car.%s.%s%s.png' % (kind, st, sfx), kind='car', id='lift_' + kind, lift=kind, door=st,
                    state=(st if lstate == 'day' else 'night'), tilesW=w, tilesH=1,
                    anchor='same origin as one shaft cell (bottom-left), car body inset inside it')
        add('thumbs/lift_%s.png' % kind, kind='thumb', id='lift_' + kind, variant='a', state='day')
    for role in people_mod.ROLES:
        n = people_mod.FRAMES_WALK + people_mod.FRAMES_IDLE
        add('people/%s.png' % role, kind='person', role=role, frameWidth=people_mod.FW, frameHeight=people_mod.FH,
            frames=n, facing='right',
            animations={'walk': {'start': 0, 'count': people_mod.FRAMES_WALK, 'fps': 10},
                        'idle': {'start': people_mod.FRAMES_WALK, 'count': people_mod.FRAMES_IDLE, 'fps': 2}},
            tint='light-grey clothing pixels (#c8c8c8 shirt, #b2b2b2 legs) are meant to be multiplied by a tint')
    for rid, spec in ROOMS.items():
        add('thumbs/%s.png' % rid, kind='thumb', id=rid, variant=spec['variants'][0], state='day')
    from . import scenery as scenery_mod
    scenery_notes = {
        'sidewalk': 'Pavement strip, 4 tiles x 64 px; tiles horizontally. Paving surface on top, kerb stones, slab face below. '
                    'Feet stand on the paving band: walkLinePx above the bottom edge.',
        'soil': 'Earth cross-section for the area beside basements, 4 tiles x 1 floor; tiles both ways. Layered strata, '
                'water main, clay drain, cable duct, rocks and roots.',
        'streetlamp': 'Cast-iron street lamp with a flower basket; lamp head is unlit (the renderer adds the night glow at the head, '
                      'roughly 0.62 tile right of the pole and 2.7 tiles up).',
        'tree.a': 'Broadleaf street tree in a tree grate.', 'tree.b': 'Slim conifer.',
        'bench': 'Park bench, cast-iron ends and timber slats.', 'busstop': 'Bus shelter with a pole sign on the right.',
        'car.a': 'Hatchback, facing right.', 'car.b': 'Saloon, facing right.', 'car.c': 'Delivery van, facing right.',
        'car.d': 'Taxi (yellow saloon with roof sign), facing right.', 'car.e': 'City bus, facing right.',
        'car.f': 'Pickup truck with load bed, facing right.', 'car.g': 'Estate wagon, facing right.',
        'car.h': 'Small city car, facing right.',
    }
    for name, sp in scenery_mod.NAMES.items():
        extra = {}
        if sp.get('tileable'):
            extra['tileable'] = sp['tileable']
        if name == 'sidewalk':
            extra['walkLinePx'] = 44
        if name.startswith('car.'):
            extra['facing'] = 'right'
        add('scenery/%s.png' % name, kind='scenery', id=name, state='day', tilesW=round(sp['w'] / PX, 3),
            tilesH=round(sp['h'] / PX, 3), anchor='bottom-left; stands on the bottom edge', note=scenery_notes[name], **extra)
    add('ui/logo.png', kind='ui', id='logo')
    add('_contact.png', kind='review', id='contact_sheet')
    add('_tower.png', kind='review', id='seam_test_tower')

    manifest = {
        'version': 1,
        'generator': 'tools/art/build.py (Blender %s, Cycles)' % bpy.app.version_string,
        'pxPerTile': PX,
        'pxPerFloor': 192,
        'naming': {
            'room': 'rooms/{id}.{variant}.{state}.png',
            'shaft': 'lifts/shaft.{kind}.{mid|top|bottom}[.night].png',
            'car': 'lifts/car.{kind}.{open|closed}[.night].png',
            'scenery': 'scenery/{name}.png',
            'person': 'people/{role}.png',
            'thumb': 'thumbs/{id}.png',
        },
        'frame': {
            'note': 'Every room/shaft sprite has flat unlit cut-faces (poche) on its edges so neighbours tile seamlessly.',
            'wallPx': round(T_WALL * PX), 'ceilingPx': round(C_TOP * PX), 'slabPx': round(S_SLAB * PX),
            'slabLipPx': round(LIP * PX), 'pocheColor': N['poche'], 'lipColor': N['poche_lip'],
        },
        'floorLinePx': {
            'note': 'Pixels above the sprite bottom where feet should go: front edge of the floor and back wall foot.',
            'front': round(S_SLAB * PX), 'back': round((S_SLAB + INSET_BOTTOM) * PX),
        },
        'windows': 'Window panes are partially transparent: draw the sky/city backdrop behind the tower.',
        'states': {
            'day': 'lights on, daylight', 'night': 'interior lamps on, warm glow, dark ambient',
            'vacant': 'empty shell, lights off', 'dirty': 'hotel rooms after checkout',
            'closed': 'cafe/diner/shop/grocer after hours',
        },
        'rooms': rooms_meta,
        'files': files,
    }
    with open(os.path.join(out, 'manifest.json'), 'w') as f:
        json.dump(manifest, f, indent=1)
    return manifest
