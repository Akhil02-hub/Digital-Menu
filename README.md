# Omni.sitee — Digital Menu

QR menu, table ordering, live table bill, staff panel and owner dashboard for restaurants.
The repository ships a working offline demo build (`index.html`, `staff.html`, `admin.html`)
plus the production stack: Vercel functions in `api/`, a Neon PostgreSQL schema in `db/`,
ntfy notifications and a runnable reference API in `server/index.js`.

Default brand data: Mid-Land Restaurant, Kodad (18-item menu, 16 tables). All branding,
menu items, tables and settings live in the data layer and can be changed from the staff
panel or database.

---

## 1. Try the demo

Open the root build files directly in a browser:

| File | What it is | Demo sign-in |
|---|---|---|
| `index.html` | Customer QR menu; add `?table=07` to act like a table QR | none — no login, ever |
| `staff.html` | Staff panel: orders, menu, tables/QR, requests | `staff123` (demo build only) |
| `admin.html` | Owner dashboard: revenue, orders, menu health | `admin123` (demo build only) |

The demo pages share one `localStorage` dataset (`omni.menu.v2`), so orders placed on the
customer page appear in the staff panel and the owner's dashboard. The demo passwords are
verified in the browser and are **not** used by the production build. **Staff → Reset demo
data** restores the starting dataset in demo mode only.

---

## 2. Features

### Customer menu (`index.html`)
- QR table detection (`?table=07`) with validation; unknown tables show an explicit message.
- Menu loads from `/api/menu` in production and from `localStorage` in the demo build.
  The customer page never silently falls back to demo data when the API fails.
- Search, category chips, scroll-spy, veg/non-veg marks, sold-out state, image fallbacks.
- Water bottle shortcut and inline water suggestion before checkout (dismissible).
- Cart with single GST-inclusive total; prices are always re-priced on the server.
- Order placement with `Idempotency-Key`, retry with backoff, and a durable local queue so
  a flaky network neither loses nor duplicates an order. Failed submissions show a retry UI.
- Live table bill: `GET /api/orders?table=…&since=…` scoped to the guest's current visit
  (starts on first visit in the session, resets after 6 hours of inactivity), refreshed
  while the sheet is open, with an offline/retry state instead of pretending the bill is empty.
- **Request bill** creates a `bill` request and notifies the waiters' ntfy topic.
- Accessible sheets: focus trap, `Escape` to close, focus returned to the trigger,
  `aria-hidden` and `inert`-style handling, reduced-motion support.

### Staff panel (`staff.html`)
- Production sign-in via `POST /api/auth` (bcrypt hash in `staff_users`, HttpOnly signed
  cookie); role-scoped session cookies keep staff and owner logins independent.
- Live board polling every 10 s in API mode, with a throttled warning toast when a refresh
  fails for non-auth reasons. An expired session returns to the login screen.
- Order lifecycle: `new → preparing → ready → delivered`, with `cancelled` from any active
  state. Delivered/cancelled are terminal. The UI advances one step at a time, matching the
  server's transition rules.
- Filters for active / all / cancelled; cancelled orders are clearly badged and read-only.
- Order cards show table, items, quantities, notes, time, totals and status actions.
- Menu CRUD with validated payloads, image URL checks, category assignment, availability
  toggles, water flag, and safe image previews.
- Tables + QR page: lists tables, lets staff add tables, creates per-table QR tokens, and
  renders printable QR SVGs using the configured `menuBaseUrl` (falling back to the deployed
  origin). New tables get an unguessable token (`t` + 12 random bytes, base64url); the legacy
  seeded `midland-NN` tokens keep resolving so printed QRs stay valid. Public QR links resolve
  the table by token without exposing the token itself in the resolved response.
- Demo-only reset card is hidden in API mode.

### Owner dashboard (`admin.html`)
- Owner-role sign-in via the same auth API (a staff cookie cannot open `/api/stats`).
- Today's and this month's revenue/orders (cancelled orders excluded), computed in the
  restaurant's business timezone (`RESTAURANT_TIMEZONE`, default `Asia/Kolkata`).
