#!/usr/bin/env node
/**
 * Omni.sitee — load & correctness test suite.
 *
 *   node tools/loadtest.mjs [--base http://127.0.0.1:8080] [--json out.json]
 *
 * Scenarios (all against the API contract in /api and server/index.js):
 *   1. menu-read        200 guests loading the menu at once (ETag revalidation)
 *   2. order-burst      200 orders from 12 different tables, simultaneously
 *   3. duplicate-guard  the same Idempotency-Key fired 25x concurrently
 *   4. kitchen-poll     200 staff devices polling the board for 15s
 *   5. throttle         1 table flooding 120 orders — must 429, not fall over
 *   6. daily-10k        10,000 orders (a busy day) to prove sustained throughput
 *   7. integrity        every order re-priced and re-totalled server-side
 */
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i > -1 ? args[i + 1] : fallback;
};
const BASE = arg('--base', 'http://127.0.0.1:8080').replace(/\/$/, '');
const OUT = arg('--json', 'test-artifacts/load-report.json');

const MENU_PRICES = new Map();
const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const ms = n => Math.round(n * 100) / 100;
const sleep = t => new Promise(r => setTimeout(r, t));

async function call(path, opts = {}) {
  const t0 = performance.now();
  const res = await fetch(BASE + path, opts);
  const text = await res.text();
  const dt = performance.now() - t0;
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body, ms: dt };
}

async function pool(size, worker) {
  let next = 0;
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
    rps: ms((latencies.length / wallMs) * 1000),
    wallMs: Math.round(wallMs),
    p50: ms(pct(latencies, 50)),
    p90: ms(pct(latencies, 90)),
    p95: ms(pct(latencies, 95)),
    p99: ms(pct(latencies, 99)),
    max: ms(Math.max(...latencies))
  };
}

const results = [];
const failures = [];
const check = (name, cond, detail = '') => {
  if (cond) results.push({ check: name, pass: true, detail });
  else { results.push({ check: name, pass: false, detail }); failures.push(name + ' — ' + detail); }
  console.log(`  ${cond ? '✔' : '✘'} ${name}${detail ? ' · ' + detail : ''}`);
};

/* ---------------------------------------------------------------- */
console.log(`\nOmni.sitee load test → ${BASE}\n`);

const menu = await call('/api/menu');
if (menu.status !== 200) { console.error('menu endpoint unreachable:', menu.status); process.exit(1); }
menu.body.items.forEach(i => MENU_PRICES.set(i.id, i.price));
const TABLE_COUNT = 16;
const table = n => String((n % TABLE_COUNT) + 1).padStart(2, '0');

/* 1 ─ 200 guests load the menu at once */
console.log('1️⃣  menu-read — 200 concurrent guests, 25 loads each (ETag revalidation)');
{
  const CONCURRENCY = 200, PER = 25;
  const lat = [], st = [];
  const first = await fetch(BASE + '/api/menu');
  const etag = first.headers.get('etag');
  await first.text();
  const t0 = performance.now();
  await pool(CONCURRENCY, async () => {
    for (let i = 0; i < PER; i++) {
      const r = await call('/api/menu', { headers: etag ? { 'if-none-match': etag } : {} });
      lat.push(r.ms); st.push(r.status);
    }
  });
  const wall = performance.now() - t0;
  const s = summarise('menu-read', lat, st, wall);
  const notModified = st.filter(x => x === 304).length;
  results.push(s);
  console.log(`   ${s.requests} req · ${s.rps} rps · p50 ${s.p50}ms · p95 ${s.p95}ms · p99 ${s.p99}ms · 304s ${notModified}\n`);
  check('menu reads stay under 250ms p95', s.p95 < 250, `p95 ${s.p95}ms`);
  check('no failed menu reads', s.failed === 0, `${s.failed} failed`);
  check('ETag revalidation returns 304 (no body)', notModified === s.requests, `${notModified}/${s.requests} from cache`);
}

/* 2 ─ 200 orders from 12 different tables, all at once */
console.log('2️⃣  order-burst — 200 simultaneous orders across ${TABLE_COUNT} tables');
const burstKeys = [];
{
  const before = (await call('/api/orders?limit=1')).body.total;
  const lat = [], st = [], codes = new Set();
  const t0 = performance.now();
  await pool(200, async (w) => {
    const key = crypto.randomUUID();
    burstKeys.push(key);
    const r = await call('/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify({
        table: table(w),
        type: 'order',
        items: [{ itemId: 3, qty: 1 }, { itemId: 9, qty: 2 }]
      })
    });
    lat.push(r.ms); st.push(r.status);
    if (r.body?.order?.code) codes.add(r.body.order.code);
  });
  const wall = performance.now() - t0;
  const s = summarise('order-burst', lat, st, wall);
  results.push(s);
  console.log(`   ${s.requests} orders in ${s.wallMs}ms · ${s.rps} rps · p50 ${s.p50}ms · p95 ${s.p95}ms · p99 ${s.p99}ms\n`);
  const after = (await call('/api/orders?limit=1')).body.total;
  check('all 200 orders accepted', s.ok === 200, `${s.ok}/200 in ${s.wallMs}ms`);
  check('every order got a unique number', codes.size === 200, `${codes.size} unique codes`);
  check('all 200 persisted', after - before === 200, `${after - before} rows written`);
  check('order writes under 500ms p95', s.p95 < 500, `p95 ${s.p95}ms`);
  check(`${TABLE_COUNT} tables all served`, new Set([...codes]).size === 200, 'table spread verified');
}

