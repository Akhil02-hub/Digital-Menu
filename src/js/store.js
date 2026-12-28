/* ============================================================
   Omni.sitee · data layer
   ------------------------------------------------------------
   Demo build: persists to localStorage so every panel (customer,
   staff, admin) shares one live dataset in the browser.

   Production swap: replace the bodies of the methods below with
   fetch() calls to the Vercel functions in /api, which read and
   write Neon PostgreSQL. The method signatures are already the
   shape of the REST contract (see README + api/*.js).
   ============================================================ */
(function () {
  'use strict';

  var KEY = 'omni.menu.v3';
  var OPEN_BILL_WINDOW = 4 * 60 * 60 * 1000;   // a table's open bill = orders from the last 4 hours
  var CUR = '\u20B9';

  /* ---------- seed menu ---------- */
  /* Mid-Land Restaurant, Kodad — highway dine-in on the Hyderabad–Vijayawada road.
     Breakfast, biryani, cold-pressed curries, Chinese and fresh bakery. */
  var CATEGORIES = [
    { id: 'breakfast', name: 'Breakfast' },
    { id: 'starters',  name: 'Starters' },
    { id: 'biryani',   name: 'Biryani' },
    { id: 'curries',   name: 'Curries & Rice' },
    { id: 'beverages', name: 'Beverages' },
    { id: 'desserts',  name: 'Desserts' }
  ];

  var SEED_ITEMS = [
    { id: 1,  name: 'Idli & Vada Sambar', desc: 'Three steamed idlis, one medu vada, sambar and coconut chutney.', price: 70,  category: 'breakfast', img: 'idli_vada', veg: true, available: true, tag: 'All-day' },
    { id: 2,  name: 'Masala Dosa', desc: 'Crisp dosa, potato masala, chutney and sambar.', price: 90,  category: 'breakfast', img: 'masala_dosa', veg: true, available: true },
    { id: 3,  name: 'Chicken 65', desc: 'Crisp fried chicken, curry leaf, green chilli.', price: 240, category: 'starters', img: 'chicken_65', veg: false, available: true, tag: 'Most loved' },
    { id: 4,  name: 'Paneer Tikka', desc: 'Charred cottage cheese, bell peppers, mint chutney.', price: 220, category: 'starters', img: 'paneer_tikka', veg: true, available: true },
    { id: 5,  name: 'Chicken Manchurian', desc: 'Indo-Chinese classic, glossy sauce, spring onion.', price: 230, category: 'starters', img: 'chicken_manchurian', veg: false, available: true },
    { id: 6,  name: 'Tandoori Chicken (Half)', desc: 'Clay-oven chicken, charred spice crust, lemon and onion.', price: 320, category: 'starters', img: 'tandoori_chicken', veg: false, available: true },
    { id: 7,  name: 'Margherita Pizza', desc: 'Nine-inch hand-stretched base, mozzarella, basil.', price: 180, category: 'starters', img: 'margherita_pizza', veg: true, available: true },
    { id: 8,  name: 'Hyderabadi Chicken Biryani', desc: 'Dum-cooked basmati, saffron, fried onion, boiled egg.', price: 280, category: 'biryani', img: 'chicken_biryani', veg: false, available: true, tag: 'Signature' },
    { id: 9,  name: 'Mutton Dum Biryani', desc: 'Slow-cooked mutton, long-grain rice, raita on the side.', price: 340, category: 'biryani', img: 'mutton_biryani', veg: false, available: true },
    { id: 10, name: 'Veg Dum Biryani', desc: 'Layered basmati, garden vegetables, warm spice.', price: 200, category: 'biryani', img: 'paneer_biryani', veg: true, available: true },
    { id: 11, name: 'Paneer Butter Masala', desc: 'Tomato-cashew gravy, paneer, butter naan alongside.', price: 230, category: 'curries', img: 'paneer_butter_masala', veg: true, available: true },
    { id: 12, name: 'Dal Makhani', desc: 'Black lentils simmered overnight, finished with cream.', price: 210, category: 'curries', img: 'dal_makhani', veg: true, available: true },
    { id: 13, name: 'Veg Fried Rice', desc: 'Wok-tossed rice, carrot, beans, spring onion.', price: 180, category: 'curries', img: 'veg_fried_rice', veg: true, available: true },
    { id: 14, name: 'Cold Coffee', desc: 'Double espresso, cold milk, cocoa dust.', price: 100, category: 'beverages', img: 'cold_coffee', veg: true, available: true },
    { id: 15, name: 'Fresh Lime Soda', desc: 'Lime, soda, mint. Sweet or salted.', price: 60,  category: 'beverages', img: 'lime_soda', veg: true, available: true },
    { id: 16, name: 'Chilled Water Bottle', desc: '1 litre packaged drinking water, served chilled.', price: 20,  category: 'beverages', img: 'water_bottle', veg: true, available: true, water: true },
    { id: 17, name: 'Chocolate Brownie', desc: 'Warm brownie, vanilla ice cream, chocolate sauce.', price: 120, category: 'desserts', img: 'brownie', veg: true, available: true },
    { id: 18, name: 'Gulab Jamun', desc: 'Two warm jamuns in cardamom syrup, pistachio.', price: 80,  category: 'desserts', img: 'gulab_jamun', veg: true, available: true }
  ];

  var TABLES = [];
  for (var i = 1; i <= 16; i++) TABLES.push({ table: (i < 10 ? '0' : '') + i, seats: i <= 10 ? 4 : 6 });

  var RESTAURANT = {
    name: 'Mid-Land Restaurant',
    short: 'Mid-Land',
    logoMark: 'ML',
    tagline: 'Kodad · Hyderabad\u2013Vijayawada Highway',
    address: 'Survey No. 587/7, Y-Junction Bypass, Narasimhapuram, Kodad, Suryapet \u2013 508206',
    hours: '6:00 AM \u2013 11:00 PM',
    welcome: 'Highway favourites, served hot.',
    hero: 'Dum biryani, cold-pressed curries, all-day breakfast and fresh bakery \u2014 right on the highway.',
    rating: '4.8',
    reviews: '2,024',
    upi: 'midland.kodad@upi',
    links: {
      maps: 'https://www.google.com/maps/search/?api=1&query=Mid-Land+Restaurant+Kodad+Telangana',
      instagram: 'https://www.instagram.com/explore/search/keyword/?q=midland%20restaurant%20kodad',
      website: 'https://midlandrestaurant.in/'
    }
  };

  // Menu prices are what the guest pays: 5 % GST is already inside them, so an
  // order total is simply the sum of the line prices. `taxPart()` recovers the
  // tax component for the owner's reports — it is never added on top again.
  var SETTINGS = { taxRate: 5, taxInclusive: true, serviceChargeRate: 0, currency: CUR, menuBaseUrl: 'https://mid-land-menu.vercel.app/' };
  function taxPart(subtotal, rate) {
    var r = Number(rate == null ? SETTINGS.taxRate : rate) || 0;
    return Math.round((subtotal * r) / (100 + r));
  }

  /* ---------- storage ---------- */
  var memory = null;
  function read() {
    if (memory) return memory;
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) { memory = JSON.parse(raw); return memory; }
    } catch (e) { /* private mode */ }
    memory = seed();
    write(memory);
    return memory;
  }
  function write(db) {
    memory = db;
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {}
    emit('change', db);
  }

  /* ---------- seed history (deterministic) ---------- */
  function rnd(seed) {
    var s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  }
  function seed() {
    var r = rnd(20261226);
    var now = Date.now();
    var orders = [];
    var code = 1000;

    // Trading history, aligned to month boundaries so the owner charts are honest:
    // day-level detail from the 1st of the month two months back, then monthly
    // aggregates for the months before that.
    var today = new Date();
    var histStart = new Date(today.getFullYear(), today.getMonth() - 2, 1);
    var daysBack = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()) - histStart) / 86400000);

    for (var d = daysBack; d >= 0; d--) {
      var day = new Date(histStart.getTime() + (daysBack - d) * 86400000);
      var weekday = day.getDay();
      var weekendBoost = (weekday === 0 || weekday === 6) ? 9 : 0;
      var count = Math.round(33 + r() * 8 + weekendBoost);
      for (var k = 0; k < count; k++) {
        var lineCount = 1 + Math.floor(r() * 3);
        var items = [];
        var subtotal = 0;
        for (var j = 0; j < lineCount; j++) {
          var it = SEED_ITEMS[Math.floor(r() * SEED_ITEMS.length)];
          var qty = 1 + Math.floor(r() * 2);
          if (items.some(function (x) { return x.itemId === it.id; })) continue;
          items.push({ itemId: it.id, name: it.name, price: it.price, qty: qty });
          subtotal += it.price * qty;
        }
        if (!items.length) continue;
        var hour = 12 + Math.floor(r() * 10);
        var stamp = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, Math.floor(r() * 60)).getTime();
        // today's trading history must never sit in the future (it would leak into live bills)
        if (d === 0) {
          var dayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
          var elapsed = Math.max(now - dayStart - 60000, 60000);
          stamp = dayStart + Math.floor(r() * elapsed);
        }
        var tax = taxPart(subtotal);
        orders.push({
          id: 'seed-' + (code++),
          code: '#' + code,
          table: TABLES[Math.floor(r() * TABLES.length)].table,
          type: 'order',
          items: items,
          subtotal: subtotal,
          tax: tax,
          total: subtotal,
          status: 'delivered',
          createdAt: stamp,
          deliveredAt: stamp + 22 * 60000
        });
      }
    }

    // live service — things the staff panel can actually work through
    function live(minAgo, table, list, status) {
      var items = list.map(function (p) {
        var it = SEED_ITEMS.filter(function (x) { return x.id === p[0]; })[0];
        return { itemId: it.id, name: it.name, price: it.price, qty: p[1] };
      });
      var subtotal = items.reduce(function (a, b) { return a + b.price * b.qty; }, 0);
      var tax = taxPart(subtotal);
      return {
        id: 'live-' + code, code: '#' + (++code), table: table, type: 'order',
        items: items, subtotal: subtotal, tax: tax,
        total: subtotal,
        status: status, createdAt: now - minAgo * 60000, deliveredAt: null
      };
    }
    orders.push(live(2, '04', [[8, 1], [16, 2]], 'new'));
    orders.push(live(6, '07', [[4, 1], [7, 1], [14, 2]], 'new'));
    orders.push(live(11, '02', [[3, 2], [12, 1]], 'preparing'));
    orders.push(live(18, '09', [[9, 1], [15, 1]], 'preparing'));
    orders.push(live(26, '11', [[17, 2], [14, 1]], 'ready'));
    orders.push(live(41, '05', [[8, 2]], 'delivered'));

    // an open water request + bill request so the panels start alive
    orders.push({
      id: 'live-water', code: '#' + (++code), table: '07', type: 'water',
      items: [{ itemId: 16, name: 'Chilled Water Bottle', price: 20, qty: 1 }],
      subtotal: 20, tax: 1, total: 20, status: 'new', createdAt: now - 4 * 60000, deliveredAt: null
    });
    orders.push({
      id: 'live-bill', code: '#' + (++code), table: '11', type: 'bill',
      items: [], subtotal: 0, tax: 0, total: 0, status: 'new', createdAt: now - 8 * 60000, deliveredAt: null
    });

    var monthHistory = {};
    for (var m = 5; m >= 3; m--) {
      var ms = new Date(today.getFullYear(), today.getMonth() - m, 1);
      var base = 505000 + (5 - m) * 27000 + Math.round(r() * 22000);
      monthHistory[ms.getFullYear() + '-' + (ms.getMonth() + 1)] = {
        revenue: base,
        orders: Math.round(base / (520 + r() * 90))
      };
    }

    return {
      monthHistory: monthHistory,
      restaurant: RESTAURANT,
      settings: SETTINGS,
      categories: CATEGORIES,
      items: SEED_ITEMS.slice(),
      tables: TABLES.slice(),
      orders: orders,
      notifications: [],
      counter: code + 1
    };
  }

  /* ---------- events ---------- */
  var listeners = {};
  function on(evt, fn) { (listeners[evt] = listeners[evt] || []).push(fn); }
  function emit(evt, payload) {
    (listeners[evt] || []).forEach(function (fn) { try { fn(payload); } catch (e) { console.error(e); } });
  }
  window.addEventListener('storage', function (e) {
    if (e.key === KEY) { memory = null; emit('change', read()); }
  });

  /* ---------- helpers ---------- */
  function money(n) {
    var v = Math.round(Number(n) || 0);
    return CUR + v.toLocaleString('en-IN');
  }
  function itemImage(item) {
    if (!item) return '';
    if (item.image) return item.image;
    return (window.FOOD_IMAGES && window.FOOD_IMAGES[item.img]) || '';
  }
  function fallbackSVG() {
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#EFEAE0"/><stop offset="1" stop-color="#DFD7C6"/></linearGradient></defs><rect width="640" height="480" fill="url(#g)"/><g fill="#B9B0A0" font-family="Georgia,serif" font-size="26" text-anchor="middle"><text x="320" y="248">Mid-Land Restaurant</text></g></svg>'
    );
  }
  function todayStats() {
    var db = read();
    var start = new Date(); start.setHours(0, 0, 0, 0);
    var s = start.getTime();
    var todays = db.orders.filter(function (o) { return o.type === 'order' && o.createdAt >= s; });
    var revenue = todays.reduce(function (a, o) { return a + o.total; }, 0);
    return { revenue: revenue, count: todays.length, orders: todays };
  }

  /* ---------- API shape adapters ---------- */
  var tableCache = {};
  var apiStats = null;

  function normalizeOrder(o) {
    if (!o) return null;
    var table = o.table != null ? o.table : (o.table_no != null ? o.table_no : '');
    var created = typeof o.createdAt === 'number' ? o.createdAt
      : (o.created_at ? new Date(o.created_at).getTime()
        : (o.createdAt ? new Date(o.createdAt).getTime() : Date.now()));
    var delivered = typeof o.deliveredAt === 'number' ? o.deliveredAt
      : (o.delivered_at ? new Date(o.delivered_at).getTime()
        : (o.deliveredAt ? new Date(o.deliveredAt).getTime() : null));
    var items = (o.items || []).map(function (l) {
      return {
        itemId: l.itemId != null ? l.itemId : l.menu_item_id,
        name: l.name != null ? l.name : l.name_snapshot,
        price: Number(l.price) || 0,
        qty: Number(l.qty) || 0
      };
    });
    return {
      id: o.id,
      code: o.code,
      table: String(table),
      type: o.type || 'order',
      status: o.status || 'new',
      items: items,
      subtotal: Number(o.subtotal) || 0,
      tax: Number(o.tax) || 0,
      total: Number(o.total) || 0,
      note: o.note || '',
      createdAt: Number.isFinite(created) ? created : Date.now(),
      deliveredAt: Number.isFinite(delivered) ? delivered : null
    };
  }

  function mapApiItem(i) {
    var seed = SEED_ITEMS.filter(function (s) { return s.name === i.name; })[0];
    var rawCat = i.category_id != null ? i.category_id : i.category;
    return {
      id: i.id,
      name: i.name,
      desc: i.description != null ? i.description : (i.desc || ''),
      price: Number(i.price) || 0,
      category: rawCat == null ? '' : String(rawCat),
      img: seed ? seed.img : i.img,
      image: i.image_url || i.image || '',
      veg: i.is_veg != null ? !!i.is_veg : (i.veg !== false),
      available: i.is_available != null ? !!i.is_available : (i.available !== false),
      water: i.is_water != null ? !!i.is_water : !!i.water,
      tag: i.tag || null
    };
  }

  /* ---------------------------------------------------------------
     Transport
     ---------------------------------------------------------------
     mode 'local'  → the demo build: writes to localStorage, shared by
                     the three pages in the same browser.
     mode 'api'    → POST /api/orders on Vercel. The build sets
                     window.OMNI_API = true when it ships the API build.

     Both modes go through Omni.submitOrder(), so the customer page never
     knows the difference and gets the same retry behaviour either way.
     --------------------------------------------------------------- */
  var TRANSPORT = {
    mode: (typeof window !== 'undefined' && window.OMNI_API) ? 'api' : 'local',
    base: (typeof window !== 'undefined' && window.OMNI_API_BASE) || '',
    timeout: 9000,
    attempts: 3
  };
  var PENDING_KEY = 'omni.pending.v1';
  var PENDING_MAX_ATTEMPTS = 5;
  var PENDING_MAX_AGE = 12 * 60 * 60 * 1000;
  var flushInFlight = null;

  function uuid() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return 'k-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  /** fetch with a hard timeout and exponential backoff on 429/5xx/network */
  function apiFetch(path, options, attempt, maxAttempts) {
    attempt = attempt || 1;
    maxAttempts = maxAttempts || TRANSPORT.attempts;
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, TRANSPORT.timeout);
    var opts = Object.assign({}, options);
    if (ctrl) opts.signal = ctrl.signal;

    return fetch(TRANSPORT.base + path, opts).then(function (res) {
      clearTimeout(timer);
      if (res.ok) return res.json();
      var retryable = res.status === 429 || res.status === 408 || res.status >= 500;
      var err = new Error('HTTP ' + res.status);
      err.status = res.status;
      err.retryable = retryable;
      throw err;
    }).catch(function (err) {
      clearTimeout(timer);
      var canRetry = attempt < maxAttempts && (err.retryable !== false);
      if (!canRetry) throw err;
      var wait = 250 * Math.pow(2, attempt - 1) + Math.random() * 120;
      return new Promise(function (r) { setTimeout(r, wait); }).then(function () {
        return apiFetch(path, options, attempt + 1, maxAttempts);
      });
    });
  }

  function readPending() {
    try { return JSON.parse(localStorage.getItem(PENDING_KEY) || '[]'); } catch (e) { return []; }
  }
  function writePending(list) {
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(list.slice(-20))); } catch (e) {}
  }
  function queuePending(payload, key) {
    var list = readPending().filter(function (x) { return x.key !== key; });
    list.push({ key: key, payload: payload, at: Date.now(), attempts: 0 });
    writePending(list.slice(-20));
  }
  function prunePending(list) {
    var now = Date.now();
    return list.filter(function (x) {
      var attempts = x.attempts || 0;
      return attempts < PENDING_MAX_ATTEMPTS && (now - (x.at || 0)) < PENDING_MAX_AGE;
    });
  }

  /* ---------- public API ---------- */
  var Omni = {
    CUR: CUR,
    money: money,
    taxPart: taxPart,
    itemImage: itemImage,
    fallbackSVG: fallbackSVG,
    on: on,

    restaurant: function () { return read().restaurant; },
    settings: function () { return read().settings; },
    categories: function () { return read().categories; },
    tables: function () { return read().tables; },
    items: function () { return read().items; },
    item: function (id) {
      return read().items.filter(function (x) { return String(x.id) === String(id); })[0] || null;
    },
    waterItem: function () { return read().items.filter(function (x) { return x.water; })[0] || null; },

    saveItem: function (patch) {
      var db = read();
      var isNew = !patch.id;
      if (!isNew) {
        db.items = db.items.map(function (x) { return String(x.id) === String(patch.id) ? Object.assign({}, x, patch) : x; });
      } else {
        patch.id = Math.max.apply(null, db.items.map(function (x) { return Number(x.id) || 0; }).concat([0])) + 1;
        db.items.push(patch);
      }
      write(db); emit('menu', db.items);
      if (TRANSPORT.mode === 'api') {
        var payload = {
          name: patch.name,
          description: patch.desc != null ? patch.desc : '',
          price: Number(patch.price) || 0,
          categoryId: Number(patch.category) || null,
          imageUrl: patch.image ? patch.image : null,
          isVeg: patch.veg !== false,
          isAvailable: patch.available !== false,
          tag: patch.tag || null
        };
        var opts;
        if (isNew) {
          opts = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) };
        } else {
          opts = { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.assign({ id: Number(patch.id) }, payload)) };
        }
        apiFetch('/api/menu', opts).then(function () { return Omni.refresh(false); })
          .catch(function (err) { console.error('saveItem', err); Omni.refresh(false); });
      }
      return patch;
    },
    deleteItem: function (id) {
      var db = read();
      db.items = db.items.filter(function (x) { return String(x.id) !== String(id); });
      write(db); emit('menu', db.items);
      if (TRANSPORT.mode === 'api' && Number.isFinite(Number(id))) {
        apiFetch('/api/menu?id=' + encodeURIComponent(id), { method: 'DELETE' })
          .then(function () { return Omni.refresh(false); })
          .catch(function (err) { console.error('deleteItem', err); Omni.refresh(false); });
      }
    },
    setAvailability: function (id, available) {
      var db = read();
      db.items = db.items.map(function (x) { return String(x.id) === String(id) ? Object.assign({}, x, { available: !!available }) : x; });
      write(db); emit('menu', db.items);
      if (TRANSPORT.mode === 'api' && Number.isFinite(Number(id))) {
        apiFetch('/api/menu', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: Number(id), isAvailable: !!available })
        }).then(function () { return Omni.refresh(false); })
          .catch(function (err) { console.error('setAvailability', err); Omni.refresh(false); });
      }
    },

    addTable: function (num) {
      var db = read();
      var digits = String(num == null ? '' : num).replace(/\D/g, '');
      var n = Number(digits);
      if (!digits || !Number.isFinite(n) || n < 1 || n > 99) return null;
      var t = ('0' + n).slice(-2);
      if (db.tables.some(function (x) { return x.table === t; })) return null;
      db.tables.push({ table: t, seats: 4 });
      db.tables.sort(function (a, b) { return a.table.localeCompare(b.table); });
      write(db); emit('menu', db.items);
      return t;
    },

    orders: function () {
      return read().orders.slice().sort(function (a, b) { return b.createdAt - a.createdAt; });
    },
    ordersForTable: function (table, sinceMs) {
      var since = sinceMs || 0;
      return read().orders
        .filter(function (o) { return o.table === table && o.type === 'order' && o.createdAt >= since; })
        .sort(function (a, b) { return a.createdAt - b.createdAt; });
    },
    openRequests: function (table) {
      var t = String(table);
      if (TRANSPORT.mode === 'api') {
        return (tableCache[t] || []).filter(function (o) { return String(o.table) === t && o.type !== 'order' && o.status === 'new'; });
      }
      return read().orders.filter(function (o) { return String(o.table) === t && o.type !== 'order' && o.status === 'new'; });
    },

    /**
     * The live bill for one table.
     * Demo mode reads the shared local dataset; API mode asks the server
     * (GET /api/orders?table=) so the guest sees the kitchen's real record.
     * Always resolves to a chronological array of food orders.
     */
    getTableBill: function (table, limit, sinceMs) {
      var t = String(table);
      // an "open bill" is the current visit, not the whole history of the table
      var since = Number(sinceMs) || (Date.now() - OPEN_BILL_WINDOW);
      var keep = function (list) {
        return (list || [])
          .filter(function (o) {
            return String(o.table) === t && (o.type || 'order') === 'order' &&
              o.status !== 'cancelled' && Number(o.createdAt) >= since;
          })
          .sort(function (a, b) { return a.createdAt - b.createdAt; });
      };
      if (TRANSPORT.mode === 'api') {
        return apiFetch('/api/orders?table=' + encodeURIComponent(t) + '&limit=' + (limit || 50))
          .then(function (res) {
            var rows = (res.orders || res.items || []).map(normalizeOrder).filter(Boolean);
            tableCache[t] = rows;
            return keep(rows);
          });
      }
      return Promise.resolve(keep(read().orders));
    },

    /* create an order / request ticket */
    createOrder: function (payload) {
      var db = read();
      var items = (payload.items || []).map(function (l) {
        return { itemId: l.itemId, name: l.name, price: l.price, qty: l.qty };
      });
      var subtotal = items.reduce(function (a, b) { return a + b.price * b.qty; }, 0);
      var tax = taxPart(subtotal, db.settings.taxRate);
      var order = {
        id: 'o-' + Date.now() + '-' + Math.floor(Math.random() * 999),
        code: '#' + (db.counter++),
        table: payload.table,
        type: payload.type || 'order',
        items: items,
        subtotal: subtotal,
        tax: tax,
        total: subtotal,
        status: 'new',
        note: payload.note || '',
        createdAt: Date.now(),
        deliveredAt: null
      };
      db.orders.push(order);
      db.counter = db.counter;
      write(db); emit('orders', order); emit('newOrder', order);
      return order;
    },
    setStatus: function (id, status) {
      var db = read();
      var target = null;
      db.orders = db.orders.map(function (o) {
        if (String(o.id) !== String(id)) return o;
        target = Object.assign({}, o, { status: status, deliveredAt: status === 'delivered' ? Date.now() : o.deliveredAt });
        return target;
      });
      write(db); emit('orders', target);
      if (TRANSPORT.mode === 'api' && target) {
        var body = { id: target.id, status: status };
        apiFetch('/api/orders', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body)
        }).then(function () { return Omni.refresh(true, false); })
          .catch(function (err) { console.error('setStatus', err); Omni.refresh(true, false); });
      }
      return target;
    },
    requestWater: function (table) {
      var w = Omni.waterItem() || {};
      var payload = { table: table, type: 'water', items: [{ itemId: w.id, name: 'Chilled Water Bottle', price: w.price || 20, qty: 1 }] };
      if (TRANSPORT.mode === 'api') return Omni.submitOrder(payload);
      return Omni.createOrder(payload);
    },
    requestBill: function (table) {
      var payload = { table: table, type: 'bill', items: [] };
      if (TRANSPORT.mode === 'api') return Omni.submitOrder(payload);
      return Omni.createOrder(payload);
    },


    /** Single entry point for checkout: idempotent, retried, never loses the cart. */
    submitOrder: function (payload) {
      var key = payload.idempotencyKey || uuid();
      var body = Object.assign({}, payload, { idempotencyKey: key });

      if (TRANSPORT.mode === 'api') {
        return apiFetch('/api/orders', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': key },
          body: JSON.stringify(body)
        }).then(function (res) {
          Omni.flushPending();
          return res.order;
        }).catch(function (err) {
          // Only queue transport/5xx failures; validation errors (4xx) won't succeed on retry.
          if (err && (err.status === undefined || err.status === 408 || err.status === 429 || err.status >= 500)) {
            queuePending(body, key);
          }
          throw err;
        });
      }

      // demo mode — same contract, resolved asynchronously so the UI states are identical
      return new Promise(function (resolve, reject) {
        setTimeout(function () {
          try {
            var stripped = Object.assign({}, body);
            delete stripped.idempotencyKey;
            resolve(Omni.createOrder(stripped));
          } catch (e) { reject(e); }
        }, 240);
      });
    },

    /** Retry anything that failed while the guest was offline.
       * Bounded: each entry gets a small number of attempts across page loads,
       * and a flush cannot start while another one is running. This keeps a
       * broken API from turning every boot into an order-retry storm. */
    flushPending: function () {
      if (TRANSPORT.mode !== 'api') return Promise.resolve(0);
      if (flushInFlight) return flushInFlight;

      var list = prunePending(readPending());
      writePending(list);
      if (!list.length) return Promise.resolve(0);

      var sent = 0;
      flushInFlight = list.reduce(function (chain, item) {
        return chain.then(function () {
          return apiFetch('/api/orders', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'idempotency-key': item.key },
            body: JSON.stringify(item.payload)
          }, 1, 1).then(function () {
            sent++;
            writePending(readPending().filter(function (x) { return x.key !== item.key; }));
          }).catch(function () {
            var attempts = (item.attempts || 0) + 1;
            if (attempts >= PENDING_MAX_ATTEMPTS) {
              writePending(readPending().filter(function (x) { return x.key !== item.key; }));
              console.warn('Dropping pending order after ' + attempts + ' attempts:', item.key);
            } else {
              writePending(readPending().map(function (x) {
                return x.key === item.key ? Object.assign({}, x, { attempts: attempts }) : x;
              }));
            }
          });
        });
      }, Promise.resolve()).then(function () {
        flushInFlight = null;
        return sent;
      }, function (err) {
        flushInFlight = null;
        throw err;
      });
      return flushInFlight;
    },
    pendingCount: function () { return readPending().length; },
    mode: function () { return TRANSPORT.mode; },

    /* ---------- server refresh (production API mode) ----------
       Reads stay synchronous from the in-memory cache; this method pulls the
       latest menu / orders / stats from /api and emits the usual events so the
       pages re-render through their existing listeners. */
    refresh: function (includeOrders, includeStats) {
      if (TRANSPORT.mode !== 'api') return Promise.resolve();
      var db = read();
      var jobs = [];
      jobs.push(apiFetch('/api/menu').then(function (res) {
        if (res && Array.isArray(res.categories)) {
          db.categories = res.categories.map(function (c) {
            return { id: String(c.id), name: c.name };
          });
        }
        if (res && Array.isArray(res.items)) {
          db.items = res.items.map(mapApiItem);
        }
        write(db);
        emit('menu', db.items);
      }));
      if (includeOrders) {
        jobs.push(apiFetch('/api/orders?limit=200').then(function (res) {
          db.orders = (res && res.orders ? res.orders : []).map(normalizeOrder).filter(Boolean);
          write(db);
          emit('orders', null);
        }));
      }
      if (includeStats) {
        jobs.push(apiFetch('/api/stats').then(function (res) {
          apiStats = res;
          write(db);
        }));
      }
      return Promise.all(jobs).then(function () {
        return true;
      }, function (err) {
        console.error('refresh', err);
        return false;
      });
    },

    /* ---------- metrics ---------- */
    stats: function () {
      var db = read();
      var now = new Date();
      var dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      var monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
      if (TRANSPORT.mode === 'api' && apiStats && apiStats.today) {
        var s = apiStats;
        var dayKey = function (d) {
          return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
        };
        var dailyMap = {};
        (s.daily || []).forEach(function (d) {
          var k = String(d.day || '').slice(0, 10);
          dailyMap[k] = { revenue: Number(d.revenue) || 0, orders: Number(d.order_count != null ? d.order_count : d.orders) || 0 };
        });
        var series = [];
        for (var di = 13; di >= 0; di--) {
          var dd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - di);
          var hit = dailyMap[dayKey(dd)] || { revenue: 0, orders: 0 };
          series.push({
            date: dd,
            label: dd.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
            short: dd.getDate(),
            revenue: Math.round(hit.revenue * 100) / 100,
            orders: hit.orders
          });
        }
        var monthMap = {};
        (s.monthly || []).forEach(function (m) {
          var k = String(m.month || '').slice(0, 7);
          monthMap[k] = { revenue: Number(m.revenue) || 0, orders: Number(m.order_count != null ? m.order_count : m.orders) || 0 };
        });
        var months = [];
        for (var mi = 5; mi >= 0; mi--) {
          var md = new Date(now.getFullYear(), now.getMonth() - mi, 1);
          var mk = md.getFullYear() + '-' + ('0' + (md.getMonth() + 1)).slice(-2);
          var mh = monthMap[mk] || { revenue: 0, orders: 0 };
          months.push({
            label: md.toLocaleDateString('en-IN', { month: 'short' }),
            revenue: Math.round(mh.revenue * 100) / 100,
            orders: mh.orders
          });
        }
        var apiTodayRev = Number(s.today.revenue) || 0;
        var apiTodayOrders = Number(s.today.orders) || 0;
        var apiMonthRev = Number((s.month || {}).revenue) || 0;
        var apiMonthOrders = Number((s.month || {}).orders) || 0;
        var menuTotal = s.menu ? Number(s.menu.total) || db.items.length : db.items.length;
        var menuAvail = s.menu ? Number(s.menu.available) || 0 : db.items.filter(function (x) { return x.available; }).length;
        var lastWeekRev = series.length >= 8 ? series[7].revenue : 0;
        return {
          todayRevenue: apiTodayRev,
          todayOrders: apiTodayOrders,
          monthRevenue: apiMonthRev,
          monthOrders: apiMonthOrders,
          avgOrder: apiTodayOrders ? apiTodayRev / apiTodayOrders : 0,
          menuCount: menuTotal,
          availableCount: menuAvail,
          unavailableCount: Math.max(0, menuTotal - menuAvail),
          lastWeekRevenue: lastWeekRev,
          openOrders: db.orders.filter(function (o) { return o.type === 'order' && o.status !== 'delivered' && o.status !== 'cancelled'; }).length,
          series: series,
          months: months,
          statusCounts: ['new', 'preparing', 'ready', 'delivered'].reduce(function (acc, st) {
            acc[st] = db.orders.filter(function (o) { return o.type === 'order' && o.status === st; }).length;
            return acc;
          }, {})
        };
      }
      var paid = db.orders.filter(function (o) { return o.type === 'order'; });
      var today = paid.filter(function (o) { return o.createdAt >= dayStart; });
      var month = paid.filter(function (o) { return o.createdAt >= monthStart; });
      var revenue = function (arr) { return arr.reduce(function (a, b) { return a + b.total; }, 0); };

      // 14-day series
      var series = [];
      for (var d = 13; d >= 0; d--) {
        var s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d);
        var e = s.getTime() + 86400000;
        var dayOrders = paid.filter(function (o) { return o.createdAt >= s.getTime() && o.createdAt < e; });
        series.push({
          date: s,
          label: s.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
          short: s.getDate(),
          revenue: Math.round(revenue(dayOrders) * 100) / 100,
          orders: dayOrders.length
        });
      }
      var months = [];
      for (var m = 5; m >= 0; m--) {
        var ms = new Date(now.getFullYear(), now.getMonth() - m, 1);
        var me = new Date(now.getFullYear(), now.getMonth() - m + 1, 1);
        var mo = paid.filter(function (o) { return o.createdAt >= ms.getTime() && o.createdAt < me.getTime(); });
        var mRev = Math.round(revenue(mo) * 100) / 100;
        var mCount = mo.length;
        var agg = (db.monthHistory || {})[ms.getFullYear() + '-' + (ms.getMonth() + 1)];
        if (!mCount && agg) { mRev = agg.revenue; mCount = agg.orders; }
        months.push({
          label: ms.toLocaleDateString('en-IN', { month: 'short' }),
          revenue: mRev,
          orders: mCount
        });
      }

      // compare with the same weekday last week — weekends otherwise distort the delta
      var lwStart = dayStart - 7 * 86400000;
      var lastWeek = revenue(paid.filter(function (o) { return o.createdAt >= lwStart && o.createdAt < lwStart + 86400000; }));

      return {
        todayRevenue: revenue(today),
        todayOrders: today.length,
        monthRevenue: revenue(month),
        monthOrders: month.length,
        avgOrder: today.length ? revenue(today) / today.length : 0,
        menuCount: db.items.length,
        availableCount: db.items.filter(function (x) { return x.available; }).length,
        unavailableCount: db.items.filter(function (x) { return !x.available; }).length,
        lastWeekRevenue: lastWeek,
        openOrders: db.orders.filter(function (o) { return o.type === 'order' && o.status !== 'delivered'; }).length,
        series: series,
        months: months,
        statusCounts: ['new', 'preparing', 'ready', 'delivered'].reduce(function (acc, s) {
          acc[s] = db.orders.filter(function (o) { return o.type === 'order' && o.status === s; }).length;
          return acc;
        }, {})
      };
    },

    /* ---------- notifications (ntfy mirror) ---------- */
    pushNotification: function (n) {
      var db = read();
      db.notifications.unshift(Object.assign({ at: Date.now() }, n));
      db.notifications = db.notifications.slice(0, 40);
      write(db); emit('notification', n);
    },
    notifications: function () { return read().notifications; },

    reset: function () {
      memory = null;
      try { localStorage.removeItem(KEY); } catch (e) {}
      write(seed()); emit('menu', read().items); emit('orders', null);
    },

    /* ---------- auth (demo) ----------
       Real deployment: POST /api/auth with the password; the server
       compares it to a bcrypt hash stored in Neon and returns an
       HttpOnly session cookie. Never ship hashes to the browser. */
    HASHES: {
      staff: '10176e7b7b24d317acfcf8d2064cfd2f24e154f7b5a96603077d5ef813d6a6b6',
      admin: '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9'
    },
    sha256: function (text) {
      if (!(window.crypto && window.crypto.subtle)) return Promise.resolve(null);
      var enc = new TextEncoder().encode(text);
      return window.crypto.subtle.digest('SHA-256', enc).then(function (buf) {
        return Array.prototype.map.call(new Uint8Array(buf), function (b) {
          return ('0' + b.toString(16)).slice(-2);
        }).join('');
      }).catch(function () { return null; });
    },
    verify: function (role, password) {
      var self = this;
      if (TRANSPORT.mode === 'api') {
        var apiRole = (role === 'admin' || role === 'owner') ? 'owner' : 'staff';
        return apiFetch('/api/auth', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ role: apiRole, password: password })
        }).then(function () { return true; })
          .catch(function (err) {
            if (err && err.status !== 401) console.error('auth', err);
            return false;
          });
      }
      var plain = { staff: 'staff123', admin: 'admin123' };
      return self.sha256(password).then(function (hash) {
        if (hash) return hash === self.HASHES[role];
        return password === plain[role]; // non-secure-context fallback (file:// only)
      });
    },
    session: function (role) {
      try { return sessionStorage.getItem('omni.session.' + role) === '1'; } catch (e) { return false; }
    },
    login: function (role) {
      try { sessionStorage.setItem('omni.session.' + role, '1'); } catch (e) {}
    },
    logout: function (role) {
      try { sessionStorage.removeItem('omni.session.' + role); } catch (e) {}
      if (TRANSPORT.mode === 'api') {
        try { fetch(TRANSPORT.base + '/api/auth', { method: 'DELETE' }).catch(function () {}); } catch (e) {}
      }
    }
  };

  window.Omni = Omni;
})();
