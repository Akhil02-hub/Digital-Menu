// ============================================================
// /api/tables
//   GET  (staff/owner) → list dining tables for the restaurant
//   POST (staff/owner) { table, seats } → create a table + QR token
// ============================================================
import crypto from 'node:crypto';
import { sql, restaurantId, json } from './_db.js';
import { requireRole } from './_auth.js';
import { parseBody, normalizeTableNo, queryOf } from './_http.js';

function shapeTable(t) {
  return {
    id: t.id,
    table: String(t.table_no),
    seats: Number(t.seats) || 4,
    qrToken: t.qr_token || null
  };
}

export default async function handler(req, res) {
  try {
    const rid = await restaurantId();

    // Public QR resolution: a guest scanning /q/:token only learns which table
    // the token belongs to, never the rest of the floor plan.
    if (req.method === 'GET') {
      const q = queryOf(req);
      const token = typeof q.token === 'string' ? q.token.trim() : '';
      if (token) {
        if (!/^[A-Za-z0-9_-]{3,80}$/.test(token)) {
          return json(res, 400, { error: 'invalid token' });
        }
        const [row] = await sql`
          select table_no, seats from dining_tables
          where restaurant_id = ${rid} and qr_token = ${token} limit 1`;
        if (!row) return json(res, 404, { error: 'table not found' });
        return json(res, 200, { table: { table: String(row.table_no), seats: Number(row.seats) || 4 } });
      }
    }

    const session = requireRole(req, ['staff', 'owner']);
    if (!session) return json(res, 401, { error: 'unauthorised' });
    if (session.restaurantId && session.restaurantId !== rid) {
      return json(res, 403, { error: 'forbidden' });
    }

    if (req.method === 'GET') {
      const rows = await sql`
        select id, table_no, seats, qr_token from dining_tables
        where restaurant_id = ${rid} order by table_no`;
      return json(res, 200, { tables: rows.map(shapeTable) });
    }

    if (req.method === 'POST') {
      const body = parseBody(req);
      if (body === null) return json(res, 400, { error: 'bad json' });
      const tableNo = normalizeTableNo(body.table);
      if (!tableNo) return json(res, 400, { error: 'table number must be between 1 and 99' });
      let seats = body.seats === undefined ? 4 : Number(body.seats);
      if (!Number.isInteger(seats) || seats < 1 || seats > 50) {
        return json(res, 400, { error: 'seats must be between 1 and 50' });
      }
      // Unguessable per-table token: a QR is a physical artefact, so the token
      // must not be derivable from the table number (the legacy seeded tokens
      // 'midland-NN' are still accepted on read, see below).
      const qrToken = 't' + crypto.randomBytes(12).toString('base64url');
      try {
        const [row] = await sql`
          insert into dining_tables (restaurant_id, table_no, seats, qr_token)
          values (${rid}, ${tableNo}, ${seats}, ${qrToken})
          returning id, table_no, seats, qr_token`;
        return json(res, 201, { table: shapeTable(row) });
      } catch (err) {
        if (err && err.code === '23505') return json(res, 409, { error: 'table already exists' });
        throw err;
      }
    }

    res.setHeader('allow', 'GET, POST');
    return json(res, 405, { error: 'method not allowed' });
  } catch (err) {
    console.error('tables', err);
    return json(res, 500, { error: 'server error' });
  }
}
