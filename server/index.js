#!/usr/bin/env node
/**
 * Omni.sitee — reference API server (in-memory twin of the Vercel /api contract).
 *
 *   GET    /api/menu                 cached menu + restaurant/settings (ETag + 304)
 *   POST   /api/menu                 staff/owner adds an item
 *   PATCH  /api/menu                 staff/owner edits an item
 *   DELETE /api/menu?id=             staff/owner removes an item
 *   GET    /api/tables               staff/owner lists tables
 *   POST   /api/tables               staff/owner creates a table + QR token
 *   GET    /api/orders               staff/owner board; public with ?table=
 *   POST   /api/orders               customer checkout (validated, idempotent)
 *   PATCH  /api/orders[/:id]         staff/owner status transition
 *   GET    /api/stats                owner metrics (24h live orders + daily summaries)
 *   GET    /api/cron/cleanup         prune orders older than 24h (CRON_SECRET)
 *   GET    /api/auth                 session state
 *   POST   /api/auth                 staff / owner login (env password or bcrypt hash)
 *   DELETE /api/auth                 logout
 *   GET    /api/_metrics             counters for the load tests
 *   GET    /api/health, /healthz     liveness
 *
 * Run:  PORT=8080 STAFF_PASSWORD=... OWNER_PASSWORD=... node server/index.js
 */
import http from 'node:http';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { URL } from 'node:url';

const PORT = Number(process.env.PORT || 8080);
const INFLIGHT_MAX = Number(process.env.INFLIGHT_MAX || 4000);
const TABLE_BUCKET = Number(process.env.TABLE_RATE || 60);      // orders/sec/table
const TABLE_BURST = Number(process.env.TABLE_BURST || 120);
const GST_RATE = 5;
const ORDER_RETENTION_HOURS = 24;
const ORDER_RETENTION_MS = ORDER_RETENTION_HOURS * 60 * 60 * 1000;
const TZ_OFFSET_MIN = 330;                                       // Asia/Kolkata (UTC+5:30, no DST)
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const SESSION_SECRET = (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16)
  ? process.env.SESSION_SECRET
  : crypto.randomBytes(32).toString('hex');
const ROLE_COOKIES = { staff: 'omni_session_staff', owner: 'omni_session_owner' };
const LEGACY_COOKIE = 'omni_session';

/* ------------------------------------------------------------------ */
/* data                                                                */
/* ------------------------------------------------------------------ */
const CATEGORIES = [
  { id: 1, name: 'Breakfast' },
  { id: 2, name: 'Starters' },
  { id: 3, name: 'Biryani' },
  { id: 4, name: 'Curries & Rice' },
  { id: 5, name: 'Beverages' },
  { id: 6, name: 'Desserts' }
];
const CATEGORY_IDS = new Set(CATEGORIES.map(c => c.id));

const SEED_ITEMS = [
  [1, 'Idli & Vada Sambar', 'Three steamed idlis, one medu vada, sambar and coconut chutney.', 70, 1, true, false, 'All-day'],
  [2, 'Masala Dosa', 'Crisp dosa, potato masala, chutney and sambar.', 90, 1, true, false, null],
  [3, 'Chicken 65', 'Crisp fried chicken, curry leaf, green chilli.', 240, 2, false, false, 'Most loved'],
  [4, 'Paneer Tikka', 'Charred cottage cheese, bell peppers, mint chutney.', 220, 2, true, false, null],
  [5, 'Chicken Manchurian', 'Indo-Chinese classic, glossy sauce, spring onion.', 230, 2, false, false, null],
  [6, 'Tandoori Chicken (Half)', 'Clay-oven chicken, charred spice crust, lemon and onion.', 320, 2, false, false, null],
  [7, 'Margherita Pizza', 'Nine-inch hand-stretched base, mozzarella, basil.', 180, 2, true, false, null],
  [8, 'Hyderabadi Chicken Biryani', 'Dum-cooked basmati, saffron, fried onion, boiled egg.', 280, 3, false, false, 'Signature'],
  [9, 'Mutton Dum Biryani', 'Slow-cooked mutton, long-grain rice, raita on the side.', 340, 3, false, false, null],
  [10, 'Veg Dum Biryani', 'Layered basmati, garden vegetables, warm spice.', 200, 3, true, false, null],
  [11, 'Paneer Butter Masala', 'Tomato-cashew gravy, paneer, butter naan alongside.', 230, 4, true, false, null],
  [12, 'Dal Makhani', 'Black lentils simmered overnight, finished with cream.', 210, 4, true, false, null],
  [13, 'Veg Fried Rice', 'Wok-tossed rice, carrot, beans, spring onion.', 180, 4, true, false, null],
  [14, 'Cold Coffee', 'Double espresso, cold milk, cocoa dust.', 100, 5, true, false, null],
  [15, 'Fresh Lime Soda', 'Lime, soda, mint. Sweet or salted.', 60, 5, true, false, null],
  [16, 'Chilled Water Bottle', '1 litre packaged drinking water, served chilled.', 20, 5, true, true, null],
  [17, 'Chocolate Brownie', 'Warm brownie, vanilla ice cream, chocolate sauce.', 120, 6, true, false, null],
  [18, 'Gulab Jamun', 'Two warm jamuns in cardamom syrup, pistachio.', 80, 6, true, false, null]
];
const MENU = SEED_ITEMS.map(([id, name, description, price, category_id, is_veg, is_water, tag], i) => ({
  id, category_id, name, description, price, image_url: null, is_veg,
  is_available: true, is_water, tag, sort_order: i + 1
}));
const MENU_BY_ID = new Map(MENU.map(m => [m.id, m]));
let nextMenuId = MENU.reduce((a, m) => Math.max(a, m.id), 0) + 1;

