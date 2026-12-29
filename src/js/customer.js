/* ============================================================
   Omni.sitee · Customer QR menu — Mid-Land Restaurant, Kodad
   ============================================================ */
(function () {
  'use strict';
  var Omni = window.Omni;
  if (!Omni) return;

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* ---------- table from QR ---------- */
  function normalizeTableValue(raw) {
    if (raw == null) return '';
    var s = String(raw).trim();
    if (!/^\d{1,3}$/.test(s)) return '';
    var n = Number(s);
    if (!Number.isInteger(n) || n < 1 || n > 99) return '';
    return ('0' + n).slice(-2);
  }
  function showTableProblem(message) {
    document.body.innerHTML =
      '<main style="min-height:100vh;display:grid;place-items:center;padding:24px;background:#F7F4ED;color:#1F2A24;font-family:system-ui,-apple-system,Segoe UI,sans-serif">' +
        '<div style="max-width:420px;text-align:center;background:#fff;border:1px solid #E5DFD2;border-radius:20px;padding:32px 26px">' +
          '<h1 style="font-family:Georgia,serif;font-size:22px;margin:0 0 10px">Table not recognised</h1>' +
          '<p style="margin:0;color:#5D685F;line-height:1.55">' + esc(message) + '</p>' +
        '</div>' +
      '</main>';
  }
  var qs = new URLSearchParams(location.search);
  var table = normalizeTableValue(qs.get('table'));
  var rawToken = qs.get('token') || '';
  if (!rawToken) {
    var pathMatch = /^\/q\/([^/]+)\/?$/.exec(location.pathname || '');
    if (pathMatch) {
      try { rawToken = decodeURIComponent(pathMatch[1]); } catch (e) { rawToken = pathMatch[1]; }
    }
  }
  if (!table && rawToken) {
    var tokenMatch = /^midland-(\d{1,2})$/i.exec(rawToken);
    if (tokenMatch) table = normalizeTableValue(tokenMatch[1]);
  }
  if (!table) {
    if (rawToken && Omni.mode && Omni.mode() === 'api') {
      document.body.innerHTML = '<main style="min-height:100vh;display:grid;place-items:center;padding:24px;background:#F7F4ED;color:#5D685F;font-family:system-ui,sans-serif">Loading your table…</main>';
      fetch('/api/tables?token=' + encodeURIComponent(rawToken), { headers: { accept: 'application/json' } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (res) {
          var t = res && res.table ? normalizeTableValue(res.table.table || res.table.table_no || res.table) : '';
          if (t) { location.replace('/?table=' + encodeURIComponent(t)); return; }
          showTableProblem('This QR link is invalid or has expired. Please scan the QR code on your table again.');
        })
        .catch(function () {
          showTableProblem('We could not verify this QR link right now. Check your connection and scan the QR code on your table again.');
        });
      return;
    }
    showTableProblem(rawToken
      ? 'This QR link is invalid or has expired. Please scan the QR code on your table again.'
      : 'This menu link is missing a table number. Please scan the QR code on your table.');
    return;
  }
  /* A well-formed table number (e.g. ?table=99) still has to exist. In the demo
     build the table list is local; on the server a public bill probe returns 404
     for an unknown table. Offline failures fall through so a flaky connection
     never locks a real guest out of the menu. */
  function tableExists(cb) {
    if (Omni.mode && Omni.mode() === 'api') {
      fetch('/api/orders?table=' + encodeURIComponent(table) + '&limit=1', { headers: { accept: 'application/json' } })
        .then(function (r) { cb(r.status !== 404); })
        .catch(function () { cb(true); });
      return;
    }
    var list = Omni.tables();
    cb(!list.length || list.some(function (t) { return String(t.table) === table; }));
  }
  var CART_KEY = 'omni.cart.' + table;
  var SESSION_KEY = 'omni.session.orders.' + table;
  var VISIT_KEY = 'omni.visit.' + table;

  /* the table's "open bill" starts when this guest first opened the menu and
     resets if the tab has been idle for more than six hours */
  var visitStart = (function () {
    var now = Date.now();
    var stored = 0;
    try {
      stored = Number(localStorage.getItem(VISIT_KEY)) || 0;
      // one window for the whole app: the guest bill and the staff "Request bill"
      // total must agree on where the current visit starts.
      var visitWindow = (Omni.billWindowMs && Omni.billWindowMs()) || 6 * 3600 * 1000;
      if (!stored || now - stored > visitWindow) {
        stored = now;
        localStorage.setItem(VISIT_KEY, String(stored));
      }
    } catch (e) { stored = now; }   // storage blocked (private mode / sandboxed frame)
    return stored;
  })();

  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var finePointer = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  /* ---------- state ---------- */
  var cart = loadCart();
  var query = '';
  var waterNudge = false;
  var billTimer = null;
  var billSignature = '';

  function loadCart() {
    try {
      var raw = localStorage.getItem(CART_KEY);
      if (raw) { var c = JSON.parse(raw); if (c && Array.isArray(c.items)) return c; }
    } catch (e) {}
    return { items: [], waterDismissed: false, orderKey: null, orderFingerprint: null };
  }
  function saveCart() { try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (e) {} }

  function newIdempotencyKey() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return 'k-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  function cartFingerprint(ls) {
    return table + '|' + ls.map(function (l) { return l.id + ':' + l.qty; }).sort().join('|');
  }

  function lines() {
    return cart.items.map(function (l) {
      var it = Omni.item(l.id);
      if (!it) return null;
      return { id: it.id, name: it.name, price: it.price, qty: l.qty, img: Omni.itemImage(it), water: !!it.water, available: it.available };
    }).filter(Boolean);
  }
  function cartCount() { return lines().reduce(function (a, b) { return a + b.qty; }, 0); }
  function cartSubtotal() { return lines().reduce(function (a, b) { return a + b.price * b.qty; }, 0); }
  // prices are GST-inclusive: what the line says is what the guest pays
  function cartTotal() { return cartSubtotal(); }
  function hasWater() { return lines().some(function (l) { return l.water; }); }
  function qtyOf(id) {
    var l = cart.items.filter(function (x) { return String(x.id) === String(id); })[0];
    return l ? l.qty : 0;
  }
  function addToCart(id, n) {
    var it = Omni.item(id);
    if (!it || !it.available) return;
    var l = cart.items.filter(function (x) { return String(x.id) === String(id); })[0];
    if (l) l.qty += (n || 1);
    else cart.items.push({ id: it.id, qty: n || 1 });
    saveCart(); syncAll();
  }
  function setQty(id, qty) {
    cart.items = cart.items.map(function (x) {
      return String(x.id) === String(id) ? Object.assign({}, x, { qty: qty }) : x;
    }).filter(function (x) { return x.qty > 0; });
    saveCart(); syncAll();
  }
  function removeLine(id) {
    cart.items = cart.items.filter(function (x) { return String(x.id) !== String(id); });
    saveCart(); syncAll();
  }

  /* ---------- session bill (what this table ordered from this device) ---------- */
  function sessionRefs() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || '[]'); } catch (e) { return []; }
  }
  function addSessionRef(order) {
    var refs = sessionRefs();
    if (refs.some(function (r) { return r.id === order.id; })) return;
    refs.push({ id: order.id, code: order.code, at: order.createdAt || Date.now() });
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(refs)); } catch (e) {}
  }
  function sessionOrders() {
    var ids = sessionRefs().map(function (r) { return r.id; });
    return Omni.orders()
      .filter(function (o) { return ids.indexOf(o.id) > -1; })
      .sort(function (a, b) { return a.createdAt - b.createdAt; });
  }

  /* ---------- toast ---------- */
  var ICONS = {
    water: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.7S5.5 9.4 5.5 14a6.5 6.5 0 0 0 13 0C18.5 9.4 12 2.7 12 2.7Z"/></svg>',
    check: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
    bell: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>',
    info: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>'
  };
  function toast(msg, kind) {
    var stack = $('#toasts');
    if (!stack) return;
    var t = document.createElement('div');
    t.className = 'toast toast--' + (kind || 'info');
    t.innerHTML = (ICONS[kind === 'water' ? 'water' : kind === 'success' ? 'check' : kind === 'bell' ? 'bell' : 'info']) + '<span>' + esc(msg) + '</span>';
    stack.appendChild(t);
    setTimeout(function () { t.classList.add('is-out'); setTimeout(function () { t.remove(); }, 220); }, 2400);
  }

  /* ---------- brand mark (inline SVG — sharp at any size, no network) ---------- */
  function logoSVG(size, cls) {
    return '<svg class="' + (cls || '') + '" width="' + size + '" height="' + size + '" viewBox="0 0 48 48" role="img" aria-label="Mid-Land Restaurant">' +
      '<defs><linearGradient id="mlg' + size + '" x1="0" y1="0" x2="1" y2="1">' +
        '<stop offset="0" stop-color="#2F5C47"/><stop offset="1" stop-color="#1B3A2D"/></linearGradient></defs>' +
      '<rect width="48" height="48" rx="14" fill="url(#mlg' + size + ')"/>' +
      '<text x="24" y="29" text-anchor="middle" font-family="Georgia,\'Times New Roman\',serif" font-size="20" font-weight="600" fill="#F4EFE3" letter-spacing="-0.6">ML</text>' +
      '<path d="M12.5 35.5h8.2M27.3 35.5h8.2" stroke="#F4EFE3" stroke-width="1.5" stroke-linecap="round" opacity=".7"/>' +
      '<circle cx="24" cy="35.5" r="1.7" fill="#E56A45"/>' +
    '</svg>';
  }

  function icon(name) {
    var p = {
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      leaf: '<path d="M11 20A7 7 0 0 1 4 13c0-5 5-9 16-9 0 11-4 16-9 16Z"/><path d="M4 21c3-8 8-11 13-13"/>',
      spark: '<path d="M12 3l1.9 5.4L19 10l-5.1 1.6L12 17l-1.9-5.4L5 10l5.1-1.6L12 3Z"/>',
      search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/>',
      bag: '<path d="M6 8h12l-1 12H7L6 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
      water: '<path d="M12 2.7S5.5 9.4 5.5 14a6.5 6.5 0 0 0 13 0C18.5 9.4 12 2.7 12 2.7Z"/>',
      bill: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z"/><path d="M9 8h6M9 12h6"/>',
      plus: '<path d="M12 5v14M5 12h14"/>',
      minus: '<path d="M5 12h14"/>',
      pin: '<path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11Z"/><circle cx="12" cy="10" r="2.6"/>',
      instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5h.01"/>',
      globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18Z"/>',
      star: '<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8L12 3.5Z"/>',
      arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
      chev: '<path d="m9 6 6 6-6 6"/>'
    }[name] || '';
    return '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  }

  /* ---------- header / hero ---------- */
  function safeHref(url) {
    return Omni.safeUrl ? (Omni.safeUrl(url) || '#') : '#';
  }
  function renderChrome() {
    var r = Omni.restaurant();
    var links = r.links || {};
    var tagline = String(r.tagline || '');
    var mapsHref = safeHref(links.maps);
    var igHref = safeHref(links.instagram);
    $('#brandLogo').innerHTML = logoSVG(42, 'brand-logo__svg');
    $('#brandName').textContent = r.name;
    $('#brandSub').innerHTML = 'Table <b>' + esc(table) + '</b> &middot; ' + esc((tagline.split('·')[0] || 'Kodad').trim());
    $('#heroTitle').textContent = r.welcome;
    $('#heroDesc').textContent = r.hero;
    $('#heroEyebrow').innerHTML = '<span class="dot"></span>Now serving &middot; Table ' + esc(table);
    $('#heroImg').src = (window.FOOD_IMAGES && window.FOOD_IMAGES.hero) || '';
    $('#heroImg').alt = r.name + ' signature biryani';
    $('#heroMeta').innerHTML =
      '<span class="hero__chip">' + icon('clock') + 'Open ' + esc(r.hours) + '</span>' +
      '<span class="hero__chip">' + icon('star') + esc(r.rating) + ' &middot; ' + esc(r.reviews) + ' ratings</span>' +
      '<span class="hero__chip">' + icon('pin') + 'Kodad, Suryapet</span>';
    $('#heroLinks').innerHTML =
      '<a class="hero__link" href="' + esc(mapsHref) + '" target="_blank" rel="noopener">' + icon('pin') + 'Google Maps</a>' +
      '<a class="hero__link" href="' + esc(igHref) + '" target="_blank" rel="noopener">' + icon('instagram') + 'Instagram</a>';
    $('#dpMark').innerHTML = logoSVG(34, 'oc-dp__svg');
    $('#ocMaps').href = mapsHref;
    $('#ocIg').href = igHref;
    $('#footerName').textContent = r.name + ' · Table ' + table;
    $('#footerMeta').textContent = tagline + ' · Open ' + r.hours;
    $('#cartSub').textContent = 'Table ' + table + ' · sent straight to the kitchen';
    $('#billSub').textContent = 'Live running total · Table ' + table;
    document.title = r.name + ' · Table ' + table + ' · Digital Menu';
    $('#waterLabel').textContent = waterLabelText();
  }
  function waterLabelText() {
    var price = (Omni.waterItem() || {}).price || 20;
    return window.innerWidth >= 420 ? 'Water ' + Omni.money(price) : 'Water';
  }

  /* ---------- menu rendering ---------- */
  function safeImageSrc(src) { return Omni.safeImageUrl ? (Omni.safeImageUrl(src) || '') : ''; }
  function fallbackAttr() { return ' data-fallback="' + esc(Omni.fallbackSVG()) + '"'; }
  function renderMenu() {
    var cats = Omni.categories();
    var items = Omni.items();
    var html = '';
    var known = {};
    cats.forEach(function (cat, idx) {
      known[String(cat.id)] = true;
      var list = items.filter(function (i) { return String(i.category) === String(cat.id); });
      if (!list.length) return;
      html += '<section class="menu-section" id="sec-' + esc(cat.id) + '" data-cat="' + esc(cat.id) + '">' +
        '<div class="sec-head"><h2 class="sec-title">' + esc(cat.name) + '</h2>' +
        '<span class="sec-count">' + list.length + ' items</span></div>' +
        '<div class="grid">' + list.map(function (item, i) { return card(item, i, idx); }).join('') + '</div></section>';
    });
    var more = items.filter(function (i) { return !known[String(i.category)]; });
    if (more.length) {
      html += '<section class="menu-section" id="sec-__more" data-cat="__more">' +
        '<div class="sec-head"><h2 class="sec-title">More</h2>' +
        '<span class="sec-count">' + more.length + ' items</span></div>' +
        '<div class="grid">' + more.map(function (item, i) { return card(item, i, cats.length); }).join('') + '</div></section>';
    }
    if (!html) {
      var failed = Omni.mode() === 'api' && Omni.lastError && Omni.lastError();
      if (Omni.mode() === 'api') {
        html = '<div class="empty" style="margin:40px auto;max-width:420px"><div class="empty__icon">' + icon('bag') + '</div>' +
          '<h3>' + (failed ? 'Menu unavailable' : 'Loading the menu…') + '</h3>' +
          '<p>' + (failed ? 'We could not reach the kitchen menu. Check your connection and try again.' : 'Fetching today’s dishes from the kitchen.') + '</p>' +
          (failed ? '<button class="btn btn--soft" id="retryMenu" type="button">Try again</button>' : '') + '</div>';
      } else {
        html = '<div class="empty" style="margin:40px auto;max-width:420px"><h3>Menu is empty</h3><p>No dishes are configured yet.</p></div>';
      }
    }
    $('#menuWrap').innerHTML = html;
    var retry = $('#retryMenu');
    if (retry) retry.addEventListener('click', function () {
      retry.disabled = true; retry.textContent = 'Loading…';
      Omni.refresh(false).then(function (ok) {
        if (!ok) { toast('Still offline — please try again.', 'info'); renderMenu(); }
      });
    });
    bindCards();
    observeSections();
    syncAll(false);
  }

  function card(item, i, sectionIdx) {
    var out = !item.available;
    var imgSrc = Omni.itemImage(item);
    return '<article class="food-card' + (out ? ' is-out' : '') + (item.tag ? ' is-featured' : '') + '" data-item="' + esc(item.id) + '" data-name="' + esc(String(item.name || '').toLowerCase()) + '">' +
      '<button class="card-media is-loading" data-open="' + esc(item.id) + '" aria-label="View ' + esc(item.name) + ' details">' +
        '<img src="' + esc(imgSrc) + '" alt="' + esc(item.name) + '" loading="lazy" decoding="async"' + fallbackAttr() + '>' +
        (out ? '<div class="sold-out"><span>Sold out</span></div>' : '') +
      '</button>' +
      '<div class="card-body">' +
        '<div class="dish-title">' +
          '<span class="diet diet--' + (item.veg ? 'veg' : 'nonveg') + '" title="' + (item.veg ? 'Vegetarian' : 'Non-vegetarian') + '" aria-label="' + (item.veg ? 'Vegetarian' : 'Non-vegetarian') + '"><i></i></span>' +
          '<h3 class="dish-name">' + esc(item.name) + '</h3>' +
          (item.tag ? '<span class="dish-tag">' + esc(item.tag) + '</span>' : '') +
        '</div>' +
        '<p class="dish-desc">' + esc(item.desc) + '</p>' +
        '<div class="card-foot">' +
          '<div class="price">' + Omni.money(item.price) + '</div>' +
          '<div class="card-action" data-action-for="' + esc(item.id) + '">' + actionHTML(item) + '</div>' +
        '</div>' +
      '</div>' +
    '</article>';
  }

  function actionHTML(item) {
    var q = qtyOf(item.id);
    if (!item.available) return '<button class="add-btn" disabled>Sold out</button>';
    if (q > 0) {
      return '<div class="stepper">' +
        '<button data-step="-1" data-id="' + esc(item.id) + '" aria-label="Remove one ' + esc(item.name) + '">' + icon('minus') + '</button>' +
        '<span class="stepper__qty">' + q + '</span>' +
        '<button data-step="1" data-id="' + esc(item.id) + '" aria-label="Add one ' + esc(item.name) + '">' + icon('plus') + '</button>' +
      '</div>';
    }
    return '<button class="add-btn" data-add="' + esc(item.id) + '"><span class="add-btn__label">Add</span>' +
      '<svg class="add-btn__plus" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></button>';
  }

  /* ---------- 3D interactions ---------- */
  var TILT_MAX = 4.5;          // degrees — sits inside the 3-5 degree brief
  var PARALLAX = 4;            // pixels — image moves independently of the card
  var MAGNET = 4;              // pixels — magnetic pull on Add / order controls

  function bindTilt() {
    if (reduced || !finePointer) return;
    $$('.food-card').forEach(function (card) {
      if (card.dataset.tilt === 'on') return;
      card.dataset.tilt = 'on';
      var raf = 0, rx = 0, ry = 0, px = 0, py = 0;
      function flush() {
        raf = 0;
        card.style.setProperty('--rx', rx.toFixed(2) + 'deg');
        card.style.setProperty('--ry', ry.toFixed(2) + 'deg');
        card.style.setProperty('--px', px.toFixed(3));
        card.style.setProperty('--py', py.toFixed(3));
      }
      card.addEventListener('pointermove', function (e) {
        var r = card.getBoundingClientRect();
        px = (e.clientX - r.left) / r.width - 0.5;
        py = (e.clientY - r.top) / r.height - 0.5;
        ry = px * TILT_MAX * 2;     // ±0.5 of the card = the full 4.5°
        rx = -py * TILT_MAX * 2;
        if (!raf) raf = requestAnimationFrame(flush);
      }, { passive: true });
      card.addEventListener('pointerleave', function () {
        px = 0; py = 0; rx = 0; ry = 0;
        if (!raf) raf = requestAnimationFrame(flush);
      });
    });
  }

  /** Magnetic pull: the control leans a few pixels toward the cursor. */
  function bindMagnetic(el) {
    if (!el || reduced || !finePointer || el.dataset.mag === '1') return;
    el.dataset.mag = '1';
    el.addEventListener('pointermove', function (e) {
      var r = el.getBoundingClientRect();
      var dx = ((e.clientX - r.left) / r.width - 0.5) * MAGNET * 2;
      var dy = ((e.clientY - r.top) / r.height - 0.5) * MAGNET * 2;
      el.style.setProperty('--magx', dx.toFixed(2) + 'px');
      el.style.setProperty('--magy', dy.toFixed(2) + 'px');
    }, { passive: true });
    el.addEventListener('pointerleave', function () {
      el.style.setProperty('--magx', '0px');
      el.style.setProperty('--magy', '0px');
    });
  }
  function bindMagnets() {
    $$('.add-btn').forEach(bindMagnetic);
    ['#cartBtn', '#orderFab'].forEach(function (sel) { bindMagnetic($(sel)); });
  }

  /* ---------- scroll reveal (350 ms, one-way) ---------- */
  var revealObserver = null;
  function revealCards() {
    var cards = $$('.food-card');
    if (!cards.length) return;
    if (reduced || !('IntersectionObserver' in window)) {
      cards.forEach(function (c) { c.style.opacity = '1'; });
      return;
    }
    if (revealObserver) revealObserver.disconnect();
    cards.forEach(function (c) { c.style.opacity = '0'; });
    revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var card = entry.target;
        revealObserver.unobserve(card);
        var siblings = card.parentNode ? Array.prototype.slice.call(card.parentNode.children) : [];
        var idx = Math.max(0, siblings.indexOf(card));
        var anim = card.animate([
          { opacity: 0, transform: 'translateY(16px) scale(.985)' },
          { opacity: 1, transform: 'none' }
        ], { duration: 350, delay: Math.min(idx * 45, 135), easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' });
        anim.onfinish = function () { card.style.opacity = '1'; anim.cancel(); };
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.06 });
    cards.forEach(function (c) { revealObserver.observe(c); });
  }

  function jumpCard(cardEl) {
    if (reduced || !cardEl) return;
    var media = cardEl.querySelector('.card-media');
    if (!media || !media.animate) return;
    media.animate([
      { transform: 'translateY(0) scale(1) rotateX(0deg)' },
      { transform: 'translateY(-16px) scale(1.025) rotateX(-7deg)', offset: 0.38 },
      { transform: 'translateY(0) scale(1) rotateX(0deg)' }
    ], { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }

  function orderTarget() {
    var fab = $('#orderFab');
    var btn = $('#cartBtn');
    if (fab && fab.offsetParent !== null) return fab;
    return btn;
  }

  /** The dish thumbnail itself arcs into the order control, then the badge bounces. */
  function flyToCart(fromEl, item) {
    if (reduced || !fromEl || fromEl.animate === undefined) return;
    var target = orderTarget();
    if (!target) return;
    var a = fromEl.getBoundingClientRect();
    var b = target.getBoundingClientRect();
    var dx = (b.left + b.width / 2) - (a.left + a.width / 2);
    var dy = (b.top + b.height / 2) - (a.top + a.height / 2);
    var thumb = document.createElement('div');
    thumb.className = 'fly-thumb';
    if (item) thumb.style.backgroundImage = 'url("' + String(Omni.itemImage(item)).replace(/["\\\n\r]/g, '') + '")';
    thumb.innerHTML = '<i>+1</i>';
    thumb.style.left = (a.left + a.width / 2 - 22) + 'px';
    thumb.style.top = (a.top + a.height / 2 - 22) + 'px';
    document.body.appendChild(thumb);
    var anim = thumb.animate([
      { transform: 'translate(0,0) scale(.55)', opacity: 0 },
      { transform: 'translate(' + (dx * 0.28) + 'px,' + (dy * 0.42 - 46) + 'px) scale(1.12)', opacity: 1, offset: 0.42 },
      { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(.3)', opacity: 0 }
    ], { duration: 620, easing: 'cubic-bezier(.4,0,.2,1)' });
    anim.onfinish = function () { thumb.remove(); };
    anim.oncancel = function () { thumb.remove(); };
  }

  function bindCards() {
    var wrap = $('#menuWrap');
    if (wrap.dataset.bound !== '1') {
      wrap.dataset.bound = '1';
      wrap.addEventListener('click', function (e) {
        var add = e.target.closest('[data-add]');
        var step = e.target.closest('[data-step]');

        if (!add && !step) {
          // tapping the photo or the text opens the layered detail view
          var cardEl = e.target.closest('.food-card');
          if (cardEl && !e.target.closest('.card-action')) {
            openItem(cardEl.getAttribute('data-item'), cardEl);
          }
          return;
        }

        if (add) {
          var c1 = add.closest('.food-card');
          var i1 = Omni.item(add.getAttribute('data-add'));
          addToCart(add.getAttribute('data-add'), 1);
          jumpCard(c1);
          flyToCart(add, i1);
          pulseOrderButton();
          return;
        }

        var id = step.getAttribute('data-id');
        var d = Number(step.getAttribute('data-step'));
        setQty(id, qtyOf(id) + d);
        if (d > 0) {
          jumpCard(step.closest('.food-card'));
          flyToCart(step, Omni.item(id));
        }
        pulseOrderButton();
      });
    }
    bindTilt();
    bindMagnets();
    markLoadedImages();
  }

  /** image shimmer: drop the skeleton the moment a photo is decoded */
  function markLoadedImages() {
    $$('.card-media img').forEach(function (img) {
      var box = img.parentNode;
      if (!box || !box.classList) return;
      if (img.complete && img.naturalWidth) { box.classList.remove('is-loading'); return; }
      img.addEventListener('load', function () { box.classList.remove('is-loading'); }, { once: true });
      img.addEventListener('error', function () {
        var fb = img.getAttribute('data-fallback');
        if (fb && img.dataset.fbApplied !== '1') { img.dataset.fbApplied = '1'; img.src = fb; }
        box.classList.remove('is-loading');
      }, { once: true });
    });
  }

  /* ---------- food detail reveal (image expands out of the card) ---------- */
  var itemSheetItem = null;

  function openItem(id, cardEl) {
    var item = Omni.item(id);
    if (!item) return;
    itemSheetItem = item;
    var hero = $('#itemHero');
    var img = $('#itemHeroImg');
    if (hero) hero.classList.remove('is-revealed');
    if (img) {
      img.onerror = function () { img.onerror = null; img.src = Omni.fallbackSVG(); };
      img.src = Omni.itemImage(item);
      img.alt = item.name;
    }
    renderItemSheet();
    openSheet('itemSheet', { instant: true });
    if (reduced) hero.classList.add('is-revealed');
    revealFromCard(cardEl, item);
  }

  function renderItemSheet() {
    var item = itemSheetItem;
    if (!item) return;
    var q = qtyOf(item.id);
    var body = $('#itemBody');
    var foot = $('#itemFoot');

    body.innerHTML =
      '<div class="dish-title" style="gap:9px">' +
        '<span class="diet diet--' + (item.veg ? 'veg' : 'nonveg') + '" aria-label="' + (item.veg ? 'Vegetarian' : 'Non-vegetarian') + '"><i></i></span>' +
        '<h2 class="item-name" id="itemName">' + esc(item.name) + '</h2>' +
        (item.tag ? '<span class="dish-tag">' + esc(item.tag) + '</span>' : '') +
      '</div>' +
      '<div class="item-price-row"><span class="item-price">' + Omni.money(item.price) + '</span></div>' +
      '<p class="item-desc">' + esc(item.desc) + '</p>' +
      '<div class="item-note">' + icon('info') + '<span>Cooked to order and sent straight to the kitchen — usually 12–18 minutes. Tell your waiter about any allergy and we will adjust.</span></div>' +
      (q > 0 ? '<div class="foot-note" style="justify-content:flex-start;margin-top:12px">' + icon('check') + 'Already in your order · ' + q + '</div>' : '');

    foot.style.display = '';
    if (!item.available) {
      foot.innerHTML = '<button class="btn btn--block" disabled>Sold out right now</button>';
      return;
    }
    if (q > 0) {
      foot.innerHTML = '<div class="item-foot-row">' +
          '<div class="stepper stepper--light" style="height:50px;flex:none">' +
            '<button data-item-step="-1" aria-label="Remove one">' + icon('minus') + '</button>' +
            '<span class="stepper__qty">' + q + '</span>' +
            '<button data-item-step="1" aria-label="Add one">' + icon('plus') + '</button>' +
          '</div>' +
          '<button class="btn btn--3d" id="itemDone">View order · ' + Omni.money(cartTotal()) + '</button>' +
        '</div>';
      $$('[data-item-step]', foot).forEach(function (b) {
        b.addEventListener('click', function () {
          var d = Number(b.getAttribute('data-item-step'));
          setQty(item.id, qtyOf(item.id) + d);
          if (d > 0) { flyToCart(b, item); pulseOrderButton(); }
          renderItemSheet();
        });
      });
      $('#itemDone').addEventListener('click', function () { closeSheet('itemSheet'); openSheet('cartSheet'); });
    } else {
      foot.innerHTML = '<div class="item-foot-row">' +
          '<button class="btn btn--3d" id="itemAddBtn">Add to order · ' + Omni.money(item.price) + '</button>' +
        '</div>';
      var btn = $('#itemAddBtn');
      bindMagnetic(btn);
      btn.addEventListener('click', function () {
        addToCart(item.id, 1);
        flyToCart(btn, item);
        pulseOrderButton();
        // the control swaps into a stepper in place — no jarring close
        renderItemSheet();
      });
    }
  }

  /** FLIP: clone the card photo at its final size and animate it out of the card (400 ms). */
  function revealFromCard(cardEl, item) {
    if (reduced || !cardEl || !cardEl.querySelector) return;
    var media = cardEl.querySelector('.card-media');
    var hero = $('#itemHero');
    if (!media || !hero) return;
    var from = media.getBoundingClientRect();
    var to = hero.getBoundingClientRect();
    if (!to.width || !to.height || !from.width) { if (hero) hero.classList.add('is-revealed'); return; }
    var clone = document.createElement('div');
    clone.className = 'media-clone';
    clone.style.cssText = 'left:' + to.left + 'px;top:' + to.top + 'px;width:' + to.width + 'px;height:' + to.height + 'px;';
    clone.innerHTML = '<img src="' + esc(Omni.itemImage(item)) + '" alt="">';
    document.body.appendChild(clone);
    var sx = from.width / to.width;
    var sy = from.height / to.height;
    var anim = clone.animate([
      { transform: 'translate(' + (from.left - to.left) + 'px,' + (from.top - to.top) + 'px) scale(' + sx + ',' + sy + ')', borderRadius: '14px' },
      { transform: 'none', borderRadius: '0px' }
    ], { duration: 400, easing: 'cubic-bezier(.2,.8,.2,1)' });
    anim.onfinish = function () { clone.remove(); hero.classList.add('is-revealed'); };
    anim.oncancel = function () { clone.remove(); hero.classList.add('is-revealed'); };
  }

  /** Hero depth: the banner drifts a few pixels under the content while scrolling. */
  function bindDepth() {
    if (reduced) return;
    var hero = $('.hero');
    var heroImg = $('#heroImg');
    if (!hero || !heroImg) return;
    document.documentElement.classList.add('has-depth');
    var ticking = false;
    function frame() {
      ticking = false;
      var y = window.scrollY || window.pageYOffset || 0;
      var h = hero.offsetHeight || 320;
      if (y > h * 1.6) return;
      heroImg.style.transform = 'translate3d(0,' + Math.min(y * 0.12, 26).toFixed(2) + 'px,0) scale(1.06)';
      var body = hero.querySelector('.hero__body');
      if (body) body.style.transform = 'translate3d(0,' + (Math.min(y, h) * 0.05).toFixed(2) + 'px,0)';
    }
    window.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; requestAnimationFrame(frame); }
    }, { passive: true });
    frame();
  }

  /** Count the money up/down instead of swapping digits (260 ms). */
  function animateAmount(el, to) {
    if (!el) return;
    var from = Number(el.dataset.val || 0);
    el.dataset.val = String(to);
    if (reduced || from === to || !window.requestAnimationFrame) { el.textContent = Omni.money(to); return; }
    if (el._raf) cancelAnimationFrame(el._raf);
    var t0 = 0, dur = 260;
    function step(t) {
      if (!t0) t0 = t;
      var k = Math.min(1, (t - t0) / dur);
      var e = 1 - Math.pow(1 - k, 3);
      el.textContent = Omni.money(Math.round(from + (to - from) * e));
      el._raf = k < 1 ? requestAnimationFrame(step) : 0;
    }
    el._raf = requestAnimationFrame(step);
  }

  function pulseOrderButton() {
    [$('#cartBtn'), $('#orderFab')].forEach(function (el) {
      if (!el) return;
      el.classList.remove('is-bump');
      void el.offsetWidth;
      el.classList.add('is-bump');
    });
  }

  /* ---------- single source of truth for the two order buttons ---------- */
  function syncAll(rerenderSheet) {
    $$('.card-action').forEach(function (box) {
      var id = box.getAttribute('data-action-for');
      var item = Omni.item(id);
      if (!item) return;
      var want = actionHTML(item);
      if (box.innerHTML !== want) {
        box.innerHTML = want;
        var q = box.querySelector('.stepper__qty');
        if (q) q.classList.add('qty-pop');
      }
    });

    var n = cartCount();
    var total = cartTotal();

    var badge = $('#cartBadge');
    badge.textContent = n;
    badge.classList.toggle('is-on', n > 0);

    var fabBadge = $('#fabBadge');
    fabBadge.textContent = n;
    fabBadge.classList.toggle('is-on', n > 0);

    $('#orderBtnLabel').textContent = n ? (n === 1 ? '1 item' : n + ' items') : 'Your order';
    animateAmount($('#orderBtnAmount'), total);
    animateAmount($('#fabAmount'), total);
    bindMagnets();
    $('#cartBtn').classList.toggle('is-active', n > 0);
    $('#orderFab').classList.toggle('is-active', n > 0);
    $('#orderFab').classList.toggle('has-items', n > 0);

    var wp = $('#waterBtn');
    wp.classList.toggle('is-added', hasWater());
    wp.setAttribute('aria-label', hasWater() ? 'Water bottle added' : 'Add a chilled water bottle');

    if (rerenderSheet !== false) renderCart();
  }

  /* ---------- category nav + scroll spy ---------- */
  function renderCatNav() {
    var baseCats = Omni.categories();
    var items = Omni.items();
    var known = {};
    baseCats.forEach(function (c) { known[String(c.id)] = true; });
    var cats = [{ id: 'all', name: 'All' }].concat(baseCats.map(function (c) { return { id: String(c.id), name: c.name }; }));
    var hasMore = items.some(function (i) { return !known[String(i.category)]; });
    if (hasMore) cats.push({ id: '__more', name: 'More' });
    $('#catNav').innerHTML = '<i class="cat-ind" id="catInd" aria-hidden="true"></i>' + cats.map(function (c, i) {
      var count = c.id === 'all' ? items.length
        : c.id === '__more' ? items.filter(function (x) { return !known[String(x.category)]; }).length
        : items.filter(function (x) { return String(x.category) === String(c.id); }).length;
      if (!count) return '';
      return '<button class="cat-chip' + (i === 0 ? ' is-active' : '') + '" data-cat="' + esc(c.id) + '">' + esc(c.name) + '<span class="count">' + count + '</span></button>';
    }).join('');
    moveCatInd(true);
    if ($('#catNav').dataset.bound === '1') return;
    $('#catNav').dataset.bound = '1';
    $('#catNav').addEventListener('click', function (e) {
      var chip = e.target.closest('.cat-chip');
      if (!chip) return;
      setActiveChip(chip.getAttribute('data-cat'));
      var cat = chip.getAttribute('data-cat');
      if (cat === 'all') {
        var heroEl = $('.hero');
        window.scrollTo({ top: (heroEl ? heroEl.offsetTop : 0) - headerHeight() - 8, behavior: 'smooth' });
      } else {
        var sec = $$('.menu-section').filter(function (s) { return s.getAttribute('data-cat') === cat; })[0];
        if (sec) window.scrollTo({ top: sec.getBoundingClientRect().top + window.scrollY - headerHeight() - 62, behavior: 'smooth' });
      }
    });
  }
  function setActiveChip(cat) {
    $$('.cat-chip').forEach(function (c) { c.classList.toggle('is-active', c.getAttribute('data-cat') === cat); });
    moveCatInd();
  }

  /** The forest pill slides and stretches to the active chip (250 ms spring). */
  function moveCatInd(instant) {
    var ind = $('#catInd');
    var active = $('.cat-chip.is-active');
    var scroller = $('#catNav');
    if (!ind || !active || !scroller) return;
    var r = active.getBoundingClientRect();
    var sr = scroller.getBoundingClientRect();
    if (instant) ind.style.transition = 'none';
    ind.style.width = r.width + 'px';
    ind.style.height = r.height + 'px';
    ind.style.transform = 'translate(' + (r.left - sr.left + scroller.scrollLeft) + 'px,' + (r.top - sr.top + scroller.scrollTop) + 'px)';
    if (instant) { void ind.offsetWidth; ind.style.transition = ''; }
    if (!instant && (r.left < sr.left + 12 || r.right > sr.right - 12)) {
      scroller.scrollTo({ left: scroller.scrollLeft + (r.left - sr.left) - 40, behavior: 'smooth' });
    }
  }
  var spy = null;
  function observeSections() {
    if (spy) spy.disconnect();
    if (!('IntersectionObserver' in window)) return;
    spy = new IntersectionObserver(function (entries) {
      var visible = entries.filter(function (e) { return e.isIntersecting; })
        .sort(function (a, b) { return b.intersectionRatio - a.intersectionRatio; })[0];
      if (visible) setActiveChip(visible.target.getAttribute('data-cat'));
    }, { rootMargin: '-120px 0px -60% 0px', threshold: [0.01, 0.25, 0.6] });
    $$('.menu-section').forEach(function (s) { spy.observe(s); });
  }

  function headerHeight() { var h = $('#hdr'); return h ? h.offsetHeight : 110; }
  function syncStickyTop() {
    var h = $('#hdr');
    if (!h) return;
    var hh = h.offsetHeight;
    document.documentElement.style.setProperty('--hdr-h', hh + 'px');
    $$('.cat-nav').forEach(function (n) { n.style.top = hh + 'px'; });
    $$('.menu-section').forEach(function (n) { n.style.scrollMarginTop = (hh + 56) + 'px'; });
  }

  /* ---------- search ---------- */
  function bindSearch() {
    var input = $('#searchInput');
    var field = $('#searchField');
    input.addEventListener('input', function () {
      query = input.value.trim().toLowerCase();
      field.classList.toggle('has-value', !!query);
      applySearch();
    });
    $('#clearSearch').addEventListener('click', function () {
      input.value = ''; query = ''; field.classList.remove('has-value'); applySearch(); input.focus();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === '/' && document.activeElement !== input) { e.preventDefault(); input.focus(); }
      if (e.key === 'Escape' && document.activeElement === input) { $('#clearSearch').click(); input.blur(); }
    });
  }
  function applySearch() {
    var shown = 0;
    $$('.food-card').forEach(function (c) {
      var hit = !query || c.getAttribute('data-name').indexOf(query) > -1;
      c.classList.toggle('is-hidden', !hit);
      if (hit) shown++;
    });
    $$('.menu-section').forEach(function (sec) {
      var any = sec.querySelector('.food-card:not(.is-hidden)');
      sec.style.display = any ? '' : 'none';
    });
    var banner = $('#searchSummary');
    if (query) {
      banner.style.display = 'flex';
      banner.innerHTML = shown
        ? '<span>' + icon('search') + '</span><div><b>' + shown + '</b> dish' + (shown === 1 ? '' : 'es') + ' matching “' + esc(query) + '”</div>'
        : '<span>' + icon('search') + '</span><div>No dishes match “' + esc(query) + '”.</div>';
    } else {
      banner.style.display = 'none';
    }
  }

  /* ---------- sheets ---------- */
  var sheetReturnFocus = null;
  var FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
  function getFocusable(root) {
    return $$(FOCUSABLE, root).filter(function (el) {
      return el.offsetParent !== null || el === document.activeElement;
    });
  }
  function restoreSheetFocus() {
    var el = sheetReturnFocus;
    sheetReturnFocus = null;
    if (el && el.focus && document.contains(el)) {
      try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (err) {} }
    }
  }
  function openSheet(id, opts) {
    var s = document.getElementById(id);
    if (!s) return;
    if (!$('.sheet.is-open')) sheetReturnFocus = document.activeElement;
    if (opts && opts.instant) {
      s.classList.add('sheet--instant');
      setTimeout(function () { s.classList.remove('sheet--instant'); }, 460);
    }
    s.classList.add('is-open');
    s.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    document.body.classList.add('is-sheet-open');
    if (id === 'cartSheet') renderCart();
    if (id === 'billSheet') { billState.fetchedAt = 0; billSignature = ''; renderBill(); startBillTicker(); }
    if (id === 'aboutSheet') renderAbout();
    var focusable = getFocusable(s)[0];
    if (focusable) setTimeout(function () {
      if (s.classList.contains('is-open')) {
        try { focusable.focus({ preventScroll: true }); } catch (e) {}
      }
    }, 320);
  }
  function closeSheet(id) {
    var s = document.getElementById(id);
    if (!s) return;
    s.classList.remove('is-open');
    s.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    if (id === 'billSheet') stopBillTicker();
    if (!$('.sheet.is-open')) {
      document.body.classList.remove('is-sheet-open');
      restoreSheetFocus();
    }
  }
  function closeAllSheets() {
    var wasOpen = $$('.sheet.is-open').length > 0;
    $$('.sheet.is-open').forEach(function (s) { s.classList.remove('is-open'); s.setAttribute('aria-hidden', 'true'); });
    stopBillTicker();
    document.body.style.overflow = '';
    document.body.classList.remove('is-sheet-open');
    if (wasOpen) restoreSheetFocus();
  }

  /* ---------- cart ---------- */
  function renderCart() {
    var body = $('#cartBody');
    var foot = $('#cartFoot');
    var ls = lines();

    if (!ls.length) {
      body.innerHTML = '<div class="empty"><div class="empty__icon">' + icon('bag') + '</div>' +
        '<h3>Your order is empty</h3><p>Browse the menu and tap <b>Add</b> on anything you like.</p></div>';
      foot.style.display = 'none';
      return;
    }
    foot.style.display = '';

    var html = ls.map(function (l) {
      return '<div class="cart-line">' +
        '<div class="cart-line__img"><img src="' + esc(l.img) + '" alt=""' + fallbackAttr() + '></div>' +
        '<div class="cart-line__main">' +
          '<div class="cart-line__top">' +
            '<div class="cart-line__name">' + esc(l.name) + '</div>' +
            '<div class="cart-line__price">' + Omni.money(l.price * l.qty) + '</div>' +
          '</div>' +
          '<div class="cart-line__meta">' + Omni.money(l.price) + ' each' + (l.water ? ' · chilled' : '') + '</div>' +
          '<div class="cart-line__row">' +
            '<div class="stepper stepper--light">' +
              '<button data-sheet-step="-1" data-id="' + esc(l.id) + '" aria-label="Decrease">' + icon('minus') + '</button>' +
              '<span class="stepper__qty">' + l.qty + '</span>' +
              '<button data-sheet-step="1" data-id="' + esc(l.id) + '" aria-label="Increase">' + icon('plus') + '</button>' +
            '</div>' +
            '<button class="line-remove" data-remove="' + esc(l.id) + '">Remove</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');

    // ---- water suggestion, shown before the order is placed ----
    var water = Omni.waterItem();
    if (!hasWater() && water) {
      if (cart.waterDismissed && !waterNudge) {
        html += '<button class="upsell upsell--mini" id="upsellMini" type="button">' +
          '<span class="upsell__img"><img src="' + esc(Omni.itemImage(water)) + '" alt=""' + fallbackAttr() + '></span>' +
          '<span class="upsell__main"><span class="upsell__title">' + icon('water') + 'Add a water bottle?</span>' +
          '<span class="upsell__desc">Chilled 1L bottle · ' + Omni.money(water.price) + '</span></span>' +
          '<span class="upsell__add">' + icon('plus') + 'Add</span></button>';
      } else {
        html += '<div class="upsell' + (waterNudge ? ' is-urgent' : '') + '" id="upsellCard">' +
          '<div class="upsell__img"><img src="' + esc(Omni.itemImage(water)) + '" alt="Water bottle"' + fallbackAttr() + '></div>' +
          '<div class="upsell__main">' +
            '<div class="upsell__title">' + icon('water') + 'Add a chilled water bottle?</div>' +
            '<div class="upsell__desc">Most tables add one. 1 litre · ' + Omni.money(water.price) + '</div>' +
          '</div>' +
          '<div class="upsell__actions">' +
            '<button class="upsell__add" id="upsellAdd" type="button">' + icon('plus') + Omni.money(water.price) + '</button>' +
            '<button class="upsell__skip" id="upsellSkip" type="button">No thanks</button>' +
          '</div></div>';
      }
    } else if (water) {
      html += '<div class="upsell is-done" style="background:var(--success-soft);border-color:#CBE4D6">' +
        '<div class="upsell__img"><img src="' + esc(Omni.itemImage(water)) + '" alt=""' + fallbackAttr() + '></div>' +
        '<div class="upsell__main"><div class="upsell__title" style="color:#1D5A3B">' + icon('check') + 'Water added to your order</div>' +
        '<div class="upsell__desc" style="color:#3C7355">Your table stays hydrated for the whole meal.</div></div></div>';
    }
    body.innerHTML = html;

    var total = cartTotal();
    var n = cartCount();
    foot.innerHTML =
      '<div class="totals totals--single">' +
        '<div class="totals__row totals__row--total"><span>Total payable <small style="font-weight:600;color:var(--muted);font-size:12.5px">· ' + n + (n === 1 ? ' item' : ' items') + '</small></span><span>' + Omni.money(total) + '</span></div>' +
      '</div>' +
      '<button class="btn btn--block btn--3d" id="placeOrder">' +
        (waterNudge && !hasWater() ? 'Place order without water' : 'Place order · ' + Omni.money(total)) + '</button>' +
      '<div class="foot-note">' + icon('check') + 'Sent straight to the kitchen · Table ' + esc(table) + '</div>';

    $('#placeOrder').addEventListener('click', attemptPlaceOrder);
    var upAdd = $('#upsellAdd');
    if (upAdd) upAdd.addEventListener('click', function () { addWater(true); });
    var upMini = $('#upsellMini');
    if (upMini) upMini.addEventListener('click', function () { addWater(true); });
    var upSkip = $('#upsellSkip');
    if (upSkip) upSkip.addEventListener('click', function () {
      cart.waterDismissed = true; waterNudge = false; saveCart(); renderCart();
      toast('No problem — water is always one tap away in the header.', 'info');
    });
  }

  function addWater(fromUpsell) {
    var w = Omni.waterItem();
    if (!w) return;
    cart.waterDismissed = false;
    waterNudge = false;
    addToCart(w.id, 1);
    pulseOrderButton();
    if (fromUpsell) toast('Water bottle added · ' + Omni.money(w.price), 'water');
  }

  function attemptPlaceOrder() {
    if (!lines().length) return;
    if (!hasWater() && !cart.waterDismissed && !waterNudge) {
      waterNudge = true;
      renderCart();
      var card = $('#upsellCard');
      if (card) { card.classList.add('is-urgent'); card.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      toast('One more thing — add a chilled water bottle for ' + Omni.money((Omni.waterItem() || {}).price || 20) + '?', 'water');
      return;
    }
    placeOrder();
  }

  var sending = false;
  function placeOrder() {
    if (sending) return;
    var ls = lines();
    if (!ls.length) { toast('Your order is empty — add a dish first.', 'info'); return; }
    if (ls.some(function (l) { return !l.available; })) {
      toast('One of your dishes just sold out — remove it to continue.', 'info');
      syncAll(); return;
    }
    sending = true;
    var fingerprint = cartFingerprint(ls);
    // Reuse one idempotency key for retries of the exact same cart. If the
    // guest edits the cart, a new key is generated so the new items are not
    // collapsed into the old order.
    if (!cart.orderKey || cart.orderFingerprint !== fingerprint) {
      cart.orderKey = newIdempotencyKey();
      cart.orderFingerprint = fingerprint;
      saveCart();
    }
    var btn = $('#placeOrder');
    if (btn) { btn.disabled = true; btn.textContent = 'Sending to kitchen…'; }

    var payload = {
      table: table,
      type: 'order',
      idempotencyKey: cart.orderKey,
      items: ls.map(function (l) { return { itemId: l.id, name: l.name, price: l.price, qty: l.qty }; })
    };

    Omni.submitOrder(payload).then(function (order) {
      sending = false;
      addSessionRef(order);
      Omni.pushNotification({
        title: 'New order ' + order.code,
        msg: 'Table ' + table + ' · ' + order.items.reduce(function (a, i) { return a + i.qty; }, 0) + ' items · ' + Omni.money(order.total),
        topic: 'kitchen'
      });
      // once the guest has ordered water (or declined it), stop asking on later orders
      var askedWater = cart.waterDismissed || ls.some(function (l) { return l.water; });
      cart = { items: [], waterDismissed: askedWater, orderKey: null, orderFingerprint: null };
      waterNudge = false;
      saveCart();
      closeAllSheets();
      syncAll();
      showSuccess(order);
    }).catch(function (err) {
      sending = false;
      renderCart();
      var queued = !!(err && err.queued);
      if (queued) {
        var foot = $('#cartFoot');
        if (foot && !$('#retryPending')) {
          var bar = document.createElement('div');
          bar.className = 'pending-bar';
          bar.id = 'retryPending';
          bar.innerHTML = '<span><b>Could not reach the kitchen.</b> Your order is saved on this device — retry when the connection is back.</span>' +
            '<button class="btn btn--sm" id="retryOrder" type="button">Retry</button>';
          foot.insertBefore(bar, foot.firstChild);
          $('#retryOrder').addEventListener('click', function () {
            var b = $('#retryPending'); if (b) b.remove();
            sending = false; placeOrder();
          });
        }
        toast('Order not sent — saved on this device. Tap retry.', 'info');
      } else {
        // Validation/auth errors will never succeed on retry; ask the guest to fix the cart.
        var status = err && err.status;
        var msg = status === 400 || status === 404
          ? 'Some items could not be ordered — please review your cart.'
          : status === 409
            ? 'That order was already sent — please refresh your bill.'
            : 'Could not place the order. Please try again.';
        toast(msg, 'info');
        if (status === 409) { cart.orderKey = null; cart.orderFingerprint = null; saveCart(); }
      }
    });
  }

  var successReturnFocus = null;

  function openSuccess() {
    var el = $('#success');
    if (!el || el.classList.contains('is-open')) return;
    successReturnFocus = document.activeElement;
    el.classList.add('is-open');
    el.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    var first = getFocusable(el)[0];
    if (first) setTimeout(function () { try { first.focus({ preventScroll: true }); } catch (e) {} }, 40);
  }

  function closeSuccess(restoreFocus) {
    var el = $('#success');
    if (!el) return;
    el.classList.remove('is-open');
    el.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    var back = successReturnFocus;
    successReturnFocus = null;
    if (restoreFocus !== false && back && back.focus && document.contains(back)) {
      try { back.focus({ preventScroll: true }); } catch (e) { try { back.focus(); } catch (err) {} }
    }
  }

  function showSuccess(order) {
    $('#successOrder').textContent = order.code;
    $('#successTable').textContent = 'Table ' + table;
    $('#successTotal').textContent = Omni.money(order.total);
    $('#successItems').textContent = order.items.length + (order.items.length === 1 ? ' item' : ' items');
    $('#successTime').textContent = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    openSuccess();
    $$('.check-ring .ring-fg, .check-ring .tick svg').forEach(function (n) {
      n.style.animation = 'none'; void n.offsetWidth; n.style.animation = '';
    });
  }

  /* ---------- live bill (server-backed: Omni.getTableBill → GET /api/orders?table=) ---------- */
  var billState = { orders: [], loading: true, fetchedAt: 0, error: false };

  function loadBill() {
    return Omni.getTableBill(table, 50, visitStart).then(function (orders) {
      billState.orders = orders || [];
      billState.loading = false;
      billState.error = false;
      billState.fetchedAt = Date.now();
      return billState.orders;
    }).catch(function () {
      billState.loading = false;
      billState.error = true;
      return billState.orders;
    });
  }

  function billTotals() {
    var sub = billState.orders.reduce(function (a, o) { return a + (Number(o.subtotal) || 0); }, 0);
    var items = billState.orders.reduce(function (a, o) {
      return a + (o.items || []).reduce(function (b, l) { return b + (Number(l.qty) || 0); }, 0);
    }, 0);
    return { orders: billState.orders, sub: sub, total: sub, items: items };
  }

  function startBillTicker() {
    stopBillTicker();
    billTimer = setInterval(function () {
      if (!$('#billSheet').classList.contains('is-open')) return stopBillTicker();
      renderBill();
    }, 4000);
  }
  function stopBillTicker() { if (billTimer) { clearInterval(billTimer); billTimer = null; } }

  function renderBill() {
    var r = Omni.restaurant();
    var body = $('#billBody');
    var foot = $('#billFoot');
    if (!billState.fetchedAt) {
      // The loading placeholder replaces the table, so the next paint must
      // always run even if the data ends up identical to the last render.
      billSignature = '';
      body.innerHTML = '<div class="bill-loading"><span class="spin"></span>Loading your live bill…</div>';
      foot.style.display = 'none';
    }
    return loadBill().then(function () {
      // Never present an unreachable kitchen as "no orders yet".
      if (billState.error && !billState.fetchedAt) { paintBillError(body, foot); return; }
      paintBill(r, body, foot);
      if (billState.error) {
        var warn = $('#billOffline');
        if (!warn) {
          warn = document.createElement('div');
          warn.id = 'billOffline';
          warn.className = 'pending-bar';
          warn.innerHTML = '<span><b>Connection lost.</b> Showing the last loaded bill — retrying automatically.</span>';
          body.insertBefore(warn, body.firstChild);
        }
      }
    });
  }

  function paintBillError(body, foot) {
    billSignature = '';
    $('#billSub').innerHTML = '<span class="live-pip" style="background:#C0392B"></span>Table ' + esc(table) + ' · offline';
    body.innerHTML = '<div class="empty"><div class="empty__icon">' + icon('bill') + '</div>' +
      '<h3>Could not load your bill</h3><p>Check your connection and try again.</p>' +
      '<button class="btn btn--sm" id="billRetry" type="button" style="margin-top:12px">Retry</button></div>';
    foot.style.display = 'none';
    $('#billRetry').addEventListener('click', function () { billState.fetchedAt = 0; renderBill(); });
  }

  function paintBill(r, body, foot) {
    var t = billTotals();
    var mine = sessionRefs().map(function (x) { return x.id; });
    var req = Omni.openRequests(table).filter(function (o) { return o.type === 'bill'; })[0];
    $('#billSub').innerHTML = '<span class="live-pip"></span>Live · Table ' + esc(table) + ' · updated ' +
      new Date(billState.fetchedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    // The ticker re-paints every 4 s. Rebuilding the table on identical data
    // would drop the scroll position and re-enable a button the guest just
    // pressed, so only the "updated" stamp above changes when nothing moved.
    var sig = JSON.stringify([
      t.orders.map(function (o) { return [o.id, o.status, o.total, (o.items || []).length]; }),
      req ? req.id : '', t.total, t.items, !!billState.error
    ]);
    if (sig === billSignature) return;
    billSignature = sig;

    var html = '';
    if (req) {
      html += '<div class="bill-requested"><span>' + icon('bell') + '</span><div>' +
        '<h4>Bill requested</h4><p>Your waiter has been notified and is bringing the bill to Table ' + esc(table) + '. You can keep ordering in the meantime.</p>' +
        '</div></div>';
    }

    if (!t.orders.length) {
      html += '<div class="empty"><div class="empty__icon">' + icon('bill') + '</div>' +
        '<h3>No orders on this bill yet</h3><p>This bill fills up live — every order placed at Table ' + esc(table) + ' during your visit appears here within seconds.</p></div>';
      body.innerHTML = html;
      foot.style.display = 'none';
      return;
    }

    html += '<div class="bill-section">' +
      '<div class="bill-section__head"><span>' + t.orders.length + ' order' + (t.orders.length === 1 ? '' : 's') + ' · ' + t.items + ' item' + (t.items === 1 ? '' : 's') + '</span>' +
      '<span class="live-pip-wrap"><i class="live-pip"></i>live</span></div>' +
      '<table class="bill-table"><thead><tr><th>Item</th><th>Qty</th><th>Amount</th></tr></thead><tbody>';
    t.orders.forEach(function (o) {
      var isMine = mine.indexOf(o.id) > -1;
      (o.items || []).forEach(function (l, i) {
        html += '<tr>' +
          '<td>' + esc(l.name) + (i === 0
            ? '<div class="bill-table__meta">' + esc(o.code) + ' · ' + fmtTime(o.createdAt) + (isMine ? ' · <b class="bill-you">your order</b>' : '') + '</div>'
            : '') + '</td>' +
          '<td>' + esc(l.qty) + '</td><td>' + Omni.money(l.price * l.qty) + '</td></tr>';
      });
      html += '<tr class="is-subtotal"><td colspan="2">' + esc(o.code) + ' subtotal · ' + esc(statusLabel(o.status)) + '</td><td>' + Omni.money(o.subtotal) + '</td></tr>';
    });
    html += '</tbody></table></div>';

    html += '<div class="bill-total">' +
      '<div><div class="bill-total__label">Total payable</div>' +
      '<div class="bill-total__value">' + Omni.money(t.total) + '</div>' +
      '<div class="bill-total__meta">Table ' + esc(table) + ' · ' + t.items + (t.items === 1 ? ' item' : ' items') + '</div></div>' +
      '<div style="text-align:right"><div class="bill-total__label">Pay to</div><div style="font-size:13px;font-weight:700;margin-top:3px">' + esc(r.upi) + '</div>' +
      '<div class="bill-total__meta">UPI · card at counter</div></div></div>';

    html += '<div class="note">' + icon('info') + '<span>This is a live running bill — it updates the moment the kitchen receives an order. Ask for a printed copy when you request the bill.</span></div>';

    body.innerHTML = html;
    foot.style.display = req ? 'none' : '';
    if (!req) {
      foot.innerHTML = '<button class="btn btn--block" id="requestBill">' + icon('bill') + ' Request bill · ' + Omni.money(t.total) + '</button>' +
        '<div class="foot-note">' + icon('bell') + 'Your waiter is notified instantly · no queue at the counter</div>';
      $('#requestBill').addEventListener('click', requestBill);
    }
  }

  function requestBill() {
    var btn = $('#requestBill');
    if (btn) {
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = 'Requesting bill…';
    }
    var req;
    try { req = Omni.requestBill(table); } catch (e) { req = Promise.reject(e); }
    Promise.resolve(req).then(function () {
      var t = billTotals();
      Omni.pushNotification({
        title: 'Bill requested · Table ' + table,
        msg: t.orders.length + ' orders · ' + Omni.money(t.total) + ' payable',
        topic: 'waiters'
      });
      closeSheet('billSheet');
      toast('Bill requested — waiter notified for Table ' + table, 'bell');
      setTimeout(function () {
        billState.fetchedAt = 0;
        billSignature = '';
        openSheet('billSheet');
      }, 300);
    }).catch(function () {
      var cur = $('#requestBill');
      if (cur) {
        cur.disabled = false;
        cur.innerHTML = icon('bill') + ' Request bill · ' + Omni.money(billTotals().total);
      }
      toast('Could not reach the waiter — please try again.', 'info');
    });
  }

  function statusLabel(s) {
    return ({ new: 'sent to kitchen', preparing: 'preparing', ready: 'ready', delivered: 'served', cancelled: 'cancelled' })[s] || s;
  }

  /* ---------- about / find us ---------- */
  function renderAbout() {
    var r = Omni.restaurant();
    var links = r.links || {};
    $('#aboutTitle').textContent = r.name;
    $('#aboutBody').innerHTML =
      '<div class="about">' +
        '<div class="about__dp">' + logoSVG(72, 'about__logo') + '</div>' +
        '<div class="about__chips">' +
          '<span class="about__chip">' + icon('star') + esc(r.rating) + ' · ' + esc(r.reviews) + ' ratings</span>' +
          '<span class="about__chip">' + icon('clock') + esc(r.hours) + '</span>' +
        '</div>' +
        '<p class="about__addr">' + icon('pin') + '<span>' + esc(r.address) + '</span></p>' +
        '<div class="about__links">' +
          '<a class="link-row link-row--maps" href="' + esc(safeHref(links.maps)) + '" target="_blank" rel="noopener">' +
            '<span class="link-row__icon">' + icon('pin') + '</span>' +
            '<span class="link-row__text"><b>Google Maps</b><small>Directions, photos and reviews</small></span>' +
            '<span class="link-row__chev">' + icon('chev') + '</span></a>' +
          '<a class="link-row link-row--ig" href="' + esc(safeHref(links.instagram)) + '" target="_blank" rel="noopener">' +
            '<span class="link-row__icon">' + icon('instagram') + '</span>' +
            '<span class="link-row__text"><b>Instagram</b><small>@midlandrestaurant · daily specials</small></span>' +
            '<span class="link-row__chev">' + icon('chev') + '</span></a>' +
          '<a class="link-row link-row--web" href="' + esc(safeHref(links.website)) + '" target="_blank" rel="noopener">' +
            '<span class="link-row__icon">' + icon('globe') + '</span>' +
            '<span class="link-row__text"><b>midlandrestaurant.in</b><small>Branches, bakery and EV charging</small></span>' +
            '<span class="link-row__chev">' + icon('chev') + '</span></a>' +
        '</div>' +
        '<div class="note" style="margin-top:14px">' + icon('info') +
          '<span>You are ordering at <b>Table ' + esc(table) + '</b>. Scan the QR on the table any time to reopen this menu.</span></div>' +
      '</div>';
  }

  /* ---------- success / wiring ---------- */
  function bindSuccess() {
    $('#successClose').addEventListener('click', function () {
      closeSuccess();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    $('#successBill').addEventListener('click', function () {
      closeSuccess(false);
      openSheet('billSheet');
    });
  }

  function fmtTime(ts) { return new Date(ts).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function bindChrome() {
    $('#cartBtn').addEventListener('click', function () { openSheet('cartSheet'); });
    $('#orderFab').addEventListener('click', function () { openSheet('cartSheet'); });
    $('#waterBtn').addEventListener('click', function () {
      var w = Omni.waterItem();
      if (!w) return;
      addWater(false);
      toast('Water bottle added · ' + Omni.money(w.price), 'water');
    });
    $('#billBtn').addEventListener('click', function () { openSheet('billSheet'); });
    $('#brandBtn').addEventListener('click', function () { openSheet('aboutSheet'); });
    $('#dpBtn').addEventListener('click', function () { openSheet('aboutSheet'); });
    $$('[data-open-about]').forEach(function (a) {
      a.addEventListener('click', function (e) { e.preventDefault(); openSheet('aboutSheet'); });
    });
    $$('[data-close-sheet]').forEach(function (b) {
      b.addEventListener('click', function () { closeSheet(b.getAttribute('data-close-sheet')); });
    });
    $$('.sheet').forEach(function (s) {
      s.querySelector('.sheet__scrim').addEventListener('click', function () { closeSheet(s.id); });
    });
    document.addEventListener('keydown', function (e) {
      var successOpen = $('#success') && $('#success').classList.contains('is-open');
      if (successOpen) {
        if (e.key === 'Escape') { e.preventDefault(); closeSuccess(); return; }
        if (e.key === 'Tab') {
          var sf = getFocusable($('#success'));
          if (sf.length) {
            var sFirst = sf[0], sLast = sf[sf.length - 1];
            if (e.shiftKey && (document.activeElement === sFirst || !$('#success').contains(document.activeElement))) {
              e.preventDefault(); sLast.focus();
            } else if (!e.shiftKey && (document.activeElement === sLast || !$('#success').contains(document.activeElement))) {
              e.preventDefault(); sFirst.focus();
            }
          }
        }
        return;
      }
      if (e.key === 'Escape') { closeAllSheets(); return; }
      if (e.key !== 'Tab') return;
      var open = $$('.sheet.is-open').pop();
      if (!open) return;
      var f = getFocusable(open);
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || !open.contains(document.activeElement))) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !open.contains(document.activeElement))) {
        e.preventDefault(); first.focus();
      }
    });
    // Fallback for any product image that fails to load (listeners are never inline).
    document.addEventListener('error', function (e) {
      var img = e.target;
      if (!img || !img.tagName || img.tagName !== 'IMG') return;
      var fb = img.getAttribute('data-fallback');
      if (fb && img.dataset.fbApplied !== '1') {
        img.dataset.fbApplied = '1';
        img.src = fb;
      }
    }, true);

    $('#cartBody').addEventListener('click', function (e) {
      var step = e.target.closest('[data-sheet-step]');
      if (step) {
        var id = step.getAttribute('data-id');
        setQty(id, qtyOf(id) + Number(step.getAttribute('data-sheet-step')));
        return;
      }
      var rm = e.target.closest('[data-remove]');
      if (rm) { removeLine(rm.getAttribute('data-remove')); toast('Removed from order', 'info'); }
    });

    window.addEventListener('resize', function () {
      syncStickyTop();
      $('#waterLabel').textContent = waterLabelText();
      moveCatInd(true);
    });
    var stuck = false;
    window.addEventListener('scroll', function () {
      var s = window.scrollY > 8;
      if (s !== stuck) { stuck = s; $('#hdr').classList.toggle('is-stuck', s); }
    }, { passive: true });
  }

  /* ---------- server refresh with backoff ---------- */
  var refreshTimer = null;
  var refreshFailures = 0;

  function scheduleRefresh() {
    if (refreshTimer) clearTimeout(refreshTimer);
    var delay = refreshFailures === 0 ? 60000 : Math.min(300000, 15000 * Math.pow(2, refreshFailures));
    refreshTimer = setTimeout(function () {
      Omni.refresh(false).then(function (ok) {
        refreshFailures = ok ? 0 : refreshFailures + 1;
        scheduleRefresh();
      });
    }, delay);
  }

  /* ---------- boot ---------- */
  function boot() {
    tableExists(function (ok) {
      if (!ok) {
        showTableProblem('Table ' + esc(table) + ' is not set up yet. Please check the number on your QR code, or ask a member of staff.');
        return;
      }
      startApp();
    });
  }

  function startApp() {
    renderChrome();
    renderCatNav();
    renderMenu();
    revealCards();
    bindDepth();
    renderCart();
    bindChrome();
    bindSearch();
    bindSuccess();
    syncStickyTop();
    setTimeout(syncStickyTop, 300);
    Omni.on('pendingDropped', function (d) {
      if (!d) return;
      var what = d.type === 'bill' ? 'bill request' : d.type === 'water' ? 'water request' : 'order';
      var reason = d.reason === 'rejected' ? 'the kitchen could not accept it' : 'it could not be delivered';
      toast('An earlier unsent ' + what + ' was not sent — ' + reason + '. Please try again.', 'info');
    });
    if (Omni.mode() === 'api') {
      Omni.flushPending();
      Omni.refresh(false).then(function (ok) {
        refreshFailures = ok ? 0 : 1;
        if (!ok) {
          toast('Could not load the menu — check your connection.', 'info');
          renderMenu();
        }
        scheduleRefresh();
      });
    }

    Omni.on('menu', function () {
      renderChrome(); renderCatNav(); renderMenu(); revealCards(); applySearch();
    });
    Omni.on('change', function () {
      syncAll(false);
      if ($('#billSheet').classList.contains('is-open')) renderBill();
    });
    window.addEventListener('focus', function () {
      syncAll(false);
      if ($('#billSheet').classList.contains('is-open')) renderBill();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
