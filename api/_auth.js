// api/_auth.js — session helpers.
// Passwords are bcrypt hashes in Neon; the browser only ever receives an
// HttpOnly, SameSite=Lax cookie signed with SESSION_SECRET.
import crypto from 'node:crypto';

const LEGACY_COOKIE = 'omni_session';
const ROLE_COOKIES = { staff: 'omni_session_staff', owner: 'omni_session_owner' };
const SESSION_TTL_MS = 1000 * 60 * 60 * 12;
const MIN_SECRET_LENGTH = 16;

function secret() {
  const value = process.env.SESSION_SECRET || '';
  return value.length >= MIN_SECRET_LENGTH ? value : '';
}

export function isAuthConfigured() {
  return Boolean(secret());
}

function sign(payload) {
  const key = secret();
  if (!key) throw new Error('SESSION_SECRET is not configured (minimum 16 characters)');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', key).update(body).digest('base64url');
  return `${body}.${mac}`;
}

function verify(token) {
  const key = secret();
  if (!token || !key) return null;
  const parts = String(token).split('.');
  if (parts.length !== 2) return null;
  const [body, mac] = parts;
  if (!body || !mac) return null;
  const expect = crypto.createHmac('sha256', key).update(body).digest('base64url');
  const given = Buffer.from(mac);
  const wanted = Buffer.from(expect);
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!payload || !payload.role || !payload.restaurantId) return null;
    if (payload.exp && payload.exp < Date.now()) return null;
    return payload;
  } catch { return null; }
}

function cookieSecure() {
  return Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production' || process.env.COOKIE_SECURE === '1');
}

function cookieAttrs(maxAge) {
  return `HttpOnly;${cookieSecure() ? ' Secure;' : ''} SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

function cookieMap(req) {
  const out = {};
  const raw = (req.headers && req.headers.cookie) || '';
  raw.split(';').forEach(function (part) {
    const i = part.indexOf('=');
    if (i < 0) return;
    const name = part.slice(0, i).trim();
    if (name) out[name] = part.slice(i + 1).trim();
  });
  return out;
}

export function setSession(res, { userId, role, restaurantId }) {
  const token = sign({ userId, role, restaurantId, exp: Date.now() + SESSION_TTL_MS });
  const name = ROLE_COOKIES[role] || LEGACY_COOKIE;
  res.setHeader('set-cookie',
    `${name}=${token}; ${cookieAttrs(Math.floor(SESSION_TTL_MS / 1000))}`);
}

export function clearSession(res, role) {
  // Role-scoped logout leaves the other role's session intact; a bare DELETE
  // clears every session (used by legacy clients).
  const scoped = role && ROLE_COOKIES[role];
  const names = scoped
    ? [ROLE_COOKIES[role], LEGACY_COOKIE]
    : [LEGACY_COOKIE, ROLE_COOKIES.staff, ROLE_COOKIES.owner];
  res.setHeader('set-cookie', names.map(name => `${name}=; ${cookieAttrs(0)}`));
}

export function readSessions(req) {
  const cookies = cookieMap(req);
  const names = [ROLE_COOKIES.owner, ROLE_COOKIES.staff, LEGACY_COOKIE];
  const sessions = [];
  for (const name of names) {
    if (!cookies[name]) continue;
    const session = verify(cookies[name]);
    if (session && !sessions.some(s => s.role === session.role && s.restaurantId === session.restaurantId)) {
      sessions.push(session);
    }
  }
  return sessions;
}

export function readSession(req) {
  return readSessions(req)[0] || null;
}

export function sessionForRole(req, role) {
  return readSessions(req).find(s => s.role === role) || null;
}

export function requireRole(req, roles) {
  return readSessions(req).find(s => roles.includes(s.role)) || null;
}
