// ============================================================
// /api/orders
//   GET   ?status=active|all&table=04     → order list for the panels
//   POST  { table, type, items[] }        → customer checkout, then ntfy
//   PATCH { id, status }                  → staff moves the ticket along
// ============================================================
import { sql, restaurantId, json } from './_db.js';
import { notify } from './_ntfy.js';

export default async function handler(req, res) {
  try {
    const rid = await restaurantId();

    if (req.method === 'GET') {
      const table = (req.query.table || '').replace(/\D/g, '');
      const rows = table
        ? await sql`
            select o.id, o.code, o.type, o.status, o.total, o.subtotal, o.tax, o.created_at, o.delivered_at,
                   t.table_no,
                   coalesce(json_agg(json_build_object('name', i.name_snapshot, 'price', i.price, 'qty', i.qty)
                            order by i.id) filter (where i.id is not null), '[]') as items
            from orders o
            join dining_tables t on t.id = o.table_id
            left join order_items i on i.order_id = o.id
            where o.restaurant_id = ${rid} and t.table_no = ${table}
              and o.created_at >= date_trunc('day', now())
            group by o.id, t.table_no
            order by o.created_at desc`
        : await sql`
            select o.id, o.code, o.type, o.status, o.total, o.subtotal, o.tax, o.created_at, o.delivered_at,
                   t.table_no,
                   coalesce(json_agg(json_build_object('name', i.name_snapshot, 'price', i.price, 'qty', i.qty)
                            order by i.id) filter (where i.id is not null), '[]') as items
            from orders o
            join dining_tables t on t.id = o.table_id
            left join order_items i on i.order_id = o.id
            where o.restaurant_id = ${rid} and o.created_at >= date_trunc('day', now())
            group by o.id, t.table_no
            order by o.created_at desc
            limit 100`;
      return json(res, 200, { orders: rows });
    }

    if (req.method === 'POST') {
      const { table, type = 'order', items = [], note = '' } = req.body || {};
      const idemKey = req.headers['idempotency-key'] || req.body?.idempotencyKey || null;

      // retried checkout? return the order we already wrote (client retries are safe)
      if (idemKey) {
        const [existing] = await sql`
          select id, code, created_at from orders
          where restaurant_id = ${rid} and idempotency_key = ${idemKey} limit 1`;
        if (existing) return json(res, 200, { order: existing, duplicate: true });
      }
      const tableNo = String(table || '').replace(/\D/g, '').padStart(2, '0');
      if (!tableNo) return json(res, 400, { error: 'table is required' });

      const [t] = await sql`
        select id, table_no from dining_tables
        where restaurant_id = ${rid} and table_no = ${tableNo} limit 1`;
      if (!t) return json(res, 404, { error: 'unknown table' });

      // Price comes from the database, never from the client payload.
      const ids = items.map(i => Number(i.itemId)).filter(Boolean);
      const priced = ids.length
        ? await sql`select id, name, price, is_water from menu_items
                    where restaurant_id = ${rid} and id = any(${ids}) and is_available = true`
        : [];
      if (type === 'order' && !priced.length) return json(res, 400, { error: 'no available items' });

      const lines = items.map(i => {
        const row = priced.find(p => p.id === Number(i.itemId));
        if (!row) return null;
        return { id: row.id, name: row.name, price: Number(row.price), qty: Math.max(1, Math.min(20, Number(i.qty) || 1)) };
      }).filter(Boolean);

      const [{ gst_rate }] = await sql`select gst_rate from restaurants where id = ${rid}`;
      const subtotal = lines.reduce((a, l) => a + l.price * l.qty, 0);
      // menu prices already include GST — the total is the line sum, tax is derived
      const tax = Math.round((subtotal * Number(gst_rate)) / (100 + Number(gst_rate)));
      const total = subtotal;

      const [{ next_code }] = await sql`
        select coalesce(max(regexp_replace(code, '\\D', '', 'g')::int), 1000) + 1 as next_code
        from orders where restaurant_id = ${rid}`;
      const code = `#${next_code}`;

      const [order] = await sql`
        insert into orders (restaurant_id, table_id, code, type, status, subtotal, tax, total, note, idempotency_key)
        values (${rid}, ${t.id}, ${code}, ${type}, 'new', ${subtotal}, ${tax}, ${total}, ${note}, ${idemKey})
        on conflict (restaurant_id, idempotency_key) where idempotency_key is not null
        do update set note = orders.note          -- no-op, just returns the winner of the race
        returning id, code, created_at`;

      for (const l of lines) {
        await sql`insert into order_items (order_id, menu_item_id, name_snapshot, price, qty)
                  values (${order.id}, ${l.id}, ${l.name}, ${l.price}, ${l.qty})`;
      }

      // ---- notifications ----
      const summary = type === 'bill'
        ? `Table ${tableNo} asked for the bill (${code}).`
        : type === 'water'
          ? `Table ${tableNo} requested a water bottle (${code}).`
          : `Table ${tableNo} · ${lines.map(l => `${l.qty}x ${l.name}`).join(', ')} · total Rs ${total.toFixed(0)}`;

      await notify({
        topic: type === 'bill' ? 'waiters' : 'kitchen',
        title: type === 'bill' ? `Bill requested · Table ${tableNo}` : `New order ${code} · Table ${tableNo}`,
        message: summary,
        priority: type === 'order' ? 'high' : 'default',
        tags: type === 'bill' ? ['receipt'] : type === 'water' ? ['droplet'] : ['bellhop']
      });
      if (type === 'order') {
        await notify({ topic: 'waiters', title: `Order ${code} ready to serve`, message: summary });
      }

      return json(res, 201, { order: { ...order, code, subtotal, tax, total, table: tableNo, items: lines } });
    }

    if (req.method === 'PATCH') {
      const { id, status } = req.body || {};
      if (!['new', 'preparing', 'ready', 'delivered', 'cancelled'].includes(status)) {
        return json(res, 400, { error: 'bad status' });
      }
      const [updated] = await sql`
        update orders
           set status = ${status},
               delivered_at = case when ${status} = 'delivered' then now() else delivered_at end
         where id = ${Number(id)} and restaurant_id = ${rid}
        returning id, code, status, delivered_at`;
      if (!updated) return json(res, 404, { error: 'order not found' });
      return json(res, 200, { order: updated });
    }

    res.setHeader('allow', 'GET, POST, PATCH');
    return json(res, 405, { error: 'method not allowed' });
  } catch (err) {
    console.error('orders', err);
    return json(res, 500, { error: 'server error' });
  }
}
