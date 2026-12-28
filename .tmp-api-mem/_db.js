// api/_db.js — one Neon client per lambda instance.
// The connection string never reaches the browser: this file only runs server-side.
import { neon } from '@neondatabase/serverless';

const DATABASE_URL = process.env.DATABASE_URL;
export const sql = DATABASE_URL ? neon(DATABASE_URL) : null;

export const RESTAURANT_SLUG = process.env.RESTAURANT_SLUG || 'omni-bistro';

export async function restaurantId() {
  if (!sql) throw new Error('DATABASE_URL is not configured');
  const rows = await sql`select id from restaurants where slug = ${RESTAURANT_SLUG} limit 1`;
  if (!rows.length) throw new Error('Restaurant not configured');
  return rows[0].id;
}

export function json(res, status, body) {
  res.status(status).setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}
