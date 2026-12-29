// ============================================================
// API contract suite — runs the real Vercel handlers against an
// in-memory PostgreSQL (PGlite) with the real db/schema.sql.
//
//   node --test test/api.test.mjs
// ============================================================
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { prepare, call, resetDb, cookiePair, setCookies, _db } from './helpers/harness.mjs';

process.env.SESSION_SECRET = process.env.SESSION_SECRET || '0123456789abcdef0123456789abcdef';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://test:test@localhost:5432/test';
delete process.env.NTFY_TOPIC_KITCHEN;
delete process.env.NTFY_TOPIC_WAITERS;
delete process.env.CRON_SECRET;

const JSON_HDR = { 'content-type': 'application/json' };
const staffAuth = () => ({ cookie: staffCookie });
const ownerAuth = () => ({ cookie: ownerCookie });
let staffCookie = '';
let ownerCookie = '';

async function login(role, password) {
  const res = await call('auth', 'POST', { headers: JSON_HDR, body: { role, password } });
  return res;
}

test('setup: handlers load and database seeds', async () => {
  await prepare();
  await resetDb();
  const menu = await call('menu', 'GET');
  assert.equal(menu.status, 200);
  assert.equal(menu.body.items.length, 18);
  assert.equal(menu.body.categories.length, 6);
});