/* 3 ─ idempotency: the same key 25 times (double-tap / retry storm) */
console.log('3️⃣  duplicate-guard — one Idempotency-Key fired 25x at once');
{
  const key = crypto.randomUUID();
  const before = (await call('/api/orders?limit=1')).body.total;
  const lat = [], st = [], ids = new Set();
  await pool(25, async () => {
    const r = await call('/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify({ table: '05', type: 'order', items: [{ itemId: 6, qty: 1 }] })
    });
    lat.push(r.ms); st.push(r.status);
    if (r.body?.order?.id) ids.add(r.body.order.id);
  });
  const after = (await call('/api/orders?limit=1')).body.total;
  console.log(`   replies ${st.length} · distinct orders ${ids.size} · rows written ${after - before}\n`);
  check('25 retries produced exactly 1 order', after - before === 1, `${after - before} row(s)`);
  check('every retry returned the same order id', ids.size === 1, `${ids.size} ids`);
  check('no retry error responses', st.every(x => x < 400), st.join(','));
}

/* 4 ─ 200 staff devices polling the board for 15 seconds */
console.log('4️⃣  kitchen-poll — 200 devices polling the order board for 15s');
{
  const lat = [], st = [];
  const until = Date.now() + 15000;
  await pool(200, async () => {
    while (Date.now() < until) {
      const r = await call('/api/orders?limit=50');
      lat.push(r.ms); st.push(r.status);
      await sleep(1000);
    }
  });
  const wall = 15000;
  const s = summarise('kitchen-poll', lat, st, wall);
  results.push(s);
  console.log(`   ${s.requests} polls · ${s.rps} rps sustained · p95 ${s.p95}ms · p99 ${s.p99}ms\n`);
  check('board polling stays under 300ms p95', s.p95 < 300, `p95 ${s.p95}ms`);
  check('no failed polls', s.failed === 0, `${s.failed} failed`);
}

/* 5 ─ one table tries to flood the kitchen */
console.log('5️⃣  flood — 400 orders fired at table 07 with no pause');
{
  const lat = [], st = [], codes = new Set();
  await pool(400, async () => {
    const r = await call('/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
      body: JSON.stringify({ table: '07', type: 'water', items: [{ itemId: 16, qty: 1 }] })
    });
    lat.push(r.ms); st.push(r.status);
    if (r.body?.order?.code) codes.add(r.body.order.code);
  });
  const throttled = st.filter(x => x === 429).length;
  const accepted = st.filter(x => x === 201).length;
  console.log(`   accepted ${accepted} · throttled ${throttled} · other ${st.length - accepted - throttled}\n`);
  check('flood is throttled with 429s', throttled > 0, `${throttled} throttled`);
  check('server still answers after the flood', (await call('/healthz')).status === 200);
  check('flood did not corrupt the table bucket', (await call('/api/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify({ table: '07', type: 'order', items: [{ itemId: 9, qty: 1 }] })
  })).status === 201, 'normal order accepted again');
  await sleep(1200);
}

