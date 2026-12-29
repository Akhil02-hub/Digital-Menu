#!/usr/bin/env node
/**
 * Omni.sitee load & contract check.
 *
 *   node tools/loadtest.mjs                 # READ-ONLY load checks (safe default)
 *   node tools/loadtest.mjs --write ...     # also places/cancels test orders
 *
 * Writes are refused against a non-loopback host unless BOTH
 * `--staging-writes` and `LOADTEST_ALLOW_STAGING_WRITES=1` are supplied, and
 * they are always refused against the production hostname. Only ever run
 * `--write` against a disposable local/staging server, never production data.
 *
 * Options:
 *   --base <url>           target (default http://127.0.0.1:8080)
 *   --json <file>          report path (default: OS temp dir)
 *   --write                enable order-placement scenarios
 *   --staging-writes       allow writes to an explicitly approved non-local host
 *   --menu-loads <n>       revalidations per menu worker (default 10)
 *   --concurrency <n>      menu workers (default 40)
 *   --orders <n>           orders in the burst scenario (default 60)
 *   --dupes <n>            concurrent duplicate submissions (default 15)
 *   --max-p95 <ms>         menu p95 budget (default 1500)
 *
 * Credentials for `--write` come from the environment:
 *   LOADTEST_STAFF_PASSWORD, LOADTEST_OWNER_PASSWORD
 *
 * Nothing here depends on /api/_metrics (it does not exist in production);
 * all checks use the public API contract: /api/menu, /api/orders, /api/tables,
 * /api/stats, /api/health and /api/auth.
 */
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i > -1 && i + 1 < args.length ? args[i + 1] : fallback;
};
const hasFlag = name => args.includes(name);
const intArg = (name, fallback, min = 1) => {
  const n = Number(arg(name, fallback));
  return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
};

const BASE = String(arg('--base', 'http://127.0.0.1:8080')).replace(/\/+$/, '');
const WRITE = hasFlag('--write');
const STAGING_WRITES = hasFlag('--staging-writes');
const MENU_LOADS = intArg('--menu-loads', 10);
const CONCURRENCY = intArg('--concurrency', 40);
const ORDER_COUNT = intArg('--orders', 60);
const DUPE_COUNT = intArg('--dupes', 15);
const MAX_P95 = intArg('--max-p95', 1500);
const OUT = path.resolve(arg('--json', path.join(os.tmpdir(), 'omni-load-report.json')));

let baseUrl;
try { baseUrl = new URL(BASE); } catch { console.error('Invalid --base URL:', BASE); process.exit(2); }
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\]|::1)$/i.test(baseUrl.hostname);
// Any known production host (the current deploy + the legacy alias) is refused
// for --write, so a stray `--base https://…` can never write test orders to prod.
const PRODUCTION = /(^|\.)(omni-sitee|menudemo-one)\.vercel\.app$/i.test(baseUrl.hostname);

if (WRITE) {
  if (PRODUCTION) {
    console.error('Refusing --write against the production hostname:', baseUrl.hostname);
    process.exit(2);
  }
  if (!LOOPBACK) {
    if (!STAGING_WRITES || process.env.LOADTEST_ALLOW_STAGING_WRITES !== '1') {
      console.error('Refusing --write against a non-local host without --staging-writes and LOADTEST_ALLOW_STAGING_WRITES=1.');
      process.exit(2);
    }
    console.log('WARNING: write load test enabled against staging host ' + baseUrl.hostname + ' (test orders will be stored).');
  }
}

const MENU_PRICES = new Map();
const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const round2 = n => Math.round(n * 100) / 100;
const sleep = t => new Promise(r => setTimeout(r, t));