const RESTAURANT = {
  slug: process.env.RESTAURANT_SLUG || 'menudemo',
  name: 'Mid-Land Restaurant',
  phone: '+91 75694 00040',
  whatsapp: '917569400040',
  address: 'Dwaraka Nagar, Kodad, Telangana 508233, India',
  locality: 'Kodad',
  region: 'Telangana',
  postalCode: '508233',
  countryCode: 'IN',
  geo: { lat: 17.0153175, lng: 79.9277902 },
  links: {
    instagram: 'https://instagram.com/dineinmidland',
    maps: 'https://www.google.com/maps/search/?api=1&query=Mid-Land+Restaurant+Kodad+Telangana',
    website: 'https://midlandrestaurant.in/'
  },
  tagline: 'Kodad · Hyderabad–Vijayawada Highway',
  logoUrl: null,
  menuBaseUrl: process.env.MENU_BASE_URL || 'https://menudemo-one.vercel.app/'
};
const SETTINGS = { taxRate: GST_RATE, taxInclusive: true, menuBaseUrl: RESTAURANT.menuBaseUrl };

const tables = new Map();            // table_no -> { id, table_no, seats, qr_token }
let nextTableId = 1;
for (let i = 1; i <= 16; i++) {
  const no = String(i).padStart(2, '0');
  tables.set(no, { id: nextTableId++, table_no: no, seats: i <= 10 ? 4 : 6, qr_token: 'midland-' + no });
}

/** orders stored in insertion order; kept in a Map for O(1) status updates */
const orders = new Map();
const orderHashes = new Map();       // order id -> request hash
const idempotency = new Map();       // key -> order id
const tableBuckets = new Map();      // table -> { tokens, ts }
const dailySummaries = new Map();    // business date ('YYYY-MM-DD') -> { order_count, revenue }
let codeDate = '';
let codeSeq = 0;
let orderCounter = 0;
const metrics = { requests: 0, orders: 0, water: 0, bill: 0, rejected: 0, dupes: 0, throttled: 0, pruned: 0, summarized: 0, inflight: 0, errors: 0 };

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */
const now = () => Date.now();
const roundMoney = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const businessDate = ms => new Date(ms + TZ_OFFSET_MIN * 60000).toISOString().slice(0, 10);

/**
 * Retention: roll food orders older than 24 hours into one daily summary row
 * (orders + revenue) and delete the guest-level order records.
 */
function pruneOldOrders(nowMs = Date.now()) {
  const cutoff = nowMs - ORDER_RETENTION_MS;
  const touchedDays = new Set();
  let deletedOrders = 0, summarizedOrders = 0, summarizedRevenue = 0;
  for (const [id, o] of Array.from(orders.entries())) {
    if (o.createdAt >= cutoff) continue;
    orders.delete(id);
    orderHashes.delete(id);
    for (const [key, orderId] of Array.from(idempotency.entries())) {
      if (orderId === id) idempotency.delete(key);
    }
    deletedOrders++;
    if (o.type === 'order' && o.status !== 'cancelled') {
      const day = businessDate(o.createdAt);
      const row = dailySummaries.get(day) || { order_count: 0, revenue: 0 };
      row.order_count += 1;
      row.revenue = roundMoney(row.revenue + o.total);
      dailySummaries.set(day, row);
      touchedDays.add(day);
      summarizedOrders++;
      summarizedRevenue = roundMoney(summarizedRevenue + o.total);
    }
  }
  metrics.pruned += deletedOrders;
  metrics.summarized += summarizedOrders;
  return { deletedOrders, summarizedOrders, summarizedRevenue, summaryDays: touchedDays.size };
}

function sameSecret(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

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
    let failed = false;
    const chunks = [];
    req.on('data', c => {
      if (failed) return;                 // keep draining so the 413 response can be delivered
      size += c.length;
      if (size > limit) {
        failed = true;
        chunks.length = 0;
        reject(Object.assign(new Error('payload too large'), { status: 413 }));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (failed) return;
      if (!chunks.length) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object');
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('bad json'), { status: 400 }));
      }
    });
    req.on('error', err => { if (!failed) reject(err); });
  });
}

function normalizeTableNo(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!/^\d{1,3}$/.test(raw)) return '';
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 99) return '';
  return String(n).padStart(2, '0');
}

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

function publicOrder(o) {
  return {
    id: o.id, code: o.code, type: o.type, status: o.status,
    subtotal: o.subtotal, tax: o.tax, total: o.total,
    note: o.note || '', table: o.table, table_no: o.table,
    items: o.items.map(l => ({ ...l })),
    created_at: new Date(o.createdAt).toISOString(),
    createdAt: o.createdAt,
    delivered_at: o.deliveredAt ? new Date(o.deliveredAt).toISOString() : null,
    deliveredAt: o.deliveredAt
  };
}

