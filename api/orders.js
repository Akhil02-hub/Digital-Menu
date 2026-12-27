// ============================================================
// /api/orders
//   GET   ?table=04&limit=50              → order list / live bill
//   POST  { table, type, items[] }        → customer checkout, then ntfy
//   PATCH { id, status }                  → staff moves the ticket along
// ============================================================
import { sql, restaurantId, json } from './_db.js';
import { requireRole } from './_auth.js';
import { notify } from './_ntfy.js';
import { parseBody, queryOf, headerOf } from './_http.js';

/** Shape DB rows into the camelCase contract the frontend/load tests use. */
function shapeOrder(o) {
  const created = o.created_at instanceof Date
    ? o.created_at.getTime()
    : new Date(o.created_at || Date.now()).getTime();
  const delivered = o.delivered_at
    ? (o.delivered_at instanceof Date ? o.delivered_at.getTime() : new Date(o.delivered_at).getTime())
    : null;
  const items = Array.isArray(o.items) ? o.items.map(i => ({
    itemId: i.itemId != null ? i.itemId : i.menu_item_id,
    name: i.name,
    price: Number(i.price) || 0,
    qty: Number(i.qty) || 0
  })) : [];
  return {
    id: o.id,
    code: o.code,
    type: o.type,
    status: o.status,
    subtotal: Number(o.subtotal) || 0,
    tax: Number(o.tax) || 0,
    total: Number(o.total) || 0,
    note: o.note || '',
    table: o.table_no != null ? String(o.table_no) : (o.table != null ? String(o.table) : ''),
    table_no: o.table_no != null ? String(o.table_no) : undefined,
    items,
    created_at: o.created_at,
    createdAt: created,
    delivered_at: o.delivered_at || null,
    deliveredAt: delivered
  };
}

async function loadOrder(id, rid) {
  const [row] = await sql`
    select o.id, o.code, o.type, o.status, o.total, o.subtotal, o.tax, o.created_at, o.delivered_at, o.note,
           t.table_no,
           coalesce(json_agg(json_build_object(
             'itemId', i.menu_item_id, 'name', i.name_snapshot, 'price', i.price, 'qty', i.qty
           ) order by i.id) filter (where i.id is not null), '[]') as items
    from orders o
    join dining_tables t on t.id = o.table_id
    left join order_items i on i.order_id = o.id
    where o.id = ${Number(id)} and o.restaurant_id = ${rid}
    group by o.id, t.table_no
    limit 1`;
  return row ? shapeOrder(row) : null;
}

