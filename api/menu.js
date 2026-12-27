// ============================================================
// /api/menu
//   GET                          → public menu for the customer page
//   POST  (staff)                → create an item
//   PATCH { id, ...fields }      → edit price / description / availability
//   DELETE ?id=                  → remove an item
// ============================================================
import { sql, restaurantId, json } from './_db.js';
import { requireRole } from './_auth.js';
import { parseBody, queryOf } from './_http.js';

export default async function handler(req, res) {
  try {
    const rid = await restaurantId();

    if (req.method === 'GET') {
      const cats = await sql`
        select id, name from categories where restaurant_id = ${rid} order by sort_order, id`;
      const items = await sql`
        select id, category_id, name, description, price, image_url, is_veg, is_available, is_water, tag
        from menu_items where restaurant_id = ${rid} order by sort_order, id`;
      res.setHeader('cache-control', 's-maxage=15, stale-while-revalidate=60');
      return json(res, 200, { categories: cats, items });
    }

    const session = await requireRole(req, ['staff', 'owner']);
    if (!session) return json(res, 401, { error: 'unauthorised' });

    const body = parseBody(req);
    if (body === null) return json(res, 400, { error: 'bad json' });

    if (req.method === 'POST') {
      const { name, description = '', price, categoryId, imageUrl = null, isVeg = true, isAvailable = true, tag = null } = body;
      const numericPrice = Number(price);
      if (!name || !Number.isFinite(numericPrice) || numericPrice < 0) {
        return json(res, 400, { error: 'name and a valid price are required' });
      }
      const catId = categoryId === null || categoryId === undefined || categoryId === '' ? null : Number(categoryId);
      if (catId !== null && !Number.isFinite(catId)) return json(res, 400, { error: 'bad category' });
      const [row] = await sql`
        insert into menu_items (restaurant_id, category_id, name, description, price, image_url, is_veg, is_available, tag)
        values (${rid}, ${catId}, ${name}, ${description}, ${numericPrice}, ${imageUrl || null}, ${!!isVeg}, ${!!isAvailable}, ${tag || null})
        returning *`;
      return json(res, 201, { item: row });
    }

    if (req.method === 'PATCH') {
      const { id, name, description, price, categoryId, imageUrl, isVeg, isAvailable, tag } = body;
      const itemId = Number(id);
      if (!id || !Number.isFinite(itemId)) return json(res, 400, { error: 'id is required' });
      if (price !== undefined && (!Number.isFinite(Number(price)) || Number(price) < 0)) {
        return json(res, 400, { error: 'bad price' });
      }
      const catId = categoryId === undefined || categoryId === null || categoryId === ''
        ? null : Number(categoryId);
      if (categoryId !== undefined && categoryId !== null && categoryId !== '' && !Number.isFinite(catId)) {
        return json(res, 400, { error: 'bad category' });
      }

      // One statement, so the returned row is always the final state.
      // image_url and tag clear on an explicit null/empty string.
      const [row] = await sql`
        update menu_items set
          name         = coalesce(${name ?? null}, name),
          description  = coalesce(${description ?? null}, description),
          price        = coalesce(${price !== undefined ? Number(price) : null}, price),
          category_id  = case when ${categoryId !== undefined} then ${catId} else category_id end,
          image_url    = case when ${imageUrl !== undefined} then ${imageUrl || null} else image_url end,
          is_veg       = coalesce(${isVeg ?? null}, is_veg),
          is_available = coalesce(${isAvailable ?? null}, is_available),
          tag          = case when ${tag !== undefined} then ${tag || null} else tag end
        where id = ${itemId} and restaurant_id = ${rid}
        returning *`;
      if (!row) return json(res, 404, { error: 'item not found' });
      return json(res, 200, { item: row });
    }

    if (req.method === 'DELETE') {
      const q = queryOf(req);
      const itemId = Number(q.id);
      if (!q.id || !Number.isFinite(itemId)) return json(res, 400, { error: 'id is required' });
      await sql`delete from menu_items where id = ${itemId} and restaurant_id = ${rid}`;
      return json(res, 200, { ok: true });
    }

    res.setHeader('allow', 'GET, POST, PATCH, DELETE');
    return json(res, 405, { error: 'method not allowed' });
  } catch (err) {
    console.error('menu', err);
    return json(res, 500, { error: 'server error' });
  }
}
