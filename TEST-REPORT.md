# Test report

**Product:** Omni.sitee Digital Menu — customer QR menu, staff panel, owner dashboard,
Vercel API handlers, reference API (`server/index.js`), Neon schema
**Date:** 2026-12-29
**Environment:** Linux sandbox, Node v22.22.3; headless Chromium; no real Neon database
(PGlite stands in for Postgres), no production traffic, no network writes.

## 1. Summary

| Suite | Scope | Result |
|---|---|---|
| `test/api.test.mjs` — API contract on PGlite | real `api/*.js` handlers + real `db/schema.sql`: auth/cookies, role logout, menu CRUD/ETag, table tokens, orders validation/GST/idempotency/concurrency, stats, health, cron | **13 / 13 passed** |
| `test/e2e/demo-ux.mjs` — demo build in Chromium | QR tables (valid/invalid/unknown), menu + photos, cart, water nudge, checkout, success dialog a11y, live bill, request bill, staff flows, owner dashboard, mobile logout | **47 / 47 passed** |
| `test/e2e/api-mode.mjs` — production build over real handlers | `deploy/` served by `test/helpers/api-host.mjs`: guest order `#1`, bill, request bill, staff login/advance, owner KPIs/chart, unknown table, wrong password | **20 / 20 passed** |
| `tools/loadtest.mjs --base http://127.0.0.1:8080` | menu ETag/304 load, access guards, public bill shape/privacy | **15 / 15 passed** |
| `tools/loadtest.mjs --base http://127.0.0.1:8080 --write` | orders, idempotency/conflict, GST repricing, transitions, stats cancellation, flood tolerance, role-scoped logout | **57 / 57 passed** |

All suites exited 0. `DATABASE_URL` was not configured; the API suite uses an in-memory
Postgres (PGlite) that applies the committed `db/schema.sql`, and the reference server runs
in memory.

## 2. Reproduce

```bash
npm install
node --test test/api.test.mjs                 # API contract (no DB, no browser)
node tools/build.mjs                          # demo build → root pages
python3 -m http.server 8090 &                 # serve the demo build
node test/e2e/demo-ux.mjs --base http://127.0.0.1:8090
node tools/build.mjs --prod                   # production build → deploy/
node test/helpers/api-host.mjs --port 8091 &  # deploy/ + real /api handlers
node test/e2e/api-mode.mjs --base http://127.0.0.1:8091

PORT=8080 SESSION_SECRET=... STAFF_PASSWORD=... OWNER_PASSWORD=... node server/index.js
node tools/loadtest.mjs --base http://127.0.0.1:8080
LOADTEST_STAFF_PASSWORD=... LOADTEST_OWNER_PASSWORD=... \
  node tools/loadtest.mjs --write --base http://127.0.0.1:8080
```

The E2E suites need a Chromium binary (`CHROME_PATH`, or `/tmp/chromium` in this sandbox;
`PUPPETEER_PATH` points at `puppeteer-core`).

## 3. Load-test safety guards

- Default mode is **read-only**; no rows are written unless `--write` is passed.
- `--write` is refused against both production hostnames (`omni-sitee.vercel.app`,
  `menudemo-one.vercel.app`) and against any non-loopback host unless both
  `--staging-writes` and `LOADTEST_ALLOW_STAGING_WRITES=1` are supplied.
- Reports default to the OS temp directory, not the repository.

## 4. Defects found and fixed in this pass

Full table in `.audit/FINDINGS.md`. Highlights:

| Sev | Area | Finding → fix |
|---|---|---|
| P0 | `src/js/store.js` | `normalizeLocalDb` returned the `changed` boolean so `localStorage` was overwritten with `false` on first reload → 0 dishes. Now returns the db and repairs missing collections. |
| P0 | `src/js/store.js` | `safeImageUrl` rejected `data:image/jpeg`, so every demo dish photo fell back to placeholder art. Now accepts jpeg/jpg/png/webp/gif/svg. |
| P0 | `db/schema.sql` | `JOIN (VALUES …)` without a condition broke the menu seed on a fresh DB. Now `cross join`; seeds 1 restaurant / 16 tables / 6 categories / 18 items. |
| P1 | `api/orders.js` | `max(code)+1` raced under concurrent checkouts (24×500 in a 60-request burst). New `order_counters` + atomic CTE; 60 parallel POSTs → 30×201 + 30×429, codes `#1..#30` unique. |
| P1 | `src/js/store.js` | Local `stats()` ignored `dailySummaries`, so owner charts collapsed after the 24 h prune. Now folds per-day totals. |
| P1 | `src/js/staff.js` | Status buttons compared numeric API ids to string `data-id` → silently did nothing in production. |
| P2 | `src/js/customer.js` | Unknown-but-well-formed tables (`?table=99`) rendered a menu. Now probed (`GET /api/orders?table=` 404 / `Omni.tables()`). |
| P2 | `src/pages/index.html` | UTF-8 BOM before `<!DOCTYPE>`; stripped, and `build.py` reads `utf-8-sig`. |
| P2 | staff/admin pages | No logout reachable below 640 px. Topbar logout is now always visible. |
| P2 | `build.py` | Demo staff/admin inlined the full ~1 MB photo bundle when Pillow was absent; committed `assets/js/thumbs.js` (72 KB) → staff 539 KB, admin 233 KB. |
| P2 | QR tokens | New tables used predictable `midland-NN` tokens; now `t` + 12 random bytes (legacy tokens still resolve). |
| P2 | QR base URL | `build_qr.py`, reference server and loadtest guard disagreed on the domain; aligned to `menudemo-one.vercel.app`. |
| P2 | Bill window | Guest 6 h vs staff 4 h → one `OPEN_BILL_WINDOW` (6 h); guest ticker now signature-guarded (no innerHTML rewrite when unchanged). |
| P2 | `#success` dialog | `role=dialog` with no `aria-hidden`/focus/Escape handling. Now toggles `aria-hidden`, moves/traps focus, Escape closes and restores scroll. |
| P2 | `build.py --prod` | Prod copied the 1 MB demo-only `assets/js/images.js`; excluded → deploy 3.5 MB → 2.4 MB. |

## 5. Build verification

After the final source edits:

- `node tools/build.mjs` → root `index.html` (1195 KB), `staff.html` (539 KB), `admin.html` (233 KB).
- `node tools/build.mjs --prod` → `deploy/index.html` (207 KB), `deploy/staff.html` (469 KB),
  `deploy/admin.html` (163 KB), plus `deploy/assets/img/*` only.
- `node --check` passed for all edited JS files (`src/js/*.js`, `api/*.js`, `server/index.js`,
  `tools/*.mjs`).
- All three pages start with `<` (no BOM).
