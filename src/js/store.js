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
  var OPEN_BILL_WINDOW = 6 * 60 * 60 * 1000;   // a table's open bill = the current visit (6h, see README)
  var ORDER_RETENTION_MS = 24 * 60 * 60 * 1000; // keep individual orders for 24 hours only
  var SUMMARY_RETENTION_DAYS = 400;             // compact per-day totals (orders + revenue)
  var NOTIFICATIONS_MAX = 20;
  var CUR = '\u20B9';
  var IST_OFFSET_MS = 330 * 60 * 1000;         // Asia/Kolkata, no DST

  /* ---------- business-day helpers (Asia/Kolkata) ---------- */
  function istParts(ms) {
    var d = new Date((ms == null ? Date.now() : ms) + IST_OFFSET_MS);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() };
  }
  function dayKey(ms) {
    var p = istParts(ms);
    return p.y + '-' + ('0' + (p.m + 1)).slice(-2) + '-' + ('0' + p.d).slice(-2);
  }
  function dayStartMs(ms) {
    var p = istParts(ms);
    return Date.UTC(p.y, p.m, p.d) - IST_OFFSET_MS;
  }
  function monthKey(ms) {
    var p = istParts(ms);
    return p.y + '-' + ('0' + (p.m + 1)).slice(-2);
  }
  function safeHttpUrl(url) {
    if (typeof url !== 'string') return '';
    var raw = url.trim();
    if (!raw) return '';
    try {
      var base = window.location && /^https?:/i.test(window.location.protocol) ? window.location.href : 'https://example.invalid/';
      var u = new URL(raw, base);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      return u.href;
    } catch (e) { return ''; }
  }
  function safeImageUrl(url) {
    if (typeof url !== 'string') return '';
    var raw = url.trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return safeHttpUrl(raw);
    // Bundled demo photos are JPEG data URIs; SVG data URIs come from fallbacks.
    if (/^data:image\/(svg\+xml|jpeg|jpg|png|webp|gif)[;,]/i.test(raw)) return raw;
    if (/^assets\//i.test(raw)) return raw;
    return '';
  }

  /* ---------- seed menu ---------- */
  /* Mid-Land Restaurant, Kodad — highway dine-in on the Hyderabad–Vijayawada road.
     Breakfast, biryani, cold-pressed curries, Chinese and fresh bakery. */
  var CATEGORIES = [
    { id: 'breakfast', name: 'Breakfast' },
    { id: 'starters', name: 'Starters' },
    { id: 'biryani', name: 'Biryani' },
    { id: 'curries', name: 'Curries & Rice' },
    { id: 'beverages', name: 'Beverages' },
    { id: 'desserts', name: 'Desserts' }
  ];

  var SEED_ITEMS = [
    { id: 1, name: 'Idli & Vada Sambar', desc: 'Three steamed idlis, one medu vada, sambar and coconut chutney.', price: 70, category: 'breakfast', img: 'idli_vada', veg: true, available: true, tag: 'All-day' },
    { id: 2, name: 'Masala Dosa', desc: 'Crisp dosa, potato masala, chutney and sambar.', price: 90, category: 'breakfast', img: 'masala_dosa', veg: true, available: true },
    { id: 3, name: 'Chicken 65', desc: 'Crisp fried chicken, curry leaf, green chilli.', price: 240, category: 'starters', img: 'chicken_65', veg: false, available: true, tag: 'Most loved' },
    { id: 4, name: 'Paneer Tikka', desc: 'Charred cottage cheese, bell peppers, mint chutney.', price: 220, category: 'starters', img: 'paneer_tikka', veg: true, available: true },
    { id: 5, name: 'Chicken Manchurian', desc: 'Indo-Chinese classic, glossy sauce, spring onion.', price: 230, category: 'starters', img: 'chicken_manchurian', veg: false, available: true },
    { id: 6, name: 'Tandoori Chicken (Half)', desc: 'Clay-oven chicken, charred spice crust, lemon and onion.', price: 320, category: 'starters', img: 'tandoori_chicken', veg: false, available: true },
    { id: 7, name: 'Margherita Pizza', desc: 'Nine-inch hand-stretched base, mozzarella, basil.', price: 180, category: 'starters', img: 'margherita_pizza', veg: true, available: true },
    { id: 8, name: 'Hyderabadi Chicken Biryani', desc: 'Dum-cooked basmati, saffron, fried onion, boiled egg.', price: 280, category: 'biryani', img: 'chicken_biryani', veg: false, available: true, tag: 'Signature' },
    { id: 9, name: 'Mutton Dum Biryani', desc: 'Slow-cooked mutton, long-grain rice, raita on the side.', price: 340, category: 'biryani', img: 'mutton_biryani', veg: false, available: true },
    { id: 10, name: 'Veg Dum Biryani', desc: 'Layered basmati, garden vegetables, warm spice.', price: 200, category: 'biryani', img: 'paneer_biryani', veg: true, available: true },
    { id: 11, name: 'Paneer Butter Masala', desc: 'Tomato-cashew gravy, paneer, butter naan alongside.', price: 230, category: 'curries', img: 'paneer_butter_masala', veg: true, available: true },
    { id: 12, name: 'Dal Makhani', desc: 'Black lentils simmered overnight, finished with cream.', price: 210, category: 'curries', img: 'dal_makhani', veg: true, available: true },
    { id: 13, name: 'Veg Fried Rice', desc: 'Wok-tossed rice, carrot, beans, spring onion.', price: 180, category: 'curries', img: 'veg_fried_rice', veg: true, available: true },
    { id: 14, name: 'Cold Coffee', desc: 'Double espresso, cold milk, cocoa dust.', price: 100, category: 'beverages', img: 'cold_coffee', veg: true, available: true },
    { id: 15, name: 'Fresh Lime Soda', desc: 'Lime, soda, mint. Sweet or salted.', price: 60, category: 'beverages', img: 'lime_soda', veg: true, available: true },
    { id: 16, name: 'Chilled Water Bottle', desc: '1 litre packaged drinking water, served chilled.', price: 20, category: 'beverages', img: 'water_bottle', veg: true, available: true, water: true },
    { id: 17, name: 'Chocolate Brownie', desc: 'Warm brownie, vanilla ice cream, chocolate sauce.', price: 120, category: 'desserts', img: 'brownie', veg: true, available: true },
    { id: 18, name: 'Gulab Jamun', desc: 'Two warm jamuns in cardamom syrup, pistachio.', price: 80, category: 'desserts', img: 'gulab_jamun', veg: true, available: true }
  ];

  var TABLES = [];
  for (var i = 1; i <= 16; i++) TABLES.push({ table: (i < 10 ? '0' : '') + i, seats: i <= 10 ? 4 : 6 });

  var RESTAURANT = {
    name: 'Mid-Land Restaurant',
    short: 'Mid-Land',
    logoMark: 'ML',
    tagline: 'Kodad \u00B7 Hyderabad\u2013Vijayawada Highway',
    address: 'Dwaraka Nagar, Kodad, Telangana 508233, India',
    locality: 'Kodad',
    region: 'Telangana',
    postalCode: '508233',
    countryCode: 'IN',
    phone: '+91 75694 00040',
    whatsapp: '917569400040',
    geo: { lat: 17.0153175, lng: 79.9277902 },
    hours: '6:00 AM \u2013 11:00 PM',
    welcome: 'Highway favourites, served hot.',
    hero: 'Dum biryani, cold-pressed curries, all-day breakfast and fresh bakery \u2014 right on the highway.',
    rating: '4.2',
    reviews: '2,170',
    upi: 'midland.kodad@upi',
    links: {
      maps: 'https://www.google.com/maps/search/?api=1&query=Mid-Land+Restaurant+Kodad+Telangana',
      instagram: 'https://instagram.com/dineinmidland',
      website: 'https://midlandrestaurant.in/'
    }
  };

  // Menu prices are what the guest pays: 5 % GST is already inside them, so an
  // order total is simply the sum of the line prices. `taxPart()` recovers the
  // tax component for the owner's reports — it is never added on top again.
  var SETTINGS = { taxRate: 5, taxInclusive: true, serviceChargeRate: 0, currency: CUR, menuBaseUrl: 'https://menudemo-one.vercel.app/' };
  function taxPart(subtotal, rate) {
    var r = Number(rate == null ? SETTINGS.taxRate : rate) || 0;
    return Math.round((subtotal * r) / (100 + r));
  }

  /* ---------- storage ---------- */
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function defaultRestaurant() {
    var r = clone(RESTAURANT);
    return r;
  }
  function defaultSettings() {
    var s = clone(SETTINGS);
    return s;
  }
  function blankApiState() {
    return {
      monthHistory: {},
      dailySummaries: {},
      restaurant: defaultRestaurant(),
      settings: defaultSettings(),
      categories: [],
      items: [],
      tables: [],
      orders: [],
      notifications: [],
      counter: 1
    };
  }
  var memory = null;
  function isApiMode() { return TRANSPORT.mode === 'api'; }
  function persist(db) {
    if (isApiMode()) return;
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { }
  }
  function read() {
    if (memory) {
      if (!isApiMode() && pruneOldOrders(memory, Date.now())) persist(memory);
      return memory;
    }
    if (isApiMode()) {
      // Never mix local demo history into the real API build.
      memory = blankApiState();
      return memory;
    }
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        // normalizeLocalDb mutates and returns the database object (it used to
        // return the boolean `changed`, which wiped the store to `false`).
        memory = normalizeLocalDb(JSON.parse(raw), Date.now());
        persist(memory);
        return memory;
      }
    } catch (e) { /* private mode / corrupt data */ }
    memory = seed();
    write(memory);
    return memory;
  }
  function write(db) {
    memory = db;
    persist(db);
    emit('change', db);
  }

  /* ---------- retention + compact local state ---------- */
  function roundMoney(n) {
    return Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
  }
  function addSummary(db, day, revenue) {
    var row = db.dailySummaries[day] || { order_count: 0, revenue: 0 };
    row.order_count = (Number(row.order_count) || 0) + 1;
    row.revenue = roundMoney((Number(row.revenue) || 0) + (Number(revenue) || 0));
    db.dailySummaries[day] = row;
  }
  /** Roll >24h orders into per-day totals (order count + revenue), then delete them. */
  function pruneOldOrders(db, nowMs) {
    nowMs = nowMs == null ? Date.now() : nowMs;
    if (!db.dailySummaries || typeof db.dailySummaries !== 'object' || Array.isArray(db.dailySummaries)) {
      db.dailySummaries = {};
    }
    var cutoff = nowMs - ORDER_RETENTION_MS;
    var list = Array.isArray(db.orders) ? db.orders : [];
    var kept = [];
    var changed = false;
    for (var i = 0; i < list.length; i++) {
      var o = list[i];
      var created = Number(o && o.createdAt) || 0;
      if (created >= cutoff) { kept.push(o); continue; }
      changed = true;
      if ((o.type || 'order') === 'order' && o.status !== 'cancelled') {
        addSummary(db, dayKey(created || nowMs), o.total);
      }
    }
    if (changed) db.orders = kept;
    return changed;
  }
  /** Repair and return the local database object. Always resolves to the db (never a boolean). */
  function normalizeLocalDb(db, nowMs) {
    if (!db || typeof db !== 'object' || Array.isArray(db)) return seed();
    var changed = false;
    if (!Array.isArray(db.orders)) { db.orders = []; changed = true; }
    if (!Array.isArray(db.notifications)) { db.notifications = []; changed = true; }
    if (!Array.isArray(db.items) || !db.items.length) { db.items = SEED_ITEMS.slice(); changed = true; }
    if (!Array.isArray(db.categories) || !db.categories.length) { db.categories = CATEGORIES.slice(); changed = true; }
    if (!Array.isArray(db.tables) || !db.tables.length) { db.tables = TABLES.slice(); changed = true; }
    if (!Number.isFinite(Number(db.counter)) || Number(db.counter) < 1) {
      db.counter = nextDailyCode(db, nowMs == null ? Date.now() : nowMs);
      changed = true;
    }
    if (!db.dailySummaries || typeof db.dailySummaries !== 'object' || Array.isArray(db.dailySummaries)) {
      db.dailySummaries = {};
      changed = true;
    }
    if (pruneOldOrders(db, nowMs)) changed = true;

    // Compact old daily summaries (keep ~13 months).
    var keys = Object.keys(db.dailySummaries).sort();
    if (keys.length > SUMMARY_RETENTION_DAYS) {
      keys.slice(0, keys.length - SUMMARY_RETENTION_DAYS).forEach(function (k) { delete db.dailySummaries[k]; });
      changed = true;
    }
    if (db.notifications.length > NOTIFICATIONS_MAX) {
      db.notifications = db.notifications.slice(0, NOTIFICATIONS_MAX);
      changed = true;
    }
    if (db.monthHistory && typeof db.monthHistory === 'object') {
      var mkeys = Object.keys(db.monthHistory).sort();
      if (mkeys.length > 12) {
        mkeys.slice(0, mkeys.length - 12).forEach(function (k) { delete db.monthHistory[k]; });
        changed = true;
      }
    } else if ('monthHistory' in db) {
      db.monthHistory = {};
      changed = true;
    }

    // Refresh canonical restaurant/contact profile on legacy local data.
    var base = defaultRestaurant();
    var oldR = db.restaurant && typeof db.restaurant === 'object' ? db.restaurant : {};
    var mergedR = Object.assign({}, base, oldR);
    ['name', 'short', 'logoMark', 'tagline', 'address', 'locality', 'region', 'postalCode',
      'countryCode', 'phone', 'whatsapp', 'geo', 'hours', 'welcome', 'hero', 'rating', 'reviews', 'upi'
    ].forEach(function (k) { mergedR[k] = clone(base[k]); });
    mergedR.links = Object.assign({}, base.links, oldR.links || {}, {
      maps: base.links.maps, instagram: base.links.instagram, website: base.links.website
    });
    if (JSON.stringify(mergedR) !== JSON.stringify(oldR)) { db.restaurant = mergedR; changed = true; }

    var mergedS = Object.assign({}, defaultSettings(), db.settings && typeof db.settings === 'object' ? db.settings : {});
    if (JSON.stringify(mergedS) !== JSON.stringify(db.settings)) { db.settings = mergedS; changed = true; }
    return db;
  }

  function nextDailyCode(db, ms) {
    var today = dayKey(ms);
    var max = 0;
    (db.orders || []).forEach(function (o) {
      if (!o || dayKey(o.createdAt) !== today) return;
      var m = /^#(\d+)$/.exec(String(o.code || ''));
      if (m) max = Math.max(max, Number(m[1]));
    });
    return max + 1;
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
        var seq = code++;
        orders.push({
          id: 'seed-' + seq,
          code: '#' + seq,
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
      monthHistory[ms.getFullYear() + '-' + ('0' + (ms.getMonth() + 1)).slice(-2)] = {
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
    var v = Math.round((Number(n) || 0) * 100) / 100;
    var opts = Number.isInteger(v)
      ? { maximumFractionDigits: 0 }
      : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
    return CUR + v.toLocaleString('en-IN', opts);
  }
  function itemImage(item) {
    if (!item) return '';
    if (item.image) {
      var safe = safeImageUrl(item.image);
      if (safe) return safe;
    }
    var img = (window.FOOD_IMAGES && item.img && window.FOOD_IMAGES[item.img]) || '';
    if (img && /^data:image\/svg\+xml[;,]/i.test(img)) return img;
    if (img && safeImageUrl(img)) return safeImageUrl(img);
    return fallbackSVG();
  }
  function fallbackSVG() {
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#EFEAE0"/><stop offset="1" stop-color="#DFD7C6"/></linearGradient></defs><rect width="640" height="480" fill="url(#g)"/><g fill="#B9B0A0" font-family="Georgia,serif" font-size="26" text-anchor="middle"><text x="320" y="248">Mid-Land Restaurant</text></g></svg>'
    );
  }
  function todayStats() {
    var db = read();
    var s = dayStartMs();
    var todays = db.orders.filter(function (o) { return o.type === 'order' && o.status !== 'cancelled' && o.createdAt >= s; });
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
    var image = safeImageUrl(i.image_url || i.image || '');
    return {
      id: i.id,
      name: i.name,
      desc: i.description != null ? i.description : (i.desc || ''),
      price: Number(i.price) || 0,
      category: rawCat == null ? '' : String(rawCat),
      img: seed ? seed.img : i.img,
      image: image,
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
  var PENDING_MAX_ENTRIES = 20;
  var flushInFlight = null;
  var lastApiError = null;
  var droppedPending = [];

  function uuid() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return 'k-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  function isRetryableError(err) {
    if (!err) return true;
    if (err.status === undefined || err.status === null) return true;
    return err.status === 408 || err.status === 429 || err.status >= 500;
  }

  /** fetch with a hard timeout and exponential backoff on 429/5xx/network.
   *  Never silently switches the app to demo mode: in API mode the UI must
   *  surface outages instead of showing fake seeded orders. */
  function apiFetch(path, options, attempt, maxAttempts) {
    attempt = attempt || 1;
    maxAttempts = maxAttempts || TRANSPORT.attempts;
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, TRANSPORT.timeout);
    var opts = Object.assign({ credentials: 'same-origin' }, options);
    if (ctrl) opts.signal = ctrl.signal;

    return fetch(TRANSPORT.base + path, opts).then(function (res) {
      clearTimeout(timer);
      if (res.ok) {
        lastApiError = null;
        return res.json().catch(function () { return null; });
      }
      var retryable = res.status === 429 || res.status === 408 || res.status >= 500;
      var err = new Error('HTTP ' + res.status);
      err.status = res.status;
      err.retryable = retryable;
      if (res.status === 401 && path.indexOf('/api/auth') !== 0) emit('unauthorized', path);
      throw err;
    }).catch(function (err) {
      clearTimeout(timer);
      lastApiError = err;
      var canRetry = attempt < maxAttempts && err.retryable !== false && isRetryableError(err);
      if (!canRetry) throw err;
      var wait = 250 * Math.pow(2, attempt - 1) + Math.random() * 120;
      return new Promise(function (r) { setTimeout(r, wait); }).then(function () {
        return apiFetch(path, options, attempt + 1, maxAttempts);
      });
    });
  }

  function readPending() {
    try {
      var list = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }
  function writePending(list) {
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(list.slice(-PENDING_MAX_ENTRIES))); } catch (e) { }
  }
  function pendingSlot(item) {
    return String((item.payload && item.payload.table) || '') + '|' + String((item.payload && item.payload.type) || 'order');
  }
  function queuePending(payload, key) {
    var list = readPending();
    var slot = pendingSlot({ payload: payload });
    // A newer checkout for the same table/type supersedes older unsent ones.
    list = list.filter(function (x) { return x.key !== key && pendingSlot(x) !== slot; });
    list.push({ key: key, payload: payload, at: Date.now(), attempts: 0 });
    writePending(list);
  }
  function dropPendingItem(item, reason) {
    writePending(readPending().filter(function (x) { return x.key !== item.key; }));
    var dropped = { key: item.key, table: item.payload && item.payload.table, type: item.payload && item.payload.type, reason: reason, at: Date.now() };
    droppedPending.push(dropped);
    droppedPending = droppedPending.slice(-10);
    emit('pendingDropped', dropped);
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
      if (TRANSPORT.mode === 'api') {
        if (!Number.isFinite(Number(patch.category)) || Number(patch.category) <= 0) {
          return Promise.reject(new Error('Choose a menu category'));
        }
        var payload = {
          name: String(patch.name || '').trim(),
          description: patch.desc != null ? String(patch.desc) : '',
          price: Number(patch.price),
          categoryId: Number(patch.category),
          imageUrl: patch.image ? String(patch.image).trim() : null,
          isVeg: patch.veg !== false,
          isAvailable: patch.available !== false,
          tag: patch.tag ? String(patch.tag) : null
        };
        if (typeof patch.water !== 'undefined') payload.isWater = !!patch.water;
        if (!isNew && !patch.tag) {
          var current = db.items.filter(function (x) { return String(x.id) === String(patch.id); })[0];
          if (current && current.tag) payload.tag = current.tag;
        }
        var opts;
        if (isNew) {
          opts = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) };
        } else {
          opts = { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.assign({ id: Number(patch.id) }, payload)) };
        }
        return apiFetch('/api/menu', opts, 1, isNew ? 1 : 2).then(function (res) {
          return Omni.refresh(false).then(function () {
            var saved = res && res.item ? mapApiItem(res.item) : null;
            return Object.assign({}, patch, saved || {});
          });
        });
      }
      if (!isNew) {
        db.items = db.items.map(function (x) { return String(x.id) === String(patch.id) ? Object.assign({}, x, patch) : x; });
      } else {
        patch.id = Math.max.apply(null, db.items.map(function (x) { return Number(x.id) || 0; }).concat([0])) + 1;
        db.items.push(patch);
      }
      write(db); emit('menu', db.items);
      return patch;
    },
    deleteItem: function (id) {
      var db = read();
      if (TRANSPORT.mode === 'api') {
        if (!Number.isFinite(Number(id))) return Promise.reject(new Error('Bad item id'));
        return apiFetch('/api/menu?id=' + encodeURIComponent(id), { method: 'DELETE' }, 1, 2).then(function () {
          return Omni.refresh(false);
        });
      }
      db.items = db.items.filter(function (x) { return String(x.id) !== String(id); });
      write(db); emit('menu', db.items);
      return true;
    },
    setAvailability: function (id, available) {
      var db = read();
      if (TRANSPORT.mode === 'api') {
        if (!Number.isFinite(Number(id))) return Promise.reject(new Error('Bad item id'));
        return apiFetch('/api/menu', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: Number(id), isAvailable: !!available })
        }, 1, 2).then(function () { return Omni.refresh(false); });
      }
      db.items = db.items.map(function (x) { return String(x.id) === String(id) ? Object.assign({}, x, { available: !!available }) : x; });
      write(db); emit('menu', db.items);
      return true;
    },

    addTable: function (num, seats) {
      var db = read();
      var digits = String(num == null ? '' : num).replace(/\D/g, '');
      var n = Number(digits);
      if (!digits || !Number.isFinite(n) || n < 1 || n > 99) return null;
      var t = ('0' + n).slice(-2);
      if (db.tables.some(function (x) { return x.table === t; })) return null;
      if (TRANSPORT.mode === 'api') {
        return apiFetch('/api/tables', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ table: t, seats: Number(seats) || 4 })
        }, 1, 1).then(function (res) {
          var row = (res && res.table) || { table: t, seats: Number(seats) || 4 };
          db.tables.push({ table: String(row.table), seats: Number(row.seats) || 4 });
          db.tables.sort(function (a, b) { return a.table.localeCompare(b.table); });
          write(db); emit('menu', db.items);
          return t;
        }).catch(function (err) {
          if (err && err.status === 409) return null;
          throw err;
        });
      }
      db.tables.push({ table: t, seats: Number(seats) || 4 });
      db.tables.sort(function (a, b) { return a.table.localeCompare(b.table); });
      write(db); emit('menu', db.items);
      return t;
    },

    orders: function () {
      return read().orders.slice().sort(function (a, b) { return b.createdAt - a.createdAt; });
    },
    ordersForTable: function (table, sinceMs) {
      var since = Number(sinceMs) || 0;
      var t = String(table);
      return read().orders
        .filter(function (o) {
          return String(o.table) === t && o.type === 'order' && o.status !== 'cancelled' && o.createdAt >= since;
        })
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
        // `since` is explicit so a visit that started before midnight keeps its
        // earlier orders on the bill instead of resetting at the business day.
        var url = '/api/orders?table=' + encodeURIComponent(t) + '&limit=' + (limit || 50) +
          '&since=' + encodeURIComponent(Math.floor(since));
        return apiFetch(url).then(function (res) {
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
        // daily code like the server: restarts at #1 each business day
        code: '#' + nextDailyCode(db, Date.now()),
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
      write(db); emit('orders', order); emit('newOrder', order);
      return order;
    },
    setStatus: function (id, status) {
      var db = read();
      if (TRANSPORT.mode === 'api') {
        return apiFetch('/api/orders', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: id, status: status })
        }, 1, 2).then(function (res) {
          var updated = res && res.order ? normalizeOrder(res.order) : null;
          if (updated) {
            db.orders = db.orders.map(function (o) { return String(o.id) === String(updated.id) ? updated : o; });
            write(db); emit('orders', updated);
          }
          return updated;
        });
      }
      var target = null;
      db.orders = db.orders.map(function (o) {
        if (String(o.id) !== String(id)) return o;
        target = Object.assign({}, o, {
          status: status,
          deliveredAt: status === 'delivered' ? Date.now() : (status === 'cancelled' ? o.deliveredAt : null)
        });
        return target;
      });
      if (!target) return null;
      write(db); emit('orders', target);
      return target;
    },
    requestWater: function (table) {
      var w = Omni.waterItem() || {};
      var payload = { table: table, type: 'water', items: [{ itemId: w.id, name: w.name || 'Chilled Water Bottle', price: w.price || 20, qty: 1 }] };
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
          // The guest has moved on to this order; older unsent checkouts for the
          // same table/type are stale and must not be replayed on top of it.
          var slot = pendingSlot({ payload: body });
          var stale = readPending().filter(function (x) { return x.key !== key && pendingSlot(x) === slot; });
          stale.forEach(function (x) { dropPendingItem(x, 'superseded'); });
          writePending(readPending().filter(function (x) { return x.key !== key; }));
          return res.order;
        }).catch(function (err) {
          // Only queue transport/5xx failures; validation errors (4xx) won't succeed on retry.
          if (isRetryableError(err)) {
            queuePending(body, key);
            err.queued = true;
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
       * Each entry gets a bounded number of real attempts; non-retryable 4xx
       * responses drop immediately and every dropped checkout is surfaced via
       * the `pendingDropped` event so the guest is never left guessing. */
    flushPending: function () {
      if (TRANSPORT.mode !== 'api') return Promise.resolve(0);
      if (flushInFlight) return flushInFlight;

      var now = Date.now();
      var stored = readPending();
      var expired = stored.filter(function (x) { return !x.at || now - x.at > PENDING_MAX_AGE; });
      var exhausted = stored.filter(function (x) {
        return expired.indexOf(x) === -1 && (x.attempts || 0) >= PENDING_MAX_ATTEMPTS;
      });
      expired.forEach(function (x) { dropPendingItem(x, 'expired'); });
      exhausted.forEach(function (x) { dropPendingItem(x, 'attempts'); });
      var list = readPending();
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
          }).catch(function (err) {
            if (!isRetryableError(err)) {
              dropPendingItem(item, 'rejected');
              return;
            }
            var attempts = (item.attempts || 0) + 1;
            if (attempts >= PENDING_MAX_ATTEMPTS) {
              dropPendingItem(item, 'attempts');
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
    droppedPending: function () { return droppedPending.slice(); },
    lastError: function () { return lastApiError; },
    mode: function () { return TRANSPORT.mode; },

    /* ---------- server refresh (production API mode) ----------
       Reads stay synchronous from the in-memory cache; this method pulls the
       latest menu / orders / stats from /api and emits the usual events so the
       pages re-render through their existing listeners. */
    refresh: function (includeOrders, includeStats) {
      if (TRANSPORT.mode !== 'api') return Promise.resolve(true);
      var db = read();
      var failed = false;
      var loadedMenu = false;
      var loadedOrders = false;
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
        if (res && res.restaurant) {
          var r = res.restaurant;
          db.restaurant = Object.assign(defaultRestaurant(), db.restaurant || {});
          if (r.name) db.restaurant.name = r.name;
          if (r.tagline != null) db.restaurant.tagline = r.tagline;
          if (r.logoUrl) db.restaurant.logoUrl = safeImageUrl(r.logoUrl);
          if (r.menuBaseUrl) db.restaurant.menuBaseUrl = r.menuBaseUrl;
          if (r.address) db.restaurant.address = r.address;
          if (r.locality) db.restaurant.locality = r.locality;
          if (r.region) db.restaurant.region = r.region;
          if (r.postalCode) db.restaurant.postalCode = r.postalCode;
          if (r.phone) db.restaurant.phone = r.phone;
          if (r.whatsapp) db.restaurant.whatsapp = r.whatsapp;
          if (r.geo && Number.isFinite(Number(r.geo.lat)) && Number.isFinite(Number(r.geo.lng))) {
            db.restaurant.geo = { lat: Number(r.geo.lat), lng: Number(r.geo.lng) };
          }
          if (r.links) {
            db.restaurant.links = Object.assign({}, db.restaurant.links, {
              maps: safeHttpUrl(r.links.maps) || db.restaurant.links.maps,
              instagram: safeHttpUrl(r.links.instagram) || db.restaurant.links.instagram,
              website: safeHttpUrl(r.links.website) || db.restaurant.links.website
            });
          }
        }
        if (res && res.settings) {
          var nextSettings = Object.assign(defaultSettings(), db.settings || {});
          if (res.settings.taxRate != null) nextSettings.taxRate = Number(res.settings.taxRate);
          if (typeof res.settings.taxInclusive === 'boolean') nextSettings.taxInclusive = res.settings.taxInclusive;
          if (res.settings.menuBaseUrl) nextSettings.menuBaseUrl = res.settings.menuBaseUrl;
          if (res.settings.currency) nextSettings.currency = res.settings.currency;
          db.settings = nextSettings;
        }
        loadedMenu = true;
      }).catch(function (err) {
        failed = true;
        console.error('refresh menu', err && err.message ? err.message : err);
      }));

      if (includeOrders || includeStats) {
        jobs.push(apiFetch('/api/tables').then(function (res) {
          if (res && Array.isArray(res.tables)) {
            db.tables = res.tables.map(function (t) {
              return { table: String(t.table), seats: Number(t.seats) || 4 };
            }).sort(function (a, b) { return a.table.localeCompare(b.table); });
          }
        }).catch(function (err) {
          failed = true;
          console.error('refresh tables', err && err.message ? err.message : err);
        }));
      }
      if (includeOrders) {
        jobs.push(apiFetch('/api/orders?limit=200').then(function (res) {
          db.orders = (res && res.orders ? res.orders : []).map(normalizeOrder).filter(Boolean);
          loadedOrders = true;
        }).catch(function (err) {
          failed = true;
          console.error('refresh orders', err && err.message ? err.message : err);
        }));
      }
      if (includeStats) {
        jobs.push(apiFetch('/api/stats').then(function (res) {
          apiStats = res;
        }).catch(function (err) {
          failed = true;
          console.error('refresh stats', err && err.message ? err.message : err);
        }));
      }

      return Promise.all(jobs).then(function () {
        write(db);
        if (loadedMenu) emit('menu', db.items);
        if (loadedOrders) emit('orders', null);
        return !failed;
      });
    },

    /* ---------- metrics ---------- */
    stats: function () {
      var db = read();
      var now = new Date();
      var p = istParts(now.getTime());
      var dayStart = Date.UTC(p.y, p.m, p.d) - IST_OFFSET_MS;
      var monthStart = Date.UTC(p.y, p.m, 1) - IST_OFFSET_MS;
      if (TRANSPORT.mode === 'api' && apiStats && apiStats.today) {
        var s = apiStats;
        var dailyMap = {};
        (s.daily || []).forEach(function (d) {
          var k = String(d.day || '').slice(0, 10);
          dailyMap[k] = { revenue: Number(d.revenue) || 0, orders: Number(d.order_count != null ? d.order_count : d.orders) || 0 };
        });
        var series = [];
        for (var di = 13; di >= 0; di--) {
          var dd = new Date(Date.UTC(p.y, p.m, p.d - di));
          var hit = dailyMap[dd.toISOString().slice(0, 10)] || { revenue: 0, orders: 0 };
          series.push({
            date: dd,
            label: dd.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' }),
            short: dd.getUTCDate(),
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
          var md = new Date(Date.UTC(p.y, p.m - mi, 1));
          var mk = md.toISOString().slice(0, 7);
          var mh = monthMap[mk] || { revenue: 0, orders: 0 };
          months.push({
            label: md.toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' }),
            revenue: Math.round(mh.revenue * 100) / 100,
            orders: mh.orders
          });
        }
        var apiTodayRev = Number(s.today.revenue) || 0;
        var apiTodayOrders = Number(s.today.orders) || 0;
        var apiMonthRev = Number((s.month || {}).revenue) || 0;
        var apiMonthOrders = Number((s.month || {}).orders) || 0;
        var menuTotal = s.menu && s.menu.total != null ? Number(s.menu.total) || 0 : db.items.length;
        var menuAvail = s.menu && s.menu.available != null ? Number(s.menu.available) || 0 : db.items.filter(function (x) { return x.available; }).length;
        var lastWeekRev = series[6] ? series[6].revenue : 0; // 7 days ago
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
          statusCounts: ['new', 'preparing', 'ready', 'delivered', 'cancelled'].reduce(function (acc, st) {
            acc[st] = db.orders.filter(function (o) { return o.type === 'order' && o.status === st; }).length;
            return acc;
          }, {})
        };
      }
      var paid = db.orders.filter(function (o) { return o.type === 'order' && o.status !== 'cancelled'; });

      // Daily totals: live orders (last 24 h) merged with the rolled-up summaries
      // that pruneOldOrders() writes for anything older. Without the summaries the
      // charts would collapse to a single bar once the first prune has run.
      var byDay = {};
      function addDay(key, rev, count) {
        var row = byDay[key] || { revenue: 0, orders: 0 };
        row.revenue += Number(rev) || 0;
        row.orders += Number(count) || 0;
        byDay[key] = row;
      }
      paid.forEach(function (o) { addDay(dayKey(o.createdAt), o.total, 1); });
      var summaries = db.dailySummaries || {};
      Object.keys(summaries).forEach(function (key) {
        var s = summaries[key] || {};
        addDay(key, s.revenue, s.order_count != null ? s.order_count : s.orders);
      });
      function dayTotals(key) {
        var row = byDay[key] || { revenue: 0, orders: 0 };
        return { revenue: Math.round(row.revenue * 100) / 100, orders: row.orders };
      }
      var todayKey = dayKey(now.getTime());
      var today = dayTotals(todayKey);
      var thisMonth = monthKey(now.getTime());
      var monthRev = 0, monthCount = 0;
      Object.keys(byDay).forEach(function (key) {
        if (key.slice(0, 7) === thisMonth) { monthRev += byDay[key].revenue; monthCount += byDay[key].orders; }
      });

      // 14-day series (IST business days)
      var series = [];
      for (var d = 13; d >= 0; d--) {
        var dayUtc = Date.UTC(p.y, p.m, p.d - d);
        var dayDate = new Date(dayUtc);
        var total = dayTotals(dayKey(dayUtc - IST_OFFSET_MS));
        series.push({
          date: dayDate,
          label: dayDate.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' }),
          short: dayDate.getUTCDate(),
          revenue: total.revenue,
          orders: total.orders
        });
      }
      var months = [];
      for (var m = 5; m >= 0; m--) {
        var ms = new Date(Date.UTC(p.y, p.m - m, 1));
        var mk = ms.toISOString().slice(0, 7);
        var mRev = 0, mCount = 0;
        Object.keys(byDay).forEach(function (key) {
          if (key.slice(0, 7) === mk) { mRev += byDay[key].revenue; mCount += byDay[key].orders; }
        });
        var agg = (db.monthHistory || {})[mk];
        if (!mCount && agg) { mRev = agg.revenue; mCount = agg.orders; }
        months.push({
          label: ms.toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' }),
          revenue: Math.round(mRev * 100) / 100,
          orders: mCount
        });
      }

      // compare with the same weekday last week — weekends otherwise distort the delta
      var lastWeek = dayTotals(dayKey(Date.UTC(p.y, p.m, p.d - 7) - IST_OFFSET_MS)).revenue;

      return {
        todayRevenue: today.revenue,
        todayOrders: today.orders,
        monthRevenue: Math.round(monthRev * 100) / 100,
        monthOrders: monthCount,
        avgOrder: today.orders ? today.revenue / today.orders : 0,
        menuCount: db.items.length,
        availableCount: db.items.filter(function (x) { return x.available; }).length,
        unavailableCount: db.items.filter(function (x) { return !x.available; }).length,
        lastWeekRevenue: lastWeek,
        openOrders: db.orders.filter(function (o) { return o.type === 'order' && o.status !== 'delivered' && o.status !== 'cancelled'; }).length,
        series: series,
        months: months,
        statusCounts: ['new', 'preparing', 'ready', 'delivered', 'cancelled'].reduce(function (acc, st) {
          acc[st] = db.orders.filter(function (o) { return o.type === 'order' && o.status === st; }).length;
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
      if (isApiMode()) return Omni.refresh(true, true);
      memory = null;
      try { localStorage.removeItem(KEY); } catch (e) { }
      write(seed()); emit('menu', read().items); emit('orders', null);
      return true;
    },
    startOfToday: function (ms) { return dayStartMs(ms); },
    openBillSince: function () { return Date.now() - OPEN_BILL_WINDOW; },
    billWindowMs: function () { return OPEN_BILL_WINDOW; },
    safeUrl: safeHttpUrl,
    safeImageUrl: safeImageUrl,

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
        }, 1, 1).then(function () { return true; })
          .catch(function (err) {
            if (err && err.status === 429) self._lastAuthError = 'Too many attempts. Try again in a few minutes.';
            else if (err && err.status === 503) self._lastAuthError = 'Login is not configured on the server.';
            else self._lastAuthError = '';
            if (err && err.status !== 401 && err.status !== 429 && err.status !== 503) console.error('auth', err);
            return false;
          });
      }
      var plain = { staff: 'staff123', admin: 'admin123' };
      return self.sha256(password).then(function (hash) {
        if (hash) return hash === self.HASHES[role];
        return password === plain[role]; // non-secure-context fallback (file:// only)
      });
    },
    authError: function () { return Omni._lastAuthError || ''; },
    /** Server-checked session (API mode) or sessionStorage flag (demo mode). */
    checkSession: function (role) {
      if (TRANSPORT.mode !== 'api') return Promise.resolve(Omni.session(role));
      var apiRole = (role === 'admin' || role === 'owner') ? 'owner' : 'staff';
      return apiFetch('/api/auth?role=' + apiRole, { method: 'GET' }, 1, 1)
        .then(function (res) { return !!(res && res.signedIn && res.role === apiRole); })
        .catch(function () { return false; });
    },
    session: function (role) {
      if (TRANSPORT.mode === 'api') return false; // never trust client-side sessionStorage in API mode
      try { return sessionStorage.getItem('omni.session.' + role) === '1'; } catch (e) { return false; }
    },
    login: function (role) {
      if (TRANSPORT.mode === 'api') return; // cookie is set by POST /api/auth
      try { sessionStorage.setItem('omni.session.' + role, '1'); } catch (e) { }
    },
    logout: function (role) {
      try { sessionStorage.removeItem('omni.session.' + role); } catch (e) { }
      if (TRANSPORT.mode === 'api') {
        var apiRole = (role === 'admin' || role === 'owner') ? 'owner' : (role === 'staff' ? 'staff' : '');
        var url = '/api/auth' + (apiRole ? '?role=' + apiRole : '');
        return apiFetch(url, { method: 'DELETE' }, 1, 1).catch(function () { return null; });
      }
      return Promise.resolve();
    }
  };

  window.Omni = Omni;
})();
