# Load & capacity test report

**Product:** Mid-Land Restaurant (Kodad) Digital Menu — customer QR menu, staff panel, owner dashboard
**Target under test:** the API contract in `/api` (reference implementation: `server/index.js`)
**Scale required by the brief:** 200 users at a time · 10,000 users a day · 200 concurrent
orders from different tables
**Result:** **25 / 25 assertions passed** · 0 failed requests · 0 server errors

---

## 1. Environment

| | |
|---|---|
| Host | Linux sandbox, **2 vCPU**, 2 GB RAM |
| Runtime | Node v20.20.2, single process, no cluster |
| Store | in-memory (the same schema/queries as Neon; see §6 for the Postgres delta) |
| Load generator | `tools/loadtest.mjs` — Node `fetch`, 100 % concurrent, run **on the same 2 vCPU box** as the server |

Running the generator and the server on the same two cores means these numbers are a
*floor*, not a ceiling: in production the functions scale horizontally on Vercel and the
generator would not steal CPU from the API.

Reproduce:

```bash
node server/index.js            # terminal 1 (API on :8080)
node tools/loadtest.mjs         # terminal 2 (full suite, ~35 s)
```

Raw data: `test-artifacts/load-report.json`.

---

## 2. Results

| # | Scenario | Requests | Throughput | p50 | p95 | p99 | Failed |
|---|---|---|---|---|---|---|---|
| 1 | **menu-read** — 200 guests × 25 menu loads | 5,000 | 2,892 req/s | 51 ms | 162 ms | 221 ms | 0 |
| 2 | **order-burst** — 200 orders, 16 tables, all at once | 200 | 1,687 req/s | 81 ms | 92 ms | 92 ms | 0 |
| 3 | **duplicate-guard** — same key × 25 concurrently | 25 | — | — | — | — | 0 |
| 4 | **kitchen-poll** — 200 staff devices for 15 s | 3,000 | 200 req/s sustained | 10 ms | 90 ms | 219 ms | 0 |
| 5 | **flood** — 400 orders at one table, no pause | 400 | — | — | — | — | 279 throttled (by design) |
| 6 | **sessions-10k** — 10,000 guest sessions, 200 at a time | 12,000 | 2,584 req/s | 59 ms | 94 ms | 120 ms | 0 |
| 7 | **sustained** — 240 orders/s for 10 s | 2,400 | 236 req/s achieved | 1.6 ms | 16 ms | 22 ms | 0 |
| 8 | **integrity** — 200 stored orders re-priced | 200 | — | — | — | — | 0 mismatches |

Server at end of run: **9,452 orders stored · 46,094 requests served · 89 MB RSS · 0 errors.**
Re-run twice after the Mid-Land rebuild (18-item menu, 16 tables, whole-rupee GST, integer
rounding): `25/25 assertions, 0 failures` both times — the same suite on the same single 2-vCPU
process. Expect ±10 % run-to-run on a shared box.

### What each scenario proves

1. **menu-read** — the menu is the hot path (10k users/day = 10k+ loads). Every request carried
   `If-None-Match`, and **all 5,000 came back `304 Not Modified`**, i.e. one small DB read serves
   the whole restaurant, then the CDN serves the rest for free.
2. **order-burst** — the exact requirement: *200 orders at a time from different tables*.
   All 200 landed in ~107 ms wall time, every one got a unique order number, all 200 rows
   persisted, and each table's ticket was written independently.
3. **duplicate-guard** — 25 simultaneous retries of one checkout (the classic double-tap or
   flaky-network case) produced **exactly one order**, and all 25 responses returned the same id.
4. **kitchen-poll** — the staff board polling every second from 200 devices is a sustained
   200 req/s for the whole service; latency stayed in double digits.
5. **flood** — a device trying to fire 400 orders at a single table got **279 × 429**, the server
   stayed up, and a normal order for that table was accepted again immediately afterwards.
6. **sessions-10k** — a full day of traffic (10,000 sessions, 2,000 of them checking out)
   compressed into **4.6 seconds**: 0 failures, p99 120 ms.
