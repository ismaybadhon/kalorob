# SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
# SPDX-License-Identifier: GPL-3.0-or-later
# Android icons of Kalorob Mic: the same hanging letter as the laptop app, on the red of the record button.
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '../desktop'))
from make_icon import draw, ALTA

for d, px in (('mdpi', 48), ('hdpi', 72), ('xhdpi', 96), ('xxhdpi', 144), ('xxxhdpi', 192)):
    os.makedirs(f'res/mipmap-{d}', exist_ok=True)
    draw(px, tile=ALTA).save(f'res/mipmap-{d}/ic_launcher.png')
for d, px in (('mdpi', 24), ('hdpi', 36), ('xhdpi', 48), ('xxhdpi', 72), ('xxxhdpi', 96)):
    os.makedirs(f'res/drawable-{d}', exist_ok=True)
    draw(px, bg=False).save(f'res/drawable-{d}/ic_stat_mic.png')
draw(512, tile=ALTA).save('icon-512.png')
print('icons ok')
