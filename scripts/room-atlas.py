"""python3 scripts/room-atlas.py <folder with A_living.png …> : packs the rooms behind the towers' windows into public/tex/rooms.webp (4 x 2)"""
import sys, os
import numpy as np
from PIL import Image, ImageEnhance
d = sys.argv[1]; have = [n for n in ('A_living', 'B_bed2', 'C_living', 'A_bed2', 'B_living', 'C_bed2', 'B_bed1') if os.path.exists(f'{d}/{n}.png')]
def trim(im):      # only the room itself, from cove to floor: no dark walls around it
    a = np.asarray(im).max(2); row = a[int(im.height * .075):int(im.height * .11)].max(0) > 150; c = np.flatnonzero(row); y = np.flatnonzero(a[:, c[0] + 20:c[-1] - 20].max(1) > 150)
    return im.crop((int(c[0]), int(y[0]), int(c[-1]) + 1, int(im.height * .945)))
W = Image.new('RGB', (2320, 1024))
for i in range(8):
    im = Image.open(f'{d}/{have[i % len(have)]}.png').convert('RGB'); im = trim(im).resize((580, 512))
    if i >= len(have): im = im.transpose(Image.FLIP_LEFT_RIGHT)
    W.paste(im, ((i % 4) * 580, (1 - i // 4) * 512))        # row 0 of the shader is the bottom one
root = os.path.join(os.path.dirname(__file__), '..', 'public', 'tex'); W.save(f'{root}/rooms.webp', quality=82, method=6)
if os.path.isdir(f'{root}/m'): W.resize((1160, 512)).save(f'{root}/m/rooms.webp', quality=78, method=6)
