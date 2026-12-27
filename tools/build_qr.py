import qrcode, json
BASE = "https://omni-sitee.vercel.app/"
def qr_path(data):
    q = qrcode.QRCode(version=None, error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=1, border=0)
    q.add_data(data); q.make(fit=True)
    m = q.get_matrix()
    n = len(m)
    d = []
    for y,row in enumerate(m):
        x = 0
        while x < n:
            if row[x]:
                x0 = x
                while x < n and row[x]: x += 1
                d.append(f"M{x0} {y}h{x-x0}v1h-{x-x0}z")
            else:
                x += 1
    return n, "".join(d)

tables = [f"{i:02d}" for i in range(1,100)]
out = {}
for t in tables:
    url = f"{BASE}?table={t}"
    n, d = qr_path(url)
    out[t] = {"size": n, "path": d, "url": url}
with open('src/js/qrcodes.js','w') as f:
    f.write("/* Table QR codes — generated offline (no CDN dependency).\n")
    f.write("   Each entry is a QR matrix path that renders as inline SVG. */\n")
    f.write("window.TABLE_QR = ")
    f.write(json.dumps(out, indent=0))
    f.write(";\n")
print("ok", len(out), "codes; matrix", out['01']['size'])
