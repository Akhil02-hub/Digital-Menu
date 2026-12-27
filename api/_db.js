// api/_db.js — one Neon client per lambda instance.
// The connection string never reaches the browser: this file only runs server-side.
import { neon } from '@neondatabase/serverless';

export const sql = neon(process.env.DATABASE_URL);

export const RESTAURANT_SLUG = process.env.RESTAURANT_SLUG || 'omni-bistro';

export async function restaurantId() {
  const rows = await sql`select id from restaurants where slug = ${RESTAURANT_SLUG} limit 1`;
  if (!rows.length) throw new Error('Restaurant not configured');
  return rows[0].id;
}

export function json(res, status, body) {
  res.status(status).setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}