- 14-day revenue chart, 6-month trend, daily order table; menu totals/availability.
- Order monitoring with step-by-step status transitions and UTC-safe day labels.

### API (`api/`, Vercel functions)

| Route | Methods | Access |
|---|---|---|
| `/api/menu` | `GET`, `POST`, `PATCH`, `DELETE` | public read; staff/owner write |
| `/api/orders` | `GET`, `POST`, `PATCH` | public `POST` + public `GET?table=…` (bill); staff/owner list & status updates |
| `/api/tables` | `GET`, `POST` | public `GET?token=…` (returns `{table:{table,seats}}`); staff/owner list/create |
| `/api/stats` | `GET` | owner only |
| `/api/auth` | `GET`, `POST`, `DELETE` | public session check/login; `DELETE[?role=staff\|owner]` clears that role's cookie (bare `DELETE` clears all) |
| `/api/health` | `GET` | public diagnostic (no secrets; 503 when DB/slug unavailable) |

Contract notes:
- `GET /api/menu` returns `{categories, items, restaurant, settings}`, supports ETag /
  `If-None-Match` → `304`, and sends cache headers. `settings` includes `taxRate: 5`,
  `taxInclusive: true`, `menuBaseUrl`.
- Prices are GST-inclusive: `subtotal` is the sum of server menu prices × quantities,
  `tax = Math.round(subtotal * 5 / 105)`, `total = subtotal`.
- `POST /api/orders` accepts `{table, type, items, note}` plus `Idempotency-Key`. Server
  validates item ids, quantities (1–20), table existence and payload shape; the same key
  with the same payload replays the original order, a different payload returns `409`.
- Daily order codes (`#N`) are allocated in the business timezone; a unique index on
  `(restaurant_id, business_date, daily_seq)` prevents duplicates. Inserts retry on collision.
- Public order reads (`?table=…`) return only the table's current visit window, omit kitchen
  notes, and support `since`, `limit`, `offset`; response is
  `{orders, total, limit, offset, serverTime}`.
- Per-table token bucket (`TABLE_RATE` / `TABLE_BURST`) defends `POST /api/orders` with
  `429` + `Retry-After: 1`.
- `PATCH /api/orders` enforces transitions and sets `delivered_at` on delivery.
- `GET /api/stats` supports today, month, 14-day daily and 6-month monthly series; excludes
  cancelled orders; computes dates in the restaurant timezone.

Reference implementation: `server/index.js` mirrors the same contract using in-memory data
with env-configured credentials (`STAFF_PASSWORD`/`OWNER_PASSWORD` or bcrypt hashes). It is
for local development, contract tests and the read-only load test.

---

## 3. Environment

Copy `.env.example` to `.env` and fill values. Never commit `.env`.

Required for production:
- `DATABASE_URL` — Neon pooled connection string (server-side only).
- `SESSION_SECRET` — at least 16 characters (use 32+ random bytes); signs session cookies.
- `RESTAURANT_SLUG` — slug in `restaurants` (default `menudemo`).
- `RESTAURANT_TIMEZONE` — IANA zone for business dates (default `Asia/Kolkata`).
- `MENU_BASE_URL` — public menu origin used for QR helpers.
- Login accounts: insert `staff_users` rows with bcrypt hashes (see below).
- ntfy: `NTFY_URL`, `NTFY_TOPIC_KITCHEN`, `NTFY_TOPIC_WAITERS`, optional `NTFY_TOKEN`.
- Optional: `COOKIE_SECURE=1` outside Vercel/production, `CORS_ORIGIN` allowlist for the
  reference server.

Create password hashes with:

```bash
node -e "console.log(require('bcryptjs').hashSync('your-password', 10))"
```

```sql
insert into staff_users (restaurant_id, role, password_hash)
select id, 'staff', '$2a$10$...' from restaurants where slug = 'menudemo';
```

---

## 4. Structure

