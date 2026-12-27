// ============================================================
// /api/stats  — the four numbers the owner actually looks at
// ============================================================
import { sql, restaurantId, json } from './_db.js';
import { requireRole } from './_auth.js';

export default async function handler(req, res) {
  const session = requireRole(req, ['owner']);
  if (!session) return json(res, 401, { error: 'unauthorised' });
  try {
    const rid = await restaurantId();
    const [today] = await sql`
      select coalesce(sum(total), 0) as revenue, count(*) as orders
      from orders
      where restaurant_id = ${rid} and type = 'order'
        and created_at >= date_trunc('day', now())`;
    const [month] = await sql`
      select coalesce(sum(total), 0) as revenue, count(*) as orders
      from orders
      where restaurant_id = ${rid} and type = 'order'
        and created_at >= date_trunc('month', now())`;
    const daily = await sql`
      select day, revenue, order_count from v_daily_revenue
      where restaurant_id = ${rid} and day >= current_date - interval '13 days'
      order by day`;
    const monthly = await sql`
      select month, revenue, order_count from v_monthly_revenue
      where restaurant_id = ${rid} and month >= date_trunc('month', now()) - interval '5 months'
      order by month`;
    const menu = await sql`
      select count(*)::int as total,
             count(*) filter (where is_available)::int as available
      from menu_items where restaurant_id = ${rid}`;

    return json(res, 200, {
      today, month,
      menu: menu[0],
      daily, monthly
    });
  } catch (err) {
    console.error('stats', err);
    return json(res, 500, { error: 'server error' });
  }
}