/* ------------------------------------------------------------------ */
/* sessions                                                            */
/* ------------------------------------------------------------------ */
function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${mac}`;
}
function verifyToken(token) {
  if (!token) return null;
  const parts = String(token).split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expect = crypto.createHmac('sha256', SESSION_SECRET).update(parts[0]).digest('base64url');
  const a = Buffer.from(parts[1]);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!payload || !payload.role || !payload.restaurantId) return null;
    if (payload.exp && payload.exp < Date.now()) return null;
    return payload;
  } catch { return null; }
}
function cookieMap(req) {
  const out = {};
  String((req.headers && req.headers.cookie) || '').split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i < 0) return;
    const name = part.slice(0, i).trim();
    if (name) out[name] = part.slice(i + 1).trim();
  });
  return out;
}
function readSessions(req) {
  const cookies = cookieMap(req);
  const out = [];
  for (const name of [ROLE_COOKIES.owner, ROLE_COOKIES.staff, LEGACY_COOKIE]) {
    if (!cookies[name]) continue;
    const session = verifyToken(cookies[name]);
    if (session && !out.some(s => s.role === session.role)) out.push(session);
  }
  return out;
}
function requireRole(req, roles) {
  return readSessions(req).find(s => roles.includes(s.role)) || null;
}
function cookieAttrs(maxAge) {
  const secure = Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production' || process.env.COOKIE_SECURE === '1');
  return `HttpOnly;${secure ? ' Secure;' : ''} SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}
function setRoleCookie(res, role, token) {
  res.setHeader('set-cookie',
    `${ROLE_COOKIES[role]}=${token}; ${cookieAttrs(Math.floor(SESSION_TTL_MS / 1000))}`);
}
function clearRoleCookies(res, role) {
  const scoped = role && ROLE_COOKIES[role];
  const names = scoped ? [ROLE_COOKIES[role], LEGACY_COOKIE] : [LEGACY_COOKIE, ROLE_COOKIES.staff, ROLE_COOKIES.owner];
  res.setHeader('set-cookie', names.map(n => `${n}=; ${cookieAttrs(0)}`));
}

