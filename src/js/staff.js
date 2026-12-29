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
  var STATUS_LABEL = { new: 'New', preparing: 'Preparing', ready: 'Ready', delivered: 'Delivered', cancelled: 'Cancelled' };
  function errText(err) {
    if (err && err.status === 401) return 'Session expired — sign in again.';
    if (err && err.status === 403) return 'You do not have permission to do that.';
    if (err && err.status === 409) return err.message === 'invalid status transition'
      ? 'That status change is not allowed.' : 'That already exists.';
    if (err && err.status === 400) return 'Please check the details and try again.';
    return 'Could not save — check your connection and try again.';
  }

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
  var loginBound = false;
  var appStarted = false;
  function showLogin() {
    $('#authScreen').style.display = '';
    $('#app').style.display = 'none';
    if (loginBound) return;
    loginBound = true;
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
          var msg = Omni.authError && Omni.authError();
          if (msg) { var span = err.querySelector('span'); if (span) span.textContent = msg; }
          err.classList.remove('is-on');
          void err.offsetWidth;
          err.classList.add('is-on');
          $('#pw').select();
        }
      });
    });
  }
  function bootAuth() {
    $('#authScreen').style.display = 'none';
    $('#app').style.display = 'none';
    Omni.checkSession('staff').then(function (ok) {
      if (ok) showApp();
      else showLogin();
    });
  }
  function logout() {
    Promise.resolve(Omni.logout('staff')).then(function () { location.reload(); });
  }

  var refreshFailing = false;
  function handleRefreshResult(ok) {
    if (ok) { refreshFailing = false; return; }
    var err = Omni.lastError && Omni.lastError();
    if (err && err.status === 401) { showLogin(); return; }
    // Refresh failing while the session is valid: keep showing the last loaded
    // data, but tell staff the board may be stale instead of failing silently.
    if (!refreshFailing) {
      refreshFailing = true;
      toast('Connection problem — the board may be out of date.', 'info');
    }
  }

  function showApp() {
    $('#authScreen').style.display = 'none';
    $('#app').style.display = 'grid';
    if (appStarted) { renderAll(); return; }
    appStarted = true;
    bindShell();
    renderAll();
    if (Omni.mode() === 'api') {
      Omni.refresh(true, false).then(handleRefreshResult);
    }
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
      if (btn.disabled) return;
      var id = btn.getAttribute('data-id');
      var act = btn.getAttribute('data-act');
      // data-id is a string; API orders carry numeric ids — compare as strings.
      var o = Omni.orders().filter(function (x) { return String(x.id) === String(id); })[0];
      if (!o) return;
      btn.disabled = true;
      Promise.resolve().then(function () { return Omni.setStatus(id, act); }).then(function (updated) {
        if (!updated) { renderAll(); return; }
        var label = act === 'cancelled' ? 'Cancelled' : act === 'delivered' && o.type === 'bill' ? 'Bill settled' : act === 'delivered' && o.type === 'water' ? 'Water delivered' : STATUS_LABEL[act];
        toast(label + ' · ' + o.code + ' · Table ' + o.table, 'success');
        Omni.pushNotification({
          title: o.code + ' ' + (act === 'delivered' ? 'completed' : act === 'cancelled' ? 'cancelled' : 'moved to ' + STATUS_LABEL[act]),
          msg: 'Table ' + o.table + ' · updated by floor staff',
          topic: 'waiters'
        });
        renderAll();
      }).catch(function (err) {
        toast(errText(err), 'info');
        renderAll();
      });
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
          Promise.resolve().then(function () { return Omni.deleteItem(id); }).then(function () {
            confirmDelete = null;
            toast('Item removed from the menu', 'success');
            renderMenu();
          }).catch(function (err) {
            confirmDelete = null;
            toast(errText(err), 'info');
            renderMenu();
          });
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
      var want = sw.checked;
      var it = Omni.item(id);
      sw.disabled = true;
      Promise.resolve().then(function () { return Omni.setAvailability(id, want); }).then(function () {
        toast((it ? it.name : 'Item') + (want ? ' is available' : ' marked unavailable'), want ? 'success' : 'info');
        renderMenu();
      }).catch(function (err) {
        toast(errText(err), 'info');
        renderMenu();
      });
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
      var btn = e.target.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      Promise.resolve().then(function () { return Omni.addTable(n, 4); }).then(function (t) {
        if (btn) btn.disabled = false;
        if (!t) { toast('Table ' + n + ' already exists or is invalid', 'info'); return; }
        closeModal('tableModal');
        $('#fTable').value = '';
        toast('QR code created for Table ' + t, 'success');
        renderQr();
      }).catch(function (err) {
        if (btn) btn.disabled = false;
        toast(errText(err), 'info');
      });
    });

    // settings — demo reset only exists in the local demo build
    var resetBtn = $('#resetBtn');
    if (resetBtn) {
      if (Omni.mode() === 'api') {
        var demoCard = resetBtn.closest('.card');
        if (demoCard) demoCard.style.display = 'none';
        else resetBtn.style.display = 'none';
      } else {
        resetBtn.addEventListener('click', function () {
          Omni.reset();
          toast('Demo data reset', 'success');
          renderAll();
        });
      }
    }
    Omni.on('unauthorized', function () {
      if ($('#app').style.display !== 'none') {
        showLogin();
        toast('Session expired — sign in again.', 'info');
      }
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
    var cls = o.type === 'order' ? esc(o.status) : (o.type === 'bill' ? 'bill' : 'water');
    var bad = o.type !== 'order' ? (o.type === 'bill' ? 'bill' : 'water') : (o.status === 'cancelled' ? 'cancelled' : o.status);
    var badgeText = o.type === 'bill' ? 'Bill request' : o.type === 'water' ? 'Water request' : (STATUS_LABEL[o.status] || esc(o.status));
    var badge = '<span class="badge badge--' + esc(bad) + '"><i></i>' + badgeText + '</span>';

    var oItems = o.items || [];
    var items = '';
    if (oItems.length) {
      items = '<ul class="order-items">' + oItems.map(function (l) {
        return '<li><span><span class="qty">' + esc(l.qty) + '×</span><span class="name">' + esc(l.name) + '</span></span>' +
          '<span class="line-total">' + Omni.money(l.price * l.qty) + '</span></li>';
      }).join('') + '</ul>';
    } else {
      var t = Omni.ordersForTable(o.table, Omni.openBillSince());
      items = '<div class="order-items" style="display:block">' +
        '<div style="font-size:12.5px;color:var(--muted)">Guest asked for the bill · ' + t.length + ' order' + (t.length === 1 ? '' : 's') + ' on this table</div></div>';
    }

    var actions = '';
    if (o.status === 'cancelled') {
      actions += '<span class="badge badge--cancelled"><i></i>Cancelled</span>';
    } else if (o.status !== 'delivered') {
      if (o.type === 'order') {
        if (o.status === 'new') actions += '<button class="btn btn--sm" data-act="preparing" data-id="' + esc(o.id) + '">' + ic('play', 13) + 'Start preparing</button>';
        if (o.status === 'preparing') actions += '<button class="btn btn--sm" data-act="ready" data-id="' + esc(o.id) + '">Mark ready</button>';
        if (o.status === 'ready') actions += '<button class="btn btn--sm" data-act="delivered" data-id="' + esc(o.id) + '">' + ic('check', 13) + 'Delivered</button>';
      } else if (o.type === 'water') {
        actions += '<button class="btn btn--sm" data-act="delivered" data-id="' + esc(o.id) + '">' + ic('check', 13) + 'Water delivered</button>';
      } else {
        actions += '<button class="btn btn--sm" data-act="delivered" data-id="' + esc(o.id) + '">' + ic('check', 13) + 'Settle bill</button>';
      }
    } else {
      actions += '<span class="badge badge--delivered"><i></i>Done</span>';
    }

    return '<article class="order-card order-card--' + cls + '">' +
      '<div class="order-card__top">' +
        '<div><div class="order-no">' + esc(o.code) + '</div>' +
          '<span class="order-table">' + ic('pin', 12) + 'Table ' + esc(o.table) + '</span></div>' +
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
    return Omni.ordersForTable(table, Omni.openBillSince()).reduce(function (a, b) { return a + b.total; }, 0);
  }

  function isOpen(o) { return o.status !== 'delivered' && o.status !== 'cancelled'; }

  function visibleOrders(filter, queryText) {
    var start = Omni.startOfToday();
    return Omni.orders().filter(function (o) {
      if (filter === 'active') return isOpen(o);
      if (filter === 'delivered') return o.status === 'delivered' && o.createdAt >= start;
      if (filter === 'cancelled') return o.status === 'cancelled' && o.createdAt >= start;
      return o.createdAt >= start || isOpen(o);
    }).filter(function (o) {
      if (!queryText) return true;
      return (String(o.code) + ' ' + String(o.table)).toLowerCase().indexOf(queryText) > -1;
    });
  }

  function renderOrders() {
    var start = Omni.startOfToday();
    var list = Omni.orders().filter(function (o) {
      if (dashFilter === 'active') return isOpen(o);
      return o.createdAt >= start || isOpen(o);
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
    if (Omni.mode() === 'api') return;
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
      var c = cats.filter(function (x) { return String(x.id) === String(id); })[0];
      return c ? c.name : id;
    };
    var rows = items.filter(function (i) {
      if (!menuQuery) return true;
      return (String(i.name) + ' ' + String(i.desc || '') + ' ' + String(catName(i.category))).toLowerCase().indexOf(menuQuery) > -1;
    });
    $('#menuSub').textContent = items.filter(function (i) { return i.available; }).length + ' of ' + items.length + ' items available · edits go live instantly';
    $('#menuTable').innerHTML = rows.length ? rows.map(function (i) {
      var deleting = confirmDelete === String(i.id);
      return '<tr>' +
        '<td><div class="tbl__dish"><div class="tbl__thumb"><img src="' + esc(Omni.itemImage(i)) + '" alt="" loading="lazy" data-fallback="' + esc(Omni.fallbackSVG()) + '"></div>' +
          '<div><div class="tbl__name">' + esc(i.name) + '</div><div class="tbl__cat">' + esc((i.desc || '').slice(0, 46)) + (i.desc && i.desc.length > 46 ? '…' : '') + '</div></div></div></td>' +
        '<td>' + esc(catName(i.category)) + '</td>' +
        '<td class="num">' + Omni.money(i.price) + '</td>' +
        '<td><label class="switch"><input type="checkbox" data-availability="' + esc(i.id) + '"' + (i.available ? ' checked' : '') + '>' +
          '<span class="switch__track"></span><span class="switch__label">' + (i.available ? 'Available' : 'Off') + '</span></label></td>' +
        '<td><div class="tbl__actions">' +
          '<button class="btn btn--soft btn--sm" data-edit="' + esc(i.id) + '">' + ic('edit', 13) + 'Edit</button>' +
          '<button class="btn ' + (deleting ? 'btn--danger' : 'btn--soft') + ' btn--sm" data-del="' + esc(i.id) + '">' + ic('trash', 13) + (deleting ? 'Confirm' : '') + '</button>' +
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
      return '<option value="' + esc(c.id) + '"' + (item && String(item.category) === String(c.id) ? ' selected' : '') + '>' + esc(c.name) + '</option>';
    }).join('');
    $('#fImage').value = item && item.image ? item.image : '';
    $('#fVeg').checked = item ? !!item.veg : true;
    $('#fAvailable').checked = item ? !!item.available : true;
    hideImageState(item ? Omni.itemImage(item) : '');
    openModal('itemModal');
    setTimeout(function () { $('#fName').focus(); }, 120);
  }

  var imgTimer = null;
  function setPreviewNode(node, fallbackText) {
    var box = $('#imgPreview');
    box.textContent = '';
    if (node) box.appendChild(node);
    else box.textContent = fallbackText;
  }
  function previewImg(src) {
    var img = document.createElement('img');
    img.alt = 'Preview';
    img.src = src;
    return img;
  }
  function validateImage(url) {
    clearTimeout(imgTimer);
    if (!url) {
      hideImageState('');
      return;
    }
    var safe = Omni.safeUrl ? Omni.safeUrl(url) : '';
    if (!safe) {
      setHint('Use a full image URL starting with https://', 'error');
      setPreviewNode(null, 'Paste a direct image link');
      return;
    }
    var pageLike = /(pinterest\.[a-z.]+\/pin|unsplash\.com\/photos|google\.[a-z.]+\/search|instagram\.com\/p\/|imgur\.com\/a\/|facebook\.com\/photo)/i;
    if (pageLike.test(safe)) {
      setHint('That is a web page, not an image file. Open the image, then copy the direct link (ending in .jpg / .png).', 'error');
      setPreviewNode(null, 'Paste a direct image link');
      return;
    }
    setHint('Checking image…', '');
    imgTimer = setTimeout(function () {
      var probe = new Image();
      probe.onload = function () {
        var img = previewImg(safe);
        setPreviewNode(img, '');
        setHint('Image loaded · ' + probe.naturalWidth + ' × ' + probe.naturalHeight + 'px', 'ok');
      };
      probe.onerror = function () {
        setPreviewNode(null, 'Could not load — fallback will be used');
        setHint('This URL did not load as an image. The card will show a fallback photo until it works.', 'error');
      };
      probe.src = safe;
    }, 420);
  }
  function setHint(text, kind) {
    var h = $('#imgHint');
    h.textContent = text;
    h.className = 'field__hint' + (kind ? ' is-' + kind : '');
  }
  function hideImageState(src) {
    setPreviewNode(src ? previewImg(src) : null, 'Image preview');
    setHint('Paste a direct image link. Leave empty to use the bundled photo.', '');
  }

  function saveItem(e) {
    e.preventDefault();
    var id = $('#fId').value;
    var url = $('#fImage').value.trim();
    var category = $('#fCat').value;
    var price = Number($('#fPrice').value);
    var name = $('#fName').value.trim();
    if (!name) { toast('Enter an item name', 'info'); $('#fName').focus(); return; }
    if (!category) { toast('Choose a category', 'info'); $('#fCat').focus(); return; }
    if (!Number.isFinite(price) || price < 0 || price > 100000) { toast('Enter a valid price', 'info'); $('#fPrice').focus(); return; }
    if (url && Omni.safeUrl && !Omni.safeUrl(url)) { toast('Image URL must start with http(s)://', 'info'); $('#fImage').focus(); return; }
    var patch = {
      name: name,
      desc: $('#fDesc').value.trim(),
      price: Math.round(price * 100) / 100,
      category: category,
      veg: $('#fVeg').checked,
      available: $('#fAvailable').checked
    };
    if (id) patch.id = id;
    if (url) patch.image = url;
    else if (id) patch.image = '';
    var btn = e.target.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    Promise.resolve().then(function () { return Omni.saveItem(patch); }).then(function () {
      if (btn) btn.disabled = false;
      closeModal('itemModal');
      toast((id ? 'Updated' : 'Added') + ' · ' + patch.name + ' is live on the menu', 'success');
      renderMenu();
    }).catch(function (err) {
      if (btn) btn.disabled = false;
      toast(errText(err), 'info');
    });
  }

  /* ---------- qr ---------- */
  function qrMarkup(table, size) {
    var qr = (window.TABLE_QR || {})[table];
    if (!qr) return '';
    return '<svg viewBox="0 0 ' + qr.size + ' ' + qr.size + '" shape-rendering="crispEdges" role="img" aria-label="QR code for table ' + esc(table) + '">' +
      '<rect width="' + qr.size + '" height="' + qr.size + '" fill="#fff"></rect>' +
      '<path d="' + qr.path + '" fill="#244B3B"></path></svg>';
  }
  function qrUrlFor(table) {
    var base = String(Omni.settings().menuBaseUrl || '').trim();
    if (base && Omni.safeUrl) base = Omni.safeUrl(base) || '';
    var sep = base.indexOf('?') > -1 ? '&' : '?';
    return base.replace(/\/+$/, '') + sep + 'table=' + encodeURIComponent(table);
  }
  function renderQr() {
    var html = Omni.tables().map(function (t) {
      var table = String(t.table);
      var url = qrUrlFor(table);
      var qrSvg = qrMarkup(table);
      return '<div class="qr-card">' +
        '<div class="qr-card__code">' + (qrSvg || '<span style="font-size:12px;color:var(--muted)">QR artwork unavailable for this table token — copy the link to generate one.</span>') + '</div>' +
        '<div><div class="qr-card__table">Table ' + esc(table) + '</div>' +
        '<div class="qr-card__link">' + esc(url.replace(/^https:\/\//, '')) + '</div></div>' +
        '<div class="qr-card__actions">' +
          (qrSvg ? '<button class="btn btn--soft btn--sm" data-qr-download="' + esc(table) + '">' + ic('download', 13) + 'SVG</button>' : '') +
          '<button class="btn btn--soft btn--sm" data-qr-copy="' + esc(table) + '">' + ic('copy', 13) + 'Link</button>' +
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
    if (!qr) { toast('QR artwork is not bundled for this table', 'info'); return; }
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
    var url = qrUrlFor(table);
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
    document.addEventListener('error', function (e) {
      var img = e.target;
      if (!img || !img.tagName || img.tagName !== 'IMG') return;
      var fb = img.getAttribute('data-fallback');
      if (fb && img.dataset && img.dataset.fbApplied !== '1') {
        img.dataset.fbApplied = '1';
        img.src = fb;
      }
    }, true);
    bootAuth();
    seedFeed();
    // live cross-panel updates
    window.addEventListener('storage', function () { renderAll(); });
    setInterval(function () {
      if (!appStarted) return;
      if (Omni.mode() === 'api') Omni.refresh(true, false).then(handleRefreshResult);
      renderOrders(); renderFeed();
    }, 10000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
