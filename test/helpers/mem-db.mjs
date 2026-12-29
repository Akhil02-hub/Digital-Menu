// ============================================================
// In-memory Postgres (PGlite) stand-in for the Neon client.
//
// The Vercel handlers import `sql` from `./_db.js`. The test
// harness copies `api/` into test-artifacts/ and points `_db.js`
// at this module, so the handlers run their real SQL against a
// real PostgreSQL engine (compiled to WASM) instead of a mock.
//
// `sql` implements the small tagged-template surface the handlers
// use and returns row arrays, exactly like the neon client.
// ============================================================
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCHEMA_PATH = path.join(ROOT, 'db', 'schema.sql');

export const RESTAURANT_SLUG = 'menudemo';
export const BUSINESS_TZ = 'Asia/Kolkata';

const TEST_STAFF_PASSWORD = process.env.TEST_STAFF_PASSWORD || 'staff123';
const TEST_OWNER_PASSWORD = process.env.TEST_OWNER_PASSWORD || 'admin123';

let db = null;
let sqlTag = null;
let hashCache = {};

/** Split SQL on semicolons that are outside single/double quotes. */
function splitSql(script) {
  const out = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < script.length; i++) {
    const ch = script[i];
    if (quote) {
      cur += ch;
      if (ch === quote) {
        // '' inside a string is an escaped quote
        if (script[i + 1] === quote) { cur += script[i + 1]; i++; }
        else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; cur += ch; continue; }
    if (ch === ';') { if (cur.trim()) out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

/** Strip `--` line comments (none of the schema strings contain `--`). */
function stripComments(script) {
  return script.replace(/--[^\n]*/g, '');
}

async function applySchema(database) {
  const script = stripComments(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  for (const statement of splitSql(script)) {
    await database.exec(statement);
  }
}

async function hashFor(password) {
  if (!hashCache[password]) hashCache[password] = await bcrypt.hash(password, 10);
  return hashCache[password];
}

/** Create a fresh database with the schema applied and test logins seeded. */
export async function resetDb() {
  db = new PGlite();
  await applySchema(db);
  const { rows: restaurantRows } = await db.query('select id from restaurants where slug = $1 limit 1', [RESTAURANT_SLUG]);
  const restaurant = restaurantRows[0];
  const staffHash = await hashFor(TEST_STAFF_PASSWORD);
  const ownerHash = await hashFor(TEST_OWNER_PASSWORD);
  await db.query(
    'insert into staff_users (restaurant_id, name, role, password_hash) values ($1, $2, $3, $4)',
    [restaurant.id, 'Test Staff', 'staff', staffHash]
  );
  await db.query(
    'insert into staff_users (restaurant_id, name, role, password_hash) values ($1, $2, $3, $4)',
    [restaurant.id, 'Test Owner', 'owner', ownerHash]
  );
  sqlTag = makeSql(db);
  return db;
}

function makeSql(database) {
  return function sql(strings, ...values) {
    let text = '';
    const params = [];
    for (let i = 0; i < strings.length; i++) {
      text += strings[i];
      if (i < values.length) {
        params.push(values[i]);
        text += '$' + params.length;
      }
    }
    return database.query(text, params).then(result => result.rows);
  };
}

/** Neon-compatible tag. Also callable so `sql` keeps working if referenced directly. */
export function sql(strings, ...values) {
  if (!sqlTag) throw new Error('call resetDb() first');
  if (typeof strings === 'string') throw new Error('sql must be used as a tagged template');
  return sqlTag(strings, ...values);
}

export async function restaurantId() {
  if (!sqlTag) throw new Error('DATABASE_URL is not configured');
  const rows = await sqlTag`select id from restaurants where slug = ${RESTAURANT_SLUG} limit 1`;
  if (!rows.length) throw new Error('Restaurant not configured');
  return rows[0].id;
}

/** Same contract as api/_db.js json(): Vercel res-like object. */
export function json(res, status, body, headers = {}) {
  res.status(status);
  res.setHeader('content-type', 'application/json; charset=utf-8');
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  const hasCache = typeof res.getHeader === 'function'
    ? res.getHeader('cache-control')
    : Object.keys(headers).some(k => k.toLowerCase() === 'cache-control');
  if (!hasCache) res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

/** Raw handle for assertions. */
export function _db() {
  return db;
}

/** Build a Vercel-style request. */
export function makeReq(method, { query = {}, headers = {}, body } = {}) {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v != null) search.set(k, String(v));
  }
  const url = '/?' + search.toString();
  return {
    method,
    url,
    query: { ...query },
    headers,
    body
  };
}

/** Build a Vercel-style response that records everything. */
export function makeRes() {
  const headers = {};
  let statusCode = 200;
  let body = null;
  let ended = false;
  return {
    status(code) { statusCode = code; return this; },
    setHeader(name, value) {
      headers[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value;
      return this;
    },
    getHeader(name) { return headers[name.toLowerCase()]; },
    end(payload) { ended = true; if (payload !== undefined) body = payload; },
    get statusCode() { return statusCode; },
    get headers() { return headers; },
    get body() { return body; },
    get ended() { return ended; },
    json() { return body == null ? null : JSON.parse(body); }
  };
}

/** Parse the cookie pair from a set-cookie header. */
export function cookiePair(res, name) {
  const raw = res.headers['set-cookie'];
  if (!raw) return '';
  const first = String(raw).split(';')[0];
  return first.startsWith(name + '=') ? first : '';
}

/** Extract every set-cookie pair (Vercel may emit several). */
export function setCookies(res) {
  const raw = res.headers['set-cookie'];
  if (!raw) return [];
  return String(raw).split(/,(?=[^;]+=)/).map(s => s.split(';')[0]).filter(Boolean);
}
