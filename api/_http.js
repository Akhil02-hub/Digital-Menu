// api/_http.js — small request helpers shared by the serverless functions.

const MAX_BODY_BYTES = 64 * 1024;

/** Body parsed by Vercel, with a safe fallback for string/empty bodies. */
export function parseBody(req) {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body) && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > MAX_BODY_BYTES) return null;
    if (!req.body.length) return {};
    try {
      const parsed = JSON.parse(req.body.toString('utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch { return null; }
  }
  if (typeof req.body === 'string' && req.body.length) {
    if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) return null;
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch { return null; }
  }
  if (req.body !== undefined && req.body !== null && req.body !== '') return null;
  return {};
}

/** Query params (Vercel provides req.query; fall back to parsing req.url). */
export function queryOf(req) {
  if (req.query && typeof req.query === 'object') return req.query;
  try { return Object.fromEntries(new URL(req.url, 'http://localhost').searchParams); }
  catch { return {}; }
}

/** Trim/normalise an idempotency key header. */
export function headerOf(req, name) {
  const v = req.headers ? req.headers[name.toLowerCase()] : undefined;
  if (Array.isArray(v)) return v[0] || null;
  return v || null;
}

/** Normalise a table number ("4", "04", "004" -> "04"); returns '' when invalid. */
export function normalizeTableNo(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!/^\d{1,3}$/.test(raw)) return '';
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 99) return '';
  return String(n).padStart(2, '0');
}

/** Client IP from proxy headers / socket (used for auth rate limiting). */
export function ipOf(req) {
  const xff = headerOf(req, 'x-forwarded-for');
  if (xff) return String(xff).split(',')[0].trim();
  const real = headerOf(req, 'x-real-ip');
  if (real) return String(real).trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

export function roundMoney(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}