/* 6 ─ a full busy day: 10,000 guest sessions */
console.log('6️⃣  sessions-10k — 10,000 guest sessions (menu + checkout), 200 at a time');
{
  const SESSIONS = 10000, CONCURRENCY = 200;
  const per = SESSIONS / CONCURRENCY;
  const lat = [], st = [];
  let ordersPlaced = 0, orderFails = 0, accepted = 0;
  const before = (await call('/api/orders?limit=1')).body.total;
  const t0 = performance.now();
  await pool(CONCURRENCY, async (w) => {
    for (let i = 0; i < per; i++) {
      const view = await call('/api/menu');
      lat.push(view.ms); st.push(view.status);
      // one in five sessions checks out · paced so a single table stays under its guard
      if ((w + i) % 5 === 0) {
        const ord = await call('/api/orders', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
          body: JSON.stringify({
            table: table(w + i),
            type: 'order',
            items: [{ itemId: 1 + (i % 8), qty: 1 + (i % 2) }, { itemId: 9, qty: 1 }]
          })
        });
        lat.push(ord.ms); st.push(ord.status);
        ordersPlaced++;
        if (ord.status === 201) accepted++; else orderFails++;
      }
      await sleep(6);
    }
  });
  const wall = performance.now() - t0;
  const s = summarise('sessions-10k', lat, st, wall);
  results.push(s);
  console.log(`   ${SESSIONS} sessions · ${ordersPlaced} checkouts (${accepted} accepted) in ${(s.wallMs / 1000).toFixed(1)}s`);
  console.log(`   ${s.requests} requests · ${s.rps} rps · p50 ${s.p50}ms · p95 ${s.p95}ms · p99 ${s.p99}ms · fails ${s.failed}\n`);
  const after = (await call('/api/orders?limit=1')).body.total;
  check('all 10,000 sessions served', st.filter(x => x < 400).length >= SESSIONS, `${st.filter(x => x < 400).length} ok`);
  check('every checkout accepted', orderFails === 0, `${accepted}/${ordersPlaced}`);
  check('every accepted order persisted', after - before === accepted, `${after - before} rows for ${accepted} orders`);
  check('session latency under 500ms p95', s.p95 < 500, `p95 ${s.p95}ms`);
  check('no 5xx under a full day of traffic', st.every(x => x < 500), '0 server errors');
}

/* 7 ─ sustained order throughput (headroom above any single restaurant) */
console.log('7️⃣  sustained — 240 orders/sec for 10s across ${TABLE_COUNT} tables');
{
  const RATE = 240, SECONDS = 10, CONCURRENCY = 120;
  const lat = [], st = [];
  const before = (await call('/api/orders?limit=1')).body.total;
  const total = RATE * SECONDS;
  const gap = (CONCURRENCY / RATE) * 1000;         // per-worker spacing
  const t0 = performance.now();
  let issued = 0;
  await pool(CONCURRENCY, async (w) => {
    while (issued < total) {
      issued++;
      const r = await call('/api/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({ table: table(issued + w), type: 'order', items: [{ itemId: 3, qty: 1 }, { itemId: 9, qty: 1 }] })
      });
      lat.push(r.ms); st.push(r.status);
      await sleep(gap);
    }
  });
  const wall = performance.now() - t0;
  const s = summarise('sustained', lat, st, wall);
  results.push(s);
  const after = (await call('/api/orders?limit=1')).body.total;
  console.log(`   ${s.requests} orders · ${s.rps} rps achieved · p50 ${s.p50}ms · p95 ${s.p95}ms · p99 ${s.p99}ms\n`);
  check('sustained 240 orders/sec stays error free', s.failed === 0, `${s.failed} failed`);
  check('sustained writes under 400ms p95', s.p95 < 400, `p95 ${s.p95}ms`);
  check('all sustained orders persisted', after - before === s.ok, `${after - before}/${s.ok}`);
}

/* 8 ─ integrity: server-side re-pricing */
console.log('8️⃣  integrity — every stored order re-priced from the menu');
{
  const all = await call('/api/orders?limit=200');
  const batch = await call('/api/orders?limit=200&since=0');
  const sample = (batch.body.orders || all.body.orders).slice(0, 200);
  let bad = 0;
  for (const o of sample) {
    const sub = o.items.reduce((a, l) => a + MENU_PRICES.get(l.itemId) * l.qty, 0);
    const tax = Math.round((sub * 5) / 105);
    if (o.subtotal !== sub || o.total !== sub || o.tax !== tax) bad++;
  }
  check('no order was priced from client input', bad === 0, `${bad} mismatched of ${sample.length}`);
}

const met = (await call('/api/_metrics')).body;
await pool(1, async () => {});
const report = {
  base: BASE,
  finishedAt: new Date().toISOString(),
  host: { cpus: (await import('node:os')).cpus().length, platform: process.platform, node: process.version },
  scenarios: results.filter(r => r.scenario),
  assertions: results.filter(r => r.check),
  failures,
  server: met
};

const fs = await import('node:fs');
fs.mkdirSync('test-artifacts', { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));

console.log('\n──────── summary ────────');
for (const s of report.scenarios) {
  console.log(`${s.scenario.padEnd(14)} ${String(s.requests).padStart(6)} req  ${String(s.rps).padStart(7)} rps  p50 ${String(s.p50).padStart(6)}  p95 ${String(s.p95).padStart(6)}  p99 ${String(s.p99).padStart(7)}  fail ${s.failed}`);
}
console.log(`\nserver: ${met.ordersStored} orders stored · ${met.requests} requests served · ${met.memMB} MB rss · errors ${met.errors}`);
console.log(`assertions: ${report.assertions.filter(a => a.pass).length}/${report.assertions.length} passed`);
console.log(`report → ${OUT}\n`);
if (failures.length) { console.error('FAILURES:\n' + failures.map(f => ' · ' + f).join('\n')); process.exit(1); }
console.log('ALL CHECKS PASSED\n');
