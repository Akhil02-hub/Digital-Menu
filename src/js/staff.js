/* ============================================================
   Omni.sitee · Staff panel
   ============================================================ */
(function () {
  'use strict';
  var Omni = window.Omni;
  if (!Omni) return;

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var view = 'dashboard';
  var dashFilter = 'active';
  var orderFilter = 'active';
  var orderQuery = '';
  var menuQuery = '';
  var confirmDelete = null;

  var TITLES = {
    dashboard: ['Dashboard', 'Live service · Mid-Land Restaurant'],
    orders: ['Orders', 'Table-wise tickets and delivery status'],
    menu: ['Menu management', 'Items, prices and availability'],
    qr: ['QR codes', 'One code per table'],
    settings: ['Settings', 'Restaurant and notification configuration']
  };

  /* ---------- helpers ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function ic(name, size) {
    var s = size || 15;
    var paths = {
      pin: '<path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11Z"/><circle cx="12" cy="10" r="2.6"/>',
      water: '<path d="M12 2.7S5.5 9.4 5.5 14a6.5 6.5 0 0 0 13 0C18.5 9.4 12 2.7 12 2.7Z"/>',
      bill: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z"/><path d="M9 8h6M9 12h6"/>',
      bell: '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
      check: '<path d="M20 6 9 17l-5-5"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
      download: '<path d="M12 3v12M7 11l5 5 5-5"/><path d="M5 21h14"/>',
      trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>',
      edit: '<path d="M4 20h4L20 8l-4-4L4 16v4Z"/>',
      x: '<path d="M18 6 6 18M6 6l12 12"/>',
      play: '<path d="M7 4l13 8-13 8V4Z"/>',
      arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>'
    }[name] || '';
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  }
  function timeAgo(ts) {
    var d = Math.max(0, Date.now() - ts);
    var m = Math.floor(d / 60000);
    if (m < 1) return 'just now';
    if (m === 1) return '1 min ago';
    if (m < 60) return m + ' min ago';
    var h = Math.floor(m / 60);
    if (h < 24) return h + ' hr ago';
    return Math.floor(h / 24) + 'd ago';
  }
  function fmtTime(ts) {
    return new Date(ts).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  }
  var STATUS_LABEL = { new: 'New', preparing: 'Preparing', ready: 'Ready', delivered: 'Delivered' };

  function toast(msg, kind) {
    var stack = $('#toasts');
    if (!stack) return;
    var t = document.createElement('div');
    t.className = 'toast toast--' + (kind || 'info');
    t.innerHTML = ic(kind === 'success' ? 'check' : kind === 'water' ? 'water' : 'bell') + '<span>' + esc(msg) + '</span>';
    stack.appendChild(t);
    setTimeout(function () { t.classList.add('is-out'); setTimeout(function () { t.remove(); }, 220); }, 2600);
  }

  /* ---------- auth ---------- */
  function bootAuth() {
    if (Omni.session('staff')) return showApp();
    $('#authScreen').style.display = '';
    $('#app').style.display = 'none';

    $('#pwToggle').addEventListener('click', function () {
      var pw = $('#pw');
      pw.type = pw.type === 'password' ? 'text' : 'password';
    });

    $('#loginForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var pw = $('#pw').value;
      Omni.verify('staff', pw).then(function (ok) {
        if (ok) {
          Omni.login('staff');
          $('#loginError').classList.remove('is-on');
          showApp();
        } else {
          var err = $('#loginError');
          err.classList.remove('is-on');
          void err.offsetWidth;
          err.classList.add('is-on');
          $('#pw').select();
        }
      });
    });
  }
  function logout() {
    Omni.logout('staff');
    location.reload();
  }

  function showApp() {
    $('#authScreen').style.display = 'none';
    $('#app').style.display = 'grid';
    bindShell();
    renderAll();
    if (Omni.mode() === 'api') Omni.refresh(true, false);
    setInterval(function () {
      if (Omni.mode() === 'api') Omni.refresh(true, false);
      renderOrders(); renderFeed();
    }, 10000);
  }

  /* ---------- shell ---------- */
  function bindShell() {
    $('#sideNav').addEventListener('click', function (e) {
      var b = e.target.closest('[data-view]');
      if (!b) return;
      setView(b.getAttribute('data-view'));
    });
    $('#logoutBtn').addEventListener('click', logout);
    $('#topLogout').addEventListener('click', logout);

    $('#dashSeg').addEventListener('click', function (e) {
      var b = e.target.closest('[data-filter]');
      if (!b) return;
      dashFilter = b.getAttribute('data-filter');
      $$('#dashSeg button').forEach(function (x) { x.classList.toggle('is-active', x === b); });
      renderOrders();
    });
    $('#orderSeg').addEventListener('click', function (e) {
      var b = e.target.closest('[data-filter]');
      if (!b) return;
      orderFilter = b.getAttribute('data-filter');
      $$('#orderSeg button').forEach(function (x) { x.classList.toggle('is-active', x === b); });
      renderOrders();
    });
    $('#orderSearch').addEventListener('input', function (e) {
      orderQuery = e.target.value.trim().toLowerCase();
      renderOrders();
    });
    $('#menuSearch').addEventListener('input', function (e) {
      menuQuery = e.target.value.trim().toLowerCase();
      renderMenu();
    });

    // order actions (delegated)
    document.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-act]');
      if (!btn) return;
      var id = btn.getAttribute('data-id');
      var act = btn.getAttribute('data-act');
      var o = Omni.orders().filter(function (x) { return x.id === id; })[0];
      if (!o) return;
      Omni.setStatus(id, act);
      toast((o.type === 'bill' ? 'Bill settled' : o.type === 'water' ? 'Water delivered' : STATUS_LABEL[act]) + ' · ' + o.code + ' · Table ' + o.table, 'success');
      Omni.pushNotification({
        title: o.code + ' ' + (act === 'delivered' ? 'completed' : 'moved to ' + STATUS_LABEL[act]),
        msg: 'Table ' + o.table + ' · updated by floor staff',
        topic: 'waiters'
      });
      renderAll();
    });

    // menu actions
    $('#addItemBtn').addEventListener('click', function () { openItemModal(null); });
    $('#menuTable').addEventListener('click', function (e) {
      var edit = e.target.closest('[data-edit]');
      if (edit) { openItemModal(Omni.item(edit.getAttribute('data-edit'))); return; }
      var del = e.target.closest('[data-del]');
      if (del) {
        var id = del.getAttribute('data-del');
        if (confirmDelete === id) {
          Omni.deleteItem(id);
          confirmDelete = null;
          toast('Item removed from the menu', 'success');
          renderMenu();
        } else {
          confirmDelete = id;
          renderMenu();
          setTimeout(function () { if (confirmDelete === id) { confirmDelete = null; renderMenu(); } }, 4000);
        }
      }
    });
    $('#menuTable').addEventListener('change', function (e) {
      var sw = e.target.closest('[data-availability]');
      if (!sw) return;
      var id = sw.getAttribute('data-availability');
      Omni.setAvailability(id, sw.checked);
      var it = Omni.item(id);
      toast(it.name + (sw.checked ? ' is available' : ' marked unavailable'), sw.checked ? 'success' : 'info');
      renderMenu();
    });

    // qr actions
    $('#qrGrid').addEventListener('click', function (e) {
      var dl = e.target.closest('[data-qr-download]');
      if (dl) return downloadQr(dl.getAttribute('data-qr-download'));
      var cp = e.target.closest('[data-qr-copy]');
      if (cp) return copyQrLink(cp.getAttribute('data-qr-copy'));
      if (e.target.closest('#qrAddCard')) return openModal('tableModal');
    });
    $('#printAllQr').addEventListener('click', function () {
      try { window.print(); } catch (err) { toast('Printing is blocked in this preview — open the file in a browser tab.', 'info'); }
    });
    $('#tableForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var n = $('#fTable').value;
      var t = Omni.addTable(n);
      if (!t) { toast('Table ' + n + ' already exists', 'info'); return; }
      closeModal('tableModal');
      $('#fTable').value = '';
      toast('QR code created for Table ' + t, 'success');
      renderQr();
    });

    // settings
    $('#resetBtn').addEventListener('click', function () {
      Omni.reset();
      toast('Demo data reset', 'success');
      renderAll();
    });

    // modals
    $$('[data-close-modal]').forEach(function (b) {
      b.addEventListener('click', function () { closeModal(b.getAttribute('data-close-modal')); });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeModal('itemModal'); closeModal('tableModal'); }
    });
    $('#itemForm').addEventListener('submit', saveItem);
    $('#fImage').addEventListener('input', function () { validateImage($('#fImage').value.trim()); });
    Omni.on('change', function () { renderAll(); });
    Omni.on('newOrder', function (o) {
      toast('New ' + (o.type === 'bill' ? 'bill request' : o.type === 'water' ? 'water request' : 'order') + ' · Table ' + o.table, 'bell');
      renderAll();
    });
  }

  function setView(v) {
    view = v;
    $$('.side-link').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-view') === v); });
    $$('.view').forEach(function (s) { s.classList.toggle('is-active', s.id === 'view-' + v); });
    $('#viewTitle').textContent = TITLES[v][0];
    $('#viewSub').textContent = TITLES[v][1];
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderAll() {
    renderStats();
    renderOrders();
    renderFeed();
    renderMenu();
    renderQr();
    renderSettings();
  }

  /* ---------- stats ---------- */
  function renderStats() {
    var db = Omni.orders();
    var s = { new: 0, preparing: 0, ready: 0, delivered: 0 };
    db.filter(function (o) { return o.type === 'order'; }).forEach(function (o) { s[o.status] = (s[o.status] || 0) + 1; });
    var requests = db.filter(function (o) { return o.type !== 'order' && o.status === 'new'; }).length;
    var cards = [
      { label: 'New orders', value: s.new, meta: 'Waiting to be accepted', icon: 'bell', accent: s.new > 0 },
      { label: 'Preparing', value: s.preparing, meta: 'In the kitchen now', icon: 'clock' },
      { label: 'Ready', value: s.ready, meta: 'Pick up from the pass', icon: 'check' },
      { label: 'Requests', value: requests, meta: 'Water & bill requests', icon: 'bill' }
    ];
    $('#dashStats').innerHTML = cards.map(function (c) {
      return '<div class="stat' + (c.accent ? ' stat--accent' : '') + '">' +
        '<span class="stat__icon">' + ic(c.icon, 15) + '</span>' +
        '<span class="stat__label">' + c.label + '</span>' +
        '<span class="stat__value">' + c.value + '</span>' +
        '<span class="stat__meta">' + c.meta + '</span>' +
      '</div>';
    }).join('');
    $('#navOrderCount').textContent = s.new + requests;
    $('#navOrderCount').style.display = (s.new + requests) ? '' : 'none';
    $('#ordersSub').textContent = db.length + ' tickets on record · ' + s.new + ' waiting';
  }

  /* ---------- order cards ---------- */
  function orderCard(o) {
    var cls = o.type === 'order' ? o.status : (o.type === 'bill' ? 'bill' : 'water');
    var badge = o.type === 'bill'
      ? '<span class="badge badge--bill"><i></i>Bill request</span>'
      : o.type === 'water'
        ? '<span class="badge badge--water"><i></i>Water request</span>'
        : '<span class="badge badge--' + o.status + '"><i></i>' + STATUS_LABEL[o.status] + '</span>';

    var oItems = o.items || [];
    var items = '';
    if (oItems.length) {
      items = '<ul class="order-items">' + oItems.map(function (l) {
        return '<li><span><span class="qty">' + l.qty + '×</span><span class="name">' + esc(l.name) + '</span></span>' +
          '<span class="line-total">' + Omni.money(l.price * l.qty) + '</span></li>';
      }).join('') + '</ul>';
    } else {
      var t = Omni.ordersForTable(o.table, new Date().setHours(0, 0, 0, 0));
      var tot = t.reduce(function (a, b) { return a + b.total; }, 0);
      items = '<div class="order-items" style="display:block">' +
        '<div style="font-size:12.5px;color:var(--muted)">Guest asked for the bill · ' + t.length + ' order' + (t.length === 1 ? '' : 's') + ' on this table</div></div>';
    }

    var actions = '';
    if (o.status !== 'delivered') {
      if (o.type === 'order') {
        if (o.status === 'new') actions += '<button class="btn btn--sm" data-act="preparing" data-id="' + o.id + '">' + ic('play', 13) + 'Start preparing</button>';
        if (o.status === 'preparing') actions += '<button class="btn btn--sm" data-act="ready" data-id="' + o.id + '">Mark ready</button>';
        if (o.status === 'ready') actions += '<button class="btn btn--sm" data-act="delivered" data-id="' + o.id + '">' + ic('check', 13) + 'Delivered</button>';
      } else if (o.type === 'water') {
        actions += '<button class="btn btn--sm" data-act="delivered" data-id="' + o.id + '">' + ic('check', 13) + 'Water delivered</button>';
      } else {
        actions += '<button class="btn btn--sm" data-act="delivered" data-id="' + o.id + '">' + ic('check', 13) + 'Settle bill</button>';
      }
    } else {
      actions += '<span class="badge badge--delivered"><i></i>Done</span>';
    }

    return '<article class="order-card order-card--' + cls + '">' +
      '<div class="order-card__top">' +
        '<div><div class="order-no">' + o.code + '</div>' +
          '<span class="order-table">' + ic('pin', 12) + 'Table ' + o.table + '</span></div>' +
        '<div style="text-align:right"><div class="order-time">' + timeAgo(o.createdAt) + '<br>' + fmtTime(o.createdAt) + '</div>' +
        '<div style="margin-top:6px">' + badge + '</div></div>' +
      '</div>' +
      items +
      '<div class="order-card__foot">' +
        '<div class="order-total"><small>' + (o.type === 'bill' ? 'Payable' : 'Total') + '</small>' +
          (o.type === 'bill' ? Omni.money(billFor(o.table)) : Omni.money(o.total)) + '</div>' +
        '<div class="order-actions">' + actions + '</div>' +
      '</div>' +
    '</article>';
  }
  function billFor(table) {
    var start = new Date(); start.setHours(0, 0, 0, 0);
    return Omni.ordersForTable(table, start.getTime()).reduce(function (a, b) { return a + b.total; }, 0);
  }

  function visibleOrders(filter, queryText) {
    var start = new Date(); start.setHours(0, 0, 0, 0);
    return Omni.orders().filter(function (o) {
      if (filter === 'active') return o.status !== 'delivered';
      if (filter === 'delivered') return o.status === 'delivered' && o.createdAt >= start.getTime();
      return o.createdAt >= start.getTime() || o.status !== 'delivered';
    }).filter(function (o) {
      if (!queryText) return true;
      return (o.code + ' ' + o.table).toLowerCase().indexOf(queryText) > -1;
    });
  }

  function renderOrders() {
    var start = new Date(); start.setHours(0, 0, 0, 0);
    var list = Omni.orders().filter(function (o) {
      if (dashFilter === 'active') return o.status !== 'delivered';
      return o.createdAt >= start.getTime() || o.status !== 'delivered';
    });
    var map = { dashboard: '#dashOrders', orders: '#ordersList' };
    Object.keys(map).forEach(function (k) {
      var el = $(map[k]);
      if (!el) return;
      if (k === 'dashboard') {
        el.innerHTML = list.length ? list.slice(0, 6).map(orderCard).join('')
          : emptyBlock('All caught up', 'No open tickets right now. New orders land here instantly.');
      } else {
        var l = visibleOrders(orderFilter, orderQuery);
        el.innerHTML = l.length ? l.slice(0, 30).map(orderCard).join('')
          : emptyBlock('Nothing here', 'No orders match this filter yet.');
      }
    });
    renderStatsLight();
  }
  function renderStatsLight() {
    var db = Omni.orders();
    var waiting = db.filter(function (o) { return o.status === 'new' && o.type === 'order'; }).length;
    var reqs = db.filter(function (o) { return o.status === 'new' && o.type !== 'order'; }).length;
    $('#navOrderCount').textContent = waiting + reqs;
    $('#navOrderCount').style.display = (waiting + reqs) ? '' : 'none';
  }
  function emptyBlock(title, msg) {
    return '<div class="empty" style="grid-column:1/-1"><div class="empty__icon">' + ic('check', 20) + '</div>' +
      '<h3>' + title + '</h3><p>' + msg + '</p></div>';
  }

  /* ---------- notifications ---------- */
  function seedFeed() {
    if (Omni.notifications().length) return;
    var recent = Omni.orders().filter(function (o) { return o.type === 'order'; }).slice(0, 4);
    recent.forEach(function (o) {
      Omni.pushNotification({
        title: 'Order ' + o.code + ' received · Table ' + o.table,
        msg: (o.items || []).map(function (l) { return l.qty + '× ' + l.name; }).join(', ') + ' · ' + Omni.money(o.total),
        topic: 'kitchen',
        at: o.createdAt
      });
    });
  }
  function renderFeed() {
    var feed = Omni.notifications();
    var el = $('#feed');
    if (!el) return;
    el.innerHTML = feed.length ? feed.map(function (n) {
      return '<div class="feed-item">' +
        '<span class="feed-item__icon">' + ic(n.topic === 'waiters' ? 'bill' : 'bell', 14) + '</span>' +
        '<div class="feed-item__body">' +
          '<div class="feed-item__title">' + esc(n.title) + '</div>' +
          '<div class="feed-item__msg">' + esc(n.msg) + '</div>' +
        '</div>' +
        '<div class="feed-item__time">' + timeAgo(n.at || Date.now()) + '</div>' +
      '</div>';
    }).join('') : '<div class="empty" style="padding:24px"><p>No notifications yet. Place an order from the customer menu and it appears here.</p></div>';
  }

  /* ---------- menu ---------- */
  function renderMenu() {
    var items = Omni.items();
    var cats = Omni.categories();
    var catName = function (id) {
      var c = cats.filter(function (x) { return x.id === id; })[0];
      return c ? c.name : id;
    };
    var rows = items.filter(function (i) {
      if (!menuQuery) return true;
      return (i.name + ' ' + i.desc + ' ' + catName(i.category)).toLowerCase().indexOf(menuQuery) > -1;
    });
    $('#menuSub').textContent = items.filter(function (i) { return i.available; }).length + ' of ' + items.length + ' items available · edits go live instantly';
    $('#menuTable').innerHTML = rows.length ? rows.map(function (i) {
      var deleting = confirmDelete === String(i.id);
      return '<tr>' +
        '<td><div class="tbl__dish"><div class="tbl__thumb"><img src="' + Omni.itemImage(i) + '" alt="" loading="lazy" onerror="this.onerror=null;this.src=\'' + Omni.fallbackSVG() + '\'"></div>' +
          '<div><div class="tbl__name">' + esc(i.name) + '</div><div class="tbl__cat">' + esc((i.desc || '').slice(0, 46)) + (i.desc && i.desc.length > 46 ? '…' : '') + '</div></div></div></td>' +
        '<td>' + esc(catName(i.category)) + '</td>' +
        '<td class="num">' + Omni.money(i.price) + '</td>' +
        '<td><label class="switch"><input type="checkbox" data-availability="' + i.id + '"' + (i.available ? ' checked' : '') + '>' +
          '<span class="switch__track"></span><span class="switch__label">' + (i.available ? 'Available' : 'Off') + '</span></label></td>' +
        '<td><div class="tbl__actions">' +
          '<button class="btn btn--soft btn--sm" data-edit="' + i.id + '">' + ic('edit', 13) + 'Edit</button>' +
          '<button class="btn ' + (deleting ? 'btn--danger' : 'btn--soft') + ' btn--sm" data-del="' + i.id + '">' + ic('trash', 13) + (deleting ? 'Confirm' : '') + '</button>' +
        '</div></td>' +
      '</tr>';
    }).join('') : '<tr><td colspan="5"><div class="empty" style="border:0;padding:28px"><h3>No items match</h3><p>Try a different search.</p></div></td></tr>';
  }

  /* ---------- item modal ---------- */
  function openItemModal(item) {
    $('#itemModalTitle').textContent = item ? 'Edit item' : 'Add menu item';
    $('#fId').value = item ? item.id : '';
    $('#fName').value = item ? item.name : '';
    $('#fDesc').value = item ? item.desc : '';
    $('#fPrice').value = item ? item.price : '';
    $('#fCat').innerHTML = Omni.categories().map(function (c) {
      return '<option value="' + c.id + '"' + (item && item.category === c.id ? ' selected' : '') + '>' + c.name + '</option>';
    }).join('');
    $('#fImage').value = item && item.image ? item.image : '';
    $('#fVeg').checked = item ? !!item.veg : true;
    $('#fAvailable').checked = item ? !!item.available : true;
    hideImageState(item ? Omni.itemImage(item) : '');
    openModal('itemModal');
    setTimeout(function () { $('#fName').focus(); }, 120);
  }

  var imgTimer = null;
  function validateImage(url) {
    clearTimeout(imgTimer);
    if (!url) {
      hideImageState('');
      return;
    }
    var pageLike = /(pinterest\.[a-z.]+\/pin|unsplash\.com\/photos|google\.[a-z.]+\/search|instagram\.com\/p\/|imgur\.com\/a\/|facebook\.com\/photo)/i;
    var hint = $('#imgHint');
    if (pageLike.test(url)) {
      setHint('That is a web page, not an image file. Open the image, then copy the direct link (ending in .jpg / .png).', 'error');
      $('#imgPreview').innerHTML = '<span>Paste a direct image link</span>';
      return;
    }
    setHint('Checking image…', '');
    imgTimer = setTimeout(function () {
      var probe = new Image();
      probe.onload = function () {
        $('#imgPreview').innerHTML = '<img src="' + url + '" alt="Preview">';
        setHint('Image loaded · ' + probe.naturalWidth + ' × ' + probe.naturalHeight + 'px', 'ok');
      };
      probe.onerror = function () {
        $('#imgPreview').innerHTML = '<span>Could not load — fallback will be used</span>';
        setHint('This URL did not load as an image. The card will show a fallback photo until it works.', 'error');
      };
      probe.src = url;
    }, 420);
  }
  function setHint(text, kind) {
    var h = $('#imgHint');
    h.textContent = text;
    h.className = 'field__hint' + (kind ? ' is-' + kind : '');
  }
  function hideImageState(src) {
    $('#imgPreview').innerHTML = src ? '<img src="' + src + '" alt="Preview">' : '<span>Image preview</span>';
    setHint('Paste a direct image link. Leave empty to use the bundled photo.', '');
  }

  function saveItem(e) {
    e.preventDefault();
    var id = $('#fId').value;
    var url = $('#fImage').value.trim();
    var patch = {
      name: $('#fName').value.trim(),
      desc: $('#fDesc').value.trim(),
      price: Number($('#fPrice').value) || 0,
      category: $('#fCat').value,
      veg: $('#fVeg').checked,
      available: $('#fAvailable').checked
    };
    if (id) patch.id = id;
    if (url) patch.image = url;
    else if (id) patch.image = '';
    if (!patch.name) return;
    Omni.saveItem(patch);
    closeModal('itemModal');
    toast((id ? 'Updated' : 'Added') + ' · ' + patch.name + ' is live on the menu', 'success');
    renderMenu();
  }

  /* ---------- qr ---------- */
  function qrMarkup(table, size) {
    var qr = (window.TABLE_QR || {})[table];
    if (!qr) return '';
    return '<svg viewBox="0 0 ' + qr.size + ' ' + qr.size + '" shape-rendering="crispEdges" role="img" aria-label="QR code for table ' + table + '">' +
      '<rect width="' + qr.size + '" height="' + qr.size + '" fill="#fff"></rect>' +
      '<path d="' + qr.path + '" fill="#244B3B"></path></svg>';
  }
  function renderQr() {
    var base = Omni.settings().menuBaseUrl;
    var html = Omni.tables().map(function (t) {
      var qr = (window.TABLE_QR || {})[t.table];
      var url = (qr && qr.url) || (base + '?table=' + t.table);
      return '<div class="qr-card">' +
        '<div class="qr-card__code">' + qrMarkup(t.table) + '</div>' +
        '<div><div class="qr-card__table">Table ' + t.table + '</div>' +
        '<div class="qr-card__link">' + esc(url.replace('https://', '')) + '</div></div>' +
        '<div class="qr-card__actions">' +
          '<button class="btn btn--soft btn--sm" data-qr-download="' + t.table + '">' + ic('download', 13) + 'SVG</button>' +
          '<button class="btn btn--soft btn--sm" data-qr-copy="' + t.table + '">' + ic('copy', 13) + 'Link</button>' +
        '</div>' +
      '</div>';
    }).join('');
    html += '<button class="qr-add" id="qrAddCard">' +
      '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>' +
      'Create new QR code</button>';
    $('#qrGrid').innerHTML = html;
  }
  function downloadQr(table) {
    var qr = (window.TABLE_QR || {})[table];
    if (!qr) return;
    var svg = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + qr.size + ' ' + qr.size + '" width="600" height="600" shape-rendering="crispEdges">' +
      '<rect width="' + qr.size + '" height="' + qr.size + '" fill="#ffffff"/><path d="' + qr.path + '" fill="#244B3B"/></svg>';
    try {
      var blob = new Blob([svg], { type: 'image/svg+xml' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'omni-table-' + table + '-qr.svg';
      document.body.appendChild(a); a.click(); a.remove();
      toast('QR downloaded for Table ' + table, 'success');
    } catch (e) { toast('Download blocked in this preview', 'info'); }
  }
  function copyQrLink(table) {
    var qr = (window.TABLE_QR || {})[table];
    var url = (qr && qr.url) || (Omni.settings().menuBaseUrl + '?table=' + table);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { toast('Menu link copied', 'success'); })
        .catch(function () { toast(url, 'info'); });
    } else { toast(url, 'info'); }
  }

  /* ---------- settings ---------- */
  function renderSettings() {
    var r = Omni.restaurant();
    $('#setName').textContent = r.name;
    $('#setTagline').textContent = r.tagline;
    $('#setHours').textContent = r.hours;
    $('#setTables').textContent = Omni.tables().length;
    $('#setTax').textContent = Omni.settings().taxRate + '%';
    $('#setBase').textContent = Omni.settings().menuBaseUrl;
  }

  /* ---------- modals ---------- */
  function openModal(id) { document.getElementById(id).classList.add('is-open'); document.body.style.overflow = 'hidden'; }
  function closeModal(id) { var m = document.getElementById(id); if (m) m.classList.remove('is-open'); document.body.style.overflow = ''; }

  /* ---------- boot ---------- */
  function start() {
    bootAuth();
    seedFeed();
    // live cross-panel updates
    window.addEventListener('storage', function () { renderAll(); });
    setInterval(function () { renderOrders(); renderFeed(); }, 45000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
