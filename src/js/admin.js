/* ============================================================
   Omni.sitee · Owner / Admin dashboard
   ============================================================ */
(function () {
  'use strict';
  var Omni = window.Omni;
  if (!Omni) return;

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var orderFilter = 'all';

  var TITLES = {
    overview: ['Overview', 'Today · Mid-Land Restaurant, Kodad'],
    revenue: ['Revenue', 'Daily, monthly and average ticket'],
    menu: ['Menu', 'Everything the kitchen is selling'],
    orders: ['Orders', 'Live monitoring across all tables'],
    settings: ['Settings', 'Deployment and data']
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function ic(name, size) {
    var s = size || 15;
    var p = {
      rupee: '<path d="M6 3h12M6 8h12M6 3c6 0 8 2 8 5s-2 5-8 5l8 8"/>',
      bag: '<path d="M6 8h12l-1 12H7L6 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
      chart: '<path d="M4 19V5"/><path d="M4 19h16"/><path d="M8 15v-4M13 15V7M18 15v-6"/>',
      dish: '<path d="M4 10h16a8 8 0 0 1-16 0Z"/><path d="M12 10V6M9 3h6"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      check: '<path d="M20 6 9 17l-5-5"/>',
      x: '<path d="M18 6 6 18M6 6l12 12"/>'
    }[name] || '';
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  }
  function money(n) { return Omni.money(n); }
  function compactMoney(n) {
    if (n >= 100000) return '\u20B9' + (n / 100000).toFixed(n % 100000 === 0 ? 0 : 1) + 'L';
    if (n >= 1000) return '\u20B9' + (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1) + 'k';
    return '\u20B9' + Math.round(n);
  }
  function fmtTime(ts) { return new Date(ts).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }); }

  /* ---------- auth ---------- */
  var loginBound = false;
  var appStarted = false;
  function toastMsg(msg, kind) {
    var stack = document.getElementById('toasts');
    if (!stack) return;
    var t = document.createElement('div');
    t.className = 'toast' + (kind === 'error' ? '' : ' toast--success');
    t.innerHTML = ic(kind === 'error' ? 'x' : 'check') + '<span></span>';
    t.querySelector('span').textContent = msg;
    stack.appendChild(t);
    setTimeout(function () { t.classList.add('is-out'); setTimeout(function () { t.remove(); }, 220); }, 2600);
  }
  function errText(err) {
    if (err && err.status === 401) return 'Session expired — sign in again.';
    if (err && err.status === 403) return 'You do not have permission to do that.';
    if (err && err.status === 409) return err.message === 'invalid status transition' ? 'That status change is not allowed.' : 'That already exists.';
    if (err && err.status === 400) return 'Please check the details and try again.';
    return 'Could not save — check your connection and try again.';
  }
  function showLogin() {
    $('#authScreen').style.display = '';
    $('#app').style.display = 'none';
    if (loginBound) return;
    loginBound = true;
    $('#pwToggle').addEventListener('click', function () {
      var pw = $('#pw'); pw.type = pw.type === 'password' ? 'text' : 'password';
    });
    $('#loginForm').addEventListener('submit', function (e) {
      e.preventDefault();
      Omni.verify('admin', $('#pw').value).then(function (ok) {
        if (ok) { Omni.login('admin'); $('#loginError').classList.remove('is-on'); showApp(); }
        else {
          var err = $('#loginError');
          var msg = Omni.authError && Omni.authError();
          if (msg) { var span = err.querySelector('span'); if (span) span.textContent = msg; }
          err.classList.remove('is-on'); void err.offsetWidth; err.classList.add('is-on');
          $('#pw').select();
        }
      });
    });
  }
  function bootAuth() {
    $('#authScreen').style.display = 'none';
    $('#app').style.display = 'none';
    Omni.checkSession('admin').then(function (ok) {
      if (ok) showApp(); else showLogin();
    });
  }
  function logout() { Promise.resolve(Omni.logout('admin')).then(function () { location.reload(); }); }

  var refreshFailing = false;
  function handleRefreshResult(ok) {
    if (ok) { refreshFailing = false; return; }
    var err = Omni.lastError && Omni.lastError();
    if (err && err.status === 401) { showLogin(); return; }
    if (!refreshFailing) {
      refreshFailing = true;
      toastMsg('Connection problem — showing the last loaded figures.', 'error');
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
      Omni.refresh(true, true).then(handleRefreshResult);
    }
    setInterval(function () {
      if (!appStarted) return;
      if (Omni.mode() === 'api') {
        Omni.refresh(true, true).then(handleRefreshResult);
      }
      renderAll();
    }, 30000);
  }

  function bindShell() {
    $('#sideNav').addEventListener('click', function (e) {
      var b = e.target.closest('[data-view]');
      if (!b) return;
      var v = b.getAttribute('data-view');
      $$('.side-link').forEach(function (x) { x.classList.toggle('is-active', x === b); });
      $$('.view').forEach(function (s) { s.classList.toggle('is-active', s.id === 'view-' + v); });
      $('#viewTitle').textContent = TITLES[v][0];
      $('#viewSub').textContent = TITLES[v][1];
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    $('#logoutBtn').addEventListener('click', logout);
    $('#topLogout').addEventListener('click', logout);
    $('#adminOrderSeg').addEventListener('click', function (e) {
      var b = e.target.closest('[data-filter]');
      if (!b) return;
      orderFilter = b.getAttribute('data-filter');
      $$('#adminOrderSeg button').forEach(function (x) { x.classList.toggle('is-active', x === b); });
      renderOrders();
    });
    $('#adminOrderGrid').addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (!b) return;
      if (b.disabled) return;
      var id = b.getAttribute('data-id');
      var act = b.getAttribute('data-act');
      b.disabled = true;
      Promise.resolve().then(function () { return Omni.setStatus(id, act); }).then(function () {
        toastMsg(act === 'cancelled' ? 'Order cancelled' : 'Status updated');
        renderAll();
      }).catch(function (err) {
        toastMsg(errText(err), 'error');
        renderAll();
      });
    });
    var resetBtn = $('#resetBtn');
    if (resetBtn) {
      if (Omni.mode() === 'api') {
        var card = resetBtn.closest('.card');
        if (card) card.style.display = 'none'; else resetBtn.style.display = 'none';
      } else {
        resetBtn.addEventListener('click', function () { Omni.reset(); renderAll(); });
      }
    }
    Omni.on('change', renderAll);
    Omni.on('unauthorized', function () {
      if ($('#app').style.display !== 'none') {
        showLogin();
        toastMsg('Session expired — sign in again.');
      }
    });
  }

  function renderAll() {
    var s = Omni.stats();
    renderKpis(s);
    renderCharts(s);
    renderTodayOrders();
    renderRevTable(s);
    renderMenu(s);
    renderOrders(s);
  }

  /* ---------- KPIs ---------- */
  function renderKpis(s) {
    var delta = s.lastWeekRevenue ? Math.round(((s.todayRevenue - s.lastWeekRevenue) / s.lastWeekRevenue) * 100) : 0;
    var cards = [
      { label: 'Today\u2019s revenue', value: money(s.todayRevenue), meta: (delta >= 0 ? '+' : '') + delta + '% vs last week', icon: 'rupee', accent: true, down: delta < 0 },
      { label: 'Today\u2019s orders', value: s.todayOrders, meta: 'Avg ticket ' + money(s.avgOrder), icon: 'bag' },
      { label: 'Monthly revenue', value: money(s.monthRevenue), meta: s.monthOrders + ' orders this month', icon: 'chart' },
      { label: 'Menu items', value: s.menuCount, meta: s.unavailableCount + ' unavailable right now', icon: 'dish' }
    ];
    $('#kpis').innerHTML = cards.map(function (c) {
      return '<div class="stat' + (c.accent ? ' stat--accent' : '') + '">' +
        '<span class="stat__icon">' + ic(c.icon, 15) + '</span>' +
        '<span class="stat__label">' + c.label + '</span>' +
        '<span class="stat__value">' + c.value + '</span>' +
        '<span class="stat__meta"><b class="' + (c.down ? 'down' : '') + '">' + c.meta + '</b></span>' +
      '</div>';
    }).join('');

    $('#revKpis').innerHTML = [
      { label: 'This month', value: money(s.monthRevenue), meta: s.monthOrders + ' orders', icon: 'rupee', accent: true },
      { label: 'Best day (14d)', value: money(Math.max.apply(null, s.series.map(function (d) { return d.revenue; }))), meta: 'Peak daily takings', icon: 'chart' },
      { label: 'Avg. daily (14d)', value: money(s.series.reduce(function (a, b) { return a + b.revenue; }, 0) / s.series.length), meta: 'Rolling fortnight', icon: 'chart' },
      { label: 'Avg. ticket', value: money(s.avgOrder), meta: 'Today so far', icon: 'bag' }
    ].map(statCard).join('');

    $('#menuKpis').innerHTML = [
      { label: 'Live items', value: s.availableCount, meta: 'Orderable now', icon: 'dish', accent: true },
      { label: 'Unavailable', value: s.unavailableCount, meta: 'Hidden as sold out', icon: 'x' },
      { label: 'Categories', value: Omni.categories().length, meta: 'Menu sections', icon: 'dish' },
      { label: 'Total items', value: s.menuCount, meta: 'Across the menu', icon: 'dish' }
    ].map(statCard).join('');

    var todayStart = Omni.startOfToday();
    $('#orderKpis').innerHTML = [
      { label: 'Open tickets', value: s.openOrders, meta: 'Not yet delivered', icon: 'clock', accent: true },
      { label: 'Orders today', value: s.todayOrders, meta: 'Since midnight', icon: 'bag' },
      { label: 'Revenue today', value: money(s.todayRevenue), meta: 'Including GST', icon: 'rupee' },
      { label: 'Delivered today', value: Omni.orders().filter(function (o) { return o.type === 'order' && o.status === 'delivered' && o.createdAt >= todayStart; }).length, meta: 'Completed tickets', icon: 'check' }
    ].map(statCard).join('');

    $('#menuHealth').innerHTML = barRow('Available', s.availableCount, s.menuCount, 'var(--success)') +
      barRow('Unavailable', s.unavailableCount, s.menuCount, 'var(--error)') +
      Omni.categories().map(function (c) {
        var n = Omni.items().filter(function (i) { return String(i.category) === String(c.id); }).length;
        return barRow(c.name, n, s.menuCount, 'var(--forest)');
      }).join('');
  }
  function statCard(c) {
    return '<div class="stat' + (c.accent ? ' stat--accent' : '') + '">' +
      '<span class="stat__icon">' + ic(c.icon, 15) + '</span>' +
      '<span class="stat__label">' + esc(c.label) + '</span>' +
      '<span class="stat__value">' + c.value + '</span>' +
      '<span class="stat__meta">' + esc(c.meta) + '</span></div>';
  }
  function barRow(label, value, max, color) {
    var pct = max ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : 0;
    return '<div style="margin-bottom:12px">' +
      '<div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:5px">' +
        '<span style="font-weight:600">' + esc(label) + '</span><span style="color:var(--muted);font-variant-numeric:tabular-nums">' + esc(value) + '</span></div>' +
      '<div style="height:7px;border-radius:99px;background:var(--beige-soft);overflow:hidden">' +
        '<div style="height:100%;width:' + pct + '%;background:' + color + ';border-radius:99px;transition:width 500ms cubic-bezier(.2,.8,.2,1)"></div>' +
      '</div></div>';
  }

  /* ---------- charts ---------- */
  function barChart(data, opts) {
    opts = opts || {};
    var W = 700, H = opts.height || 240;
    var padL = 46, padR = 8, padT = 16, padB = 30;
    var plotW = W - padL - padR, plotH = H - padT - padB;
    var max = Math.max.apply(null, data.map(function (d) { return d.value; }).concat([1]));
    var niceMax = niceCeil(max, opts.compact === false);
    var n = data.length;
    var gap = n > 10 ? 8 : 16;
    var bw = (plotW - gap * (n - 1)) / n;
    var ticks = 4;

    var grid = '';
    for (var t = 0; t <= ticks; t++) {
      var y = padT + plotH - (plotH / ticks) * t;
      grid += '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '"></line>';
      grid += '<text class="chart__label" x="' + (padL - 8) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end">' + (opts.compact === false ? Math.round(niceMax / ticks * t) : compactMoney(niceMax / ticks * t)) + '</text>';
    }

    var bars = data.map(function (d, i) {
      var h = niceMax ? (d.value / niceMax) * plotH : 0;
      var x = padL + i * (bw + gap);
      var y = padT + plotH - h;
      var isLast = i === data.length - 1;
      var cls = 'chart__bar' + (d.accent || isLast ? ' chart__bar--accent' : '');
      return '<g><title>' + esc(d.label) + ': ' + (opts.tooltip ? opts.tooltip(d) : d.value) + '</title>' +
        '<rect class="' + cls + '" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(h, 0.5).toFixed(1) + '" rx="' + Math.min(4, bw / 3).toFixed(1) + '"></rect>' +
        '<text class="chart__label" x="' + (x + bw / 2).toFixed(1) + '" y="' + (H - 10) + '" text-anchor="middle">' + esc(d.short || d.label) + '</text></g>';
    }).join('');

    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="' + esc(opts.aria || 'chart') + '">' +
      '<g class="chart__grid">' + grid + '</g>' + bars + '</svg>';
  }

  function lineChart(data, opts) {
    opts = opts || {};
    var W = 700, H = opts.height || 240;
    var padL = 50, padR = 14, padT = 18, padB = 30;
    var plotW = W - padL - padR, plotH = H - padT - padB;
    var max = niceCeil(Math.max.apply(null, data.map(function (d) { return d.value; }).concat([1])));
    var n = data.length;
    var pts = data.map(function (d, i) {
      var x = padL + (n === 1 ? plotW / 2 : (plotW / (n - 1)) * i);
      var y = padT + plotH - (d.value / max) * plotH;
      return { x: x, y: y, d: d };
    });
    var line = pts.map(function (p, i) { return (i ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.y.toFixed(1); }).join(' ');
    var area = line + ' L' + pts[pts.length - 1].x.toFixed(1) + ' ' + (padT + plotH) + ' L' + pts[0].x.toFixed(1) + ' ' + (padT + plotH) + ' Z';

    var grid = '';
    for (var t = 0; t <= 4; t++) {
      var y = padT + plotH - (plotH / 4) * t;
      grid += '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '"></line>' +
        '<text class="chart__label" x="' + (padL - 8) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end">' + compactMoney(max / 4 * t) + '</text>';
    }
    var dots = pts.map(function (p) {
      return '<g><title>' + esc(p.d.label) + ': ' + money(p.d.value) + '</title>' +
        '<circle class="chart__dot" cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="4"></circle>' +
        '<text class="chart__label" x="' + p.x.toFixed(1) + '" y="' + (H - 10) + '" text-anchor="middle">' + esc(p.d.label) + '</text></g>';
    }).join('');

    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="' + esc(opts.aria || 'chart') + '">' +
      '<defs><linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0%" stop-color="#244B3B" stop-opacity=".18"/><stop offset="100%" stop-color="#244B3B" stop-opacity="0"/>' +
      '</linearGradient></defs>' +
      '<g class="chart__grid">' + grid + '</g>' +
      '<path class="chart__area" d="' + area + '"></path>' +
      '<path class="chart__line" d="' + line + '"></path>' + dots + '</svg>';
  }
  function niceCeil(v, fine) {
    if (v <= 0) return 1;
    var mag = Math.pow(10, Math.floor(Math.log10(v)));
    var norm = v / mag;
    var steps = fine ? [1, 2, 2.5, 5, 7.5, 10] : [1, 2, 5, 10];
    for (var i = 0; i < steps.length; i++) {
      if (norm <= steps[i]) return steps[i] * mag;
    }
    return 10 * mag;
  }

  function renderCharts(s) {
    $('#revChart').innerHTML = barChart(s.series.map(function (d) {
      return { label: d.label, short: d.short, value: d.revenue };
    }), { aria: 'Daily revenue last 14 days', tooltip: function (d) { return money(d.value); } });

    $('#monthChart').innerHTML = lineChart(s.months.map(function (m) {
      return { label: m.label, value: m.revenue };
    }), { aria: 'Monthly revenue last 6 months' });

    $('#orderChart').innerHTML = barChart(s.series.map(function (d) {
      return { label: d.label, short: d.short, value: d.orders };
    }), { aria: 'Daily order count', compact: false, tooltip: function (d) { return d.value + ' orders'; } });
  }

  /* ---------- tables ---------- */
  function renderTodayOrders() {
    var start = Omni.startOfToday();
    var list = Omni.orders().filter(function (o) { return o.type === 'order' && o.createdAt >= start; }).slice(0, 12);
    $('#todayOrders').innerHTML = list.length ? list.map(function (o) {
      return '<tr>' +
        '<td style="font-weight:650">' + esc(o.code) + '</td>' +
        '<td>Table ' + esc(o.table) + '</td>' +
        '<td style="color:var(--muted)">' + (o.items || []).map(function (l) { return esc(l.qty) + '× ' + esc(l.name); }).join(', ') + '</td>' +
        '<td class="num">' + money(o.total) + '</td>' +
        '<td>' + badge(o) + '</td>' +
        '<td style="color:var(--muted)">' + fmtTime(o.createdAt) + '</td>' +
      '</tr>';
    }).join('') : '<tr><td colspan="6"><div class="empty" style="border:0"><h3>No orders yet today</h3><p>Orders appear the moment a guest checks out.</p></div></td></tr>';
  }
  function renderRevTable(s) {
    $('#revTable').innerHTML = s.series.slice().reverse().map(function (d) {
      return '<tr><td>' + d.date.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' }) + '</td>' +
        '<td class="num">' + d.orders + '</td>' +
        '<td class="num">' + money(d.revenue) + '</td>' +
        '<td class="num">' + money(d.orders ? d.revenue / d.orders : 0) + '</td></tr>';
    }).join('');
  }
  function renderMenu(s) {
    var cats = Omni.categories();
    var catName = function (id) { var c = cats.filter(function (x) { return String(x.id) === String(id); })[0]; return c ? c.name : id; };
    $('#adminMenuTable').innerHTML = Omni.items().map(function (i) {
      return '<tr>' +
        '<td><div class="tbl__dish"><div class="tbl__thumb"><img src="' + esc(Omni.itemImage(i)) + '" alt="" loading="lazy" data-fallback="' + esc(Omni.fallbackSVG()) + '"></div>' +
          '<div><div class="tbl__name">' + esc(i.name) + '</div><div class="tbl__cat">' + (i.veg ? 'Veg' : 'Non-veg') + (i.tag ? ' · ' + esc(i.tag) : '') + '</div></div></div></td>' +
        '<td>' + esc(catName(i.category)) + '</td>' +
        '<td class="num">' + money(i.price) + '</td>' +
        '<td>' + (i.available ? '<span class="badge badge--ok"><i></i>Available</span>' : '<span class="badge badge--off"><i></i>Unavailable</span>') + '</td>' +
      '</tr>';
    }).join('');
  }
  function badge(o) {
    if (o.type === 'bill') return '<span class="badge badge--bill"><i></i>Bill request</span>';
    if (o.type === 'water') return '<span class="badge badge--water"><i></i>Water request</span>';
    return '<span class="badge badge--' + esc(o.status) + '"><i></i>' + esc(o.status.charAt(0).toUpperCase() + o.status.slice(1)) + '</span>';
  }
  function renderOrders() {
    var isOpen = function (o) { return o.status !== 'delivered' && o.status !== 'cancelled'; };
    var list = Omni.orders().filter(function (o) {
      if (orderFilter === 'active') return isOpen(o);
      if (orderFilter === 'delivered') return o.status === 'delivered';
      if (orderFilter === 'cancelled') return o.status === 'cancelled';
      return true;
    }).slice(0, 40);
    $('#adminOrderGrid').innerHTML = list.length ? list.map(function (o) {
      var isBill = o.type === 'bill';
      var billTotal = isBill ? Omni.ordersForTable(o.table, Omni.openBillSince()).reduce(function (a, b) { return a + b.total; }, 0) : 0;
      var items = (o.items || []).length
        ? '<ul class="order-items">' + o.items.map(function (l) {
          return '<li><span><span class="qty">' + esc(l.qty) + '×</span><span class="name">' + esc(l.name) + '</span></span>' +
            '<span class="line-total">' + money(l.price * l.qty) + '</span></li>';
        }).join('') + '</ul>'
        : '<div class="order-items" style="display:block"><span style="font-size:12.5px;color:var(--muted)">Guest requested the bill for table ' + esc(o.table) + '</span></div>';
      var actions = '';
      if (o.status === 'cancelled') {
        actions = '<span class="badge badge--cancelled"><i></i>Cancelled</span>';
      } else if (o.status === 'delivered') {
        actions = '<span class="badge badge--delivered"><i></i>' + (o.type === 'order' ? 'Delivered' : 'Resolved') + '</span>';
      } else if (o.type === 'order') {
        var next = o.status === 'new' ? { act: 'preparing', label: 'Start preparing' }
          : o.status === 'preparing' ? { act: 'ready', label: 'Mark ready' }
          : o.status === 'ready' ? { act: 'delivered', label: 'Mark delivered' } : null;
        if (next) actions += '<button class="btn btn--sm" data-act="' + next.act + '" data-id="' + esc(o.id) + '">' + next.label + '</button>';
        actions += ' <button class="btn btn--soft btn--sm" data-act="cancelled" data-id="' + esc(o.id) + '">Cancel</button>';
      } else {
        actions = '<button class="btn btn--sm" data-act="delivered" data-id="' + esc(o.id) + '">Resolve request</button>';
      }
      return '<article class="order-card order-card--' + esc(o.type === 'order' ? o.status : o.type) + '">' +
        '<div class="order-card__top"><div><div class="order-no">' + esc(o.code) + '</div>' +
          '<span class="order-table">' + ic('bag', 12) + 'Table ' + esc(o.table) + '</span></div>' +
          '<div style="text-align:right"><div class="order-time">' + fmtTime(o.createdAt) + '</div><div style="margin-top:6px">' + badge(o) + '</div></div></div>' +
        items +
        '<div class="order-card__foot"><div class="order-total"><small>Total</small>' + money(isBill ? billTotal : o.total) + '</div>' +
          '<div class="order-actions">' + actions + '</div></div></article>';
    }).join('') : '<div class="empty" style="grid-column:1/-1"><h3>Nothing to show</h3><p>No tickets match this filter.</p></div>';
  }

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
    window.addEventListener('storage', function () { renderAll(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