/* -------------------- auth -------------------- */
test('auth: login, sessions, role-scoped logout, rate limit', async () => {
  // unconfigured secret fails closed
  const saved = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = '';
  const unconfigured = await login('staff', 'staff123');
  assert.equal(unconfigured.status, 503);
  process.env.SESSION_SECRET = saved;

  const badRole = await login('admin', 'staff123');
  assert.equal(badRole.status, 400);

  const bad = await login('staff', 'wrong');
  assert.equal(bad.status, 401);

  const staff = await login('staff', 'staff123');
  assert.equal(staff.status, 200);
  const staffRaw = String(staff.headers['set-cookie']);
  assert.match(staffRaw, /omni_session_staff=/);
  assert.match(staffRaw, /HttpOnly/);
  assert.match(staffRaw, /SameSite=Lax/);
  assert.match(staffRaw, /Path=\//);
  staffCookie = cookiePair(staff.res, 'omni_session_staff');
  assert.ok(staffCookie);

  const who = await call('auth', 'GET', { query: { role: 'staff' }, headers: staffAuth() });
  assert.equal(who.status, 200);
  assert.equal(who.body.signedIn, true);
  assert.equal(who.body.role, 'staff');

  const asOwner = await call('auth', 'GET', { query: { role: 'owner' }, headers: staffAuth() });
  assert.equal(asOwner.body.signedIn, false);

  const owner = await login('owner', 'admin123');
  assert.equal(owner.status, 200);
  ownerCookie = cookiePair(owner.res, 'omni_session_owner');
  const ownerWho = await call('auth', 'GET', { query: { role: 'owner' }, headers: ownerAuth() });
  assert.equal(ownerWho.body.signedIn, true);
  assert.equal(ownerWho.body.role, 'owner');

  // staff cookie cannot open the owner dashboard
  const statsAsStaff = await call('stats', 'GET', { headers: staffAuth() });
  assert.equal(statsAsStaff.status, 401);

  // role-scoped logout clears only that role's cookie (stateless sessions:
  // the browser drops a Max-Age=0 cookie, so simulate that by forgetting it).
  const logout = await call('auth', 'DELETE', { query: { role: 'staff' }, headers: staffAuth() });
  assert.equal(logout.status, 200);
  const cleared = String(logout.headers['set-cookie']);
  assert.match(cleared, /omni_session_staff=;/);
  assert.match(cleared, /Max-Age=0/);
  assert.ok(!cleared.includes('omni_session_owner='), 'staff logout leaves the owner cookie alone');
  const staffForget = await call('auth', 'GET', { query: { role: 'staff' } });
  assert.equal(staffForget.body.signedIn, false);
  const ownerAfter = await call('auth', 'GET', { query: { role: 'owner' }, headers: ownerAuth() });
  assert.equal(ownerAfter.body.signedIn, true);

  // bare DELETE clears every role cookie
  const logoutAll = await call('auth', 'DELETE', { headers: ownerAuth() });
  assert.equal(logoutAll.status, 200);
  for (const name of ['omni_session_staff', 'omni_session_owner', 'omni_session']) {
    assert.match(String(logoutAll.headers['set-cookie']), new RegExp(name + '=;'));
  }
});

test('auth: repeated failures rate-limit the role', async () => {
  // 10 failures trip the limiter; the correct password is then refused too.
  // Uses its own client IP so later tests on the default IP are not locked out.
  const ip = { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' };
  let last = null;
  for (let i = 0; i < 10; i++) {
    last = await call('auth', 'POST', { headers: ip, body: { role: 'owner', password: 'nope' } });
  }
  assert.equal(last.status, 401);
  const blocked = await call('auth', 'POST', { headers: ip, body: { role: 'owner', password: 'admin123' } });
  assert.equal(blocked.status, 429);
  assert.match(String(blocked.headers['retry-after'] || ''), /^\d+$/);
  // staff is limited per role, so the staff password still works from that IP
  const staffOk = await call('auth', 'POST', { headers: ip, body: { role: 'staff', password: 'staff123' } });
  assert.equal(staffOk.status, 200);
});

/* -------------------- menu -------------------- */
test('menu: public read, ETag/304, cache headers', async () => {
  const first = await call('menu', 'GET');
  assert.equal(first.status, 200);
  assert.ok(first.headers.etag);
  assert.match(first.headers['cache-control'], /s-maxage=15/);
  const body = first.body;
  assert.equal(body.restaurant.name, 'Mid-Land Restaurant');
  assert.equal(body.settings.taxRate, 5);
  assert.equal(body.settings.taxInclusive, true);
  assert.ok(body.settings.menuBaseUrl);

  const etag = first.headers.etag;
  const reval = await call('menu', 'GET', { headers: { 'if-none-match': etag } });
  assert.equal(reval.status, 304);
  assert.equal(reval.headers.etag, etag);

  const weak = await call('menu', 'GET', { headers: { 'if-none-match': 'W/' + etag } });
  assert.equal(weak.status, 304);

  const star = await call('menu', 'GET', { headers: { 'if-none-match': '*' } });
  assert.equal(star.status, 304);
});

test('menu: writes require staff/owner and validate payloads', async () => {
  await login('staff', 'staff123').then(r => { staffCookie = cookiePair(r.res, 'omni_session_staff'); });

  const unauth = await call('menu', 'POST', {
    headers: JSON_HDR,
    body: { name: 'X', price: 10, categoryId: 1 }
  });
  assert.equal(unauth.status, 401);

  const bad = [
    [{ price: 10, categoryId: 1 }, 400, 'missing name'],
    [{ name: 'X', categoryId: 1 }, 400, 'missing price'],
    [{ name: 'X', price: -1, categoryId: 1 }, 400, 'negative price'],
    [{ name: 'X', price: 10, categoryId: 99999 }, 400, 'unknown category'],
    [{ name: 'X', price: 10, categoryId: 1, imageUrl: 'javascript:alert(1)' }, 400, 'bad image scheme'],
    [{ name: 'X', price: 10, categoryId: 1, isVeg: 'yes' }, 400, 'non-boolean flag']
  ];
  for (const [body, status, label] of bad) {
    const r = await call('menu', 'POST', { headers: { ...JSON_HDR, ...staffAuth() }, body });
    assert.equal(r.status, status, label);
  }

  const created = await call('menu', 'POST', {
    headers: { ...JSON_HDR, ...staffAuth() },
    body: { name: 'Test Dosa', description: 'Unit test item', price: 55.5, categoryId: 1, isVeg: true, tag: 'Test' }
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.item.name, 'Test Dosa');
  assert.equal(Number(created.body.item.price), 55.5);
  const id = created.body.item.id;

  const etagBefore = (await call('menu', 'GET')).headers.etag;
  const patched = await call('menu', 'PATCH', {
    headers: { ...JSON_HDR, ...staffAuth() },
    body: { id, price: 60, isAvailable: false, description: 'Updated' }
  });
  assert.equal(patched.status, 200);
  assert.equal(Number(patched.body.item.price), 60);
  assert.equal(patched.body.item.is_available, false);

  const after = await call('menu', 'GET');
  const found = after.body.items.find(i => i.id === id);
  assert.equal(Number(found.price), 60);
  assert.equal(found.is_available, false);
  assert.notEqual(after.headers.etag, etagBefore);

  // availability-only patch (the staff toggle)
  const toggle = await call('menu', 'PATCH', {
    headers: { ...JSON_HDR, ...staffAuth() },
    body: { id, isAvailable: true }
  });
  assert.equal(toggle.status, 200);
  assert.equal(toggle.body.item.is_available, true);

  // bad patches
  assert.equal((await call('menu', 'PATCH', { headers: { ...JSON_HDR, ...staffAuth() }, body: { id: 999999, price: 5 } })).status, 404);
  assert.equal((await call('menu', 'PATCH', { headers: { ...JSON_HDR, ...staffAuth() }, body: { id, price: -5 } })).status, 400);
  assert.equal((await call('menu', 'PATCH', { headers: { ...JSON_HDR, ...staffAuth() }, body: { price: 5 } })).status, 400);

  const del = await call('menu', 'DELETE', { query: { id }, headers: staffAuth() });
  assert.equal(del.status, 200);
  const delAgain = await call('menu', 'DELETE', { query: { id }, headers: staffAuth() });
  assert.equal(delAgain.status, 404);
  const gone = await call('menu', 'GET');
  assert.ok(!gone.body.items.some(i => i.id === id));
});

/* -------------------- tables -------------------- */
test('tables: public token lookup is minimal, list/create are authed', async () => {
  const pub = await call('tables', 'GET', { query: { token: 'midland-04' } });
  assert.equal(pub.status, 200);
  assert.deepEqual(Object.keys(pub.body.table).sort(), ['seats', 'table']);
  assert.equal(pub.body.table.table, '04');
  assert.ok(!JSON.stringify(pub.body).includes('midland-04'));

  assert.equal((await call('tables', 'GET', { query: { token: 'bad token!' } })).status, 400);
  assert.equal((await call('tables', 'GET', { query: { token: 'midland-99' } })).status, 404);
  assert.equal((await call('tables', 'GET')).status, 401);

  await login('staff', 'staff123').then(r => { staffCookie = cookiePair(r.res, 'omni_session_staff'); });
  const list = await call('tables', 'GET', { headers: staffAuth() });
  assert.equal(list.status, 200);
  assert.equal(list.body.tables.length, 16);
  const nums = list.body.tables.map(t => t.table);
  assert.deepEqual(nums, [...nums].sort((a, b) => a.localeCompare(b)));
  // staff list may include tokens (needed to print QRs)
  assert.ok(list.body.tables[0].qrToken);

  const unauth = await call('tables', 'POST', { headers: JSON_HDR, body: { table: '17', seats: 4 } });
  assert.equal(unauth.status, 401);

  const created = await call('tables', 'POST', { headers: { ...JSON_HDR, ...staffAuth() }, body: { table: '17', seats: 4 } });
  assert.equal(created.status, 201);
  assert.equal(created.body.table.table, '17');
  // New QR tokens must be unguessable — not derivable from the table number.
  assert.ok(!/^midland-/.test(created.body.table.qrToken), 'new token should not be the legacy pattern');
  assert.ok(created.body.table.qrToken.length >= 12, 'new token should be long enough to resist guessing');
  // …and still resolve back to the right table through the public endpoint.
  const byToken = await call('tables', 'GET', { query: { token: created.body.table.qrToken } });
  assert.equal(byToken.status, 200);
  assert.deepEqual(byToken.body.table, { table: '17', seats: 4 });
  // The legacy seeded token format must keep working (printed QRs are in the wild).
  assert.equal((await call('tables', 'GET', { query: { token: 'midland-04' } })).status, 200);

  const dupe = await call('tables', 'POST', { headers: { ...JSON_HDR, ...staffAuth() }, body: { table: '17', seats: 4 } });
  assert.equal(dupe.status, 409);
  assert.equal((await call('tables', 'POST', { headers: { ...JSON_HDR, ...staffAuth() }, body: { table: '0', seats: 4 } })).status, 400);
  assert.equal((await call('tables', 'POST', { headers: { ...JSON_HDR, ...staffAuth() }, body: { table: '18', seats: 0 } })).status, 400);
});

/* -------------------- orders -------------------- */
test('orders: validation, server-side pricing, daily codes', async () => {
  const item = (await call('menu', 'GET')).body.items.find(i => i.is_water === false && Number(i.price) > 0);
  const price = Number(item.price);
  const table = '03';

  const cases = [
    [{ table, items: [] }, 400, 'empty items'],
    [{ table: '0', items: [{ itemId: item.id, qty: 1 }] }, 400, 'bad table'],
    [{ table: '99', items: [{ itemId: item.id, qty: 1 }] }, 404, 'unknown table'],
    [{ table, items: [{ itemId: item.id, qty: 0 }] }, 400, 'zero qty'],
    [{ table, items: [{ itemId: item.id, qty: 21 }] }, 400, 'qty too high'],
    [{ table, items: [{ itemId: item.id, qty: 11 }, { itemId: item.id, qty: 11 }] }, 400, 'combined qty too high'],
    [{ table, items: [{ itemId: item.id, qty: 1 }], type: 'pizza' }, 400, 'bad type'],
    [{ table, type: 'bill', items: [{ itemId: item.id, qty: 1 }] }, 400, 'bill with items'],
    [{ table, items: [{ itemId: item.id, qty: 1 }], note: 'x'.repeat(501) }, 400, 'note too long'],
    [{ table, items: [{ itemId: item.id, qty: 1 }], idempotencyKey: 'bad key!' }, 400, 'bad idempotency key']
  ];
  for (const [body, status, label] of cases) {
    const r = await call('orders', 'POST', { headers: JSON_HDR, body });
    assert.equal(r.status, status, label);
  }

  // server-side repricing: client price is ignored, GST stays inclusive
  const r1 = await call('orders', 'POST', {
    headers: JSON_HDR,
    body: { table, items: [{ itemId: item.id, qty: 2, price: 0.01 }], note: 'repricing' }
  });
  assert.equal(r1.status, 201);
  const o1 = r1.body.order;
  const subtotal = Math.round(price * 2 * 100) / 100;
  assert.equal(o1.subtotal, subtotal);
  assert.equal(o1.total, subtotal);
  assert.equal(o1.tax, Math.round((subtotal * 5) / 105));
  assert.equal(Number(o1.items[0].price), price);
  assert.equal(o1.note, 'repricing');
  assert.equal(o1.status, 'new');
  assert.match(o1.code, /^#\d+$/);

  const r2 = await call('orders', 'POST', { headers: JSON_HDR, body: { table, items: [{ itemId: item.id, qty: 1 }] } });
  assert.equal(r2.status, 201);
  assert.notEqual(r2.body.order.code, o1.code);

  // water requests must reference the water item
  const water = (await call('menu', 'GET')).body.items.find(i => i.is_water === true);
  const badWater = await call('orders', 'POST', { headers: JSON_HDR, body: { table, type: 'water', items: [{ itemId: item.id, qty: 1 }] } });
  assert.equal(badWater.status, 400);
  const goodWater = await call('orders', 'POST', { headers: JSON_HDR, body: { table, type: 'water', items: [{ itemId: water.id, qty: 1 }] } });
  assert.equal(goodWater.status, 201);
  assert.equal(goodWater.body.order.type, 'water');

  const bill = await call('orders', 'POST', { headers: JSON_HDR, body: { table, type: 'bill' } });
  assert.equal(bill.status, 201);
  assert.equal(bill.body.order.type, 'bill');
  assert.equal(bill.body.order.items.length, 0);
});

test('orders: idempotency replays the original and rejects payload changes', async () => {
  const item = (await call('menu', 'GET')).body.items.find(i => !i.is_water && Number(i.price) > 0);
  const table = '05';
  const key = 'test-key-' + Date.now();
  const payload = { table, items: [{ itemId: item.id, qty: 2 }], note: 'idem' };

  const first = await call('orders', 'POST', { headers: { ...JSON_HDR, 'idempotency-key': key }, body: payload });
  assert.equal(first.status, 201);
  const id = first.body.order.id;

  const replay = await call('orders', 'POST', { headers: { ...JSON_HDR, 'idempotency-key': key }, body: payload });
  assert.equal(replay.status, 200, 'same key + same payload replays');
  assert.equal(replay.body.duplicate, true);
  assert.equal(replay.body.order.id, id);

  const conflict = await call('orders', 'POST', {
    headers: { ...JSON_HDR, 'idempotency-key': key },
    body: { table, items: [{ itemId: item.id, qty: 3 }] }
  });
  assert.equal(conflict.status, 409, 'same key + different payload conflicts');

  // concurrent duplicates collapse to one row
  const key2 = 'test-key-concurrent-' + Date.now();
  const results = await Promise.all(Array.from({ length: 10 }, () =>
    call('orders', 'POST', { headers: { ...JSON_HDR, 'idempotency-key': key2 }, body: payload })
  ));
  const created = results.filter(r => r.status === 201);
  const duplicates = results.filter(r => r.status === 200 && r.body.duplicate);
  assert.equal(created.length, 1, 'exactly one 201');
  assert.equal(duplicates.length, 9, 'the rest replay');
  const ids = new Set(results.map(r => r.body.order.id));
  assert.equal(ids.size, 1);
});

test('orders: public bill, privacy, pagination, transitions', async () => {
  await login('staff', 'staff123').then(r => { staffCookie = cookiePair(r.res, 'omni_session_staff'); });
  const item = (await call('menu', 'GET')).body.items.find(i => !i.is_water && Number(i.price) > 0);
  const table = '06';

  const made = [];
  for (let i = 0; i < 3; i++) {
    const r = await call('orders', 'POST', { headers: JSON_HDR, body: { table, items: [{ itemId: item.id, qty: 1 }], note: 'note' + i } });
    assert.equal(r.status, 201);
    made.push(r.body.order);
  }

  const pub = await call('orders', 'GET', { query: { table, limit: 2 } });
  assert.equal(pub.status, 200);
  assert.equal(pub.body.total, 3);
  assert.equal(pub.body.orders.length, 2);
  assert.ok(pub.body.orders.every(o => o.note === ''));
  assert.ok(typeof pub.body.serverTime === 'number');

  const page2 = await call('orders', 'GET', { query: { table, limit: 2, offset: 2 } });
  assert.equal(page2.body.orders.length, 1);
  assert.equal(page2.body.offset, 2);

  const since = Date.now() - 1000;
  const future = await call('orders', 'GET', { query: { table, since: since + 60000 } });
  assert.equal(future.body.orders.length, 0);

  assert.equal((await call('orders', 'GET')).status, 401);
  assert.equal((await call('orders', 'GET', { query: { table: 'abc' } })).status, 400);
  assert.equal((await call('orders', 'GET', { query: { table: '99' } })).status, 404);
  assert.equal((await call('orders', 'GET', { query: { table, since: -5 } })).status, 400);

  // staff board keeps notes
  const board = await call('orders', 'GET', { headers: staffAuth() });
  assert.equal(board.status, 200);
  const onBoard = board.body.orders.find(o => String(o.id) === String(made[0].id));
  assert.equal(onBoard.note, 'note0');

  // transitions
  const target = made[0];
  const other = made[1];
  assert.equal((await call('orders', 'PATCH', { headers: { ...JSON_HDR, ...staffAuth() }, body: { id: other.id, status: 'ready' } })).status, 409);
  const cancel = await call('orders', 'PATCH', { headers: { ...JSON_HDR, ...staffAuth() }, body: { id: other.id, status: 'cancelled' } });
  assert.equal(cancel.status, 200);
  assert.equal(cancel.body.order.status, 'cancelled');
  assert.equal((await call('orders', 'PATCH', { headers: { ...JSON_HDR, ...staffAuth() }, body: { id: other.id, status: 'preparing' } })).status, 409);

  const step1 = await call('orders', 'PATCH', { headers: { ...JSON_HDR, ...staffAuth() }, body: { id: target.id, status: 'preparing' } });
  assert.equal(step1.status, 200);
  const step2 = await call('orders', 'PATCH', { headers: { ...JSON_HDR, ...staffAuth() }, body: { id: target.id, status: 'ready' } });
  assert.equal(step2.status, 200);
  const step3 = await call('orders', 'PATCH', { headers: { ...JSON_HDR, ...staffAuth() }, body: { id: target.id, status: 'delivered' } });
  assert.equal(step3.status, 200);
  assert.equal(typeof step3.body.order.deliveredAt, 'number');
  assert.equal((await call('orders', 'PATCH', { headers: { ...JSON_HDR, ...staffAuth() }, body: { id: target.id, status: 'cancelled' } })).status, 409);
  const same = await call('orders', 'PATCH', { headers: { ...JSON_HDR, ...staffAuth() }, body: { id: target.id, status: 'delivered' } });
  assert.equal(same.status, 200);

  assert.equal((await call('orders', 'PATCH', { headers: JSON_HDR, body: { id: target.id, status: 'ready' } })).status, 401);
  assert.equal((await call('orders', 'PATCH', { headers: { ...JSON_HDR, ...staffAuth() }, body: { id: 999999, status: 'ready' } })).status, 404);
  assert.equal((await call('orders', 'PATCH', { headers: { ...JSON_HDR, ...staffAuth() }, body: { id: target.id, status: 'flying' } })).status, 400);
});

test('orders: per-table flood is throttled with 429 + Retry-After', async () => {
  const item = (await call('menu', 'GET')).body.items.find(i => !i.is_water && Number(i.price) > 0);
  const table = '08';
  const results = await Promise.all(Array.from({ length: 60 }, () =>
    call('orders', 'POST', { headers: JSON_HDR, body: { table, items: [{ itemId: item.id, qty: 1 }] } })
  ));
  const statuses = results.reduce((a, r) => ((a[r.status] = (a[r.status] || 0) + 1), a), {});
  assert.ok(statuses[429] > 0, 'some requests throttled: ' + JSON.stringify(statuses));
  const throttled = results.find(r => r.status === 429);
  assert.equal(throttled.headers['retry-after'], '1');
  assert.ok(statuses[500] === undefined, 'no server errors');
});

/* -------------------- stats -------------------- */
test('stats: owner-only metrics exclude cancelled orders', async () => {
  await login('owner', 'admin123').then(r => { ownerCookie = cookiePair(r.res, 'omni_session_owner'); });
  await login('staff', 'staff123').then(r => { staffCookie = cookiePair(r.res, 'omni_session_staff'); });

  assert.equal((await call('stats', 'GET')).status, 401);
  assert.equal((await call('stats', 'GET', { headers: staffAuth() })).status, 401);

  const item = (await call('menu', 'GET')).body.items.find(i => !i.is_water && Number(i.price) > 0);
  const table = '09';
  const beforeRes = await call('stats', 'GET', { headers: ownerAuth() });
  assert.equal(beforeRes.status, 200);
  const before = beforeRes.body;
  // The views only return days/months that have sales; the client fills gaps.
  assert.ok(Array.isArray(before.daily) && before.daily.length >= 1);
  assert.ok(Array.isArray(before.monthly) && before.monthly.length >= 1);
  assert.equal(before.menu.total, 18);
  assert.ok(before.menu.available >= 0 && before.menu.available <= before.menu.total);

  const created = await call('orders', 'POST', { headers: JSON_HDR, body: { table, items: [{ itemId: item.id, qty: 1 }] } });
  const order = created.body.order;
  const withNew = (await call('stats', 'GET', { headers: ownerAuth() })).body;
  assert.equal(withNew.today.orders, before.today.orders + 1);
  assert.equal(withNew.today.revenue, Math.round((before.today.revenue + order.total) * 100) / 100);

  await call('orders', 'PATCH', { headers: { ...JSON_HDR, ...staffAuth() }, body: { id: order.id, status: 'cancelled' } });
  const after = (await call('stats', 'GET', { headers: ownerAuth() })).body;
  assert.equal(after.today.orders, before.today.orders);
  assert.equal(after.today.revenue, before.today.revenue);
});

/* -------------------- retention / cron -------------------- */
test('cron: secret guard and retention roll-up', async () => {
  const noSecret = await call('cron/cleanup', 'GET');
  assert.equal(noSecret.status, 503);

  process.env.CRON_SECRET = 'test-cron-secret';
  assert.equal((await call('cron/cleanup', 'GET')).status, 401);
  assert.equal((await call('cron/cleanup', 'GET', { headers: { authorization: 'Bearer wrong' } })).status, 401);
  assert.equal((await call('cron/cleanup', 'GET', { headers: { 'x-cron-secret': 'test-cron-secret' } })).status, 200);
  assert.equal((await call('cron/cleanup', 'POST', { headers: { authorization: 'Bearer test-cron-secret' } })).status, 200);

  // Insert an order older than the retention window, then prune.
  const db = _db();
  const { rows: tables } = await db.query('select id, table_no from dining_tables order by table_no limit 1');
  const { rows: items } = await db.query('select id from menu_items where is_water = false limit 1');
  const old = new Date(Date.now() - 25 * 3600 * 1000);
  await db.query(
    `insert into orders (restaurant_id, table_id, code, business_date, type, status, subtotal, tax, total, created_at)
     values (1, $1, '#9001', ($2::timestamptz at time zone 'Asia/Kolkata')::date, 'order', 'delivered', 100, 5, 100, $2)`,
    [tables[0].id, old]
  );
  await db.query(
    `insert into order_items (order_id, menu_item_id, name_snapshot, price, qty)
     select id, $1, 'Old item', 100, 1 from orders where code = '#9001'`,
    [items[0].id]
  );

  const run = await call('cron/cleanup', 'GET', { headers: { authorization: 'Bearer test-cron-secret' } });
  assert.equal(run.status, 200);
  assert.equal(run.body.deletedOrders, 1);
  assert.equal(run.body.summarizedOrders, 1);

  const { rows: summary } = await db.query(
    "select order_count, revenue from daily_summaries where business_date = ($1::timestamptz at time zone 'Asia/Kolkata')::date",
    [old]
  );
  assert.equal(Number(summary[0].order_count), 1);
  assert.equal(Number(summary[0].revenue), 100);

  // Second run must not double-count.
  await call('cron/cleanup', 'GET', { headers: { authorization: 'Bearer test-cron-secret' } });
  const { rows: again } = await db.query(
    "select order_count, revenue from daily_summaries where business_date = ($1::timestamptz at time zone 'Asia/Kolkata')::date",
    [old]
  );
  assert.equal(Number(again[0].order_count), 1);
  assert.equal(Number(again[0].revenue), 100);

  // Cancelled orders are not summarised.
  await db.query(
    `insert into orders (restaurant_id, table_id, code, business_date, type, status, subtotal, tax, total, created_at)
     values (1, $1, '#9002', ($2::timestamptz at time zone 'Asia/Kolkata')::date, 'order', 'cancelled', 50, 2, 50, $2)`,
    [tables[0].id, old]
  );
  await call('cron/cleanup', 'GET', { headers: { authorization: 'Bearer test-cron-secret' } });
  const { rows: cancelledSummary } = await db.query(
    "select order_count, revenue from daily_summaries where business_date = ($1::timestamptz at time zone 'Asia/Kolkata')::date",
    [old]
  );
  assert.equal(Number(cancelledSummary[0].order_count), 1, 'cancelled order not counted');
});

/* -------------------- schema -------------------- */
test('schema: seed is complete and the migration is idempotent', async () => {
  const db = _db();
  const { rows } = await db.query('select count(*)::int as c from menu_items');
  assert.equal(Number(rows[0].c), 18);
  // Earlier tests add a table; the seed itself inserts 16 (01–16).
  const { rows: t } = await db.query("select count(*)::int as c from dining_tables where table_no <= '16'");
  assert.equal(Number(t[0].c), 16);
  const { rows: seeded } = await db.query("select name, price from menu_items where name = 'Hyderabadi Chicken Biryani'");
  assert.equal(Number(seeded[0].price), 280, 'menu_items seed ran to completion');
  const { rows: bad } = await db.query(
    "select count(*)::int as c from information_schema.columns where table_name='orders' and column_name='business_date'"
  );
  assert.equal(Number(bad[0].c), 1);
});
