// ============================================================
// /api/menu
//   GET                          → public menu for the customer page
//   POST  (staff)                → create an item
//   PATCH { id, ...fields }      → edit price / description / availability
//   DELETE ?id=                  → remove an item
// ============================================================
import crypto from 'node:crypto';
import { sql, restaurantId, json } from './_db.js';
import { requireRole } from './_auth.js';
import { parseBody, queryOf, headerOf, roundMoney } from './_http.js';

const MAX_NAME = 120;
const MAX_DESC = 1000;
const MAX_TAG = 40;
const MAX_URL = 2048;
const MAX_PRICE = 99999999.99;
const MENU_CACHE = 'public, max-age=0, s-maxage=15, stale-while-revalidate=60';

function parsePrice(value) {
  if (typeof value === 'string' && value.trim() !== '') value = Number(value);
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < 0 || value > MAX_PRICE) return null;
  return roundMoney(value);
}

function parseName(value) {
  if (typeof value !== 'string') return null;
  const name = value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  if (!name || name.length > MAX_NAME) return null;
  return name;
}

function parseDescription(value) {
  if (value == null || value === '') return { ok: true, value: '' };
  if (typeof value !== 'string') return { ok: false };
  const desc = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ').trim();
  if (desc.length > MAX_DESC) return { ok: false };
  return { ok: true, value: desc };
}

function parseTag(value) {
  if (value == null || value === '') return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false };
  const tag = value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  if (tag.length > MAX_TAG) return { ok: false };
  return { ok: true, value: tag || null };
}

function parseImageUrl(value) {
  if (value == null || value === '') return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false };
  const raw = value.trim();
  if (!raw || raw.length > MAX_URL) return { ok: false };
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false };
    return { ok: true, value: u.toString() };
  } catch {
    return { ok: false };
  }
}

function parseCategoryId(value) {
  if (value == null || value === '') return { ok: true, value: null };
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) value = Number(value.trim());
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) return { ok: false };
  return { ok: true, value };
}

function parseSortOrder(value) {
  if (value == null || value === '') return { ok: true, value: 0 };
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) value = Number(value.trim());
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100000) {
    return { ok: false };
  }
  return { ok: true, value };
}

async function categoryExists(rid, catId) {
  if (catId == null) return true;
  const [row] = await sql`
    select id from categories where id = ${catId} and restaurant_id = ${rid} limit 1`;
  return Boolean(row);
}

function etagFor(body) {
  const hash = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 24);
  return `"${hash}"`;
}

