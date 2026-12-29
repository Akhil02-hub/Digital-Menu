// ============================================================
// /api/orders
//   GET   ?table=04&limit=50&since=<ms>&offset=0  → order list / live bill
//   POST  { table, type, items[] }                → customer checkout, then ntfy
//   PATCH { id, status }                          → staff moves the ticket along
// ============================================================
import crypto from 'node:crypto';
import { sql, restaurantId, json, BUSINESS_TZ } from './_db.js';
import { requireRole } from './_auth.js';
import { notify } from './_ntfy.js';
import { parseBody, queryOf, headerOf, normalizeTableNo, roundMoney } from './_http.js';
import { pruneIfDue } from './_retention.js';

const GST_RATE = 5;
const MAX_ITEMS = 50;
const MAX_QTY_PER_ITEM = 20;
const MAX_NOTE_LENGTH = 500;
const MAX_IDEM_LENGTH = 128;
const TABLE_RATE = Math.max(1, Number(process.env.TABLE_RATE) || 5);       // refill per second per table
const TABLE_BURST = Math.max(1, Number(process.env.TABLE_BURST) || 30);
const tableBuckets = new Map();

/** Best-effort per-table token bucket (warm serverless instances). */
function tableAllowed(table) {
  const ts = Date.now();
  let bucket = tableBuckets.get(table);
  if (!bucket) {
    if (tableBuckets.size > 5000) {
      for (const [key, value] of tableBuckets) {
        if (ts - value.ts > 60000) tableBuckets.delete(key);
      }
      if (tableBuckets.size > 5000) tableBuckets.clear();
    }
    bucket = { tokens: TABLE_BURST, ts };
    tableBuckets.set(table, bucket);
  }
  bucket.tokens = Math.min(TABLE_BURST, bucket.tokens + ((ts - bucket.ts) / 1000) * TABLE_RATE);
  bucket.ts = ts;
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}

const TRANSITIONS = {
  order: {
    new: ['preparing', 'cancelled'],
    preparing: ['ready', 'cancelled'],
    ready: ['delivered', 'cancelled'],
    delivered: [],
    cancelled: []
  },
  water: { new: ['delivered', 'cancelled'], delivered: [], cancelled: [] },
  bill: { new: ['delivered', 'cancelled'], delivered: [], cancelled: [] }
};

/** Shape DB rows into the camelCase contract the frontend/load tests use. */
function shapeOrder(o, opts = {}) {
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
  const table = o.table_no != null ? String(o.table_no) : (o.table != null ? String(o.table) : '');
  return {
    id: o.id,
    code: o.code,
    type: o.type,
    status: o.status,
    subtotal: Number(o.subtotal) || 0,
    tax: Number(o.tax) || 0,
    total: Number(o.total) || 0,
    note: opts.includeNote === false ? '' : (o.note || ''),
    table,
    table_no: o.table_no != null ? String(o.table_no) : undefined,
    items,
    created_at: o.created_at,
    createdAt: created,
    delivered_at: o.delivered_at || null,
    deliveredAt: delivered
  };
}

async function loadOrder(id, rid, includeNote = true) {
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
  return row ? shapeOrder(row, { includeNote }) : null;
}

function cleanNote(value) {
  if (value == null || value === '') return { ok: true, note: '' };
  if (typeof value !== 'string') return { ok: false };
  const note = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ').trim();
  if (note.length > MAX_NOTE_LENGTH) return { ok: false };
  return { ok: true, note };
}

function parseIdempotencyKey(req, body) {
  const raw = headerOf(req, 'idempotency-key') || (body && body.idempotencyKey) || null;
  if (raw == null || raw === '') return { ok: true, key: null };
  if (typeof raw !== 'string') return { ok: false };
  const key = raw.trim();
  if (!key || key.length > MAX_IDEM_LENGTH || !/^[A-Za-z0-9._:-]+$/.test(key)) return { ok: false };
  return { ok: true, key };
}

function parseQty(value) {
  if (value === undefined || value === null) return 1;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) value = Number(value.trim());
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  if (value < 1 || value > MAX_QTY_PER_ITEM) return null;
  return value;
}

function parseItemId(value) {
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) value = Number(value.trim());
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) return null;
  return value;
}