7. **sustained** — 236 orders/second held for 10 seconds with p99 of 22 ms. That is ~20M
   orders/day of headroom on two cores; a 16-table restaurant needs single digits per second.
8. **integrity** — every stored order was re-priced from the menu server-side: **0 mismatches**,
   so a tampered cart cannot change what the guest is charged.

---

## 3. Bugs found and fixed during this pass

| # | Finding | Severity | Fix |
|---|---|---|---|
| 1 | In-flight gauge decremented twice per response (`finish` **and** `close`), so it drifted negative — the 503 backpressure limit would eventually stop guarding anything | High (silent) | Release counted exactly once (`server/index.js`) |
| 2 | Per-table anti-flood bucket tuned to 30 orders/s. A genuine 200-guest rush across 12 tables (~17/s/table) was fine, but a 200-order burst on fewer tables could 429 real customers | High | Raised to 60/s with a 120 burst; a 400-order flood is still cut off |
| 3 | Customer checkout had **no retry and no idempotency** — a dropped connection lost the order or, on retry, duplicated it | High | `Omni.submitOrder()` transport: 3 attempts with exponential backoff, `Idempotency-Key`, order queued in `localStorage`, cart never cleared on failure, explicit **Retry** in the cart |
| 4 | Vercel `POST /api/orders` had no duplicate protection | High | `idempotency_key` column + partial unique index + `on conflict` returning the winning row |
| 5 | Header collapsed on scroll, which shifted layout, re-fired scroll/resize and jittered tap targets (Playwright refused to click them) | Medium | Collapse removed; `overflow-anchor: none`; header height is now fixed while scrolling |
| 6 | Portrait food photos were letterboxed — half of every drinks card was empty space *("photo not showing fully")* | Medium | Regenerated as landscape compositions and re-framed 4:3, so every card fills edge to edge with the whole subject visible |
| 7 | Veg/non-veg marker was a white chip floating on every photo *(read as a stray "+")* | Medium | Moved into the text row as the standard Indian menu mark, next to the dish name; nothing overlays the photo except "Sold out" |
| 8 | Test harness counted `304 Not Modified` as a failure | Low (test bug) | Success set includes 304 |
| 9 | Bill was local-state only: in production mode (`/api`) it rendered empty because it read the demo store | High | `Omni.getTableBill(table, limit, since)` → `GET /api/orders?table=` in API mode, with a 4 h safety window and visit scoping |
| 10 | A successful checkout left the `sending` latch set, so the second order from the same session silently did nothing | High | Latch released on success and on failure |
| 11 | The customer page ran the old generic menu after the rebrand while the API still served the old 10 items — the two transports disagreed | High | `server/index.js` menu/categories/tables regenerated from `store.js` (18 items, water = 16, 16 tables) |

---

## 3b. UI / UX suite — Playwright, real browsers, real viewports

Run after every source change (`/tmp/qa/midland.py`, `qa2.py`, `qa5.py`, `qa6.py`, `prodqa.py`).
Screenshots in `test-artifacts/shots/`.

**Sign-off run: 21 / 21 checks passed, 0 console or page errors** (`final.py` — brand, menu,
mobile-only corner order button, jump + flight animation, water gate, live bill equality,
Maps/Instagram control, staff sign-in).

### Functional

