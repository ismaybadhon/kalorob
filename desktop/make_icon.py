# SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
# SPDX-License-Identifier: GPL-3.0-or-later
# Draws the Kalorob app icon: the letter ক hanging from its headline, with a voice running along the line.
# Letter shape: Anek Bangla (Ek Type, OFL). Writes icon.ico and icon-256.png; also used for the Android icon.
import io, math, os, sys
import cairocffi as cairo
from PIL import Image
from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.varLib.instancer import instantiateVariableFont

FONT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../node_modules/@fontsource-variable/anek-bangla/files/anek-bangla-bengali-wght-normal.woff2')
NEEL, WHITE, ALTA = (0x2b / 255, 0x3a / 255, 0x9e / 255), (1, 1, 1), (0xd8 / 255, 0x1e / 255, 0x3f / 255)
_f = {}

def glyph(wght):
    if wght not in _f:
        f = instantiateVariableFont(TTFont(FONT), {'wght': wght}); gs = f.getGlyphSet(); n = f.getBestCmap()[ord('ক')]
        p = DecomposingRecordingPen(gs); gs[n].draw(p); _f[wght] = (p.value, gs[n].width)
    return _f[wght]

def path(c, ops):
    cur = (0, 0)
    for op, a in ops:
        if op == 'moveTo': c.move_to(*a[0]); cur = a[0]
        elif op == 'lineTo': c.line_to(*a[0]); cur = a[0]
        elif op == 'curveTo': c.curve_to(*a[0], *a[1], *a[2]); cur = a[2]
        elif op == 'qCurveTo':
            pts = list(a)
            for i in range(len(pts) - 1):
                q = pts[i]; e = pts[i + 1] if i == len(pts) - 2 else ((pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2)
                c.curve_to(cur[0] + 2 / 3 * (q[0] - cur[0]), cur[1] + 2 / 3 * (q[1] - cur[1]), e[0] + 2 / 3 * (q[0] - e[0]), e[1] + 2 / 3 * (q[1] - e[1]), *e); cur = e
        elif op in ('closePath', 'endPath'): c.close_path()

def draw(size, bg=True, radius=0.225, zoom=1.0, fg=WHITE, tile=NEEL):
    small = size <= 32
    wght = 800 if small else 700
    ops, width = glyph(wght)
    top = (1252 + (wght - 400) / 300 * 28) / 2000; th = (128 + (wght - 400) / 300 * 96) / 2000
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, size, size); c = cairo.Context(surf); c.scale(size, size)
    if bg:
        r = radius
        c.new_path(); c.arc(1 - r, r, r, -math.pi / 2, 0); c.arc(1 - r, 1 - r, r, 0, math.pi / 2); c.arc(r, 1 - r, r, math.pi / 2, math.pi); c.arc(r, r, r, math.pi, 1.5 * math.pi); c.close_path()
        c.set_source_rgb(*tile); c.fill_preserve(); c.clip()
    c.translate(0.5, 0.5); c.scale(zoom, zoom); c.translate(-0.5, -0.5)
    fs = (0.94 if small else 0.77); w = width / 2000 * fs
    x0 = 0.5 - w / 2 - (0 if small else 0.115); y_line = 0.335 if not small else 0.27      # centre of the headline
    base = y_line + (top - th / 2) * fs
    c.set_source_rgb(*fg)
    c.save(); c.translate(x0, base); c.scale(fs / 2000, -fs / 2000); c.new_path(); path(c, ops); c.fill(); c.restore()
    # the headline: straight up to the letter, then the voice
    x1 = x0 + w + 0.012; edge = 0.5 + 0.5 / zoom + 0.02
    c.set_line_width(th * fs); c.set_line_join(cairo.LINE_JOIN_ROUND)
    c.new_path(); c.move_to(0.5 - 0.5 / zoom - 0.02, y_line); c.line_to(x1, y_line)
    if small: c.line_to(edge, y_line)
    else:
        n = 90
        for i in range(n + 1):
            x = x1 + (edge - x1) * i / n; u = i / n
            ramp = 0.5 - 0.5 * math.cos(math.pi * min(1, u / 0.36))
            c.line_to(x, y_line - 0.06 * math.sin(u * 2 * math.pi * 1.05) * ramp)
    c.stroke()
    buf = io.BytesIO(); surf.write_to_png(buf); buf.seek(0)
    return Image.open(buf).convert('RGBA')

if __name__ == '__main__':
    sizes = [256, 128, 64, 48, 32, 24, 16]
    imgs = [draw(n) for n in sizes]
    imgs[0].save('icon.ico', format='ICO', sizes=[(n, n) for n in sizes], append_images=imgs[1:])
    imgs[0].save('icon-256.png'); draw(96).save('icon-96.png')
    sheet = Image.new('RGBA', (256 + 128 + 64 + 48 + 32 + 24 + 16 + 80, 276), (243, 245, 251, 255)); x = 10
    for im in imgs: sheet.paste(im, (x, 10), im); x += im.width + 10
    sheet.save('/tmp/icon-sheet.png'); print('ok')
