# Mid-Land Restaurant — Digital Menu · start here

**What this is:** a complete QR-menu product for Mid-Land Restaurant, Kodad —
customer menu → ordering → live bill → staff panel → owner dashboard,
plus the server layer (Vercel functions + Neon schema) and a reference API you can run locally.

## 1. Look at it in 10 seconds

Open **`index.html`** in any browser (double-click it — no server needed).
It is a single self-contained file: photography is embedded, data is in `localStorage`.

* Customer menu → `index.html` (add `?table=07` to act like a table QR)
* Staff panel → `staff.html` — password **`staff123`**
* Owner dashboard → `admin.html` — password **`admin123`**

The three demo pages share one dataset, so an order placed on the menu shows up in the
staff panel and the owner's revenue.

## 2. Edit it

```bash
python3 build.py           # rebuild index/staff/admin from src/
python3 build.py --prod    # production build → deploy/ (CDN images + API transport)
```

Source of truth is `src/`: `styles.css` (design system + motion layer), `js/store.js`
(data layer: localStorage in demo, `/api` in production), `js/customer.js`, `js/staff.js`,
`js/admin.js`, `pages/*.html`.

## 3. Run the real backend locally

```bash
node server/index.js       # reference API on :8080 (same contract as /api)
node tools/loadtest.mjs    # load + integrity suite (~35 s, 25 assertions)
```

## 4. Deploy for real

`README.md` §6 — Neon (`db/schema.sql`), bcrypt staff users, ntfy topics, Vercel env vars
(`.env.example`), then print the table QRs from **Staff → QR codes**.

Full documentation: **`README.md`** · test evidence: **`TEST-REPORT.md`**.