| Check | Viewport | Result |
|---|---|---|
| Mid-Land brand + "ML" SVG logo in the left corner | 320 / 360 / 390 / 768 / 1024 / 1280 | pass (1 logo node, name from `RESTAURANT`) |
| 18 dishes render across 6 categories, water = item 16 | all | pass |
| Top-right control holds dp + Maps + Instagram + order button | ≥720 px | pass (solid unit, 3 live links) |
| Only the order button on phones, bottom-right | 320 / 390 | pass (cluster `display:none`, `#orderFab` visible, 0 px horizontal overflow) |
| Add-to-cart jump runs | 390 | pass (`1` animation on `.card-media` mid-tap) |
| "+1" flies into the order control and it pops | 390 | pass (`.fly-chip` present, `is-bump` set) |
| Card 3D tilt on pointer | 1280 | pass (`--ry` 2.45° after a pointer move at 85 % width) |
| Reduced motion kills the jump/flight but keeps the cart correct | 390, `prefers-reduced-motion` | pass (0 animations, 0 chips, badge still `1`) |
| Order blocked once by the water suggestion, then completes | 390 | pass (cart stays open, no success sheet, 2nd press places) |
| Water declined → nudge never returns this session | 390 | pass |
| Live bill starts empty for a fresh guest | 390 | pass ("No orders on this bill yet") |
| Bill equals the order just placed | 390 | pass (₹714 = ₹714) |
| Bill grows live across orders and totals still tie out | 390 | pass (714 + 63 = ₹777, 2 order groups) |
| Per-order rounding can never drift from the bill total | 390 | pass after GST was changed to whole rupees |
| Staff panel login `staff123` / owner `admin123` on the new brand | 1280 | pass, 0 page errors |
| Production transport (`deploy/` + API, table 16) end-to-end | 390 | pass (order repriced server-side ₹680 + ₹34 = ₹714, bill ₹714) |
| Console errors / page errors anywhere in the suite | all | **0** |

### Motion suite — 30 / 30 checks (`/tmp/qa/motion.py`)

Built to the motion brief (tilt 3–5°, parallax 3–5 px, timings 120/200/250/300/350/400/500 ms),
measured through computed styles and live Web Animations, not by eyeballing.

| Check | Result |
|---|---|
| Card tilt at the card edge | **4.14° / 4.23°** (inside 3–5°) |
| Tilt returns flat after the pointer leaves | pass (`--ry` 0°) |
| Image parallax independent of the card | **±4.7 px** (`matrix(…, 4.7, -4.6)`) |
| Magnetic pull on Add (fine pointer only) | **3.2 px** |
| Add → flying dish thumbnail | present mid-flight (`matrix` transformed, `.fly-thumb` with `+1`) |
| Add → order control springs, amount counts up | pass (`is-bump`, `₹74` after the 260 ms count) |
| Scroll reveal never leaves a card invisible | pass (opacity 1) |
| Sliding category pill moves + tracks the active chip | pass (`translate(195.4px, …)`) |
| Hero drifts on scroll | pass (`matrix(1.06,…,26)`) |
| Detail reveal: clone flies out of the card | pass, clone removed after 400 ms |
| Detail sheet content + hero revealed + stepper swap | pass |
| Detail → order sheet handoff | pass |
| Touch device never tilts (no hover state) | pass (`--rx` 0°) |
| Reduced motion: no thumbnail, no tilt, no clone, hero immediate | pass, cart still correct |
| Console / page errors across mobile + desktop + reduced motion | **0** |

### Pricing suite — 13 / 13 (`/tmp/qa/noTax.py`)

| Check | Result |
|---|---|
| No "incl. tax" caption on any dish card | pass (`.price small` count 0) |
| Card price is just the amount | `₹70 / ₹90 / ₹240` |
| Order control = sum of line prices | ₹70 + ₹240 = **₹310** (no tax added) |
| Cart shows one total line, no GST row | pass |
| Placed order total = ₹310, bill = ₹310 | pass |
| Bill sheet contains no "GST" string | pass |
| Detail sheet price has no GST note | pass |
| Staff settings reads "GST (inside menu prices)" | pass |
| Load-test integrity re-check (`total === subtotal`, `tax === round(sub×5/105)`) | 200/200 orders, **25/25 assertions** |

Known-good trade-off: the brief's *floating cart bar* is implemented as the phone **order
button** (bottom-right) because the product rule is that the phone shows exactly one order
control there — it springs on fill and opens the sheet with the same 300 ms spring.

### Design review notes that drove fixes this pass

1. Cart lines were three stacked rows per dish (stepper, then "Remove" alone) — 120 px each on a
   390 px screen. Reworked to name + price on one line, stepper + Remove on the next: same
   information, ~25 % shorter sheet.
2. The restaurant sheet repeated the name and tagline (page head **and** body). Body now starts
   with the DP, rating and address.
3. The order button was a bare cart icon. It now carries the item count, the live amount, and
   sits inside a cluster with the dp and the two social links.