export default async function handler(req, res) {
  try {
    const rid = await restaurantId();

    if (req.method === 'GET') {
      const q = queryOf(req);
      const table = String(q.table || '').replace(/\D/g, '');
      const limit = Math.min(200, Math.max(1, Number(q.limit) || 100));
      const rows = table
        ? await sql`
            select o.id, o.code, o.type, o.status, o.total, o.subtotal, o.tax, o.created_at, o.delivered_at, o.note,
                   t.table_no,
                   coalesce(json_agg(json_build_object(
                     'itemId', i.menu_item_id, 'name', i.name_snapshot, 'price', i.price, 'qty', i.qty
                   ) order by i.id) filter (where i.id is not null), '[]') as items
            from orders o
            join dining_tables t on t.id = o.table_id
            left join order_items i on i.order_id = o.id
            where o.restaurant_id = ${rid} and t.table_no = ${table.padStart(2, '0')}
              and o.created_at >= date_trunc('day', now())
            group by o.id, t.table_no
            order by o.created_at desc
            limit ${limit}`
        : await sql`
            select o.id, o.code, o.type, o.status, o.total, o.subtotal, o.tax, o.created_at, o.delivered_at, o.note,
                   t.table_no,
                   coalesce(json_agg(json_build_object(
                     'itemId', i.menu_item_id, 'name', i.name_snapshot, 'price', i.price, 'qty', i.qty
                   ) order by i.id) filter (where i.id is not null), '[]') as items
            from orders o
            join dining_tables t on t.id = o.table_id
            left join order_items i on i.order_id = o.id
            where o.restaurant_id = ${rid} and o.created_at >= date_trunc('day', now())
            group by o.id, t.table_no
            order by o.created_at desc
            limit ${limit}`;
      return json(res, 200, { orders: rows.map(shapeOrder) });
    }

    if (req.method === 'POST') {
      const body = parseBody(req);
      if (body === null) return json(res, 400, { error: 'bad json' });
      const { table, type = 'order', items = [], note = '' } = body;
      const idemKey = headerOf(req, 'idempotency-key') || body.idempotencyKey || null;
      if (!['order', 'water', 'bill'].includes(type)) return json(res, 400, { error: 'bad type' });
      if (type !== 'bill' && !Array.isArray(items)) return json(res, 400, { error: 'items required' });
      if (!Array.isArray(items)) return json(res, 400, { error: 'items required' });
      if (type === 'order' && !items.length) return json(res, 400, { error: 'items required' });

      // retried checkout? return the full original order (client expects items/total)
      if (idemKey) {
        const [existing] = await sql`
          select id from orders
          where restaurant_id = ${rid} and idempotency_key = ${idemKey} limit 1`;
        if (existing) {
          return json(res, 200, { order: await loadOrder(existing.id, rid), duplicate: true });
        }
      }

      const rawTable = String(table ?? '').replace(/\D/g, '');
      if (!rawTable) return json(res, 400, { error: 'table is required' });
      const tableNo = rawTable.padStart(2, '0');

      const [t] = await sql`
        select id, table_no from dining_tables
        where restaurant_id = ${rid} and table_no = ${tableNo} limit 1`;
      if (!t) return json(res, 404, { error: 'unknown table' });

      // Price comes from the database, never from the client payload.
      const ids = [...new Set(items.map(i => Number(i && i.itemId)).filter(n => Number.isFinite(n) && n > 0))];
      const priced = ids.length
        ? await sql`select id, name, price, is_water from menu_items
                    where restaurant_id = ${rid} and id = any(${ids}) and is_available = true`
        : [];
      if (type === 'order' && !priced.length) return json(res, 400, { error: 'no available items' });

      const qtyById = new Map();
      for (const i of items) {
        const key = Number(i && i.itemId);
        if (!Number.isFinite(key)) continue;
        const qty = Math.max(1, Math.min(20, Number(i.qty) || 1));
        qtyById.set(key, Math.min(20, (qtyById.get(key) || 0) + qty));
      }
      const lines = [];
      for (const [itemId, qty] of qtyById) {
        const row = priced.find(p => Number(p.id) === itemId);
        if (!row) continue;
        lines.push({ id: row.id, name: row.name, price: Number(row.price), qty });
      }

      const [restaurant] = await sql`select gst_rate from restaurants where id = ${rid}`;
      const gstRate = Number(restaurant && restaurant.gst_rate) || 0;
      const subtotal = lines.reduce((a, l) => a + l.price * l.qty, 0);
      // menu prices already include GST — the total is the line sum, tax is derived
      const tax = Math.round((subtotal * gstRate) / (100 + gstRate));
      const total = subtotal;

      // Code generation + insert. Retry on the rare concurrent code collision,
      // and use ON CONFLICT to collapse a racing duplicate checkout to one row.
      let order = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const [{ next_code }] = await sql`
            select coalesce(max(regexp_replace(code, '\\D', '', 'g')::int), 1000) + 1 as next_code
            from orders where restaurant_id = ${rid}`;
          const code = `#${next_code}`;
          const [inserted] = await sql`
            insert into orders (restaurant_id, table_id, code, type, status, subtotal, tax, total, note, idempotency_key)
            values (${rid}, ${t.id}, ${code}, ${type}, 'new', ${subtotal}, ${tax}, ${total}, ${note}, ${idemKey})
            on conflict (restaurant_id, idempotency_key) where idempotency_key is not null
            do update set note = orders.note          -- no-op, returns the race winner
            returning id, code, created_at, (xmax = 0) as inserted`;
          order = inserted;
          order.code = code;
          break;
        } catch (err) {
          // 23505 on the (restaurant_id, code) unique constraint → recompute and retry
          if (err && err.code === '23505' && attempt < 4) continue;
          throw err;
        }
      }
      if (!order) return json(res, 500, { error: 'could not create order' });

      // Another request with the same idempotency key won the race: return its row.
      if (order.inserted === false) {
        return json(res, 200, { order: await loadOrder(order.id, rid), duplicate: true });
      }

      for (const l of lines) {
        await sql`insert into order_items (order_id, menu_item_id, name_snapshot, price, qty)
                  values (${order.id}, ${l.id}, ${l.name}, ${l.price}, ${l.qty})`;
      }

      // ---- notifications (fire-and-forget: never block the guest's checkout) ----
      const summary = type === 'bill'
        ? `Table ${tableNo} asked for the bill (${order.code}).`
        : type === 'water'
          ? `Table ${tableNo} requested a water bottle (${order.code}).`
          : `Table ${tableNo} - ${lines.map(l => `${l.qty}x ${l.name}`).join(', ')} - total Rs ${total.toFixed(0)}`;

      notify({
        topic: type === 'bill' ? 'waiters' : 'kitchen',
        title: type === 'bill' ? `Bill requested - Table ${tableNo}` : `New order ${order.code} - Table ${tableNo}`,
        message: summary,
        priority: type === 'order' ? 'high' : 'default',
        tags: type === 'bill' ? ['receipt'] : type === 'water' ? ['droplet'] : ['bellhop']
      }).catch(() => {});
      if (type === 'order') {
        notify({ topic: 'waiters', title: `Order ${order.code} ready to serve`, message: summary }).catch(() => {});
      }

      return json(res, 201, {
        order: {
          id: order.id,
          code: order.code,
          type,
          status: 'new',
          table: tableNo,
          items: lines.map(l => ({ itemId: l.id, name: l.name, price: l.price, qty: l.qty })),
          subtotal, tax, total, note,
          created_at: order.created_at,
          createdAt: order.created_at instanceof Date ? order.created_at.getTime() : new Date(order.created_at || Date.now()).getTime(),
          deliveredAt: null
        }
      });
    }

    if (req.method === 'PATCH') {
      const session = await requireRole(req, ['staff', 'owner']);
      if (!session) return json(res, 401, { error: 'unauthorised' });
      const body = parseBody(req);
      if (body === null) return json(res, 400, { error: 'bad json' });
      const { id, status } = body;
      if (!['new', 'preparing', 'ready', 'delivered', 'cancelled'].includes(status)) {
        return json(res, 400, { error: 'bad status' });
      }
      const orderId = Number(id);
      if (!id || !Number.isFinite(orderId)) return json(res, 400, { error: 'id is required' });
      const [updated] = await sql`
        update orders
           set status = ${status},
               delivered_at = case when ${status} = 'delivered' then now() else delivered_at end
         where id = ${orderId} and restaurant_id = ${rid}
        returning id, code, status, delivered_at`;
      if (!updated) return json(res, 404, { error: 'order not found' });
      return json(res, 200, { order: shapeOrder(updated) });
    }

    res.setHeader('allow', 'GET, POST, PATCH');
    return json(res, 405, { error: 'method not allowed' });
  } catch (err) {
    console.error('orders', err);
    return json(res, 500, { error: 'server error' });
  }
}
