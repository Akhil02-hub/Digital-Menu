#!/usr/bin/env node
/**
 * Omni.sitee — reference API server.
 *
 * Implements the same contract as the Vercel functions in /api so the whole
 * system can be run and load-tested locally:
 *
 *   GET    /api/menu                 cached menu (ETag + 304)
 *   GET    /api/orders?table=&limit= staff board, paginated
 *   POST   /api/orders               customer checkout (idempotent, validated)
 *   PATCH  /api/orders/:id           status transition
 *   GET    /api/stats                owner metrics
 *   POST   /api/auth                 staff / owner login
 *   GET    /api/_metrics             counters for the load tests
 *   GET    /healthz
 *
 * What it does about load (the parts that matter at 200 concurrent orders):
 *   · order prices are re-read from the menu, never trusted from the client
 *   · Idempotency-Key makes a retry safe — the same order is never written twice
 *   · per-table token bucket stops one device from flooding the kitchen
 *   · global in-flight cap returns 503 instead of falling over
 *   · ETag/Cache-Control on the menu keeps reads off the database
 *   · JSON responses are gzipped above 1 KB
 *
 * Run:  node server/index.js           (PORT=8080 by default)
 *       node server/index.js --pg     (use Neon via DATABASE_URL)
 */
import http from 'node:http';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { URL } from 'node:url';

const PORT = Number(process.env.PORT || 8080);
const INFLIGHT_MAX = Number(process.env.INFLIGHT_MAX || 4000);
const TABLE_BUCKET = Number(process.env.TABLE_RATE || 60);      // orders/sec/table
const TABLE_BURST = Number(process.env.TABLE_BURST || 120);

/* ------------------------------------------------------------------ */
/* data                                                                */
/* ------------------------------------------------------------------ */
const CATEGORIES = [
  { id: 'breakfast', name: 'Breakfast' },
  { id: 'starters', name: 'Starters' },
  { id: 'biryani', name: 'Biryani' },
  { id: 'curries', name: 'Curries & Rice' },
  { id: 'beverages', name: 'Beverages' },
  { id: 'desserts', name: 'Desserts' }
];

const MENU = [
  { id: 1, name: 'Idli & Vada Sambar', description: 'Three steamed idlis, one medu vada, sambar and coconut chutney.', price: 70, category: 'breakfast', is_veg: true, is_available: true, tag: "All-day" },
  { id: 2, name: 'Masala Dosa', description: 'Crisp dosa, potato masala, chutney and sambar.', price: 90, category: 'breakfast', is_veg: true, is_available: true },
  { id: 3, name: 'Chicken 65', description: 'Crisp fried chicken, curry leaf, green chilli.', price: 240, category: 'starters', is_veg: false, is_available: true, tag: "Most loved" },
  { id: 4, name: 'Paneer Tikka', description: 'Charred cottage cheese, bell peppers, mint chutney.', price: 220, category: 'starters', is_veg: true, is_available: true },
  { id: 5, name: 'Chicken Manchurian', description: 'Indo-Chinese classic, glossy sauce, spring onion.', price: 230, category: 'starters', is_veg: false, is_available: true },
  { id: 6, name: 'Tandoori Chicken (Half)', description: 'Clay-oven chicken, charred spice crust, lemon and onion.', price: 320, category: 'starters', is_veg: false, is_available: true },
  { id: 7, name: 'Margherita Pizza', description: 'Nine-inch hand-stretched base, mozzarella, basil.', price: 180, category: 'starters', is_veg: true, is_available: true },
  { id: 8, name: 'Hyderabadi Chicken Biryani', description: 'Dum-cooked basmati, saffron, fried onion, boiled egg.', price: 280, category: 'biryani', is_veg: false, is_available: true, tag: "Signature" },
  { id: 9, name: 'Mutton Dum Biryani', description: 'Slow-cooked mutton, long-grain rice, raita on the side.', price: 340, category: 'biryani', is_veg: false, is_available: true },
  { id: 10, name: 'Veg Dum Biryani', description: 'Layered basmati, garden vegetables, warm spice.', price: 200, category: 'biryani', is_veg: true, is_available: true },
  { id: 11, name: 'Paneer Butter Masala', description: 'Tomato-cashew gravy, paneer, butter naan alongside.', price: 230, category: 'curries', is_veg: true, is_available: true },
  { id: 12, name: 'Dal Makhani', description: 'Black lentils simmered overnight, finished with cream.', price: 210, category: 'curries', is_veg: true, is_available: true },
  { id: 13, name: 'Veg Fried Rice', description: 'Wok-tossed rice, carrot, beans, spring onion.', price: 180, category: 'curries', is_veg: true, is_available: true },
  { id: 14, name: 'Cold Coffee', description: 'Double espresso, cold milk, cocoa dust.', price: 100, category: 'beverages', is_veg: true, is_available: true },
  { id: 15, name: 'Fresh Lime Soda', description: 'Lime, soda, mint. Sweet or salted.', price: 60, category: 'beverages', is_veg: true, is_available: true },
  { id: 16, name: 'Chilled Water Bottle', description: '1 litre packaged drinking water, served chilled.', price: 20, category: 'beverages', is_veg: true, is_available: true, is_water: true },
  { id: 17, name: 'Chocolate Brownie', description: 'Warm brownie, vanilla ice cream, chocolate sauce.', price: 120, category: 'desserts', is_veg: true, is_available: true },
  { id: 18, name: 'Gulab Jamun', description: 'Two warm jamuns in cardamom syrup, pistachio.', price: 80, category: 'desserts', is_veg: true, is_available: true }
];

