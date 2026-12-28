// ============================================================
// /api/health — deployment diagnostic (no secrets, no cross-tenant data)
//   GET → 200 when the database and configured restaurant are reachable,
//         503 with a generic reason when they are not.
// ============================================================
import { sql, RESTAURANT_SLUG, json } from './_db.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('allow', 'GET');
    return json(res, 405, { error: 'method not allowed' });
  }
  const status = {
    ok: false,
    timestamp: new Date().toISOString(),
    databaseConfigured: Boolean(process.env.DATABASE_URL)
  };

  try {
    if (!sql) {
      console.error('health: DATABASE_URL is not configured');
      status.error = 'database not configured';
      return json(res, 503, status);
    }
    const [restaurant] = await sql`select id, slug from restaurants where slug = ${RESTAURANT_SLUG} limit 1`;
    if (!restaurant) {
      console.error('health: restaurant slug not found:', RESTAURANT_SLUG);
      status.error = 'restaurant not configured';
      return json(res, 503, status);
    }

    const [counts] = await sql`
      select (select count(*)::int from menu_items where restaurant_id = ${restaurant.id}) as menu_items,
             (select count(*)::int from dining_tables where restaurant_id = ${restaurant.id}) as tables`;

    status.ok = true;
    status.restaurant = { slug: restaurant.slug };
    status.counts = {
      menuItems: Number(counts.menu_items) || 0,
      tables: Number(counts.tables) || 0
    };
    return json(res, 200, status);
  } catch (err) {
    console.error('health', err);
    status.error = 'service unavailable';
    return json(res, 503, status);
  }
}
