#!/usr/bin/env python3
"""
Builds the bundled food photography.

Every photo is normalised to a 4:3 landscape frame that the card fills
completely — no letterboxing, no bars — so a card never looks half empty.
Portrait sources are cropped around their focal point (gently above centre,
where a glass or bottle reads best) instead of being padded on a canvas.

Run from the repo root:  python3 tools/build_images.py
"""
from PIL import Image
import base64, io, json, os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))

SRC = {
 # Mid-Land Restaurant, Kodad — breakfast, biryani, curries, chinese, bakery
 'masala_dosa':         ('raw/masala_dosa.jpg',         0.50),
 'idli_vada':           ('raw/idli_vada.jpg',           0.50),
 'chicken_biryani':     ('raw/chicken_biryani.jpg',     0.50),
 'mutton_biryani':      ('raw/mutton_biryani.jpg',      0.50),
 'paneer_biryani':      ('raw/paneer_biryani.jpg',      0.50),
 'chicken_65':          ('raw/chicken_65.jpg',          0.50),
 'paneer_tikka':        ('raw/paneer_tikka.jpg',        0.50),
 'chicken_manchurian':  ('raw/chicken_manchurian.jpg',  0.50),
 'tandoori_chicken':    ('raw/tandoori_chicken.jpg',    0.50),
 'margherita_pizza':    ('raw/margherita_pizza.jpg',    0.50),
 'paneer_butter_masala':('raw/paneer_butter_masala.jpg',0.50),
 'dal_makhani':         ('raw/dal_makhani.jpg',         0.50),
 'veg_fried_rice':      ('raw/veg_fried_rice.jpg',      0.50),
 'cold_coffee':         ('raw/cold_coffee.jpg',         0.50),
 'lime_soda':           ('raw/lime_soda.jpg',           0.50),
 'water_bottle':        ('raw/water_bottle.jpg',        0.50),
 'brownie':             ('raw/brownie.jpg',             0.50),
 'gulab_jamun':         ('raw/gulab_jamun.jpg',         0.50),
}

CW, CH = 640, 480

def frame(path, focus=0.5):
    """Return a 4:3 image that fills the frame, cropping around `focus`."""
    im = Image.open(path).convert('RGB')
    w, h = im.size
    target = CW / CH
    if w / h > target:                      # too wide -> trim the sides
        nw = int(h * target)
        x = (w - nw) // 2
        im = im.crop((x, 0, x + nw, h))
    else:                                   # too tall -> trim top/bottom around the focal point
        nh = int(w / target)
        y = int((h - nh) * focus)
        y = max(0, min(h - nh, y))
        im = im.crop((0, y, w, y + nh))
    return im.resize((CW, CH), Image.LANCZOS)

def main():
    out, sizes = {}, []
    os.makedirs(os.path.join(ROOT, 'assets/img'), exist_ok=True)
    for key, (rel, focus) in SRC.items():
        im = frame(os.path.join(ROOT, rel), focus)
        im.save(os.path.join(ROOT, f'assets/img/{key}.jpg'), 'JPEG', quality=82, optimize=True, progressive=True)
        # the inlined copy is smaller: it only has to look right in a card
        inline = im.resize((520, 390), Image.LANCZOS)
        b = io.BytesIO()
        inline.save(b, 'JPEG', quality=66, optimize=True, progressive=True)
        out[key] = 'data:image/jpeg;base64,' + base64.b64encode(b.getvalue()).decode()
        sizes.append((key, len(b.getvalue()) // 1024))

    # wide hero crop
    im = Image.open(os.path.join(ROOT, SRC['chicken_biryani'][0])).convert('RGB')
    w, h = im.size
    tr = 1200 / 560
    if w / h > tr:
        nw = int(h * tr); x = (w - nw) // 2; im = im.crop((x, 0, x + nw, h))
    else:
        nh = int(w / tr); y = (h - nh) // 2; im = im.crop((0, y, w, y + nh))
    im = im.resize((1200, 560), Image.LANCZOS)
    im.save(os.path.join(ROOT, 'assets/img/hero.jpg'), 'JPEG', quality=84, optimize=True, progressive=True)
    b = io.BytesIO(); im.resize((1000, 467), Image.LANCZOS).save(b, 'JPEG', quality=66, optimize=True, progressive=True)
    out['hero'] = 'data:image/jpeg;base64,' + base64.b64encode(b.getvalue()).decode()

    with open(os.path.join(ROOT, 'assets/js/images.js'), 'w') as f:
        f.write('/* Omni.sitee — bundled food photography, each framed 4:3 so cards fill edge to edge.\n'
                '   In production these are replaced by the external image URLs stored in Neon. */\n')
        f.write('window.FOOD_IMAGES = ' + json.dumps(out) + ';\n')

    print('cards:', ', '.join(f'{k} {s}KB' for k, s in sizes))
    print('total bundle:', os.path.getsize(os.path.join(ROOT, 'assets/js/images.js')) // 1024, 'KB')

if __name__ == '__main__':
    main()
