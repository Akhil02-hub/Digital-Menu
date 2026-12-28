// ============================================================
// /api/stats  — the four numbers the owner actually looks at
// ============================================================
import { sql, restaurantId, json, BUSINESS_TZ } from './_db.js';
import { requireRole } from './_auth.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('allow', 'GET');
    return json(res, 405, { error: 'method not allowed' });
  }
  const session = requireRole(req, ['owner']);
  if (!session) return json(res, 401, { error: 'unauthorised' });
  try {
    const rid = await restaurantId();
    if (session.restaurantId && session.restaurantId !== rid) {
      return json(res, 403, { error: 'forbidden' });
    }
    const tz = BUSINESS_TZ;

    const [today] = await sql`
      select coalesce(sum(total), 0) as revenue, count(*) as orders
      from orders
      where restaurant_id = ${rid} and type = 'order' and status <> 'cancelled'
        and business_date = (timezone(${tz}, now()))::date`;
    const [month] = await sql`
      select coalesce(sum(total), 0) as revenue, count(*) as orders
      from orders
      where restaurant_id = ${rid} and type = 'order' and status <> 'cancelled'
        and business_date >= date_trunc('month', (timezone(${tz}, now()))::date)::date`;
    const daily = await sql`
      select day, revenue, order_count from v_daily_revenue
      where restaurant_id = ${rid}
        and day >= ((timezone(${tz}, now()))::date - interval '13 days')::date
      order by day`;
    const monthly = await sql`
      select month, revenue, order_count from v_monthly_revenue
      where restaurant_id = ${rid}
        and month >= (date_trunc('month', (timezone(${tz}, now()))::date) - interval '5 months')::date
      order by month`;
    const menu = await sql`
      select count(*)::int as total,
             count(*) filter (where is_available)::int as available
      from menu_items where restaurant_id = ${rid}`;

    return json(res, 200, {
      today: { revenue: Number(today.revenue) || 0, orders: Number(today.orders) || 0 },
      month: { revenue: Number(month.revenue) || 0, orders: Number(month.orders) || 0 },
      menu: {
        total: Number((menu[0] || {}).total) || 0,
        available: Number((menu[0] || {}).available) || 0
      },
      daily: daily.map(d => ({
        day: d.day,
        revenue: Number(d.revenue) || 0,
        order_count: Number(d.order_count) || 0
      })),
      monthly: monthly.map(m => ({
        month: m.month,
        revenue: Number(m.revenue) || 0,
        order_count: Number(m.order_count) || 0
      }))
    });
  } catch (err) {
    console.error('stats', err);
    return json(res, 500, { error: 'server error' });
  }
}
