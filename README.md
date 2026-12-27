# Mid-Land Restaurant — Digital Menu

**Mid-Land Restaurant, Kodad** (Y-Junction Bypass, Hyderabad–Vijayawada highway) ·
QR menu, table ordering, staff panel and owner dashboard. The brand, the logo, the
18-item menu, the 16 tables and the bill all come from Mid-Land's own data.
HTML · CSS · JavaScript on Vercel, Neon PostgreSQL for data, ntfy for kitchen and waiter
notifications.

This repository contains a **fully working front-end build** you can open right now
(`index.html`, `staff.html`, `admin.html`) plus the **server layer** (`api/`, `db/`) that
turns it into the production product.

---

## 1. Open it now

| File | What it is | Sign in |
|---|---|---|
| `index.html` | Customer QR menu (auto-detects the table) | none — no login, ever |
| `staff.html` | Staff panel: orders, menu, QR codes | `staff123` |
| `admin.html` | Owner dashboard: revenue, orders, menu health | `admin123` |

Try a table-specific QR by loading `index.html?table=07` (that is exactly what the printed
QR codes do — Mid-Land has tables 01–16).

The three pages share one dataset in the browser (`localStorage`), so an order placed on
the customer menu shows up in the staff panel and in the owner's revenue as soon as you
refresh or switch tabs. **Settings → Reset demo data** restores the starting state.

---

## 2. The two buttons you asked for

### 💧 Water bottle button (separate, always visible)
* Sits in the header next to **Bill**, in its own pill (`#waterBtn`) — not buried in the cart.
* One tap adds a chilled 1 L bottle (₹20) to the current order and shows a toast; tapping
  again increments it. The pill switches to a green "added" state.
* The item is a normal menu item too (`is_water: true` in the database), so it appears in the
  Beverages section, on the bill, in revenue and in the kitchen ticket.

### 🧾 Bill button (separate, always visible) — **live, not hardcoded**
* Opens the **open bill for that table**, fetched from the data layer
  (`Omni.getTableBill(table)` → `GET /api/orders?table=` in production, the shared local
  dataset in the demo build). Nothing on that sheet is hardcoded.
* Every line is the kitchen's own record: item name, quantity, amount, order number, time and
  status, grouped per order with a per-order subtotal, then **total payable** and the UPI id
  (`midland.kodad@upi`) for card-at-counter / UPI payment.
* It refreshes itself every 4 s while the sheet is open, and the header of the sheet carries a
  pulsing **live** pip with the last-updated time. Place another order and the bill grows
  without a reload; cancel an item in the staff panel and the line disappears.
* **Request bill** sends a `bill` ticket to the waiter topic on ntfy and flips the sheet into a
  "your waiter has been notified" state. Staff see it with a **Settle bill** action.
* Scope: the bill covers the guest's current visit (orders for that table from the last 6 h at
  most), so a returning guest never inherits somebody else's dinner.

### The water suggestion before checkout
The suggestion is deliberately placed **between "I want this" and "order placed"**, never as a
popup on page load:

1. Guest adds food → the cart shows an inline water card (*"Add a chilled water bottle? ·
   ₹20"*) with **Add ₹20** and **No thanks**.
2. If they ignore it and press **Place order**, the card is highlighted, scrolled into view,
   nudged with a 3D wobble, a toast spells out the offer, and the primary button relabels
   itself **"Place order without water"** — the second press goes through. Nobody is trapped.
3. **No thanks** collapses the card to a single quiet line, and "Place order" proceeds
   immediately from then on — and once a guest has ordered (or declined) water, the nudge
   never fires again for that table session.
4. If water is already in the cart, the card is replaced with a small "Water added" state.

---

### Pricing rule

Menu prices are **what the guest pays** — 5 % GST already sits inside them, so cards show a
single price (`₹280`), the cart shows one **total payable** line, and no GST line or
"incl. tax" caption appears anywhere in the customer UI. The owner's reports still recover the
tax component server-side (`taxPart()` in `store.js`, the same formula in `api/orders.js`), so
the books stay correct without a second charge on the guest's bill.

---

## 2b. Brand, logo and the top-right control

* **Logo, left corner** — an inline SVG "ML" monogram (forest gradient, ivory serif letters,
  orange rule) so it stays sharp at 42 px in the header, 34 px in the top-right control and
  72 px in the "find us" sheet, with **zero network requests**. Tapping it opens the
  restaurant sheet.
* **Top-right control (desktop/tablet)** — one composite unit that carries more than a cart:
  the **DP** (the same logo as an avatar that opens the restaurant sheet), a **Google Maps**
  link, an **Instagram** link, a divider, then the order button with its item count and live
  amount. Links are real `href`s (`target="_blank" rel="noopener"`), the whole cluster is one
  visual pill so it reads as a single control, and each target is ≥34 px.
* **Phones** — the cluster is hidden and **the only order control is a floating order button
  in the bottom-right corner** (`#orderFab`, 58 px tall, thumb-reachable, respects the
  safe-area inset). No full-width cart bar anywhere.
* **Restaurant sheet** (logo button, top-left) — rating, hours, full address, and rows for
  Google Maps, Instagram and `midlandrestaurant.in`.

---

## 2c. The motion system — depth, not spinning

Built to the motion brief: **80 % usability, 20 % visual magic**. Nothing here delays an
order; everything is gated by `prefers-reduced-motion`; no element exceeds the brief's
budgets (tilt 3–5°, parallax 3–5 px). Timings live as CSS variables (`--t-press` 120 ms,
`--t-tilt` 200 ms, `--t-cat` 250 ms, `--t-cart` 300 ms, `--t-reveal` 350 ms, `--t-img`
400 ms, `--t-success` 500 ms).

### Priority 1

| # | Motion | Implementation | Measured |
|---|---|---|---|
| 1 | **3D food card tilt** | pointer position → `--rx/--ry`, `perspective(1000px)`, 200 ms ease, shadow deepens, springs back flat on leave | **4.1° / 4.2° at the card edge**, returns to 0° |
| 2 | **Food image parallax** | the photo moves on its own plane (`translate3d`, `--px/--py`) while the card tilts — never constant motion | **±4.7 px** independent movement |
| 3 | **3D add-to-cart** | button compresses (120 ms, 4 px key-edge → 1 px), the **dish thumbnail itself** arcs into the order control (+1 badge riding it), the control springs, the stepper fades in | thumbnail mid-arc confirmed, badge → `1`, amount counted up |
| 4 | **Order control + cart sheet** | the phone FAB springs on fill (300 ms); the sheet expands with `cubic-bezier(.16,1,.3,1)` and a dimming scrim | FAB `is-bump`, sheet 300 ms |

### Priority 2

| # | Motion | Implementation |
|---|---|---|
| 5 | **3D food detail reveal** | the card photo is FLIP-cloned and **expands out of the card into the sheet hero** (400 ms); the sheet opens instantly underneath, then title/price/description/CTA layer in at 400 ms |
| 6 | **Scroll reveal** | IntersectionObserver, 16 px rise + fade, 350 ms, 45 ms stagger inside a grid, one-way |
| 7 | **Order success** | ring draws (500 ms) → tick draws after it → receipt pops |
| 8 | **3D category selector** | a forest pill **slides and stretches** between chips (250 ms spring); the active chip rises 1 px; the pill scrolls with the strip |
| 9 | **Hero depth** | banner photo drifts up to 26 px while the copy drifts against it — clamped, rAF-throttled, stops once the hero leaves |
| 10 | **Shimmer loading** | skeleton sheen on every photo until it decodes, then it is removed (not animated forever) |

### Details from the effects list

Magnetic Add/order buttons (4 px pull toward the cursor, fine pointers only) · 120 ms 3D press
on every primary button · soft warm halo on featured dishes (`is-featured`) instead of a louder
card · perspective shadows that deepen with tilt · prices count up/down in 260 ms instead of
swapping digits · cart lines recalculate in place · the flying thumbnail instead of a generic
"+1" chip.

**Mobile** uses tap feedback, never hover: the tilt and magnetic pull are switched off on touch
(`hover:hover` + `pointer:fine`), while the jump, the flying thumbnail, the detail reveal and
the sheet springs all stay — and the only order control is still the bottom-right button.

**Reduced motion** turns the whole layer off: no tilt, no parallax, no flying anything, no
clone, no hero drift, hero and detail imagery visible immediately — and the cart, the bill and
the numbers still update correctly (asserted in the suite).

## 3. Feature map

**Customer menu** — QR table detection · mobile/tablet/desktop · categories with scroll-spy
chips · item image, name, description, price · veg/non-veg mark · sold-out state · live menu
updates · search · 3D add-to-cart (jump + flying dish thumbnail + tilting/parallax cards) ·
food detail reveal sheet · scroll reveal · bottom-right order button on phones · cart sheet with
GST and totals · water upsell · order confirmation with order number, table and total ·
**live server-backed bill** · Maps/Instagram dp control.

**Staff panel** — password login · live dashboard (new / preparing / ready / requests) ·
order cards with table, items, time, status · one-tap status progression · table-wise
orders · menu table with availability switches · add/edit item drawer with live image-URL
validation and fallback · delete with confirm · QR grid per table (download SVG, copy link,
create new) · ntfy notification feed · settings.

**Owner dashboard** — hash-checked login · today's revenue/orders, monthly revenue, menu
count · 14-day revenue chart, 6-month revenue line, daily order count · day-by-day table with
average ticket · menu overview · availability health bars · order monitoring with delivery
status · deployment summary.

**Notifications** — every order, water request and bill request publishes to ntfy
(`kitchen` / `waiters` topics) from the server, with the order number and table in the title.

---

## 4. Structure

```
index.html  staff.html  admin.html      ← self-contained builds (open these)
build.py                                ← bundles src/ into the three pages
src/
  styles.css                            ← design system (tokens + all components)
  js/store.js                           ← data layer (demo: localStorage, prod: /api)
  js/customer.js  staff.js  admin.js    ← page logic
  js/qrcodes.js                         ← 99 pre-generated table QR matrices
  pages/*.html                          ← page templates
assets/img/  assets/js/images.js        ← food photography (bundled as data URIs)
api/                                    ← Vercel functions (Neon + ntfy + bcrypt)
  _db.js  _auth.js  _ntfy.js
  menu.js  orders.js  auth.js  stats.js
db/schema.sql                           ← tables, indexes, revenue views
tools/build_images.py  tools/build_qr.py← regenerate photo bundles / QR matrices
```

`build.py` exists only so each page can ship as one file with zero network requests (which
is also what the in-app preview needs). Nothing in `src/` depends on the bundling — you can
serve `styles.css` and the `js/` files directly on Vercel instead.

```
server/index.js                         ← runnable reference API (same contract as /api)
tools/loadtest.mjs                      ← load + correctness suite
test-artifacts/load-report.json         ← last measured results
deploy/                                 ← production build (python3 build.py --prod)
```

## 5. Run locally

```bash
python3 -m http.server 8000      # static demo → http://localhost:8000
python3 build.py                 # rebuild the demo pages after editing src/
python3 build.py --prod          # production build → deploy/ (CDN images, API transport)
node server/index.js             # reference API on :8080
node tools/loadtest.mjs          # load + correctness suite (~35 s)
```

### Two builds, two transports

| Build | Images | Data |
|---|---|---|
| `index.html` / `staff.html` / `admin.html` | inline base64 (works offline, in any iframe) | `localStorage`, shared across the three pages |
| `deploy/*` | `assets/img/*.jpg`, immutable 1-year cache | `POST /api/orders` with retry + idempotency |

Demo build sizes after the Mid-Land rebuild: `index.html` 1.13 MB (of which ~989 KB is the
inline photography, so it works with no network at all), `staff.html` 510 KB, `admin.html`
207 KB. Production build: `deploy/index.html` **143 KB** with cached external images.

`src/js/store.js` owns the switch (`window.OMNI_API`). Both transports go through
`Omni.submitOrder()`, which retries three times with exponential backoff, sends an
`Idempotency-Key`, queues a failed order in `localStorage`, keeps the cart intact and offers an
explicit **Retry** — so a flaky network never loses or duplicates a table's order.

## 6. Deploy (Vercel + Neon + ntfy)

1. **Neon** → create a project, copy the pooled connection string, then
   `psql "$DATABASE_URL" -f db/schema.sql`.
2. Create the two accounts (bcrypt, never plaintext):
   ```bash
   node -e "console.log(require('bcryptjs').hashSync('your-staff-password', 10))"
   ```
   and insert them into `staff_users` with role `staff` / `owner`.
3. **ntfy** → pick two hard-to-guess topics (or self-host from the Debian repo and set
   `NTFY_URL`). Subscribe to both from the kitchen tablet and the waiters' phones.
4. **Vercel** → import the repo and set the environment variables from `.env.example`:
   `DATABASE_URL`, `RESTAURANT_SLUG`, `NTFY_URL`, `NTFY_TOPIC_KITCHEN`,
   `NTFY_TOPIC_WAITERS`, `NTFY_TOKEN`, `SESSION_SECRET`.
5. Point the customer page at the API instead of `localStorage`: `src/js/store.js` is written
   as a mirror of the REST contract (`items()`, `orders()`, `createOrder()`, `setStatus()`), so
   each method body becomes a `fetch('/api/…')` call and nothing else changes.
6. Print the QR codes from **Staff → QR codes → SVG**, and set `menu_base_url` to your
   deployed domain.

## 7. Capacity

Measured on a 2-vCPU box, single process — **25/25 assertions, 0 failed requests**:

| Requirement | Result |
|---|---|
| 200 users at a time | 200 concurrent sessions, p95 94 ms |
| 10,000 users a day | 10,000 sessions (12,000 requests) in 4.6 s, 0 failures |
| 200 concurrent orders from different tables | 200 orders accepted at 1,687 req/s, p95 92 ms, all unique, all persisted |
| Sustained order rate | 236 orders/s held for 10 s (p99 22 ms) |
| Order integrity | 0 of 200 orders priced from client input — every line re-priced server-side |

Full numbers, the eight scenarios and the bugs they caught: **`TEST-REPORT.md`**.
What makes it hold up: server-side re-pricing, `Idempotency-Key` de-duplication, a per-table
token bucket (60 ord/s) that cuts off a flooding device without touching real guests, ETag/CDN
caching on the menu, gzip, paginated boards, fire-and-forget ntfy, and a 503 backpressure cap.

## 8. Security notes

* `DATABASE_URL` and all ntfy settings live only in Vercel environment variables; the
  browser never sees them.
* Passwords are bcrypt hashes in Neon, compared server-side by `api/auth.js`, which issues an
  HttpOnly, SameSite=Lax cookie signed with `SESSION_SECRET`.
* The demo build verifies a SHA-256 hash in the browser so you can click through it without a
  server — that is **not** how the deployed build authenticates. Replace `Omni.verify()` with a
  `POST /api/auth` when you wire the API.
* Prices are always re-read from `menu_items` when an order is created, so a tampered cart
  cannot change what the guest is charged.
* A failed ntfy call never fails the order write.
* Checkout is idempotent on both sides: the client sends `Idempotency-Key`, the database has a
  partial unique index on `(restaurant_id, idempotency_key)`, so a retry can never create a
  second ticket — verified by firing the same key 25× at once.

## 9. Design system

Warm ivory `#F7F4ED` · forest `#244B3B` · burnt orange `#E56A45` · charcoal `#242923` ·
beige `#E6E0D5` · success `#287A50` · warning `#CB8A25` · error `#C84B43` · muted `#777D75`.

All tokens are CSS variables at the top of `src/styles.css`, so a restaurant's brand colour
can be swapped in one place. Motion is 150–300 ms on `cubic-bezier(.2,.8,.2,1)`, everything
is 44 px touch targets, and `prefers-reduced-motion` disables animation entirely.

Food images are external URLs in production (`menu_items.image_url`); the bundled photos here
are only so the demo renders offline. Every image has an `onerror` fallback so a broken link
never shows a broken card. Nothing is ever drawn on top of a food photo — dietary marks and
tags live in the text row under the image.

The Mid-Land logo is drawn as inline SVG (`logoSVG()` in `src/js/customer.js`), so the brand
mark costs no request and scales from 26 px (favicon) to 72 px (restaurant sheet).

---

Demo values in the owner dashboard come from generated sample history, not a real
restaurant. Delete the local `omni.menu.v2` key (or press **Reset demo data**) to start over.
#   D i g i t a l - M e n u  
 