async function call(pathname, opts = {}) {
  const t0 = performance.now();
  try {
    const res = await fetch(BASE + pathname, opts);
    const text = await res.text();
    const dt = performance.now() - t0;
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    return { status: res.status, body, text, headers: res.headers, ms: dt, error: null };
  } catch (err) {
    return { status: 0, body: null, text: '', headers: new Headers(), ms: performance.now() - t0, error: err };
  }
}
async function pool(size, worker) {
  const out = new Array(size);
  await Promise.all(Array.from({ length: size }, async (_, i) => { out[i] = await worker(i); }));
  return out;
}
function summarise(label, latencies, statuses, wallMs) {
  const ok = statuses.filter(s => (s >= 200 && s < 300) || s === 304).length;
  const buckets = statuses.reduce((a, s) => ((a[s] = (a[s] || 0) + 1), a), {});
  return {
    scenario: label,
    requests: latencies.length,
    ok,
    failed: latencies.length - ok,
    statuses: buckets,
    rps: wallMs > 0 ? round2((latencies.length / wallMs) * 1000) : 0,
    wallMs: Math.round(wallMs),
    p50: round2(pct(latencies, 50)),
    p90: round2(pct(latencies, 90)),
    p95: round2(pct(latencies, 95)),
    p99: round2(pct(latencies, 99)),
    max: latencies.length ? round2(Math.max(...latencies)) : 0
  };
}
function cookieFrom(res) {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const first = (raw[0] || res.headers.get('set-cookie') || '').split(';')[0];
  return first && first.includes('=') ? first : '';
}

const results = [];
const failures = [];
function check(name, cond, detail = '') {
  results.push({ check: name, pass: Boolean(cond), detail });
  if (!cond) failures.push(name + (detail ? ' :: ' + detail : ''));
  console.log('  ' + (cond ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' - ' + detail : ''));
}
function scenario(s) {
  results.push(s);
  console.log('   ' + s.requests + ' req | ' + s.rps + ' rps | p50 ' + s.p50 + 'ms | p95 ' + s.p95 + 'ms | p99 ' + s.p99 + 'ms');
}

console.log('\nOmni.sitee ' + (WRITE ? 'READ + WRITE' : 'READ-ONLY') + ' load check -> ' + BASE + '\n');

/* -------------------- base contract (read only) -------------------- */
let menu = await call('/api/menu');
if (menu.status !== 200 || !menu.body || !Array.isArray(menu.body.items)) {
  console.error('Menu endpoint unreachable or off-contract:', menu.status, menu.error ? menu.error.message : '');
  process.exit(1);
}
check('menu contract shape', Array.isArray(menu.body.categories) && Array.isArray(menu.body.items) &&
  menu.body.restaurant && menu.body.settings && menu.body.settings.taxInclusive === true &&
  menu.body.settings.taxRate === 5);
check('menu items have server prices', menu.body.items.length > 0 && menu.body.items.every(i => Number.isFinite(Number(i.price)) && i.price >= 0));
menu.body.items.forEach(i => MENU_PRICES.set(Number(i.id), Number(i.price)));

const health = await call('/api/health');
check('health ok', health.status === 200 && health.body && health.body.ok === true);

/* -------------------- 1. menu-read (ETag revalidation) -------------------- */
console.log('1. menu-read: ' + CONCURRENCY + ' concurrent guests x ' + MENU_LOADS + ' revalidations');
{
  const etagRes = await call('/api/menu');
  const etag = etagRes.headers.get('etag');
  check('menu sends ETag + cache-control', Boolean(etag) && /s-maxage=15/.test(etagRes.headers.get('cache-control') || ''));
  const lat = [], st = [];
  const t0 = performance.now();
  await pool(CONCURRENCY, async () => {
    for (let i = 0; i < MENU_LOADS; i++) {
      const r = await call('/api/menu', { headers: etag ? { 'if-none-match': 'W/' + etag } : {} });
      lat.push(r.ms); st.push(r.status);
    }
  });
  const wall = performance.now() - t0;
  const s = summarise('menu-read', lat, st, wall);
  scenario(s);
  const notModified = st.filter(x => x === 304).length;
  check('menu reads all succeed', s.failed === 0, s.failed + ' failed');
  if (etag) check('ETag revalidation returns 304', notModified === st.length, notModified + '/' + st.length);
  check('menu p95 within budget', s.p95 < MAX_P95, 'p95 ' + s.p95 + 'ms (budget ' + MAX_P95 + 'ms)');
}

