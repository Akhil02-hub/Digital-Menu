# QA + design audit — findings log

Branch: arena/48980cd9-digital-menu · base 6fe72cf

Status: **all confirmed P0/P1/P2 bugs fixed and verified** (see "Verification" below).

## How these were found
- Read every source file (src, api, server, db, tools, docs).
- `test/api.test.mjs` — real Vercel handlers against an in-memory PostgreSQL (PGlite) with the real `db/schema.sql`.
- `test/e2e/demo-ux.mjs` — headless Chromium driving the built demo pages.
- `test/e2e/api-mode.mjs` — headless Chromium against the production build served through the
  real handlers (`test/helpers/api-host.mjs`, HTTP bridge over PGlite).
- Existing `tools/loadtest.mjs` against `server/index.js` (read-only 15/15, write 57/57).

## Confirmed bugs (all FIXED)

| # | Sev | Where | What | Fix |
|---|-----|-------|------|-----|
| 1 | P0 | `db/schema.sql` seed | Bare `JOIN (VALUES …)` has no join condition → syntax error at the menu_items seed; a fresh DB stops seeding half-way (18 items never inserted). | `cross join` — verified 1 restaurant / 16 tables / 6 categories / 18 items. |
| 2 | P0 | `src/js/store.js` `read()` | `normalizeLocalDb` returned the `changed` boolean, not the db → first reload persists `false` to `localStorage` → 0 dishes, `TypeError` on staff/admin, random re-seed next load. | Return `db` (and repair missing `items/categories/tables/counter`). Verified 18 dishes on reload #1 and #2. |
| 3 | P0 | `src/js/store.js` `safeImageUrl()` | Only `data:image/svg+xml` accepted while the demo bundle is `data:image/jpeg;base64,…` → all 18 dish cards showed the grey placeholder. | Accept `data:image/(svg+xml\|jpeg\|jpg\|png\|webp\|gif)`. Verified photos render (`naturalWidth` 520 demo, 640 prod). |
| 4 | P1 | `src/js/store.js` `stats()` (local) | Series/today/month only read `db.orders`; orders older than 24 h are rolled into `dailySummaries`, so charts collapsed after the first prune. | Fold `dailySummaries` into per-day totals; series `[16430,…,7340]`, months non-zero. |
| 5 | P1 | `api/orders.js` daily code | `max(code)+1` then insert races under concurrent checkouts (60 parallel → 24×500 `23505`). | New `order_counters(restaurant_id, business_date, last_code)` + atomic CTE upsert. 60 parallel POSTs → 30×201 + 30×429, codes `#1..#30` unique. |
| 6 | P1 | `src/js/staff.js` order actions | `x.id === id` compared a numeric API id to the string `data-id` → status buttons silently did nothing in production. | `String(x.id) === String(id)`. |
| 7 | P2 | `src/js/customer.js` | Well-formed but nonexistent table (`?table=99`) rendered a full menu; guest only found out at checkout. | `tableExists()` probe (API: `GET /api/orders?table=NN&limit=1` 404; demo: `Omni.tables()`); `boot()` → `startApp()`. API + reference server now 404 unknown `?table=` for every caller. |
| 8 | P2 | `test/api.test.mjs` | Auth assertions assumed the server revokes the old cookie; logout is cookie-clearing (stateless). Stats `daily`/`monthly` only contain days with data. | Assert `set-cookie` `Max-Age=0` (owner cookie survives); sparse stats arrays asserted as-is. |
| 9 | P2 | `src/pages/index.html` | UTF-8 BOM sat before `<!DOCTYPE>` (quirks-mode risk on mobile). | BOM stripped; `build.py` `read()` uses `utf-8-sig`. |
| 10 | P2 | `src/js/store.js` seed/orders | Seed order codes off-by-one (`code++` after use) and local orders used a global `#1001+` sequence unlike the server's daily `#1…`. | `var seq = code++`; local orders use `nextDailyCode` (daily `#N` like the server). |
| 11 | P2 | `src/js/store.js` API `refresh()` | API-mode restaurant profile only mapped a few fields (address/locality/region/postal/phone/whatsapp/geo/links/logo missing → settings/about sheet incomplete in production). | Map the full profile (safe-href/`safeHttpUrl` for links, `safeImageUrl` for logo). |
| 12 | P2 | `src/styles.css` / staff+admin pages | No logout reachable on phones: `#topLogout` was `hide-mobile` (<640px hidden) and `.side__foot` is hidden <900px. | Topbar logout always visible; `hide-mobile` removed from both pages. E2E asserts it is on-screen at 430 px. |
| 13 | P2 | Demo build (`build.py`) | Without Pillow the staff/admin pages inlined the full ~1 MB photo bundle (staff.html 1.49 MB). | Committed thumb bundle `assets/js/thumbs.js` (18×128×96 q68, 72 KB) preferred when Pillow is absent → staff 539 KB, admin 233 KB. |
| 14 | P2 | `tools/build_qr.py`, `server/index.js`, `tools/loadtest.mjs` | Three base URLs in play: QR matrices + schema + demo settings use `menudemo-one.vercel.app`, but `build_qr.py` default and the reference server's `menuBaseUrl` used `omni-sitee.vercel.app` (QR links disagree with printed payloads; write-loadtest production guard only matched the stale host). | Aligned to `menudemo-one`; loadtest refuses `--write` on both hosts. |
| 15 | P2 | `api/tables.js`, `server/index.js` | New QR tokens were `'midland-' + tableNo` — enumerable from the table number. | New tables get `'t' + randomBytes(12).base64url`; legacy `midland-NN` tokens still resolve (printed QRs remain valid). Tested in `test/api.test.mjs`. |
| 16 | P2 | `src/js/store.js` vs `src/js/customer.js` | Guest bill window 6 h vs staff/admin "open bill" 4 h → guest could see a larger payable than the floor panel's Request-bill card. | Single `OPEN_BILL_WINDOW` (6 h, per README); `Omni.billWindowMs()` consumed by the guest visit timer. |
| 17 | P2 | `src/js/customer.js` bill ticker | 4 s ticker rewrote `#billBody` innerHTML even on unchanged data (scroll reset, button state loss); `billSignature` was declared but unused. | Signature-guarded paint (invalidated on loading/error/open/retry); only the "updated" stamp changes when nothing moved. |
| 18 | P2 | `src/pages/index.html` / `customer.js` `#success` | `role=dialog aria-modal` with no `aria-hidden`, no focus move/trap, no Escape handler — screen readers could reach it while closed. | `aria-hidden` toggled true↔false, focus moved in on open, Tab trapped, Escape closes + restores scroll/focus. E2E asserts all four. |
| 19 | P2 | `build.py --prod` | `deploy/assets/js/images.js` (1 MB, demo-only inline bundle) was copied to production although no prod page references `assets/js/*`. | Prod copy ignores `assets/js/`; deploy 3.5 MB → 2.4 MB. |
| 20 | P3 | `package.json` | No `test` script; E2E suites undiscoverable. | `"test": "node --test test/api.test.mjs"`, `"test:e2e"`: demo + api-mode suites. |

