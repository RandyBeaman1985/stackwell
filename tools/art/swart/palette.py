"""Stackwell colour palette.

All colours are sRGB hex. One accent per room family (DESIGN.md section 10):
work = blue-grey, live = warm ochre, stay = plum, eat = tomato, shop = mint,
leisure = leaf green, service = slate.
"""


def hex_rgb(h):
    """sRGB hex -> linear RGB tuple (Blender works in linear)."""
    h = h.lstrip('#')
    out = []
    for i in range(3):
        c = int(h[i * 2:i * 2 + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


def mix(a, b, t):
    """Mix two sRGB hex colours, returns hex."""
    a = a.lstrip('#'); b = b.lstrip('#')
    r = []
    for i in range(3):
        ca = int(a[i * 2:i * 2 + 2], 16); cb = int(b[i * 2:i * 2 + 2], 16)
        r.append(round(ca + (cb - ca) * t))
    return '#%02x%02x%02x' % tuple(r)


# Family accents (the one strong colour each family owns)
FAMILY = {
    'work':    {'accent': '#5b7a99', 'accent2': '#8fa8c0', 'wall': '#dfe4e8', 'wall_b': '#cfd8e0', 'floor': '#a6aab0'},
    'live':    {'accent': '#d49a3a', 'accent2': '#e8c27a', 'wall': '#f1e6d2', 'wall_b': '#e9d8bd', 'floor': '#b98a5e'},
    'stay':    {'accent': '#8a4f86', 'accent2': '#b98bb4', 'wall': '#efe2ea', 'wall_b': '#e4d0dc', 'floor': '#7e6a74'},
    'eat':     {'accent': '#d9503c', 'accent2': '#f08a6c', 'wall': '#f4e4d6', 'wall_b': '#efd6c4', 'floor': '#9a6b4f'},
    'shop':    {'accent': '#3fb592', 'accent2': '#8fd8bf', 'wall': '#e3f1ea', 'wall_b': '#d3e9df', 'floor': '#c9c3b6'},
    'leisure': {'accent': '#5da843', 'accent2': '#9bcf7d', 'wall': '#e6efd8', 'wall_b': '#d6e5c3', 'floor': '#8f7a5c'},
    'service': {'accent': '#5f6f7e', 'accent2': '#94a3b0', 'wall': '#d9dde0', 'wall_b': '#c6ccd1', 'floor': '#8d9196'},
}

# Shared neutrals
N = {
    'poche':     '#3d3431',   # cut-face (front frame) colour, unlit, identical in every sprite
    'poche_lip': '#57493f',   # 2px lip on the top of each slab (cut face highlight)
    'ceiling':   '#ece7df',
    'concrete':  '#b3aca3',
    'wood':      '#b07b4f',
    'wood_lt':   '#d2a676',
    'wood_dk':   '#7a4f32',
    'white':     '#f4f1ea',
    'offwhite':  '#e8e2d6',
    'cream':     '#f3e9d2',
    'ink':       '#2e2f36',
    'charcoal':  '#45464d',
    'steel':     '#9aa1a8',
    'steel_dk':  '#646b72',
    'chrome':    '#c9ced3',
    'glass':     '#bfe0ee',
    'screen':    '#9fd4ff',
    'screen_on': '#bde6ff',
    'leaf':      '#4f9a3c',
    'leaf_dk':   '#2f6e2e',
    'leaf_lt':   '#7cc15a',
    'pot':       '#c96f4a',
    'pot_b':     '#e6dccb',
    'brass':     '#c9a24a',
    'red':       '#d34b3d',
    'yellow':    '#f2c14e',
    'orange':    '#ef8a3c',
    'teal':      '#3aa6a0',
    'navy':      '#2f3d5c',
    'pink':      '#e88fa6',
    'sky':       '#a8d4ef',
    'skin1':     '#f1c7a5',
    'skin2':     '#d9a27b',
    'skin3':     '#a86f4c',
    'skin4':     '#6e4630',
    'hair1':     '#3a2a22',
    'hair2':     '#7a4a2a',
    'hair3':     '#d8b46a',
    'hair4':     '#1e1c1f',
    'hair5':     '#b0aaa5',
    'cloth':     '#c8c8c8',   # neutral light grey: renderer tints these areas
    'cloth_dk':  '#9a9a9a',
    'warm_light': '#ffd9a0',
    'lamp_glow': '#ffcf8a',
}

# Bright "product" colours for shelves, books, crates
PRODUCTS = ['#d9503c', '#f2c14e', '#3fb592', '#5b7a99', '#e88fa6', '#ef8a3c', '#8a4f86',
            '#5da843', '#3aa6a0', '#f4f1ea', '#c96f4a', '#2f3d5c']