/* -------------------- 2. access guards + public table reads -------------------- */
console.log('2. access guards: unauthenticated writes/staff endpoints stay locked');
{
  const orders = await call('/api/orders');
  check('GET /api/orders requires auth or table', orders.status === 401);
  const stats = await call('/api/stats');
  check('GET /api/stats requires owner auth', stats.status === 401);
  const tables = await call('/api/tables');
  check('GET /api/tables requires auth', tables.status === 401);
  const badTable = await call('/api/orders?table=abc');
  check('GET /api/orders rejects invalid table', badTable.status === 400);
  const unknownTable = await call('/api/orders?table=99');
  check('GET /api/orders rejects unknown public table', unknownTable.status === 404);
  const badToken = await call('/api/tables?token=bad%20token');
  check('GET /api/tables rejects malformed token', badToken.status === 400);

  // A valid table number can be resolved only from seeded/known table list;
  // pick 01 which exists in the demo schema. If a deployment has a different
  // first table, a 404 here is reported without writing anything.
  const pub = await call('/api/orders?table=01&limit=5');
  if (pub.status === 200 && pub.body) {
    check('public bill shape', Array.isArray(pub.body.orders) && typeof pub.body.total === 'number' && typeof pub.body.serverTime === 'number');
    check('public bill hides kitchen notes', pub.body.orders.every(o => o.note === ''));
  } else {
    check('public bill for table 01 reachable', pub.status === 404, 'status ' + pub.status);
  }
}

/* ==================================================================== */
/* Everything below writes rows and only runs with --write.             */
/* ==================================================================== */
let staffCookie = '';
let ownerCookie = '';
let tables = [];
let usedOrders = [];