```
index.html, staff.html, admin.html   demo build (inline images, localStorage)
deploy/                             production build (external assets, /api transport)
src/
  styles.css                        design system + motion + responsive rules
  js/store.js                       data layer: local demo store / API transport, queue, auth
  js/customer.js                    customer UI logic
  js/staff.js, js/admin.js          staff and owner UI logic
  js/qrcodes.js                     pre-generated table QR matrices
  pages/*.html                      page templates
assets/                             food photography and bundled image maps
assets/js/images.js, thumbs.js     inline image bundles (full photos / 128x96 thumbnails)
api/
  _db.js, _auth.js, _http.js, _ntfy.js   shared helpers (Neon client, HMAC sessions, validation, ntfy)
  menu.js, orders.js, tables.js, stats.js, auth.js, health.js
db/schema.sql                       idempotent schema, indexes, views and seed data
server/index.js                     runnable reference API (same contract as /api)
tools/
  build.mjs, build_qr.py, loadtest.mjs, build_images.py
test/
  api.test.mjs                      API contract suite (PGlite)
  e2e/demo-ux.mjs, e2e/api-mode.mjs headless-Chromium suites
  helpers/                          mem-db, harness, api-host
vercel.json                         routes, headers, CSP, caching
```

### Build

```bash
node tools/build.mjs            # demo → root index.html/staff.html/admin.html
node tools/build.mjs --prod     # production → deploy/ (window.OMNI_API = true)
```

`node tools/build.mjs` locates Python 3 and calls `build.py`; `python3 build.py` works
directly too. Regenerate QR matrices with `python3 tools/build_qr.py` or pass a base URL
(`MENU_BASE_URL`). `assets/` images are served externally in the production build.

### Two transports

| Build | Images | Data |
|---|---|---|
| root `index.html` / `staff.html` / `admin.html` | inline data URIs (offline) | `localStorage`, shared across the three pages |
| `deploy/*` | `assets/img/*.jpg` with long-lived cache | `/api` (`window.OMNI_API = true`), no local seeding |

In API mode, failures never downgrade to local/demo data. Pages keep the last successful
data where appropriate, show explicit error/offline states, and surface auth failures.

---

## 5. Run locally

```bash
node tools/build.mjs            # rebuild demo pages after editing src/
node tools/build.mjs --prod     # rebuild deploy/
node server/index.js            # reference API on :8080 (needs STAFF_PASSWORD/OWNER_PASSWORD or hashes, SESSION_SECRET)
node tools/loadtest.mjs --base http://127.0.0.1:8080   # read-only contract + load checks
```

### Load test safety

`tools/loadtest.mjs` is **read-only by default**. Write scenarios (order placement, status
transitions, cancellation, idempotency) require `--write` and `LOADTEST_STAFF_PASSWORD` /
`LOADTEST_OWNER_PASSWORD`.

Write tests are refused against the production hostnames (`omni-sitee.vercel.app`,
`menudemo-one.vercel.app`) and against any non-loopback host unless both
`--staging-writes` and `LOADTEST_ALLOW_STAGING_WRITES=1` are supplied. Run writes
only against a disposable local/staging environment — never production data. Reports default
to the OS temp directory (`--json <path>` overrides).

---

## 6. Deploy (Vercel + Neon + ntfy)

1. Create a Neon project and apply the schema:
   `psql "$DATABASE_URL" -f db/schema.sql` (idempotent; safe on new and existing installs).
2. Insert staff/owner accounts into `staff_users` with bcrypt hashes (see §3).
3. Create two private ntfy topics (or self-host) and set the `NTFY_*` variables.
4. Import the repo in Vercel and configure the environment variables from `.env.example`.
   Build command: `node tools/build.mjs --prod` (or `npm run build`), output `deploy/`.
5. Set `menu_base_url` on the `restaurants` row (or `MENU_BASE_URL`) to your deployed origin.
6. Print QR codes from **Staff → QR codes → SVG**, one per table.