/* ------------------------------------------------------------------ */
/* validation                                                          */
/* ------------------------------------------------------------------ */
function cleanNote(value) {
  if (value == null || value === '') return { ok: true, note: '' };
  if (typeof value !== 'string') return { ok: false };
  const note = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ').trim();
  return note.length > 500 ? { ok: false } : { ok: true, note };
}
function parseQty(value) {
  if (value === undefined || value === null) return 1;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) value = Number(value.trim());
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 20) return null;
  return value;
}
function parsePositiveInt(value) {
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) value = Number(value.trim());
  return (typeof value === 'number' && Number.isInteger(value) && value > 0) ? value : null;
}
function parseIdemKey(raw) {
  if (raw == null || raw === '') return { ok: true, key: null };
  if (typeof raw !== 'string') return { ok: false };
  const key = raw.trim();
  if (!key || key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key)) return { ok: false };
  return { ok: true, key };
}
function parseName(value) {
  if (typeof value !== 'string') return null;
  const name = value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  return name && name.length <= 120 ? name : null;
}
function parsePrice(value) {
  if (typeof value === 'string' && value.trim() !== '') value = Number(value);
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 99999999.99) return null;
  return roundMoney(value);
}
function parseImageUrl(value) {
  if (value == null || value === '') return { ok: true, value: null };
  if (typeof value !== 'string' || value.length > 2048) return { ok: false };
  try {
    const u = new URL(value.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false };
    return { ok: true, value: u.toString() };
  } catch { return { ok: false }; }
}
function parseDescription(value) {
  if (value == null || value === '') return { ok: true, value: '' };
  if (typeof value !== 'string') return { ok: false };
  const desc = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ').trim();
  return desc.length <= 1000 ? { ok: true, value: desc } : { ok: false };
}
function parseTag(value) {
  if (value == null || value === '') return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false };
  const tag = value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  return tag.length <= 40 ? { ok: true, value: tag || null } : { ok: false };
}
function requestHash(table, type, note, qtyMap) {
  const canonical = JSON.stringify({
    table, type, note,
    items: Array.from(qtyMap, ([itemId, qty]) => ({ itemId, qty })).sort((a, b) => a.itemId - b.itemId)
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}
const TRANSITIONS = {
  order: {
    new: ['preparing', 'cancelled'],
    preparing: ['ready', 'cancelled'],
    ready: ['delivered', 'cancelled'],
    delivered: [], cancelled: []
  },
  water: { new: ['delivered', 'cancelled'], delivered: [], cancelled: [] },
  bill: { new: ['delivered', 'cancelled'], delivered: [], cancelled: [] }
};

let menuEtagCache = '';
function menuBody() {
  return {
    categories: CATEGORIES,
    items: MENU,
    restaurant: RESTAURANT,
    settings: SETTINGS
  };
}
function etagOf(body) {
  return '"' + crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 24) + '"';
}
function bumpMenuEtag() { menuEtagCache = ''; }
function currentMenuEtag(body) {
  if (!menuEtagCache) menuEtagCache = etagOf(body);
  return menuEtagCache;
}

/* ------------------------------------------------------------------ */
/* auth rate limiting                                                  */
/* ------------------------------------------------------------------ */
const MAX_AUTH_FAILURES = 10;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const authFailures = new Map();
function authKey(req, role) {
  return `${req.socket.remoteAddress || 'unknown'}|${role}`;
}
function authRetryMs(key) {
  const hit = authFailures.get(key);
  if (!hit) return 0;
  if (Date.now() > hit.resetAt) { authFailures.delete(key); return 0; }
  return hit.count >= MAX_AUTH_FAILURES ? Math.max(1000, hit.resetAt - Date.now()) : 0;
}
function recordAuthFailure(key) {
  const nowMs = Date.now();
  const hit = authFailures.get(key);
  if (!hit || nowMs > hit.resetAt) authFailures.set(key, { count: 1, resetAt: nowMs + AUTH_WINDOW_MS });
  else hit.count += 1;
  if (authFailures.size > 500) {
    for (const [k, v] of authFailures) if (nowMs > v.resetAt) authFailures.delete(k);
  }
}
function authConfig(role) {
  const hash = role === 'owner' ? process.env.OWNER_PASSWORD_HASH : process.env.STAFF_PASSWORD_HASH;
  const plain = role === 'owner' ? process.env.OWNER_PASSWORD : process.env.STAFF_PASSWORD;
  if (!hash && !plain) return null;
  return { hash: hash || null, plain: plain || null };
}
async function verifyPassword(password, cfg) {
  if (typeof password !== 'string') return false;
  if (cfg.hash) {
    try { return await bcrypt.compare(password, cfg.hash); } catch { return false; }
  }
  const a = Buffer.from(String(password));
  const b = Buffer.from(String(cfg.plain));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ------------------------------------------------------------------ */
/* routes                                                              */
/* ------------------------------------------------------------------ */
async function handle(req, res) {
  metrics.requests++;
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/healthz') return json(res, 200, { ok: true, uptime: process.uptime(), inflight: metrics.inflight });
  if (path === '/api/health' && req.method === 'GET') {
    return json(res, 200, {
      ok: true,
      timestamp: new Date().toISOString(),
      restaurantSlug: RESTAURANT.slug,
      databaseConfigured: false,
      restaurant: { slug: RESTAURANT.slug },
      counts: { menuItems: MENU.length, tables: tables.size }
    });
  }
  if (path === '/api/_metrics' && req.method === 'GET') {
    return json(res, 200, {
      ...metrics,
      ordersStored: orders.size,
      summaryDays: dailySummaries.size,
      memMB: Math.round(process.memoryUsage().rss / 1048576),
      uptime: Math.round(process.uptime())
    });
  }

  /* ---------------- scheduled retention cleanup ---------------- */
  if (path === '/api/cron/cleanup') {
    if (req.method !== 'GET' && req.method !== 'POST') {
      return json(res, 405, { error: 'method not allowed' }, { allow: 'GET, POST' });
    }
    const secret = process.env.CRON_SECRET || '';
    if (secret.length < 8) return json(res, 503, { error: 'cron is not configured' });
    const auth = String(req.headers.authorization || '');
    const bearer = /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, '').trim() : '';
    const provided = bearer || String(req.headers['x-cron-secret'] || '');
    if (!sameSecret(provided, secret)) return json(res, 401, { error: 'unauthorised' });
    const result = pruneOldOrders();
    return json(res, 200, {
      ok: true,
      retentionHours: ORDER_RETENTION_HOURS,
      restaurants: 1,
      ...result,
      results: [{ restaurantId: 1, ...result }]
    });
  }

  /* ---------------- auth ---------------- */
  if (path === '/api/auth' && req.method === 'GET') {
    const wanted = url.searchParams.get('role');
    const sessions = readSessions(req);
    const session = wanted === 'owner' || wanted === 'staff'
      ? sessions.find(s => s.role === wanted)
      : sessions[0];
    return json(res, 200, {
      signedIn: Boolean(session),
      role: session ? session.role : null,
      roles: sessions.map(s => s.role)
    });
  }
  if (path === '/api/auth' && req.method === 'DELETE') {
    const role = url.searchParams.get('role');
    if (role != null && role !== '' && role !== 'staff' && role !== 'owner') {
      return json(res, 400, { error: 'bad role' });
    }
    clearRoleCookies(res, role || null);
    return json(res, 200, { ok: true });
  }
  if (path === '/api/auth' && req.method === 'POST') {
    const body = await readBody(req);
    const role = body.role;
    if (role !== 'owner' && role !== 'staff') { metrics.rejected++; return json(res, 400, { error: 'bad role' }); }
    if (typeof body.password !== 'string' || body.password.length > 200) {
      metrics.rejected++;
      return json(res, 400, { error: 'bad password' });
    }
    const cfg = authConfig(role);
    if (!cfg) {
      return json(res, 503, { error: 'auth is not configured' });
    }
    const key = authKey(req, role);
    const retryMs = authRetryMs(key);
    if (retryMs > 0) {
      metrics.rejected++;
      return json(res, 429, { error: 'too many attempts, try again later' },
        { 'retry-after': String(Math.ceil(retryMs / 1000)) });
    }
    const ok = await verifyPassword(body.password, cfg);
    if (!ok) {
      recordAuthFailure(key);
      metrics.rejected++;
      await new Promise(r => setTimeout(r, 350));
      return json(res, 401, { error: 'wrong password' });
    }
    authFailures.delete(key);
    setRoleCookie(res, role, signToken({ role, restaurantId: 1, exp: Date.now() + SESSION_TTL_MS }));
    return json(res, 200, { ok: true, role });
  }

  /* ---------------- menu ---------------- */
  if (path === '/api/menu' && req.method === 'GET') {
    const body = menuBody();
    const etag = currentMenuEtag(body);
    const cache = { etag, 'cache-control': 'public, max-age=0, s-maxage=15, stale-while-revalidate=60' };
    const inm = String(req.headers['if-none-match'] || '');
    const matched = inm.split(',').map(v => v.trim().replace(/^W\//, '')).some(v => v === etag || v === '*');
    if (matched) {
      res.writeHead(304, cache);
      return res.end();
    }
    return json(res, 200, body, cache);
  }
  if (path === '/api/menu' && ['POST', 'PATCH', 'DELETE'].includes(req.method)) {
    const session = requireRole(req, ['staff', 'owner']);
    if (!session) return json(res, 401, { error: 'unauthorised' });
    if (req.method === 'POST') {
      const body = await readBody(req);
      const name = parseName(body.name);
      const price = parsePrice(body.price);
      if (!name || price === null) { metrics.rejected++; return json(res, 400, { error: 'name and a valid price are required' }); }
      const desc = parseDescription(body.description === undefined ? '' : body.description);
      const img = parseImageUrl(body.imageUrl === undefined ? null : body.imageUrl);
      const tag = parseTag(body.tag);
      const catId = body.categoryId == null || body.categoryId === '' ? null : parsePositiveInt(body.categoryId);
      if (!desc.ok || !img.ok || !tag.ok || (catId !== null && !CATEGORY_IDS.has(catId))) {
        metrics.rejected++; return json(res, 400, { error: 'bad menu item' });
      }
      const item = {
        id: nextMenuId++, category_id: catId, name, description: desc.value, price,
        image_url: img.value, is_veg: body.isVeg !== false, is_available: body.isAvailable !== false,
        is_water: body.isWater === true, tag: tag.value,
        sort_order: Number.isInteger(body.sortOrder) && body.sortOrder >= 0 ? body.sortOrder : MENU.length + 1
      };
      MENU.push(item);
      MENU_BY_ID.set(item.id, item);
      bumpMenuEtag();
      return json(res, 201, { item });
    }
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      const id = parsePositiveInt(body.id);
      if (!id) { metrics.rejected++; return json(res, 400, { error: 'id is required' }); }
      const item = MENU_BY_ID.get(id);
      if (!item) return json(res, 404, { error: 'item not found' });
      const has = k => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;
      // Validate every supplied field before mutating anything (all-or-nothing PATCH).
      const patch = {};
      if (has('name')) {
        const v = parseName(body.name);
        if (!v) { metrics.rejected++; return json(res, 400, { error: 'name is required' }); }
        patch.name = v;
      }
      if (has('description')) {
        const p = parseDescription(body.description);
        if (!p.ok) { metrics.rejected++; return json(res, 400, { error: 'bad description' }); }
        patch.description = p.value;
      }
      if (has('price')) {
        const p = parsePrice(body.price);
        if (p === null) { metrics.rejected++; return json(res, 400, { error: 'bad price' }); }
        patch.price = p;
      }
      if (has('categoryId')) {
        const p = body.categoryId == null || body.categoryId === '' ? null : parsePositiveInt(body.categoryId);
        if (body.categoryId != null && body.categoryId !== '' && p === null) {
          metrics.rejected++; return json(res, 400, { error: 'bad category' });
        }
        if (p !== null && !CATEGORY_IDS.has(p)) { metrics.rejected++; return json(res, 400, { error: 'bad category' }); }
        patch.category_id = p;
      }
      if (has('imageUrl')) {
        const p = parseImageUrl(body.imageUrl);
        if (!p.ok) { metrics.rejected++; return json(res, 400, { error: 'bad image url' }); }
        patch.image_url = p.value;
      }
      if (has('tag')) {
        const p = parseTag(body.tag);
        if (!p.ok) { metrics.rejected++; return json(res, 400, { error: 'bad tag' }); }
        patch.tag = p.value;
      }
      for (const flag of ['isVeg', 'isAvailable', 'isWater']) {
        if (has(flag)) {
          if (typeof body[flag] !== 'boolean') { metrics.rejected++; return json(res, 400, { error: 'bad ' + flag }); }
          patch[flag === 'isVeg' ? 'is_veg' : flag === 'isAvailable' ? 'is_available' : 'is_water'] = body[flag];
        }
      }
      if (has('sortOrder')) {
        if (!Number.isInteger(body.sortOrder) || body.sortOrder < 0 || body.sortOrder > 100000) {
          metrics.rejected++; return json(res, 400, { error: 'bad sort order' });
        }
        patch.sort_order = body.sortOrder;
      }
      Object.assign(item, patch);
      bumpMenuEtag();
      return json(res, 200, { item });
    }
    // DELETE
    const id = parsePositiveInt(url.searchParams.get('id'));
    if (!id) { metrics.rejected++; return json(res, 400, { error: 'id is required' }); }
    const index = MENU.findIndex(m => m.id === id);
    if (index < 0) return json(res, 404, { error: 'item not found' });
    const [removed] = MENU.splice(index, 1);
    MENU_BY_ID.delete(id);
    bumpMenuEtag();
    return json(res, 200, { ok: true, id: removed.id });
  }

  /* ---------------- tables ---------------- */
  if (path === '/api/tables' && req.method === 'GET' && url.searchParams.get('token')) {
    const token = String(url.searchParams.get('token')).trim();
    if (!/^[A-Za-z0-9_-]{3,80}$/.test(token)) return json(res, 400, { error: 'invalid token' });
    const found = Array.from(tables.values()).find(t => t.qr_token === token);
    if (!found) return json(res, 404, { error: 'table not found' });
    return json(res, 200, { table: { table: found.table_no, seats: found.seats } });
  }
  if (path === '/api/tables' && ['GET', 'POST'].includes(req.method)) {
    const session = requireRole(req, ['staff', 'owner']);
    if (!session) return json(res, 401, { error: 'unauthorised' });
    if (req.method === 'GET') {
      const list = Array.from(tables.values()).sort((a, b) => a.table_no.localeCompare(b.table_no));
      return json(res, 200, {
        tables: list.map(t => ({ id: t.id, table: t.table_no, seats: t.seats, qrToken: t.qr_token }))
      });
    }
    const body = await readBody(req);
    const tableNo = normalizeTableNo(body.table);
    if (!tableNo) { metrics.rejected++; return json(res, 400, { error: 'table number must be between 1 and 99' }); }
    const seats = body.seats === undefined ? 4 : Number(body.seats);
    if (!Number.isInteger(seats) || seats < 1 || seats > 50) {
      metrics.rejected++; return json(res, 400, { error: 'seats must be between 1 and 50' });
    }
    if (tables.has(tableNo)) return json(res, 409, { error: 'table already exists' });
    const row = { id: nextTableId++, table_no: tableNo, seats, qr_token: 't' + crypto.randomBytes(12).toString('base64url') };
    tables.set(tableNo, row);
    return json(res, 201, { table: { id: row.id, table: row.table_no, seats: row.seats, qrToken: row.qr_token } });
  }

  /* ---------------- orders: GET ---------------- */
  if (path === '/api/orders' && req.method === 'GET') {
    pruneOldOrders();
    const session = requireRole(req, ['staff', 'owner']);
    const rawTable = url.searchParams.get('table');
    let tableNo = null;
    if (rawTable != null && rawTable.trim() !== '') {
      tableNo = normalizeTableNo(rawTable);
      if (!tableNo) { metrics.rejected++; return json(res, 400, { error: 'bad table' }); }
    }
    if (!session && !tableNo) { metrics.rejected++; return json(res, 401, { error: 'unauthorised' }); }
    // An explicit table filter is validated for every caller: ?table=99 is a 404
    // whether or not a staff cookie is present.
    if (tableNo && !tables.has(tableNo)) return json(res, 404, { error: 'unknown table' });
    let sinceMs = null;
    if (url.searchParams.get('since') != null && url.searchParams.get('since') !== '') {
      const s = Number(url.searchParams.get('since'));
      if (!Number.isFinite(s) || s < 0) return json(res, 400, { error: 'bad since' });
      if (s > 0) sinceMs = Math.floor(s);
    }
    let limit = Number(url.searchParams.get('limit'));
    if (!Number.isFinite(limit) || limit < 1) limit = 100;
    limit = Math.min(200, Math.floor(limit));
    let offset = Number(url.searchParams.get('offset'));
    if (!Number.isFinite(offset) || offset < 0) offset = 0;
    offset = Math.floor(offset);

    const today = businessDate(now());
    const rows = [];
    for (const o of orders.values()) {
      if (tableNo && o.table !== tableNo) continue;
      if (sinceMs != null) {
        if (o.createdAt < sinceMs) continue;
      } else if (businessDate(o.createdAt) !== today) continue;
      rows.push(o);
    }
    rows.sort((a, b) => b.createdAt - a.createdAt || String(b.id).localeCompare(String(a.id)));
    const total = rows.length;
    const page = rows.slice(offset, offset + limit).map(o => {
      const out = publicOrder(o);
      if (!session) out.note = '';
      return out;
    });
    return json(res, 200, { orders: page, total, limit, offset, serverTime: now() });
  }

  /* ---------------- orders: POST ---------------- */
  if (path === '/api/orders' && req.method === 'POST') {
    const body = await readBody(req);
    const type = body.type === undefined ? 'order' : body.type;
    if (!['order', 'water', 'bill'].includes(type)) { metrics.rejected++; return json(res, 400, { error: 'bad type' }); }
    const tableNo = normalizeTableNo(body.table);
    if (!tableNo) { metrics.rejected++; return json(res, 400, { error: 'table is required' }); }
    const noteCheck = cleanNote(body.note);
    if (!noteCheck.ok) { metrics.rejected++; return json(res, 400, { error: 'bad note' }); }
    const note = noteCheck.note;
    const idem = parseIdemKey(req.headers['idempotency-key'] || body.idempotencyKey || null);
    if (!idem.ok) { metrics.rejected++; return json(res, 400, { error: 'bad idempotency key' }); }
    const key = idem.key;

    const rawItems = body.items;
    if (type === 'bill') {
      if (rawItems != null && (!Array.isArray(rawItems) || rawItems.length > 0)) {
        metrics.rejected++; return json(res, 400, { error: 'bill request cannot include items' });
      }
    } else if (!Array.isArray(rawItems) || !rawItems.length) {
      metrics.rejected++; return json(res, 400, { error: 'items required' });
    } else if (rawItems.length > 50) {
      metrics.rejected++; return json(res, 400, { error: 'too many items' });
    }

    const qtyMap = new Map();
    if (type !== 'bill') {
      for (const raw of rawItems) {
        if (!raw || typeof raw !== 'object') { metrics.rejected++; return json(res, 400, { error: 'bad item' }); }
        const itemId = parsePositiveInt(raw.itemId);
        const qty = parseQty(raw.qty);
        if (!itemId || qty == null) { metrics.rejected++; return json(res, 400, { error: 'bad item quantity' }); }
        const sum = (qtyMap.get(itemId) || 0) + qty;
        if (sum > 20) { metrics.rejected++; return json(res, 400, { error: 'quantity too high' }); }
        qtyMap.set(itemId, sum);
      }
    }
    const hash = requestHash(tableNo, type, note, qtyMap);

    if (key && idempotency.has(key)) {
      const existing = orders.get(idempotency.get(key));
      if (existing) {
        if (orderHashes.get(existing.id) && orderHashes.get(existing.id) !== hash) {
          metrics.rejected++; return json(res, 409, { error: 'idempotency key reused with a different payload' });
        }
        metrics.dupes++;
        return json(res, 200, { order: publicOrder(existing), duplicate: true });
      }
    }
    if (!tables.has(tableNo)) { metrics.rejected++; return json(res, 404, { error: 'unknown table' }); }

    const lines = [];
    for (const [itemId, qty] of qtyMap) {
      const item = MENU_BY_ID.get(itemId);
      if (!item || !item.is_available) { metrics.rejected++; return json(res, 400, { error: 'item unavailable' }); }
      if (type === 'water' && !item.is_water) {
        metrics.rejected++; return json(res, 400, { error: 'only water items can be requested as water' });
      }
      lines.push({ itemId: item.id, name: item.name, price: item.price, qty });
    }
    if (type !== 'bill' && !lines.length) { metrics.rejected++; return json(res, 400, { error: 'no available items' }); }

    if (!tableAllowed(tableNo)) {
      metrics.throttled++;
      return json(res, 429, { error: 'too many orders for this table, slow down' }, { 'retry-after': '1' });
    }

    const subtotal = roundMoney(lines.reduce((a, l) => a + l.price * l.qty, 0));
    const tax = Math.round((subtotal * GST_RATE) / (100 + GST_RATE));
    const total = subtotal;
    const ts = now();
    const today = businessDate(ts);
    if (today !== codeDate) { codeDate = today; codeSeq = 0; }
    const code = `#${++codeSeq}`;
    const order = {
      id: `o-${ts}-${++orderCounter}`,
      code, table: tableNo, type, status: 'new',
      items: lines, subtotal, tax, total, note,
      createdAt: ts, deliveredAt: null
    };
    orders.set(order.id, order);
    if (key) {
      idempotency.set(key, order.id);
      orderHashes.set(order.id, hash);
    }
    metrics[type === 'bill' ? 'bill' : type === 'water' ? 'water' : 'orders']++;

    try { await notify(order); } catch { /* notification must never fail checkout */ }
    return json(res, 201, { order: publicOrder(order) });
  }

  /* ---------------- orders: PATCH ---------------- */
  const patchMatch = path.match(/^\/api\/orders\/([\w-]+)$/);
  if ((patchMatch || path === '/api/orders') && req.method === 'PATCH') {
    const session = requireRole(req, ['staff', 'owner']);
    if (!session) return json(res, 401, { error: 'unauthorised' });
    const body = await readBody(req);
    const id = patchMatch ? patchMatch[1] : body.id;
    const order = orders.get(String(id));
    if (!order) return json(res, 404, { error: 'order not found' });
    const status = body.status;
    if (!['new', 'preparing', 'ready', 'delivered', 'cancelled'].includes(status)) {
      metrics.rejected++; return json(res, 400, { error: 'bad status' });
    }
    if (order.status === status) return json(res, 200, { order: publicOrder(order) });
    const allowed = (TRANSITIONS[order.type] || {})[order.status] || [];
    if (!allowed.includes(status)) {
      return json(res, 409, { error: 'invalid status transition' });
    }
    order.status = status;
    order.deliveredAt = status === 'delivered' ? now() : null;
    return json(res, 200, { order: publicOrder(order) });
  }

  /* ---------------- stats ---------------- */
  if (path === '/api/stats' && req.method === 'GET') {
    const session = requireRole(req, ['owner']);
    if (!session) return json(res, 401, { error: 'unauthorised' });
    pruneOldOrders();
    const ts = now();
    const istNow = new Date(ts + TZ_OFFSET_MIN * 60000);
    const todayStr = istNow.toISOString().slice(0, 10);
    const monthPrefix = todayStr.slice(0, 7);
    const dayKeys = new Set();
    for (let i = 0; i < 14; i++) dayKeys.add(businessDate(ts - i * 86400000));
    const monthKeys = new Set();
    for (let i = 0; i < 6; i++) {
      const d = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth() - i, 1));
      monthKeys.add(d.toISOString().slice(0, 7));
    }
    let todayRevenue = 0, todayOrders = 0, monthRevenue = 0, monthOrders = 0;
    const daily = new Map();
    const monthly = new Map();
    for (const o of orders.values()) {
      if (o.type !== 'order' || o.status === 'cancelled') continue;
      const day = businessDate(o.createdAt);
      const mon = day.slice(0, 7);
      if (day === todayStr) { todayRevenue += o.total; todayOrders++; }
      if (mon === monthPrefix) { monthRevenue += o.total; monthOrders++; }
      if (dayKeys.has(day)) {
        const row = daily.get(day) || { day, revenue: 0, order_count: 0 };
        row.revenue = roundMoney(row.revenue + o.total); row.order_count++;
        daily.set(day, row);
      }
      if (monthKeys.has(mon)) {
        const key = mon + '-01';
        const row = monthly.get(key) || { month: key, revenue: 0, order_count: 0 };
        row.revenue = roundMoney(row.revenue + o.total); row.order_count++;
        monthly.set(key, row);
      }
    }
    // Historical days come from the 24h retention roll-up (daily_summaries).
    for (const [day, sum] of dailySummaries) {
      const mon = day.slice(0, 7);
      if (day === todayStr) { todayRevenue += sum.revenue; todayOrders += sum.order_count; }
      if (mon === monthPrefix) { monthRevenue += sum.revenue; monthOrders += sum.order_count; }
      if (dayKeys.has(day)) {
        const row = daily.get(day) || { day, revenue: 0, order_count: 0 };
        row.revenue = roundMoney(row.revenue + sum.revenue); row.order_count += sum.order_count;
        daily.set(day, row);
      }
      if (monthKeys.has(mon)) {
        const key = mon + '-01';
        const row = monthly.get(key) || { month: key, revenue: 0, order_count: 0 };
        row.revenue = roundMoney(row.revenue + sum.revenue); row.order_count += sum.order_count;
        monthly.set(key, row);
      }
    }
    return json(res, 200, {
      today: { revenue: roundMoney(todayRevenue), orders: todayOrders },
      month: { revenue: roundMoney(monthRevenue), orders: monthOrders },
      menu: { total: MENU.length, available: MENU.filter(m => m.is_available).length },
      daily: Array.from(daily.values()).sort((a, b) => a.day.localeCompare(b.day)),
      monthly: Array.from(monthly.values()).sort((a, b) => a.month.localeCompare(b.month))
    });
  }

  return json(res, 404, { error: 'not found' });
}