if (WRITE) {
  console.log('3. auth: staff + owner login');
  const staffPw = process.env.LOADTEST_STAFF_PASSWORD || '';
  const ownerPw = process.env.LOADTEST_OWNER_PASSWORD || '';
  check('loadtest credentials present in env', Boolean(staffPw && ownerPw));
  if (staffPw && ownerPw) {
    const login = async (role, password) => call('/api/auth', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role, password })
    });
    const staffLogin = await login('staff', staffPw);
    check('staff login 200 + HttpOnly cookie', staffLogin.status === 200 && /HttpOnly/i.test(String(staffLogin.headers.get('set-cookie') || '')));
    staffCookie = cookieFrom(staffLogin);
    const ownerLogin = await login('owner', ownerPw);
    check('owner login 200 + cookie', ownerLogin.status === 200 && /omni_session_owner=/.test(String(ownerLogin.headers.get('set-cookie') || '')));
    ownerCookie = cookieFrom(ownerLogin);
    const who = await call('/api/auth?role=owner', { headers: { cookie: ownerCookie } });
    check('owner session resolves', who.status === 200 && who.body && who.body.signedIn === true && who.body.role === 'owner');
  }
  const authHeaders = staffCookie ? { cookie: staffCookie } : {};

  if (staffCookie) {
    const tblRes = await call('/api/tables', { headers: authHeaders });
    check('tables list authenticated', tblRes.status === 200 && tblRes.body && Array.isArray(tblRes.body.tables) && tblRes.body.tables.length > 0);
    tables = (tblRes.body && tblRes.body.tables) || [];
    if (tables.length) {
      const sample = tables[0];
      const tokenRes = await call('/api/tables?token=' + encodeURIComponent(sample.qrToken || ''));
      check('public token lookup resolves table', tokenRes.status === 200 && tokenRes.body && tokenRes.body.table && tokenRes.body.table.table === sample.table);
      check('public token lookup does not leak token', !String(tokenRes.text || '').includes(sample.qrToken));
      const pubBill = await call('/api/orders?table=' + encodeURIComponent(sample.table) + '&limit=5');
      check('public bill works for listed table', pubBill.status === 200 && Array.isArray(pubBill.body && pubBill.body.orders));
    }
  }

  const orderItem = menu.body.items.find(i => i.is_available !== false && !i.is_water && Number(i.price) > 0);
  check('menu has an orderable item', Boolean(orderItem));

  if (orderItem && tables.length) {
    const usableTables = tables.slice(0, Math.max(1, Math.min(4, tables.length)));
    const priceOf = id => Number(MENU_PRICES.get(Number(id)) || 0);
    const expectedFor = lines => {
      const subtotal = round2(lines.reduce((a, l) => a + priceOf(l.itemId) * l.qty, 0));
      const tax = Math.round(subtotal * 5 / 105);
      return { subtotal, tax, total: subtotal };
    };

    /* 4. order-burst across tables, server-side repricing */
    console.log('4. order-burst: ' + ORDER_COUNT + ' orders across ' + usableTables.length + ' tables');
    const burst = await pool(ORDER_COUNT, async (i) => {
      const table = usableTables[i % usableTables.length].table;
      const qty = 1 + (i % 2);
      const key = 'lt-' + crypto.randomUUID();
      const bogusPrice = 0.01;
      const res = await call('/api/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body: JSON.stringify({ table, type: 'order', items: [{ itemId: orderItem.id, qty, price: bogusPrice }], note: 'loadtest' })
      });
      return { table, qty, key, res, expected: expectedFor([{ itemId: orderItem.id, qty }]) };
    });
    const burstStatuses = burst.reduce((a, b) => ((a[b.res.status] = (a[b.res.status] || 0) + 1), a), {});
    const created = burst.filter(b => b.res.status === 201 && b.res.body && b.res.body.order).map(b => b.res.body.order);
    usedOrders.push(...created);
    check('burst orders all created (201)', created.length === ORDER_COUNT && burstStatuses[201] === ORDER_COUNT, JSON.stringify(burstStatuses));
    const priceOk = burst.filter(b => b.res.status === 201).every(b => {
      const o = b.res.body && b.res.body.order;
      if (!o) return false;
      const e = b.expected;
      return o.subtotal === e.subtotal && o.tax === e.tax && o.total === e.total &&
        Array.isArray(o.items) && o.items.length === 1 && Number(o.items[0].price) === priceOf(orderItem.id);
    });
    check('burst orders re-priced server-side (GST inclusive)', priceOk);
    const notesOk = created.every(o => o.note === 'loadtest' && o.status === 'new' && o.type === 'order');
    check('burst orders have note/new/type from server', notesOk);
    const codes = created.map(o => o.code);
    check('daily codes unique across burst', new Set(codes).size === codes.length, new Set(codes).size + '/' + codes.length);
    check('daily codes match #N format', codes.every(c => /^#\d+$/.test(String(c))));
    const ids = created.map(o => String(o.id));
    check('order ids unique across burst', new Set(ids).size === ids.length);

    /* 5. duplicate-guard: same idempotency key concurrently */
    console.log('5. duplicate-guard: same key x ' + DUPE_COUNT + ' concurrently');
    {
      const table = usableTables[0].table;
      const key = 'lt-dup-' + crypto.randomUUID();
      const payload = JSON.stringify({ table, type: 'order', items: [{ itemId: orderItem.id, qty: 1 }], note: 'dup-check' });
      const reps = await pool(DUPE_COUNT, async () => call('/api/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body: payload
      }));
      const st = reps.reduce((a, r) => ((a[r.status] = (a[r.status] || 0) + 1), a), {});
      const createdCount = reps.filter(r => r.status === 201).length;
      const dupCount = reps.filter(r => r.status === 200 && r.body && r.body.duplicate === true).length;
      const dupIds = new Set(reps.filter(r => r.body && r.body.order).map(r => String(r.body.order.id)));
      check('duplicate key creates exactly one order', createdCount === 1 && dupIds.size === 1 && st[201] === 1 && dupCount === DUPE_COUNT - 1, JSON.stringify(st));
      const firstOrder = reps.find(r => r.body && r.body.order);
      if (firstOrder) usedOrders.push(firstOrder.body.order);
      // Same key, different payload -> 409
      const conflict = await call('/api/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body: JSON.stringify({ table, type: 'order', items: [{ itemId: orderItem.id, qty: 2 }] })
      });
      check('reused key with different payload -> 409', conflict.status === 409);
    }

    /* 6. validation rejects without writing */
    console.log('6. validation guards (no rows written)');
    {
      const t = usableTables[0].table;
      const cases = [
        ['empty items', { table: t, items: [] }, 400],
        ['bill with items', { table: t, type: 'bill', items: [{ itemId: orderItem.id, qty: 1 }] }, 400],
        ['bad table', { table: '0', items: [{ itemId: orderItem.id, qty: 1 }] }, 400],
        ['oversized qty', { table: t, items: [{ itemId: orderItem.id, qty: 21 }] }, 400],
        ['unknown table', { table: '99', items: [{ itemId: orderItem.id, qty: 1 }] }, 404]
      ];
      for (const [label, body, expect] of cases) {
        const r = await call('/api/orders', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': 'lt-bad-' + crypto.randomUUID() },
          body: JSON.stringify(body)
        });
        check('rejects ' + label + ' (' + expect + ')', r.status === expect, 'status ' + r.status);
      }
    }

    /* 7. staff board + transitions + public note privacy */
    console.log('7. workflow: board read, status transitions, public privacy');
    if (staffCookie && usedOrders.length >= 2) {
      const target = usedOrders[0];
      const other = usedOrders[1];
      const board = await call('/api/orders?limit=200', { headers: { cookie: staffCookie } });
      check('staff board 200 with pagination fields', board.status === 200 && Array.isArray(board.body.orders) &&
        typeof board.body.total === 'number' && board.body.limit === 200 && typeof board.body.serverTime === 'number');
      const found = board.body.orders.find(o => String(o.id) === String(target.id));
      check('staff board includes new order + note', Boolean(found) && found.note === 'loadtest');

      const pub = await call('/api/orders?table=' + encodeURIComponent(target.table) + '&limit=200');
      check('public bill hides note', pub.status === 200 && pub.body.orders.every(o => o.note === ''));

      const patch = (id, status) => call('/api/orders', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: staffCookie },
        body: JSON.stringify({ id, status })
      });
      const skip = await patch(other.id, 'ready');
      check('skipping new->ready is rejected (409)', skip.status === 409);
      const cancel = await patch(other.id, 'cancelled');
      check('cancel from new is allowed', cancel.status === 200 && cancel.body.order.status === 'cancelled');
      const step1 = await patch(target.id, 'preparing');
      check('new -> preparing', step1.status === 200 && step1.body.order.status === 'preparing');
      const step2 = await patch(target.id, 'ready');
      check('preparing -> ready', step2.status === 200 && step2.body.order.status === 'ready');
      const step3 = await patch(target.id, 'delivered');
      check('ready -> delivered sets deliveredAt', step3.status === 200 && step3.body.order.status === 'delivered' && typeof step3.body.order.deliveredAt === 'number');
      const terminal = await patch(target.id, 'cancelled');
      check('delivered is terminal (409)', terminal.status === 409);
      const unauthPatch = await call('/api/orders', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: other.id, status: 'preparing' })
      });
      check('unauthenticated PATCH rejected (401)', unauthPatch.status === 401);
    } else {
      check('workflow checks skipped (missing staff session or orders)', false, 'staff=' + Boolean(staffCookie) + ' orders=' + usedOrders.length);
    }

    /* 8. stats */
    console.log('8. stats: owner-only metrics + cancelled exclusion');
    {
      const noAuth = await call('/api/stats');
      check('stats unauth 401', noAuth.status === 401);
      if (staffCookie) {
        const asStaff = await call('/api/stats', { headers: { cookie: staffCookie } });
        check('stats staff 401', asStaff.status === 401);
      }
      if (ownerCookie) {
        const st = await call('/api/stats', { headers: { cookie: ownerCookie } });
        const b = st.body || {};
        check('stats owner 200 shape', st.status === 200 && b.today && b.month && b.menu &&
          Number.isFinite(Number(b.today.revenue)) && Number.isFinite(Number(b.today.orders)) &&
          Number.isFinite(Number(b.month.revenue)) && Number.isFinite(Number(b.month.orders)));
        check('stats daily/monthly series arrays', Array.isArray(b.daily) && b.daily.length >= 1 && Array.isArray(b.monthly) && b.monthly.length >= 1);
        check('stats menu counts match menu', b.menu && Number(b.menu.total) === menu.body.items.length && Number(b.menu.available) >= 0 && Number(b.menu.available) <= Number(b.menu.total));

        // A cancelled order must vanish from today's revenue/order count.
        const before = b.today;
        const create = await call('/api/orders', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': 'lt-cancel-' + crypto.randomUUID() },
          body: JSON.stringify({ table: usableTables[0].table, type: 'order', items: [{ itemId: orderItem.id, qty: 1 }], note: 'cancel-check' })
        });
        if (create.status === 201 && create.body && create.body.order) {
          const made = create.body.order;
          const withNew = await call('/api/stats', { headers: { cookie: ownerCookie } });
          const cancel = await call('/api/orders', {
            method: 'PATCH',
            headers: { 'content-type': 'application/json', cookie: staffCookie || '' },
            body: JSON.stringify({ id: made.id, status: 'cancelled' })
          });
          const after = await call('/api/stats', { headers: { cookie: ownerCookie } });
          const n = withNew.body && withNew.body.today;
          const a = after.body && after.body.today;
          check('new active order is counted in today stats', cancel.status === 200 && n && n.orders === before.orders + 1 && n.revenue === round2(before.revenue + made.total),
            JSON.stringify({ before, withNew: n }));
          check('cancelled order is excluded from today stats', a && a.orders === before.orders && a.revenue === before.revenue,
            JSON.stringify({ before, after: a }));
        } else {
          check('stats cancellation probe order created', false, 'status ' + create.status);
        }
      }
    }

    /* 9. rate-limit behaviour (best effort; does not fail if limit is high) */
    console.log('9. per-table burst tolerance (informational)');
    {
      const table = usableTables[usableTables.length - 1].table;
      const flood = await pool(80, async () => call('/api/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'lt-flood-' + crypto.randomUUID() },
        body: JSON.stringify({ table, type: 'order', items: [{ itemId: orderItem.id, qty: 1 }] })
      }));
      const statuses = flood.reduce((a, r) => ((a[r.status] = (a[r.status] || 0) + 1), a), {});
      const rejected = (statuses[429] || 0) + (statuses[400] || 0);
      check('no server errors under flood (5xx)', flood.every(r => r.status < 500 || r.status === 0), JSON.stringify(statuses));
      results.push({ scenario: 'flood-statuses', statuses });
      console.log('   ' + JSON.stringify(statuses));
      // record accepted flood orders for clarity (they exist on the test DB)
      for (const r of flood) if (r.status === 201 && r.body && r.body.order) usedOrders.push(r.body.order);
    }

    /* 10. logout clears only the caller role */
    if (staffCookie && ownerCookie) {
      const logout = await call('/api/auth?role=staff', { method: 'DELETE', headers: { cookie: staffCookie } });
      check('role-scoped logout 200', logout.status === 200);
      const after = await call('/api/auth?role=owner', { headers: { cookie: ownerCookie } });
      check('owner session survives staff logout', after.status === 200 && after.body.signedIn === true);
    }
  }
}

/* -------------------- report (temp dir by default) -------------------- */
const report = {
  generatedAt: new Date().toISOString(),
  base: BASE,
  mode: WRITE ? 'read+write' : 'read-only',
  scenarios: results.filter(r => r.scenario),
  checks: results.filter(r => r.check),
  failures,
  passed: results.filter(r => r.check && r.pass).length,
  failed: failures.length
};
const fs = await import('node:fs');
try {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log('\nReport: ' + OUT);
} catch (err) {
  console.error('Could not write report:', err.message);
}
console.log('Checks passed: ' + report.passed + ', failed: ' + report.failed);
if (failures.length) {
  console.log('\nFailures:\n- ' + failures.join('\n- '));
  process.exit(1);
}