`vercel.json` routes `/api/*`, applies security headers (CSP, `X-Content-Type-Options`,
`Referrer-Policy`, `X-Frame-Options`), and caches static assets. No `/api/_metrics` endpoint
exists; monitoring uses `/api/health` and `/api/stats`.

---

## 7. Security notes

- Secrets (`DATABASE_URL`, `SESSION_SECRET`, ntfy tokens, password hashes) live only in
  server-side env/DB; the browser bundle contains none of them.
- Session cookies are HttpOnly, SameSite=Lax, Secure on Vercel/production (or with
  `COOKIE_SECURE=1`), signed with HMAC-SHA256 (`SESSION_SECRET`) and verified with a
  timing-safe comparison. Staff (`omni_session_staff`) and owner (`omni_session_owner`)
  cookies are independent; a legacy `omni_session` cookie is still accepted for migration.
- Login is rate-limited; response timing is padded with a dummy bcrypt comparison when the
  account/role is missing.
- Role checks are enforced on every privileged route (`/api/stats` owner-only; menu/tables/
  order board staff or owner). Public table bill responses omit notes and internal fields.
- Prices are always read from `menu_items` server-side; client prices are ignored.
- Checkout is idempotent: `idempotency_key` + request hash + partial unique index prevent
  duplicates; conflicting reuse returns `409`.
- Order/table/menu inputs are validated and normalized; SQL uses parameterized Neon tagged
  templates; JSON body size is bounded (`413`); errors are generic.
- ntfy calls are fire-and-forget with a short timeout and never fail an order.
- **Demo build** authenticates in-browser against demo hashes only. It is intended for
  preview, not for real deployment; production relies on the API + bcrypt + signed cookies.

---

## 8. Testing

```bash
npm test                 # API contract suite (real handlers over in-memory Postgres/PGlite)
npm run test:e2e         # headless-Chromium suites: demo build + production build (API mode)
npm run test:load        # read-only contract + load checks against the reference server
```

- `test/api.test.mjs` — the real Vercel handlers (`api/*.js`) against PGlite applying the
  real `db/schema.sql`: auth/session cookies, role-scoped logout, menu ETag/304 and CRUD
  validation, table token lookup (legacy `midland-NN` + unguessable new tokens), orders
  validation/GST/idempotency/transitions/rate limiting and concurrent daily-code allocation,
  stats timezone and cancellation exclusion.
- `test/e2e/demo-ux.mjs` — the built demo pages in Chromium: QR table handling (valid,
  invalid, unknown), menu rendering and photos, cart/checkout, live bill, staff board
  actions, QR page, owner charts, and logout reachability at phone width.
- `test/e2e/api-mode.mjs` — the production build served through the real handlers
  (`test/helpers/api-host.mjs`, HTTP bridge over PGlite): guest order → bill → request bill →
  staff login/advance → owner KPIs/chart → unknown-table rejection → wrong-password error.
- `tools/loadtest.mjs` — contract + load checks against the reference server or staging,
  read-only by default, temp-dir JSON reports (`--write` needs `LOADTEST_STAFF_PASSWORD` /
  `LOADTEST_OWNER_PASSWORD`).
- `test/helpers/` — `mem-db.mjs` (PGlite stand-in for `api/_db.js`), `harness.mjs` (copies
  `api/` and calls handlers directly), `api-host.mjs` (HTTP bridge for browser tests).

See `TEST-REPORT.md` for the latest results and `.audit/FINDINGS.md` for the audit log.

---

## 9. Design system

Warm ivory `#F7F4ED`, forest `#244B3B`, burnt orange `#E56A45`, charcoal `#242923`, beige
`#E6E0D5`, success `#287A50`, warning `#CB8A25`, error `#C84B43`, muted `#777D75`.

Tokens are CSS variables at the top of `src/styles.css`. Touch targets are 44 px, typography
uses the bundled system serif/sans stacks, and `prefers-reduced-motion` disables animation.
The restaurant logo is inline SVG (`logoSVG()`), and every food image has an error fallback.
