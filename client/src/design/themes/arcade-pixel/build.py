"""Arcade Pixel: Pixelify Sans with C, c and f redrawn so they read at a glance, and no ligatures.

  python3 build.py <@fontsource/pixelify-sans/files> <out dir>

Pixelify Sans (OFL 1.1) draws C as an O with a one-pixel notch, c the same, and
f as a copy of F; its fi/fl/ffi ligatures turn "Mafia" into "MaRa". This copies
the latin 600 and 700 cuts, opens C and c, gives f a hooked stem with the bar
across it, drops the ligature feature, and renames the family so it is not
taken for the original.
"""
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools import subset

src, out = sys.argv[1], sys.argv[2]
FAMILY = 'Arcade Pixel'


def poly(font, name, points, narrower=0):
    pen = TTGlyphPen(font.getGlyphSet())
    pen.moveTo(points[0])
    for p in points[1:]:
        pen.lineTo(p)
    pen.closePath()
    g = pen.glyph()
    font['glyf'][name] = g
    g.recalcBounds(font['glyf'])
    adv, _ = font['hmtx'][name]
    font['hmtx'][name] = (adv - narrower, g.xMin)


def coords(font, name):
    g = font['glyf'][name]
    return [tuple(p) for p in g.getCoordinates(font['glyf'])[0]]


def build(weight):
    font = TTFont(f'{src}/pixelify-sans-latin-{weight}-normal.woff2')
    font.flavor = None

    # Measure the grid from O and c: outer edges, bevel step, stroke widths.
    O = coords(font, 'O')
    L, B = O[2][0], O[0][1]          # left edge, baseline overshoot
    bx = O[0][0]                     # first bevel column
    R = O[8][0]                      # right edge
    rbx = O[6][0]                    # last bevel column
    T = O[5][1]                      # cap top
    by, ty = O[1][1], O[4][1]        # bottom and top bevel rows
    ix0, iy0, ix1 = O[12][0], O[12][1], O[13][0]  # counter: left, bottom, right
    sv = iy0 - B                     # horizontal bar thickness
    sh = ix0 - L                     # stem thickness
    c = coords(font, 'c')
    X = c[5][1]                      # x-height
    cy0, cy1 = c[13][1], c[12][1]    # c counter bottom and top

    # C: the right side keeps only a terminal one bar deep at each end.
    C = coords(font, 'C')
    lo, hi = by + sv, ty - sv
    C[9], C[10] = (C[9][0], hi), (C[10][0], hi)
    C[15], C[16] = (C[15][0], lo), (C[16][0], lo)
    poly(font, 'C', C)

    # c: a bracket, no terminals, a little narrower than o.
    xb = ty - (T - X)                # top bevel row of the x-height
    poly(font, 'c', [(bx, B), (bx, by), (L, by), (L, xb), (bx, xb), (bx, X), (rbx, X), (rbx, cy1),
                     (ix0, cy1), (ix0, cy0), (rbx, cy0), (rbx, B)], narrower=R - rbx)

    # f: a stem set in from the left, a hook to the right on top, the bar across.
    s0, s1 = bx, bx + sh
    poly(font, 'f', [(s0, B), (s0, X - sv), (L, X - sv), (L, X), (s0, X), (s0, ty), (bx + (bx - L), ty),
                     (bx + (bx - L), T), (R, T), (R, T - sv), (s1, T - sv), (s1, X), (ix1, X), (ix1, X - sv),
                     (s1, X - sv), (s1, B)])

    # No ligatures (fi, fl, ff, ffi, ffl) or automatic fractions.
    opts = subset.Options()
    opts.layout_features = ['ccmp', 'locl', 'kern', 'mark', 'mkmk']
    opts.name_IDs = ['*']
    opts.name_languages = ['*']
    opts.notdef_outline = True
    opts.glyph_names = False
    opts.hinting = True
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=font.getBestCmap().keys())
    sub.subset(font)

    style = {600: 'SemiBold', 700: 'Bold'}[weight]
    name = font['name']
    for rec in list(name.names):
        if rec.nameID in (1, 3, 4, 6, 16, 17):
            name.removeNames(nameID=rec.nameID)
    name.setName(FAMILY, 1, 3, 1, 0x409)
    name.setName(f'{FAMILY} {style}', 4, 3, 1, 0x409)
    name.setName(f'ArcadePixel-{style}', 6, 3, 1, 0x409)
    name.setName(f'1.000;{FAMILY} {style}', 3, 3, 1, 0x409)
    name.setName('Pixelify Sans with C, c and f redrawn and ligatures removed, for the Pocketpad Arcade theme.', 10, 3, 1, 0x409)
    name.setName('This Font Software is licensed under the SIL Open Font License, Version 1.1.', 13, 3, 1, 0x409)
    font.flavor = 'woff2'
    font.save(f'{out}/arcade-pixel-{weight}.woff2')


for w in (600, 700):
    build(w)
