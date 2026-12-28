# Test report

**Product:** Omni.sitee Digital Menu — customer QR menu, staff panel, owner dashboard,
Vercel API handlers, reference API (`server/index.js`), Neon schema
**Date:** 2026-12-28
**Environment:** Windows, Node v24.20.0, Python 3.12.10; no real database, no production
traffic, no network writes. All API and database checks used isolated in-memory mocks or
the in-memory reference server on localhost.

## 1. Summary

| Suite | Scope | Result |
|---|---|---|
| API handler contract (mock SQL / Vercel handlers) | auth, sessions, role cookies, logout scoping, menu CRUD + ETag/304, tables, orders validation/GST/idempotency/transitions/rate limit, stats, health | **116 / 116 passed** |
| Reference server contract (`server/index.js`) | full route/auth/CORS/headers/rate-limit/validation parity on localhost | **102 / 102 passed** |
| Frontend store (Node VM, local + API transport) | seeding rules, no API-mode downgrade, refresh merge, orders/bill/requests, stats mapping, auth, role-scoped logout, tables/menu CRUD payloads, pending queue dedupe/retry/drop/expiry | **81 / 81 passed** |
| `tools/loadtest.mjs` — read-only mode | menu ETag/304 load + access guards + public table bill/privacy | **15 / 15 checks, 0 failed requests** |
| `tools/loadtest.mjs` — write mode (local reference server only) | auth, ETag load, order burst, server-side GST repricing, daily code/id uniqueness, idempotency + conflict, validation guards, status transitions, stats cancellation exclusion, flood tolerance, role-scoped logout | **57 / 57 checks, 0 failures** |

All suites exited with code 0. No real Neon database was contacted; `DATABASE_URL` was not
configured in the shell, and the reference server runs in-memory.

## 2. Load test (read-only default + opt-in writes)

Reproduce against the in-memory reference server (spare port):

```bash
PORT=8080 SESSION_SECRET=... STAFF_PASSWORD=... OWNER_PASSWORD=... node server/index.js
node tools/loadtest.mjs --base http://127.0.0.1:8080
# Opt-in writes, local/staging only:
LOADTEST_STAFF_PASSWORD=... LOADTEST_OWNER_PASSWORD=... \
  node tools/loadtest.mjs --write --base http://127.0.0.1:8080
```

Measured in this pass (local single-process reference server, generator on the same machine):

