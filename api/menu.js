// ============================================================
// /api/menu
//   GET                          → public menu for the customer page
//   POST  (staff)                → create an item
//   PATCH { id, ...fields }      → edit price / description / availability
//   DELETE ?id=                  → remove an item
// ============================================================
import { sql, restaurantId, json } from './_db.js';
import { requireRole } from './_auth.js';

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

    if (req.method === 'POST') {
      const { name, description = '', price, categoryId, imageUrl = null, isVeg = true, isAvailable = true, tag = null } = req.body || {};
      if (!name || !(price >= 0)) return json(res, 400, { error: 'name and price are required' });
      const [row] = await sql`
        insert into menu_items (restaurant_id, category_id, name, description, price, image_url, is_veg, is_available, tag)
        values (${rid}, ${categoryId || null}, ${name}, ${description}, ${price}, ${imageUrl}, ${isVeg}, ${isAvailable}, ${tag})
        returning *`;
      return json(res, 201, { item: row });
    }

    if (req.method === 'PATCH') {
      const { id, name, description, price, categoryId, imageUrl, isVeg, isAvailable, tag } = req.body || {};
      if (!id) return json(res, 400, { error: 'id is required' });

      const [row] = await sql`
        update menu_items set
          name         = coalesce(${name ?? null}, name),
          description  = coalesce(${description ?? null}, description),
          price        = coalesce(${price ?? null}, price),
          category_id  = coalesce(${categoryId ?? null}, category_id),
          is_veg       = coalesce(${isVeg ?? null}, is_veg),
          is_available = coalesce(${isAvailable ?? null}, is_available),
          tag          = coalesce(${tag ?? null}, tag)
        where id = ${Number(id)} and restaurant_id = ${rid}
        returning *`;
      if (!row) return json(res, 404, { error: 'item not found' });

      // image_url and tag are cleared with an explicit null, not coalesced away
      if (imageUrl !== undefined) {
        await sql`update menu_items set image_url = ${imageUrl || null}
                   where id = ${Number(id)} and restaurant_id = ${rid}`;
      }
      if (tag !== undefined) {
        await sql`update menu_items set tag = ${tag || null}
                   where id = ${Number(id)} and restaurant_id = ${rid}`;
      }
      return json(res, 200, { item: row });
    }

    if (req.method === 'DELETE') {
      await sql`delete from menu_items where id = ${Number(req.query.id)} and restaurant_id = ${rid}`;
      return json(res, 200, { ok: true });
    }

    res.setHeader('allow', 'GET, POST, PATCH, DELETE');
    return json(res, 405, { error: 'method not allowed' });
  } catch (err) {
    console.error('menu', err);
    return json(res, 500, { error: 'server error' });
  }
}