function etagMatches(req, etag) {
  const header = headerOf(req, 'if-none-match');
  if (!header) return false;
  return header.split(',').map(v => v.trim().replace(/^W\//, '')).some(v => v === etag || v === '*');
}

export default async function handler(req, res) {
  try {
    const rid = await restaurantId();

    if (req.method === 'GET') {
      const [restaurant] = await sql`
        select slug, name, tagline, logo_url, menu_base_url,
               phone, whatsapp, address, locality, region, postal_code, country_code,
               latitude, longitude, instagram_url, maps_url, website_url
        from restaurants where id = ${rid} limit 1`;
      const cats = await sql`
        select id, name from categories where restaurant_id = ${rid} order by sort_order, id`;
      const items = await sql`
        select id, category_id, name, description, price, image_url, is_veg, is_available, is_water, tag, sort_order
        from menu_items where restaurant_id = ${rid} order by sort_order, id`;
      const menuBaseUrl = (restaurant && restaurant.menu_base_url) || null;
      const body = {
        categories: cats,
        items,
        restaurant: restaurant ? {
          slug: restaurant.slug,
          name: restaurant.name,
          tagline: restaurant.tagline,
          logoUrl: restaurant.logo_url,
          menuBaseUrl,
          phone: restaurant.phone || null,
          whatsapp: restaurant.whatsapp || null,
          address: restaurant.address || null,
          locality: restaurant.locality || null,
          region: restaurant.region || null,
          postalCode: restaurant.postal_code || null,
          countryCode: restaurant.country_code || null,
          geo: (restaurant.latitude != null && restaurant.longitude != null && Number.isFinite(Number(restaurant.latitude)) && Number.isFinite(Number(restaurant.longitude)))
            ? { lat: Number(restaurant.latitude), lng: Number(restaurant.longitude) }
            : null,
          links: {
            instagram: restaurant.instagram_url || null,
            maps: restaurant.maps_url || null,
            website: restaurant.website_url || null
          }
        } : null,
        settings: { taxRate: 5, taxInclusive: true, menuBaseUrl }
      };
      const etag = etagFor(body);
      const headers = { etag, 'cache-control': MENU_CACHE };
      if (etagMatches(req, etag)) {
        res.status(304);
        for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
        res.end();
        return;
      }
      return json(res, 200, body, headers);
    }

    const session = requireRole(req, ['staff', 'owner']);
    if (!session) return json(res, 401, { error: 'unauthorised' });
    if (session.restaurantId && session.restaurantId !== rid) {
      return json(res, 403, { error: 'forbidden' });
    }

    const body = parseBody(req);
    if (body === null) return json(res, 400, { error: 'bad json' });

    if (req.method === 'POST') {
      const name = parseName(body.name);
      if (!name) return json(res, 400, { error: 'name is required' });
      const price = parsePrice(body.price);
      if (price === null) return json(res, 400, { error: 'valid price is required' });
      const desc = parseDescription(body.description === undefined ? '' : body.description);
      if (!desc.ok) return json(res, 400, { error: 'bad description' });
      const cat = parseCategoryId(body.categoryId);
      if (!cat.ok || !(await categoryExists(rid, cat.value))) {
        return json(res, 400, { error: 'bad category' });
      }
      const img = parseImageUrl(body.imageUrl === undefined ? null : body.imageUrl);
      if (!img.ok) return json(res, 400, { error: 'bad image url' });
      const tag = parseTag(body.tag);
      if (!tag.ok) return json(res, 400, { error: 'bad tag' });
      const sort = parseSortOrder(body.sortOrder);
      if (!sort.ok) return json(res, 400, { error: 'bad sort order' });
      if (typeof body.isVeg !== 'undefined' && typeof body.isVeg !== 'boolean') {
        return json(res, 400, { error: 'bad isVeg' });
      }
      if (typeof body.isAvailable !== 'undefined' && typeof body.isAvailable !== 'boolean') {
        return json(res, 400, { error: 'bad isAvailable' });
      }
      if (typeof body.isWater !== 'undefined' && typeof body.isWater !== 'boolean') {
        return json(res, 400, { error: 'bad isWater' });
      }

      const [row] = await sql`
        insert into menu_items (restaurant_id, category_id, name, description, price, image_url,
                                is_veg, is_available, is_water, tag, sort_order)
        values (${rid}, ${cat.value}::int, ${name}, ${desc.value}, ${price},
                ${img.value}, ${body.isVeg !== false}, ${body.isAvailable !== false},
                ${body.isWater === true}, ${tag.value}, ${sort.value})
        returning *`;
      return json(res, 201, { item: row });
    }

    if (req.method === 'PATCH') {
      const rawId = body.id;
      const id = (typeof rawId === 'string' && /^\d+$/.test(rawId.trim())) ? Number(rawId.trim()) : rawId;
      if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
        return json(res, 400, { error: 'id is required' });
      }

      const has = key => Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined;

      let nameVal = null;
      if (has('name')) {
        nameVal = parseName(body.name);
        if (!nameVal) return json(res, 400, { error: 'name is required' });
      }
      let descVal = null;
      if (has('description')) {
        const parsed = parseDescription(body.description);
        if (!parsed.ok) return json(res, 400, { error: 'bad description' });
        descVal = parsed.value;
      }
      let priceVal = null;
      if (has('price')) {
        priceVal = parsePrice(body.price);
        if (priceVal === null) return json(res, 400, { error: 'bad price' });
      }
      let catVal = null;
      if (has('categoryId')) {
        const parsed = parseCategoryId(body.categoryId);
        if (!parsed.ok || !(await categoryExists(rid, parsed.value))) {
          return json(res, 400, { error: 'bad category' });
        }
        catVal = parsed.value;
      }
      let imgVal = null;
      if (has('imageUrl')) {
        const parsed = parseImageUrl(body.imageUrl);
        if (!parsed.ok) return json(res, 400, { error: 'bad image url' });
        imgVal = parsed.value;
      }
      let tagVal = null;
      if (has('tag')) {
        const parsed = parseTag(body.tag);
        if (!parsed.ok) return json(res, 400, { error: 'bad tag' });
        tagVal = parsed.value;
      }
      let sortVal = 0;
      if (has('sortOrder')) {
        const parsed = parseSortOrder(body.sortOrder);
        if (!parsed.ok) return json(res, 400, { error: 'bad sort order' });
        sortVal = parsed.value;
      }
      for (const flag of ['isVeg', 'isAvailable', 'isWater']) {
        if (has(flag) && typeof body[flag] !== 'boolean') {
          return json(res, 400, { error: 'bad ' + flag });
        }
      }

      const [row] = await sql`
        update menu_items set
          name         = case when ${has('name')} then ${nameVal}::text else name end,
          description  = case when ${has('description')} then ${descVal}::text else description end,
          price        = case when ${has('price')} then ${priceVal}::numeric else price end,
          category_id  = case when ${has('categoryId')} then ${catVal}::int else category_id end,
          image_url    = case when ${has('imageUrl')} then ${imgVal}::text else image_url end,
          is_veg       = case when ${has('isVeg')} then ${body.isVeg === true} else is_veg end,
          is_available = case when ${has('isAvailable')} then ${body.isAvailable === true} else is_available end,
          is_water     = case when ${has('isWater')} then ${body.isWater === true} else is_water end,
          tag          = case when ${has('tag')} then ${tagVal}::text else tag end,
          sort_order   = case when ${has('sortOrder')} then ${sortVal}::int else sort_order end
        where id = ${id} and restaurant_id = ${rid}
        returning *`;
      if (!row) return json(res, 404, { error: 'item not found' });
      return json(res, 200, { item: row });
    }

    if (req.method === 'DELETE') {
      const q = queryOf(req);
      const rawId = q.id;
      const id = (typeof rawId === 'string' && /^\d+$/.test(rawId.trim())) ? Number(rawId.trim()) : Number(rawId);
      if (!Number.isInteger(id) || id <= 0) return json(res, 400, { error: 'id is required' });
      const [row] = await sql`
        delete from menu_items where id = ${id} and restaurant_id = ${rid} returning id`;
      if (!row) return json(res, 404, { error: 'item not found' });
      return json(res, 200, { ok: true, id: row.id });
    }

    res.setHeader('allow', 'GET, POST, PATCH, DELETE');
    return json(res, 405, { error: 'method not allowed' });
  } catch (err) {
    console.error('menu', err);
    return json(res, 500, { error: 'server error' });
  }
}
