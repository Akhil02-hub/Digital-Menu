// api/_auth.js — session helpers.
// Passwords are bcrypt hashes in Neon; the browser only ever receives an
// HttpOnly, SameSite=Lax cookie signed with SESSION_SECRET.
import crypto from 'node:crypto';

const SECRET = process.env.SESSION_SECRET || '';
const COOKIE = 'omni_session';

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${mac}`;
}
function verify(token) {
  if (!token || !SECRET) return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const expect = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (mac.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expect))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (payload.exp && payload.exp < Date.now()) return null;
    return payload;
  } catch { return null; }
}

export function setSession(res, { userId, role, restaurantId }) {
  const token = sign({ userId, role, restaurantId, exp: Date.now() + 1000 * 60 * 60 * 12 });
  res.setHeader('set-cookie',
    `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${60 * 60 * 12}`);
}
export function clearSession(res) {
  res.setHeader('set-cookie', `${COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`);
}
export function readSession(req) {
  const raw = req.headers.cookie || '';
  const hit = raw.split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '='));
  return hit ? verify(hit.slice(COOKIE.length + 1)) : null;
}
export function requireRole(req, roles) {
  const session = readSession(req);
  if (!session || !roles.includes(session.role)) return null;
  return session;
}
