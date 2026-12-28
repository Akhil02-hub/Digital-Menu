// ============================================================
// /api/cron/cleanup
//   Scheduled Vercel Cron endpoint (see vercel.json). Prunes every
//   restaurant's orders older than 24 hours into daily_summaries.
//   Requires: Authorization: Bearer <CRON_SECRET> (or x-cron-secret).
//   If CRON_SECRET is not configured the endpoint refuses to run.
// ============================================================
import crypto from 'node:crypto';
import { json } from '../_db.js';
import { headerOf } from '../_http.js';
import { pruneAllOldOrders, ORDER_RETENTION_HOURS } from '../_retention.js';

function sameSecret(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('allow', 'GET, POST');
    return json(res, 405, { error: 'method not allowed' });
  }
  const secret = process.env.CRON_SECRET || '';
  if (secret.length < 8) return json(res, 503, { error: 'cron is not configured' });

  const auth = String(headerOf(req, 'authorization') || '');
  const bearer = /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, '').trim() : '';
  const provided = bearer || String(headerOf(req, 'x-cron-secret') || '');
  if (!sameSecret(provided, secret)) return json(res, 401, { error: 'unauthorised' });

  try {
    const result = await pruneAllOldOrders();
    return json(res, 200, {
      ok: true,
      retentionHours: ORDER_RETENTION_HOURS,
      ...result
    });
  } catch (err) {
    console.error('cron cleanup', err);
    return json(res, 500, { error: 'server error' });
  }
}
