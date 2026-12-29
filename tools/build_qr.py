"""Regenerate the offline table QR matrices in src/js/qrcodes.js.

Usage:
    python3 tools/build_qr.py [base-url]

The base URL can also be supplied via MENU_BASE_URL. It defaults to the
production menu URL. Tables 01-99 are generated as clean `?table=NN` links.
"""
import json
import os
import sys

try:
    import qrcode
except ImportError:  # pragma: no cover - tooling helper
    sys.exit("qrcode is required: pip install qrcode")


DEFAULT_BASE = "https://menudemo-one.vercel.app/"
DEFAULT_OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src", "js", "qrcodes.js")


def normalize_base(raw: str) -> str:
    base = (raw or "").strip()
    if not base:
        base = DEFAULT_BASE
    if not (base.startswith("http://") or base.startswith("https://")):
        sys.exit("MENU_BASE_URL / base URL must start with http:// or https://")
    return base[:-1] if base.endswith("/") else base


def qr_path(data: str):
    q = qrcode.QRCode(version=None, error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=1, border=0)
    q.add_data(data)
    q.make(fit=True)
    m = q.get_matrix()
    n = len(m)
    d = []
    for y, row in enumerate(m):
        x = 0
        while x < n:
            if row[x]:
                x0 = x
                while x < n and row[x]:
                    x += 1
                d.append(f"M{x0} {y}h{x - x0}v1h-{x - x0}z")
            else:
                x += 1
    return n, "".join(d)


def main():
    raw_base = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("MENU_BASE_URL") or DEFAULT_BASE
    base = normalize_base(raw_base)
    out = {}
    for i in range(1, 100):
        t = f"{i:02d}"
        url = f"{base}/?table={t}" if "?" not in base else f"{base}&table={t}"
        n, d = qr_path(url)
        out[t] = {"size": n, "path": d, "url": url}
    with open(DEFAULT_OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write("/* Table QR codes - generated offline (no CDN dependency).\n")
        f.write("   Each entry is a QR matrix path that renders as inline SVG. */\n")
        f.write("window.TABLE_QR = ")
        f.write(json.dumps(out, indent=0))
        f.write(";\n")
    print(f"ok {len(out)} codes; matrix {out['01']['size']}; base {base}")


if __name__ == "__main__":
    main()