async function notify(order) {
  const isWaiter = order.type === 'bill' || order.type === 'water';
  const topic = isWaiter ? process.env.NTFY_TOPIC_WAITERS : process.env.NTFY_TOPIC_KITCHEN;
  if (!topic) return;
  const text = order.type === 'bill'
    ? `Table ${order.table} requested the bill`
    : order.type === 'water'
      ? `Table ${order.table} requested water`
      : `Table ${order.table} - ${order.items.map(l => `${l.qty}x ${l.name}`).join(', ')} - total Rs ${order.total}`;
  const title = String(isWaiter ? `Table ${order.table} - ${order.type} request` : `New order ${order.code} - Table ${order.table}`)
    .replace(/[^\x20-\x7E]/g, '');
  const headers = { Title: title, Priority: isWaiter ? 'default' : 'high' };
  if (process.env.NTFY_TOKEN) headers.Authorization = `Bearer ${process.env.NTFY_TOKEN}`;
  await fetch(`${(process.env.NTFY_URL || 'https://ntfy.sh').replace(/\/$/, '')}/${encodeURIComponent(topic)}`, {
    method: 'POST',
    headers,
    body: text,
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined
  });
}

/* ------------------------------------------------------------------ */
/* server                                                              */
/* ------------------------------------------------------------------ */
function corsHeaders(req) {
  const origin = req.headers.origin;
  if (!origin) return {};
  const configured = process.env.CORS_ORIGIN;
  let allowed = false;
  if (configured) allowed = configured.split(',').map(s => s.trim()).includes(origin);
  else allowed = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  if (!allowed) return { vary: 'Origin' };
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'access-control-allow-headers': 'content-type, idempotency-key, authorization, x-cron-secret',
    'access-control-expose-headers': 'etag, retry-after',
    'access-control-max-age': '600',
    vary: 'Origin'
  };
}