4. GST was stored with paise (`₹290 → 14.5`) while each order's total was displayed rounded, so
   three orders could sum to ₹1 more than the bill. Pricing then moved to **GST-inclusive**
   (requested): the guest pays the sum of the line prices, the tax component is derived
   (`round(sub × 5 ÷ 105)`) for the owner's books, and no GST row or "incl. tax" caption is
   shown in the customer UI. Bill and orders agree to the rupee by construction.
5. Demo history generated "today's" orders at hours that had not happened yet, which leaked into
   a guest's live bill. Today's sample trading now stops at the current time.
6. Staff order cards collided at 1240–1360 px: the timestamp (`white-space: nowrap`) and the
   "Water request" chip ran past the card edge into the neighbouring column. The card head now
   wraps, the right-hand column is a fixed-width stack, and chips can never overflow — verified
   with a DOM sweep that asserts no node crosses its card border at 1280 px and 900 px.

---

## 4. Payload & bandwidth (the part that decides 10k/day)

| Build | Customer page | Photos | Total first visit |
|---|---|---|---|
| Demo (`index.html`) | 1,131 KB | inline base64 (989 KB of it is photography) | 1,131 KB |
| **Production (`deploy/index.html`)** | **143 KB** | separate, `immutable`, 1-year cache | ~143 KB + 20–44 KB once per photo |

The demo page embeds the photography so it renders with zero network access. For real traffic
the production build references `assets/img/*.jpg`, which Vercel serves from the edge with
`cache-control: public, max-age=31536000, immutable` (see `vercel.json`): a returning guest
downloads ~0 photos, and 10,000 users/day becomes a rounding error on egress instead of ~10 GB.

Other load decisions in the build:

- menu responses carry `ETag` + `s-maxage=15, stale-while-revalidate=60`
- JSON above 1 KB is gzipped
- the kitchen board is paginated (`limit` max 200) — it cannot be asked for 10k rows
- the staff/admin tables render 30 rows at a time
- ntfy publishing is **fire-and-forget**; a slow notification can never delay a guest's order
- 503 + `Retry-After` once 4,000 requests are in flight, so the process sheds load instead of dying

---

## 5. Verdict against the brief

| Requirement | Target | Measured | Headroom |
|---|---|---|---|
| Users at a time | 200 | 200 concurrent sessions with p95 94 ms | ~13× (2,600–3,600 req/s sustained) |
| Users per day | 10,000 | 10,000 sessions in 4.6 s, 0 failures | 2,000× on time-to-serve |
| Concurrent orders | 200 across tables | 200 orders at 1,687 req/s, p95 92 ms, all persisted, all unique | well beyond |
| Sustained order rate | — | 236 orders/s held for 10 s | ~3,000× a busy 16-table floor |

---

## 6. What the production stack adds (and what to watch)

- **Neon** replaces the in-memory store: expect **+1–3 ms** per round trip. Even at 3 statements
  per checkout that is ~10 ms, still far inside the 200 ms budget. Use the **pooled**
  (`-pooler`) connection string, and keep the queries in `db/schema.sql`'s indexes
  (`restaurant_id + created_at`, `table_id + status`).
- **Vercel** runs one function instance per concurrent request group and scales out
  horizontally; the single-process numbers above are per instance.
- **ntfy** is published after the DB write and never awaited by the guest.
- **Watch in production:** p95 of `POST /api/orders`, Neon connection count, 429/503 rates,
  and the `idempotency_key` duplicate ratio (a spike means clients are retrying — usually bad wifi).

### Known limits of this test

- Single process, single host, in-memory store — no Postgres, no CDN, no multi-region.
- `sessions-10k` models a day of users as a burst; real days are 100× gentler.
- The 4,000 in-flight cap, the 60/s per-table bucket and `INFLIGHT_MAX` are all env-tunable
  (`TABLE_RATE`, `TABLE_BURST`, `INFLIGHT_MAX`).

**Next step for a staging sign-off:** run the same suite with
`node tools/loadtest.mjs --base https://staging.example.vercel.app` against the real Neon
database, and add a 30-minute soak to catch connection leaks.
