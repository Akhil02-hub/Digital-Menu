# Omni.sitee — Digital Menu · Start here

**What this is:** a complete QR-menu product — customer menu → ordering → live bill →
staff panel → owner dashboard — plus the server layer (Vercel functions + Neon schema) and
a runnable reference API you can try locally.

## 1. Look at it in 10 seconds

Open **`index.html`** in any browser (double-click it — no server needed).
It is a single self-contained file: photography is embedded, data is in `localStorage`.

* Customer menu → `index.html` (add `?table=07` to act like a table QR)
* Staff panel → `staff.html` — demo password **`staff123`**
* Owner dashboard → `admin.html` — demo password **`admin123`**

These demo passwords are browser-side demo credentials for the root build only; the
production `deploy/` build authenticates through `/api/auth` (bcrypt + signed HttpOnly cookie).

The three demo pages share one dataset, so an order placed on the menu shows up in the
staff panel and the owner's revenue.

## 2. Edit it

```bash
node tools/build.mjs            # rebuild root index/staff/admin from src/
node tools/build.mjs --prod     # production build → deploy/ (CDN images + /api transport)
```

(Equivalent direct form: `python3 build.py` / `python3 build.py --prod`.)

Source of truth is `src/`: `styles.css` (design system + motion layer), `js/store.js`
(data layer: localStorage in demo, `/api` in production), `js/customer.js`, `js/staff.js`,
`js/admin.js`, `pages/*.html`. QR matrices can be regenerated with
`python3 tools/build_qr.py [base-url]` (or `MENU_BASE_URL`).

## 3. Run the real backend locally

```bash
# STAFF_PASSWORD / OWNER_PASSWORD (or *_PASSWORD_HASH) and SESSION_SECRET (>= 16 chars)
node server/index.js       # reference API on :8080 (same contract as /api)
node tools/loadtest.mjs --base http://127.0.0.1:8080   # read-only contract + load checks
```

`--write` scenarios require `LOADTEST_STAFF_PASSWORD` / `LOADTEST_OWNER_PASSWORD`, are
blocked against production, and should only ever be used against a disposable local/staging
server. Reports go to the OS temp directory unless `--json` is passed.

## 4. Deploy for real

Read `README.md` §6 — Neon (`db/schema.sql`, idempotent), bcrypt staff users, ntfy topics,
Vercel env vars (`.env.example`), then print the table QRs from **Staff → QR codes**.

Full documentation: **`README.md`** · latest verification: **`TEST-REPORT.md`**.