const server = http.createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
  res.setHeader('x-frame-options', 'SAMEORIGIN');
  const cors = corsHeaders(req);
  for (const k in cors) res.setHeader(k, cors[k]);
  if (req.method === 'OPTIONS') {
    if (!cors['access-control-allow-origin']) { res.writeHead(403); return res.end(); }
    res.writeHead(204); return res.end();
  }
  if (metrics.inflight >= INFLIGHT_MAX) {
    return json(res, 503, { error: 'busy' }, { 'retry-after': '1' });
  }
  metrics.inflight++;
  let released = false;
  const done = () => { if (released) return; released = true; metrics.inflight--; };
  res.on('finish', done);
  res.on('close', done);
  try {
    await handle(req, res);
  } catch (err) {
    const status = err && Number.isInteger(err.status) ? err.status : 500;
    if (status >= 500) {
      metrics.errors++;
      console.error('server error', err);
    } else {
      metrics.rejected++;
    }
    if (!res.headersSent) {
      json(res, status, { error: status >= 500 ? 'server error' : (err.message || 'request failed') });
    } else {
      res.end();
    }
  }
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.requestTimeout = 15000;

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Omni API on http://0.0.0.0:${PORT}  (inflight cap ${INFLIGHT_MAX}, per-table ${TABLE_BUCKET}/s burst ${TABLE_BURST})`);
});

export { server, orders, metrics, dailySummaries, pruneOldOrders };
