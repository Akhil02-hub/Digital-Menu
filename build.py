#!/usr/bin/env python3
"""
Omni.sitee — build script.

Concatenates the design system, data layer and page logic into three
self-contained HTML files (index.html, staff.html, admin.html) so every
page renders correctly with zero network requests — which is also what
the in-app preview needs. The same sources can be served as normal
separate .css/.js files on Vercel; nothing in them depends on the bundling.
"""
import base64, io, json, os, re, shutil, sys
from PIL import Image

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, 'src')

def read(p):
    with open(os.path.join(ROOT, p), 'r', encoding='utf-8') as f:
        return f.read()

def thumb_bundle():
    """Small thumbnails for the staff/admin tables (keeps those pages light)."""
    out = {}
    imgdir = os.path.join(ROOT, 'assets', 'img')
    for name in sorted(os.listdir(imgdir)):
        if not name.endswith('.jpg') or name == 'hero.jpg':
            continue
        key = name[:-4]
        im = Image.open(os.path.join(imgdir, name)).convert('RGB').resize((128, 96), Image.LANCZOS)
        b = io.BytesIO()
        im.save(b, 'JPEG', quality=68, optimize=True)
        out[key] = 'data:image/jpeg;base64,' + base64.b64encode(b.getvalue()).decode()
    return 'window.FOOD_IMAGES = ' + json.dumps(out) + ';\n'

PROD_IMAGES = """/* Production image map — real files, served from the CDN and cached for a year.
   Page weight drops from ~1 MB of inline base64 to a few kB of HTML. */
window.FOOD_IMAGES = %s;
"""

def prod_image_map():
    """Map keys to cacheable asset URLs instead of inline data URIs."""
    out = {}
    for name in sorted(os.listdir(os.path.join(ROOT, 'assets', 'img'))):
        if name.endswith('.jpg'):
            out[name[:-4]] = 'assets/img/' + name
    return PROD_IMAGES % json.dumps(out)


def build(page, js_files, images_js, out_dir=None):
    css = read('src/styles.css')
    js = []
    js.append('/* ---- food photography bundle ---- */')
    js.append(images_js)
    for f in js_files:
        js.append('/* ---- ' + f + ' ---- */')
        js.append(read(f))
    html = read('src/pages/' + page)
    if out_dir:                       # production build talks to /api, not localStorage
        html = html.replace('<script>/*__JS__*/</script>',
                            '<script>window.OMNI_API = true;</script>\n<script>/*__JS__*/</script>')
    html = html.replace('/*__CSS__*/', css)
    html = html.replace('/*__JS__*/', '\n'.join(js))
    out = os.path.join(ROOT, out_dir, page) if out_dir else os.path.join(ROOT, page)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'w', encoding='utf-8') as f:
        f.write(html)
    print(f'{(out_dir + "/" if out_dir else "") + page:22s} {os.path.getsize(out)/1024:8.0f} KB')

def main():
    prod = '--prod' in sys.argv
    full_images = prod_image_map() if prod else read('assets/js/images.js')
    small_images = prod_image_map() if prod else thumb_bundle()
    out_dir = 'deploy' if prod else None

    if prod:
        print('production build → deploy/  (external cached images, API transport)')

    build('index.html', ['src/js/store.js', 'src/js/customer.js'], full_images, out_dir)
    build('staff.html', ['src/js/qrcodes.js', 'src/js/store.js', 'src/js/staff.js'], small_images, out_dir)
    build('admin.html', ['src/js/store.js', 'src/js/admin.js'], small_images, out_dir)

    if prod:
        shutil.rmtree(os.path.join(ROOT, 'deploy', 'assets'), ignore_errors=True)
        shutil.copytree(os.path.join(ROOT, 'assets'), os.path.join(ROOT, 'deploy', 'assets'))

if __name__ == '__main__':
    main()