/** Canonical payload hash so a reused idempotency key with a different cart is rejected. */
function requestHash(table, type, note, lines) {
  const canonical = JSON.stringify({
    table,
    type,
    note,
    items: lines
      .map(l => ({ itemId: l.id, qty: l.qty }))
      .sort((a, b) => a.itemId - b.itemId)
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function isUniqueViolation(err) {
  return Boolean(err && err.code === '23505');
}

async function findByIdempotencyKey(rid, key) {
  const [existing] = await sql`
    select id, request_hash from orders
    where restaurant_id = ${rid} and idempotency_key = ${key} limit 1`;
  return existing || null;
}

export default async function handler(req, res) {
  try {
    const rid = await restaurantId();

    if (req.method === 'GET') {
      const q = queryOf(req);
      const session = requireRole(req, ['staff', 'owner']);
      // Opportunistic cleanup; reads still work if cleanup is temporarily unavailable.
      try {
        await pruneIfDue(rid);
      } catch (err) {
        console.error('orders retention', err);
      }
      if (session && session.restaurantId && session.restaurantId !== rid) {
        return json(res, 403, { error: 'forbidden' });
      }

      let tableNo = null;
      if (q.table != null && String(q.table).trim() !== '') {
        tableNo = normalizeTableNo(q.table);
        if (!tableNo) return json(res, 400, { error: 'bad table' });
      }

      // Staff/owner can read the full board; guests may only read one table's bill.
      if (!session && !tableNo) return json(res, 401, { error: 'unauthorised' });
      // An explicit table filter is validated for every caller: ?table=99 is a
      // 404 whether or not a staff cookie is present (it used to fall through to
      // an empty 200 board for signed-in users, hiding a mistyped table number).
      if (tableNo) {
        const [t] = await sql`
          select id from dining_tables
          where restaurant_id = ${rid} and table_no = ${tableNo} limit 1`;
        if (!t) return json(res, 404, { error: 'unknown table' });
      }

      let sinceMs = null;
      if (q.since != null && q.since !== '') {
        const parsed = Number(q.since);
        if (!Number.isFinite(parsed) || parsed < 0) return json(res, 400, { error: 'bad since' });
        if (parsed > 0) sinceMs = Math.floor(parsed);
      }

      let limit = Number(q.limit);
      if (!Number.isFinite(limit) || limit < 1) limit = 100;
      limit = Math.min(200, Math.floor(limit));
      let offset = Number(q.offset);
      if (!Number.isFinite(offset) || offset < 0) offset = 0;
      offset = Math.floor(offset);

      const rows = await sql`
        select o.id, o.code, o.type, o.status, o.total, o.subtotal, o.tax, o.created_at, o.delivered_at, o.note,
               t.table_no,
               count(*) over() as total_count,
               coalesce(json_agg(json_build_object(
                 'itemId', i.menu_item_id, 'name', i.name_snapshot, 'price', i.price, 'qty', i.qty
               ) order by i.id) filter (where i.id is not null), '[]') as items
        from orders o
        join dining_tables t on t.id = o.table_id
        left join order_items i on i.order_id = o.id
        where o.restaurant_id = ${rid}
          and (${tableNo}::text is null or t.table_no = ${tableNo}::text)
          and (${sinceMs}::bigint is not null
               or o.business_date = (timezone(${BUSINESS_TZ}, now()))::date)
          and (${sinceMs}::bigint is null
               or o.created_at >= to_timestamp(${sinceMs}::double precision / 1000))
        group by o.id, t.table_no
        order by o.created_at desc, o.id desc
        limit ${limit}::int offset ${offset}::int`;

      const total = rows.length ? Number(rows[0].total_count) || rows.length : 0;
      return json(res, 200, {
        orders: rows.map(r => shapeOrder(r, { includeNote: Boolean(session) })),
        total,
        limit,
        offset,
        serverTime: Date.now()
      });
    }

    if (req.method === 'POST') {
      const body = parseBody(req);
      if (body === null) return json(res, 400, { error: 'bad json' });

      const type = body.type === undefined ? 'order' : body.type;
      if (!['order', 'water', 'bill'].includes(type)) return json(res, 400, { error: 'bad type' });

      const tableNo = normalizeTableNo(body.table);
      if (!tableNo) return json(res, 400, { error: 'table is required' });

      const noteCheck = cleanNote(body.note);
      if (!noteCheck.ok) return json(res, 400, { error: 'bad note' });
      const note = noteCheck.note;

      const idem = parseIdempotencyKey(req, body);
      if (!idem.ok) return json(res, 400, { error: 'bad idempotency key' });
      const idemKey = idem.key;

      const rawItems = body.items;
      if (type === 'bill') {
        if (rawItems != null && (!Array.isArray(rawItems) || rawItems.length > 0)) {
          return json(res, 400, { error: 'bill request cannot include items' });
        }
      } else if (!Array.isArray(rawItems) || !rawItems.length) {
        return json(res, 400, { error: 'items required' });
      } else if (rawItems.length > MAX_ITEMS) {
        return json(res, 400, { error: 'too many items' });
      }

      const qtyById = new Map();
      if (type !== 'bill') {
        for (const raw of rawItems) {
          if (!raw || typeof raw !== 'object') return json(res, 400, { error: 'bad item' });
          const itemId = parseItemId(raw.itemId);
          const qty = parseQty(raw.qty);
          if (!itemId || qty == null) return json(res, 400, { error: 'bad item quantity' });
          const sum = (qtyById.get(itemId) || 0) + qty;
          if (sum > MAX_QTY_PER_ITEM) return json(res, 400, { error: 'quantity too high' });
          qtyById.set(itemId, sum);
        }
      }

      // Retried checkout? Return the full original order before touching the DB for pricing.
      let hash = null;
      if (idemKey) {
        const existing = await findByIdempotencyKey(rid, idemKey);
        if (existing) {
          // Compare against the canonical payload built from the stored request hash below.
          // We can only compute the hash once prices are irrelevant; build from input lines.
          const canonical = requestHash(tableNo, type, note, Array.from(qtyById, ([id, qty]) => ({ id, qty })));
          if (existing.request_hash && existing.request_hash !== canonical) {
            return json(res, 409, { error: 'idempotency key reused with a different payload' });
          }
          const order = await loadOrder(existing.id, rid);
          if (order) return json(res, 200, { order, duplicate: true });
        }
      }

      const [t] = await sql`
        select id, table_no from dining_tables
        where restaurant_id = ${rid} and table_no = ${tableNo} limit 1`;
      if (!t) return json(res, 404, { error: 'unknown table' });

      // Price comes from the database, never from the client payload.
      const ids = Array.from(qtyById.keys());
      const priced = ids.length
        ? await sql`select id, name, price, is_available, is_water from menu_items
                    where restaurant_id = ${rid} and id = any(${ids}::int[])`
        : [];

      const lines = [];
      for (const [itemId, qty] of qtyById) {
        const row = priced.find(p => Number(p.id) === itemId);
        if (!row || row.is_available === false) {
          return json(res, 400, { error: 'item unavailable' });
        }
        if (type === 'water' && !row.is_water) {
          return json(res, 400, { error: 'only water items can be requested as water' });
        }
        lines.push({ id: row.id, name: row.name, price: roundMoney(row.price), qty });
      }
      if (type !== 'bill' && !lines.length) return json(res, 400, { error: 'no available items' });

      const subtotal = roundMoney(lines.reduce((a, l) => a + l.price * l.qty, 0));
      // Menu prices are GST-inclusive: tax is the component already inside the total.
      const tax = Math.round((subtotal * GST_RATE) / (100 + GST_RATE));
      const total = subtotal;
      hash = requestHash(tableNo, type, note, lines);

      if (idemKey) {
        const existing = await findByIdempotencyKey(rid, idemKey);
        if (existing) {
          if (existing.request_hash && existing.request_hash !== hash) {
            return json(res, 409, { error: 'idempotency key reused with a different payload' });
          }
          return json(res, 200, { order: await loadOrder(existing.id, rid), duplicate: true });
        }
      }

      if (!tableAllowed(tableNo)) {
        res.setHeader('retry-after', '1');
        return json(res, 429, { error: 'too many orders for this table, slow down' });
      }

      // Code generation + header + items in one atomic statement. The code is
      // scoped to the restaurant's business day (Asia/Kolkata). The daily number
      // comes from order_counters: a single upsert that takes a row lock on the
      // day's counter, so N concurrent checkouts get N distinct numbers instead of
      // racing on max(code)+1 and tripping the unique index.
      let inserted = null;
      for (let attempt = 0; attempt < 6; attempt++) {
        try {
          const [row] = await sql`
            with day as (
              select (timezone(${BUSINESS_TZ}, now()))::date as business_date
            ), counter as (
              insert into order_counters (restaurant_id, business_date, last_code)
              select ${rid}, day.business_date,
                     coalesce((select max(substring(code from '[0-9]+')::int) from orders
                                where restaurant_id = ${rid} and business_date = day.business_date), 0) + 1
              from day
              on conflict (restaurant_id, business_date) do update
                set last_code = order_counters.last_code + 1
              returning last_code, business_date
            ), ins as (
              insert into orders (restaurant_id, table_id, code, business_date, type, status,
                                  subtotal, tax, total, note, idempotency_key, request_hash)
              select ${rid}, ${t.id}, '#' || counter.last_code, counter.business_date,
                     ${type}, 'new', ${subtotal}, ${tax}, ${total}, ${note}, ${idemKey}, ${hash}
              from counter
              on conflict (restaurant_id, idempotency_key) where idempotency_key is not null do nothing
              returning id, code, created_at
            ), items as (
              insert into order_items (order_id, menu_item_id, name_snapshot, price, qty)
              select ins.id, x.item_id, x.name, x.price, x.qty
              from ins
              cross join jsonb_to_recordset(${JSON.stringify(lines.map(l => ({ item_id: l.id, name: l.name, price: l.price, qty: l.qty })))}::jsonb)
                as x(item_id int, name text, price numeric, qty int)
              returning order_id
            )
            select ins.id, ins.code, ins.created_at from ins`;
          inserted = row || null;
          if (inserted) break;
          // ON CONFLICT DO NOTHING fired: another request with the same key won.
          if (idemKey) {
            const existing = await findByIdempotencyKey(rid, idemKey);
            if (existing) {
              if (existing.request_hash && existing.request_hash !== hash) {
                return json(res, 409, { error: 'idempotency key reused with a different payload' });
              }
              return json(res, 200, { order: await loadOrder(existing.id, rid), duplicate: true });
            }
          }
        } catch (err) {
          if (isUniqueViolation(err) && attempt < 5) {
            if (idemKey) {
              const existing = await findByIdempotencyKey(rid, idemKey);
              if (existing) {
                if (existing.request_hash && existing.request_hash !== hash) {
                  return json(res, 409, { error: 'idempotency key reused with a different payload' });
                }
                return json(res, 200, { order: await loadOrder(existing.id, rid), duplicate: true });
              }
            }
            continue;
          }
          throw err;
        }
      }
      if (!inserted) return json(res, 500, { error: 'could not create order' });

      // Awaited so serverless runtimes do not freeze before the request is sent;
      // notify() never throws, so a slow ntfy cannot fail the order.
      const summary = type === 'bill'
        ? `Table ${tableNo} asked for the bill (${inserted.code}).`
        : type === 'water'
          ? `Table ${tableNo} requested a water bottle (${inserted.code}).`
          : `Table ${tableNo} - ${lines.map(l => `${l.qty}x ${l.name}`).join(', ')} - total Rs ${total.toFixed(0)}`;
      try {
        await notify({
          topic: type === 'bill' ? 'waiters' : 'kitchen',
          title: type === 'bill'
            ? `Bill requested - Table ${tableNo}`
            : type === 'water'
              ? `Water requested ${inserted.code} - Table ${tableNo}`
              : `New order ${inserted.code} - Table ${tableNo}`,
          message: summary,
          priority: type === 'order' ? 'high' : 'default',
          tags: type === 'bill' ? ['receipt'] : type === 'water' ? ['droplet'] : ['bellhop']
        });
      } catch (err) {
        console.error('notify', err);
      }

      const createdMs = inserted.created_at instanceof Date
        ? inserted.created_at.getTime()
        : new Date(inserted.created_at || Date.now()).getTime();
      return json(res, 201, {
        order: {
          id: inserted.id,
          code: inserted.code,
          type,
          status: 'new',
          table: tableNo,
          table_no: tableNo,
          items: lines.map(l => ({ itemId: l.id, name: l.name, price: l.price, qty: l.qty })),
          subtotal, tax, total, note,
          created_at: inserted.created_at,
          createdAt: createdMs,
          delivered_at: null,
          deliveredAt: null
        }
      });
    }

    if (req.method === 'PATCH') {
      const session = requireRole(req, ['staff', 'owner']);
      if (!session) return json(res, 401, { error: 'unauthorised' });
      if (session.restaurantId && session.restaurantId !== rid) {
        return json(res, 403, { error: 'forbidden' });
      }
      const body = parseBody(req);
      if (body === null) return json(res, 400, { error: 'bad json' });
      const { id, status } = body;
      if (!['new', 'preparing', 'ready', 'delivered', 'cancelled'].includes(status)) {
        return json(res, 400, { error: 'bad status' });
      }
      const orderId = parseItemId(id);
      if (!orderId) return json(res, 400, { error: 'id is required' });

      const [current] = await sql`
        select id, type, status from orders
        where id = ${orderId} and restaurant_id = ${rid} limit 1`;
      if (!current) return json(res, 404, { error: 'order not found' });

      if (current.status === status) {
        return json(res, 200, { order: await loadOrder(orderId, rid) });
      }
      const allowed = (TRANSITIONS[current.type] || {})[current.status] || [];
      if (!allowed.includes(status)) {
        return json(res, 409, { error: 'invalid status transition' });
      }

      const [updated] = await sql`
        update orders
           set status = ${status},
               delivered_at = case when ${status} = 'delivered' then now() else null end
         where id = ${orderId} and restaurant_id = ${rid}
        returning id`;
      if (!updated) return json(res, 404, { error: 'order not found' });
      return json(res, 200, { order: await loadOrder(orderId, rid) });
    }

    res.setHeader('allow', 'GET, POST, PATCH');
    return json(res, 405, { error: 'method not allowed' });
  } catch (err) {
    console.error('orders', err);
    return json(res, 500, { error: 'server error' });
  }
}