## Improvements (also shipped)
- `test/helpers/api-host.mjs` — HTTP bridge (static `deploy/` + real `/api/*` handlers over PGlite,
  `/menu|table|t/:x` and `/q/:token` rewrites) so production behaviour is testable end-to-end.
- `test/e2e/api-mode.mjs` — production-build E2E: guest order → bill → request bill → staff
  login/advance → owner KPIs/chart → `?table=99` rejected → wrong password.
- Focus trap + restore for the success dialog; bill ticker no longer flickers.
- Mobile nav edge-fade affordance (`.side__nav` scrolls on narrow screens instead of clipping silently).
- `assets/js/thumbs.js` committed thumb set; `.gitignore` already covers `test-artifacts/`.

## Verification (final run)
| Suite | Result |
|---|---|
| `node --test test/api.test.mjs` | 13/13 |
| `node test/e2e/demo-ux.mjs` | 47/47 |
| `node test/e2e/api-mode.mjs` | 20/20 |
| `node tools/loadtest.mjs --base http://127.0.0.1:8080` | 15/15 |
| `node tools/loadtest.mjs --base http://127.0.0.1:8080 --write` (with `LOADTEST_*` creds) | 57/57 |

Builds: `node tools/build.mjs` (demo: index 1195 KB / staff 539 KB / admin 233 KB);
`node tools/build.mjs --prod` (deploy: 207 / 469 / 163 KB, plus `assets/img/*` only).

## Open (not bugs, future hardening)
- Reference server accepts `PATCH /api/orders/:id`; Vercel handlers use the body form only — pin to
  one shape if a client ever relies on the path form.
- `#success` receipt numbers (`#1048`, `Table 04`) are static placeholder text in the HTML; JS fills
  them before the dialog is shown, so they are never seen — could be blanked in markup.
- Loadtest write credentials are read from `LOADTEST_STAFF_PASSWORD` / `LOADTEST_OWNER_PASSWORD`
  (the server reads `STAFF_PASSWORD` / `OWNER_PASSWORD`) — documented in the loadtest header.
