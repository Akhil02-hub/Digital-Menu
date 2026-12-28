// ============================================================
// /api/health — deployment diagnostic (no secrets, no data)
//   GET → 200 when the database, restaurant and seed data are reachable
//         500 with the exact reason when they are not.
// ============================================================
import { sql, RESTAURANT_SLUG, json } from './_db.js';

export default async function handler(req, res) {
  const status = {
    ok: false,
    timestamp: new Date().toISOString(),
    restaurantSlug: RESTAURANT_SLUG,
    databaseUrl: Boolean(process.env.DATABASE_URL)
  };

  try {
    if (!sql) throw new Error('DATABASE_URL is not configured');
    const [restaurant] = await sql`select id, slug from restaurants where slug = ${RESTAURANT_SLUG} limit 1`;
    if (!restaurant) throw new Error('Restaurant not configured');

    const [counts] = await sql`
      select (select count(*)::int from restaurants) as restaurants,
             (select count(*)::int from menu_items) as menu_items,
             (select count(*)::int from dining_tables) as tables,
             (select count(*)::int from orders) as orders`;

    status.ok = true;
    status.restaurant = { id: restaurant.id, slug: restaurant.slug };
    status.counts = counts;
    return json(res, 200, status);
  } catch (err) {
    status.error = String((err && err.message) || err);
    return json(res, 500, status);
  }
}