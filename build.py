#!/usr/bin/env python3
"""
Omni.sitee — build script.

Concatenates the design system, data layer and page logic into three
self-contained HTML files (index.html, staff.html, admin.html) so every
page renders correctly with zero network requests — which is also what
the in-app preview needs. The production build (--prod) writes to deploy/
with cacheable external images and the /api transport enabled.

Pillow is optional: it is only used to make small inline thumbnails for
the demo staff/admin pages. Without it the build uses the committed thumb
bundle (assets/js/thumbs.js, ~72 KB for 18 images) so those pages stay
light; only if that file is missing does it fall back to the full-size
image bundle, so the build never fails on an optional dependency.
"""
import base64, io, json, os, re, shutil, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, 'src')


def read(p):
    # utf-8-sig drops a leading BOM (a BOM before <!DOCTYPE> pushes some mobile
    # browsers into quirks mode; index.html had one, staff/admin did not).
    with open(os.path.join(ROOT, p), 'r', encoding='utf-8-sig') as f:
        return f.read()


THUMBS_JS = 'assets/js/thumbs.js'


def thumb_bundle():
    """Small thumbnails for the staff/admin tables (keeps those pages light).

    Order of preference:
      1. Pillow, if installed — regenerates 128x96 q68 thumbs from assets/img.
      2. The committed thumb bundle (assets/js/thumbs.js) — what CI/Vercel use,
         so the demo staff/admin pages stay ~70 KB of images instead of ~1 MB.
      3. Only as a last resort, the full-size bundle (images.js) — correct but
         heavy; inlining megabyte photos into a table page is never ideal.
    """
    try:
        from PIL import Image
    except Exception:
        if os.path.exists(os.path.join(ROOT, THUMBS_JS)):
            return read(THUMBS_JS)
        return read('assets/js/images.js')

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
        print('production build -> deploy/  (external cached images, API transport)')

    build('index.html', ['src/js/store.js', 'src/js/customer.js'], full_images, out_dir)
    build('staff.html', ['src/js/qrcodes.js', 'src/js/store.js', 'src/js/staff.js'], small_images, out_dir)
    build('admin.html', ['src/js/store.js', 'src/js/admin.js'], small_images, out_dir)

    if prod:
        # The production pages carry their own image map (asset URLs), so the
        # demo-only inline bundles under assets/js/ are never requested there —
        # copying them would ship ~1 MB of dead base64 to the CDN.
        shutil.rmtree(os.path.join(ROOT, 'deploy', 'assets'), ignore_errors=True)
        shutil.copytree(
            os.path.join(ROOT, 'assets'),
            os.path.join(ROOT, 'deploy', 'assets'),
            ignore=shutil.ignore_patterns('js'),
        )


if __name__ == '__main__':
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    main()