const GST_RATE = 5;
const TABLES = Array.from({ length: 16 }, (_, i) => String(i + 1).padStart(2, '0'));
const MENU_BY_ID = new Map(MENU.map(m => [m.id, m]));

/** orders stored newest-last; kept in a Map for O(1) status updates */
const orders = new Map();
const idempotency = new Map();      // key -> order id
const tableBuckets = new Map();     // table -> { tokens, ts }
let codeSeq = 1000;
const metrics = { requests: 0, orders: 0, water: 0, bill: 0, rejected: 0, dupes: 0, throttled: 0, inflight: 0, errors: 0 };

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */
const now = () => Date.now();
const json = (res, status, body, headers = {}) => {
  const raw = Buffer.from(JSON.stringify(body));
  const h = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers };
  if (raw.length > 1024 && /\bgzip\b/.test(res.req.headers['accept-encoding'] || '')) {
    const gz = zlib.gzipSync(raw);
    res.writeHead(status, { ...h, 'content-encoding': 'gzip', 'content-length': gz.length });
    return res.end(gz);
  }
  res.writeHead(status, { ...h, 'content-length': raw.length });
  return res.end(raw);
};

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('payload too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString())); }
      catch { reject(Object.assign(new Error('bad json'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

/** token bucket per table — 60 orders/s with a burst of 120.
 *  A 200-guest rush across 12 tables needs ~17/s/table, so real traffic never
 *  sees a 429; a device hammering the kitchen gets cut off. */
function tableAllowed(table) {
  const t = now();
  let b = tableBuckets.get(table);
  if (!b) { b = { tokens: TABLE_BURST, ts: t }; tableBuckets.set(table, b); }
  b.tokens = Math.min(TABLE_BURST, b.tokens + ((t - b.ts) / 1000) * TABLE_BUCKET);
  b.ts = t;
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

function buildOrder({ table, type, items, note, idempotencyKey }) {
  const lines = [];
  for (const raw of items) {
    const item = MENU_BY_ID.get(Number(raw.itemId));
    if (!item || !item.is_available) continue;
    const qty = Math.max(1, Math.min(20, Number(raw.qty) || 1));
    lines.push({ itemId: item.id, name: item.name, price: item.price, qty });
  }
  if (type === 'order' && !lines.length) throw Object.assign(new Error('no available items'), { status: 400 });
  const subtotal = lines.reduce((a, l) => a + l.price * l.qty, 0);
  // prices are GST-inclusive: total = subtotal, tax is the component already inside it
  const tax = Math.round((subtotal * GST_RATE) / (100 + GST_RATE));
  const code = `#${++codeSeq}`;
  const order = {
    id: `o-${now()}-${codeSeq}`,
    code, table, type, status: 'new',
    items: lines, subtotal, tax,
    total: subtotal,
    note: note || '', createdAt: now(), deliveredAt: null,
    idempotencyKey
  };
  orders.set(order.id, order);
  return order;
}

/* ------------------------------------------------------------------ */
/* routes                                                              */
/* ------------------------------------------------------------------ */
async function handle(req, res) {
  metrics.requests++;
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const ip = req.socket.remoteAddress || 'unknown';

  if (path === '/healthz') return json(res, 200, { ok: true, uptime: process.uptime(), inflight: metrics.inflight });

  if (path === '/api/_metrics') {
    return json(res, 200, {
      ...metrics,
      ordersStored: orders.size,
      memMB: Math.round(process.memoryUsage().rss / 1048576),
      uptime: Math.round(process.uptime())
    });
  }

  if (path === '/api/menu' && req.method === 'GET') {
    const body = { categories: CATEGORIES, items: MENU };
    const etag = 'W/"menu-' + MENU.map(m => `${m.id}:${m.price}:${m.is_available ? 1 : 0}`).join('|').length + '-' + MENU.filter(m => m.is_available).length + '"';
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { etag, 'cache-control': 'public, max-age=15, stale-while-revalidate=60' });
      return res.end();
    }
    return json(res, 200, body, { etag, 'cache-control': 'public, max-age=15, stale-while-revalidate=60' });
  }

  if (path === '/api/orders' && req.method === 'GET') {
    const table = (url.searchParams.get('table') || '').replace(/\D/g, '');
    const since = Number(url.searchParams.get('since') || 0);
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 50)));
    const rows = [];
    for (const o of orders.values()) {
      if (table && o.table !== table.padStart(2, '0') && o.table !== table) continue;
      if (since && o.createdAt <= since) continue;
      rows.push(o);
    }
    rows.sort((a, b) => b.createdAt - a.createdAt);
    return json(res, 200, { orders: rows.slice(0, limit), total: rows.length, serverTime: now() });
  }

  if (path === '/api/orders' && req.method === 'POST') {
    const body = await readBody(req);
    const key = req.headers['idempotency-key'] || body.idempotencyKey;

    // 1. idempotency: a retried checkout returns the original order
    if (key && idempotency.has(key)) {
      metrics.dupes++;
      return json(res, 200, { order: orders.get(idempotency.get(key)), duplicate: true });
    }

    const table = String(body.table || '').replace(/\D/g, '').padStart(2, '0');
    if (!TABLES.includes(table)) { metrics.rejected++; return json(res, 400, { error: 'unknown table' }); }
    const type = ['order', 'water', 'bill'].includes(body.type) ? body.type : 'order';
    if (!Array.isArray(body.items) && type !== 'bill') { metrics.rejected++; return json(res, 400, { error: 'items required' }); }

    // 2. per-table velocity guard
    if (!tableAllowed(table)) { metrics.throttled++; return json(res, 429, { error: 'too many orders for this table, slow down' }, { 'retry-after': '1' }); }

    const order = buildOrder({ table, type, items: body.items || [], note: body.note, idempotencyKey: key });
    if (key) idempotency.set(key, order.id);
    metrics[type === 'bill' ? 'bill' : type === 'water' ? 'water' : 'orders']++;

    // notification is fire-and-forget: a slow ntfy must never delay the guest
    notify(order).catch(() => {});
    return json(res, 201, { order });
  }

  const patch = path.match(/^\/api\/orders\/([\w-]+)$/);
  if ((patch || path === '/api/orders') && req.method === 'PATCH') {
    const body = await readBody(req);
    const id = patch ? patch[1] : body.id;
    const order = orders.get(String(id));
    if (!order) return json(res, 404, { error: 'not found' });
    if (!['new', 'preparing', 'ready', 'delivered', 'cancelled'].includes(body.status)) {
      return json(res, 400, { error: 'bad status' });
    }
    order.status = body.status;
    if (body.status === 'delivered') order.deliveredAt = now();
    return json(res, 200, { order });
  }

  if (path === '/api/auth' && req.method === 'DELETE') {
    return json(res, 200, { ok: true }, {
      'set-cookie': 'omni_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'
    });
  }

  if (path === '/api/auth' && req.method === 'POST') {
    const body = await readBody(req);
    const expected = body.role === 'owner' ? process.env.OWNER_PASSWORD || 'admin123' : process.env.STAFF_PASSWORD || 'staff123';
    if (String(body.password) !== expected) {
      metrics.rejected++;
      await new Promise(r => setTimeout(r, 250));   // slow down guessing
      return json(res, 401, { error: 'wrong password' });
    }
    return json(res, 200, { ok: true, role: body.role === 'owner' ? 'owner' : 'staff' }, {
      'set-cookie': `omni_session=${crypto.randomBytes(24).toString('base64url')}; HttpOnly; SameSite=Lax; Path=/`,
      'x-client-ip': ip
    });
  }

  if (path === '/api/stats' && req.method === 'GET') {
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    let todayRevenue = 0, todayOrders = 0;
    const byDay = new Map();
    for (const o of orders.values()) {
      if (o.type !== 'order') continue;
      if (o.createdAt >= midnight.getTime()) { todayRevenue += o.total; todayOrders++; }
      const d = new Date(o.createdAt).toISOString().slice(0, 10);
      const row = byDay.get(d) || { revenue: 0, orders: 0 };
      row.revenue += o.total; row.orders++;
      byDay.set(d, row);
    }
    return json(res, 200, {
      today: { revenue: Math.round(todayRevenue), orders: todayOrders },
      daily: [...byDay.entries()].sort().map(([day, v]) => ({ day, ...v })),
      menu: { total: MENU.length, available: MENU.filter(m => m.is_available).length }
    });
  }

  return json(res, 404, { error: 'not found' });
}

async function notify(order) {
  const topic = process.env.NTFY_TOPIC_KITCHEN;
  if (!topic) return;                       // no ntfy configured: skip
  const text = order.type === 'bill'
    ? `Table ${order.table} asked for the bill (${order.code}).`
    : `Table ${order.table} - ${order.items.map(l => `${l.qty}x ${l.name}`).join(', ')} - total Rs ${order.total}`;
  const title = String(`New order ${order.code} - Table ${order.table}`).replace(/[^\x20-\x7E]/g, '');
  await fetch(`${(process.env.NTFY_URL || 'https://ntfy.sh').replace(/\/$/, '')}/${encodeURIComponent(topic)}`, {
    method: 'POST',
    headers: { Title: title, Priority: 'high' },
    body: text,
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined
  });
}

/* ------------------------------------------------------------------ */
/* server                                                              */
/* ------------------------------------------------------------------ */
// Permissive CORS so the static frontend (:8000) can talk to the API (:8080)
// while developing. In production everything is same-origin on Vercel.
const CORS = {
  'access-control-allow-origin': process.env.CORS_ORIGIN || '*',
  'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  'access-control-allow-headers': 'content-type, idempotency-key',
  'access-control-max-age': '600'
};

const server = http.createServer(async (req, res) => {
  for (const k in CORS) res.setHeader(k, CORS[k]);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (metrics.inflight >= INFLIGHT_MAX) {
    return json(res, 503, { error: 'busy' }, { 'retry-after': '1' });
  }
  metrics.inflight++;
  // both events can fire for one response — count the release exactly once,
  // otherwise the in-flight gauge drifts negative and backpressure stops working
  let released = false;
  const done = () => { if (released) return; released = true; metrics.inflight--; };
  res.on('finish', done);
  res.on('close', done);
  try {
    await handle(req, res);
  } catch (err) {
    metrics.errors++;
    if (!res.headersSent) json(res, err.status || 500, { error: err.message || 'server error' });
    else res.end();
  }
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.requestTimeout = 15000;

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Omni API on http://0.0.0.0:${PORT}  (inflight cap ${INFLIGHT_MAX}, per-table ${TABLE_BUCKET}/s burst ${TABLE_BURST})`);
});

export { server, orders, metrics };
