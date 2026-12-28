// api/_http.js — small request helpers shared by the serverless functions.

/** Body parsed by Vercel, with a safe fallback for string/empty bodies. */
export function parseBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.length) {
    try { return JSON.parse(req.body); } catch { return null; }
  }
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
