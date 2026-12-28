// ============================================================
// /api/auth  — password-hash authentication for staff and owner
//   POST { role: 'staff' | 'owner', password }  → sets session cookie
//   GET  ?role=staff|owner                      → current session state
//   DELETE                                       → logs out
// ============================================================
import bcrypt from 'bcryptjs';
import { sql, restaurantId, json } from './_db.js';
import { setSession, clearSession, readSessions, isAuthConfigured } from './_auth.js';
import { parseBody, queryOf, ipOf } from './_http.js';

// Valid bcrypt hash for an unrelated random string; keeps timing consistent for
// unknown users without ever matching a caller-supplied password.
const DUMMY_HASH = '$2a$10$JQdEEdkL/PdfXfAyv0eN7eHeKX6Qeu7ZqErRbmkXJgPTnbbwWdkfq';

const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60 * 1000;
const failures = new Map(); // key -> { count, resetAt }

function rateKey(req, role) {
  return `${ipOf(req)}|${role}`;
}
function rateLimitRemainingMs(key) {
  const hit = failures.get(key);
  if (!hit) return 0;
  if (Date.now() > hit.resetAt) {
    failures.delete(key);
    return 0;
  }
  return hit.count >= MAX_FAILURES ? Math.max(1000, hit.resetAt - Date.now()) : 0;
}
function recordFailure(key) {
  const now = Date.now();
  const hit = failures.get(key);
  if (!hit || now > hit.resetAt) failures.set(key, { count: 1, resetAt: now + WINDOW_MS });
  else hit.count += 1;
  if (failures.size > 500) {
    for (const [k, v] of failures) if (now > v.resetAt) failures.delete(k);
  }
}
function clearFailures(key) {
  failures.delete(key);
}

export default async function handler(req, res) {
  try {
    if (req.method === 'DELETE') {
      const q = queryOf(req);
      const role = q.role == null || q.role === '' ? null : q.role;
      if (role !== null && role !== 'staff' && role !== 'owner') {
        return json(res, 400, { error: 'bad role' });
      }
      clearSession(res, role);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'GET') {
      const q = queryOf(req);
      const wanted = q.role === 'owner' ? 'owner' : q.role === 'staff' ? 'staff' : null;
      const sessions = readSessions(req);
      const session = wanted ? sessions.find(s => s.role === wanted) : sessions[0];
      return json(res, 200, {
        signedIn: Boolean(session),
        role: session ? session.role : null,
        roles: sessions.map(s => s.role)
      });
    }
    if (req.method !== 'POST') {
      res.setHeader('allow', 'GET, POST, DELETE');
      return json(res, 405, { error: 'method not allowed' });
    }

    if (!isAuthConfigured()) {
      console.error('auth: SESSION_SECRET is missing or shorter than 16 characters');
      return json(res, 503, { error: 'auth is not configured' });
    }

    const body = parseBody(req);
    if (body === null) return json(res, 400, { error: 'bad json' });
    const { role, password = '' } = body;
    if (role !== 'owner' && role !== 'staff') return json(res, 400, { error: 'bad role' });
    if (typeof password !== 'string' || password.length > 200) {
      return json(res, 400, { error: 'bad password' });
    }

    const key = rateKey(req, role);
    const retryMs = rateLimitRemainingMs(key);
    if (retryMs > 0) {
      res.setHeader('retry-after', String(Math.ceil(retryMs / 1000)));
      return json(res, 429, { error: 'too many attempts, try again later' });
    }

    const rid = await restaurantId();

    // Shared floor password / owner password: one active credential per role.
    const rows = await sql`
      select id, password_hash from staff_users
      where restaurant_id = ${rid} and role = ${role} order by id limit 1`;
    const user = rows[0];

    const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);

    if (!ok || !user) {
      recordFailure(key);
      await new Promise(r => setTimeout(r, 350)); // slow down guessing
      return json(res, 401, { error: 'wrong password' });
    }

    clearFailures(key);
    setSession(res, { userId: user.id, role, restaurantId: rid });
    return json(res, 200, { ok: true, role });
  } catch (err) {
    console.error('auth', err);
    return json(res, 500, { error: 'server error' });
  }
}