| Scenario | Requests | Throughput | p50 | p95 | p99 | Failures |
|---|---|---|---|---|---|---|
| menu-read (40 concurrent guests × 10 ETag revalidations) | 400 | 973 req/s | 32.8 ms | 102.9 ms | 111.4 ms | 0 (400/400 `304`) |
| order-burst (60 orders across 4 tables, all at once) | 60 | — | — | — | — | 0 (all `201`, unique ids/codes) |
| duplicate-guard (same `Idempotency-Key` × 15 concurrent) | 15 | — | — | — | — | 0 (1 × `201`, 14 × `200` replay; different payload → `409`) |
| validation guards | 5 | — | — | — | — | 0 (4 × `400`, 1 × `404`, no rows written) |
| stats cancellation probe | 3 | — | — | — | — | 0 (new order counted; cancelled order removed from today's totals) |
| per-table flood (80 rapid POSTs, informational) | 80 | — | — | — | — | 0 server errors |

The numbers above are local reference-server measurements, not production Neon latency.
Production capacity depends on Neon/Vercel; the contract guarantees — ETag/CDN caching,
server-side repricing, idempotency, per-table throttling, paginated boards, IST business
dates — are what the checks exercise.

### Load-test safety guards

- Default mode is **read-only** (`GET /api/menu`, `/api/health`, `/api/orders`, `/api/stats`,
  `/api/tables` guards). No rows are written unless `--write` is passed.
- `--write` is refused against the production hostname.
- `--write` against a non-loopback host is refused unless both `--staging-writes` and
  `LOADTEST_ALLOW_STAGING_WRITES=1` are supplied (explicit staging opt-in).
- Reports default to the OS temp directory, not the repository.

## 3. Corrections verified in this pass

| Area | Finding | Fix verified |
|---|---|---|
| Schema | Non-idempotent constraints/indexes, mutable daily codes, missing business date, timezone-naive stats | Rewritten migration with additive upgrades, `business_date`, `request_hash`, immutable daily-code uniqueness, timezone-aware views, seed URL |
| Auth | Unscoped/unsigned cookies, staff+owner shared cookie, timing leak | HMAC-SHA256 timing-safe sessions, separate staff/owner cookies (+ legacy read), role-scoped logout `?role=`, dummy bcrypt, login rate limit |
| Auth config | Missing `SESSION_SECRET` allowed weak signing | Secret length enforced (≥16); unconfigured auth fails closed |
| Orders | Client prices trusted, no true idempotency, duplicate daily codes raced, public bill leaked notes, cancel counted in revenue | Server repricing with GST split, request-hash idempotency with `409` conflicts, race-safe single CTE insert + retry, no notes in public bills, visit-scoped `since`, cancelled excluded |
| Orders | Invalid transitions, no delivery timestamp handling | Transition map enforced server-side; delivered/cancelled terminal; `delivered_at` set/cleared consistently |
| Orders | Unbounded table spam | Per-table token bucket with `429` + `Retry-After` |
| Menu | Validation gaps, invalid image URLs, cross-category tampering, no caching | Strict CRUD validation, category ownership checks, http(s)-only images, ETag/`304`/cache headers, `{categories, items, restaurant, settings}` shape |
| Tables | No public QR token lookup; missing staff table creation | New `api/tables.js`: public `?token=` returns only `{table:{table,seats}}`; authenticated list/create with duplicate handling |
| Stats | UTC day boundaries, cancelled counted, staff could read, slug-unscoped | Owner-only, `Asia/Kolkata` (env-overridable) business date, cancelled excluded, restaurant-scoped counts |
| Reference server | Parity gaps (atomic menu PATCH, CORS, body limits, gzip, ETag, security headers, role cookies, logout scope) | Rewritten; all contract checks pass |
| Frontend store | Silently seeded fake orders in API mode, downgraded to demo on errors, non-merge refresh, queue slot duplication | API mode blank start, no downgrade, merged refresh, deduped pending queue, retryable vs non-retryable classification, drop events, bounded flush |
| Customer UI | Unescaped data injection, unsafe URLs, wrong visit window, swallowed bill errors, focus leaks | Escaping/safe URL helpers, visit-window bill, explicit offline/retry bill state, accessible modal focus handling, delegated image fallbacks, uncertain-category “More” |
| Staff / Owner UI | Polling races, silent refresh failures, unsafe rendering, skipped workflow steps, UTC/date bugs, reset visible in API mode | Guarded polling, throttled connection toasts, escaping/safe images, stepwise transitions, IST day/UTC labels, demo reset hidden in API mode |
| API contract | `/api/health` leaked config shape; docs referenced non-existent `/api/_metrics` | Health reports `databaseConfigured` only and 503s when DB/slug unavailable; load test uses public contract only |
| Repo hygiene | `node_modules`, temp API copies, test artifacts tracked; stale docs; QR base hardcoded | `.gitignore` added, generated/dependency files untracked, docs and `.env.example` rewritten, `tools/build_qr.py` parameterized |

## 4. Build verification

After the final source edits, both builds were regenerated and inspected:

- `node tools/build.mjs` → root `index.html`, `staff.html`, `admin.html` (demo/offline).
- `node tools/build.mjs --prod` → `deploy/index.html`, `deploy/staff.html`,
  `deploy/admin.html` with `window.OMNI_API = true`.

Syntax checks (`node --check`) passed for all edited JS files (`src/js/*.js`, `api/*.js`,
`server/index.js`, `tools/*.mjs`).
