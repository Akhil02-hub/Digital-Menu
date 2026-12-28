// ============================================================
// Order retention (server-side).
// Orders are guest data and are kept for 24 hours only. Before an old
// order is deleted, non-cancelled food orders are rolled into one
// daily_summaries row per restaurant/business day (count + revenue).
// The DELETE ... RETURNING drives the aggregate in the same statement,
// so concurrent cleanups cannot double-count a row.
// ============================================================
import { sql } from './_db.js';

export const ORDER_RETENTION_HOURS = 24;
// Opportunistic pruning from reads is throttled per warm lambda instance;
// the scheduled /api/cron/cleanup job always prunes directly.
const PRUNE_MIN_INTERVAL_MS = 5 * 60 * 1000;
const lastPruneAt = new Map();

/** Roll up and delete orders older than `hours` for one restaurant. */
export async function pruneOldOrders(rid, hours = ORDER_RETENTION_HOURS) {
  const restaurant = Number(rid);
  if (!Number.isInteger(restaurant) || restaurant <= 0) throw new Error('bad restaurant id');
  const keepHours = Math.min(24 * 365, Math.max(1, Number(hours) || ORDER_RETENTION_HOURS));

  const rows = await sql`
    with deleted as (
      delete from orders
      where restaurant_id = ${restaurant}
        and created_at < now() - (${keepHours}::int * interval '1 hour')
      returning business_date, type, status, total
    ),
    agg as (
      select business_date,
             count(*)::int as order_count,
             coalesce(sum(total), 0) as revenue
      from deleted
      where type = 'order' and status <> 'cancelled'
      group by business_date
    ),
    upserted as (
      insert into daily_summaries (restaurant_id, business_date, order_count, revenue, updated_at)
      select ${restaurant}::int, business_date, order_count, revenue, now()
      from agg
      on conflict (restaurant_id, business_date) do update
        set order_count = daily_summaries.order_count + excluded.order_count,
            revenue = daily_summaries.revenue + excluded.revenue,
            updated_at = now()
      returning business_date
    )
    select
      (select count(*)::int from deleted) as deleted_orders,
      (select coalesce(sum(order_count), 0)::int from agg) as summarized_orders,
      (select coalesce(sum(revenue), 0) from agg) as summarized_revenue,
      (select count(*)::int from upserted) as summary_days
  `;
  const row = rows[0] || {};
  return {
    deletedOrders: Number(row.deleted_orders) || 0,
    summarizedOrders: Number(row.summarized_orders) || 0,
    summarizedRevenue: Number(row.summarized_revenue) || 0,
    summaryDays: Number(row.summary_days) || 0
  };
}

/** Opportunistic retention for read paths; at most once per interval per instance. */
export async function pruneIfDue(rid, intervalMs = PRUNE_MIN_INTERVAL_MS) {
  const restaurant = Number(rid);
  if (!Number.isInteger(restaurant) || restaurant <= 0) throw new Error('bad restaurant id');
  const nowMs = Date.now();
  const last = lastPruneAt.get(restaurant);
  if (last && nowMs - last < intervalMs) return null;
  lastPruneAt.set(restaurant, nowMs);
  try {
    return await pruneOldOrders(restaurant);
  } catch (err) {
    if (lastPruneAt.get(restaurant) === nowMs) lastPruneAt.delete(restaurant);
    throw err;
  }
}

/** Test helper: forget the in-memory opportunistic-prune timestamps. */
export function resetRetentionThrottle() {
  lastPruneAt.clear();
}

/** Prune every configured restaurant (used by the scheduled cleanup endpoint). */
export async function pruneAllOldOrders() {
  const rows = await sql`select id from restaurants order by id`;
  const results = [];
  let deletedOrders = 0;
  let summarizedOrders = 0;
  let summarizedRevenue = 0;
  let summaryDays = 0;
  for (const row of rows || []) {
    const rid = Number(row && row.id);
    if (!Number.isInteger(rid) || rid <= 0) continue;
    const res = await pruneOldOrders(rid);
    results.push({ restaurantId: rid, ...res });
    deletedOrders += res.deletedOrders;
    summarizedOrders += res.summarizedOrders;
    summarizedRevenue += res.summarizedRevenue;
    summaryDays += res.summaryDays;
  }
  return {
    restaurants: results.length,
    deletedOrders,
    summarizedOrders,
    summarizedRevenue: Math.round(summarizedRevenue * 100) / 100,
    summaryDays,
    results
  };
}
