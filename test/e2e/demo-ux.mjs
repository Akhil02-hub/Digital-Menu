// ============================================================
// Browser smoke test for the demo build (index.html / staff.html / admin.html).
//
//   node test/e2e/demo-ux.mjs [--base http://127.0.0.1:8090]
//
// Requires a headless Chromium. In this sandbox that is the
// @sparticuz/chromium bundle under /tmp/pw; elsewhere, set
// CHROME_PATH to any Chromium/Chrome binary.
// ============================================================
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require(process.env.PUPPETEER_PATH || '/tmp/pw/node_modules/puppeteer-core');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = (process.argv.includes('--base') ? process.argv[process.argv.indexOf('--base') + 1] : 'http://127.0.0.1:8090');
const SHOTS = path.join(ROOT, 'test-artifacts', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

let passed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  PASS ' + name + (detail ? ' - ' + detail : '')); }
  else { failures.push(name + (detail ? ' - ' + detail : '')); console.log('  FAIL ' + name + (detail ? ' - ' + detail : '')); }
}

async function findExecutable() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  if (fs.existsSync('/tmp/chromium')) return '/tmp/chromium';
  try {
    const chromium = require('/tmp/pw/node_modules/@sparticuz/chromium/build/index.js').default;
    return await chromium.executablePath();
  } catch { return null; }
}

const executablePath = await findExecutable();
if (!executablePath || !fs.existsSync(executablePath)) {
  console.error('No Chromium found. Set CHROME_PATH.');
  process.exit(2);
}
process.env.LD_LIBRARY_PATH = (process.env.LD_LIBRARY_PATH ? process.env.LD_LIBRARY_PATH + ':' : '') + '/tmp/al2023/lib';

const browser = await puppeteer.launch({
  executablePath,
  headless: 'shell',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--window-size=430,932']
});

const consoleErrors = [];
const pageErrors = [];

function attach(page, label) {
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(label + ': ' + m.text()); });
  page.on('pageerror', e => pageErrors.push(label + ': ' + e.message));
  page.on('requestfailed', r => { if (!/favicon/.test(r.url())) consoleErrors.push(label + ' reqfail: ' + r.url() + ' ' + (r.failure() && r.failure().errorText)); });
}

async function open(pathname, viewport = { width: 430, height: 932 }) {
  const page = await browser.newPage();
  attach(page, pathname);
  await page.setViewport(viewport);
  await page.goto(BASE + pathname, { waitUntil: 'networkidle0', timeout: 60000 });
  return page;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Click the first selector that is actually visible (desktop header vs mobile FAB). */
async function clickVisible(page, selectors) {
  for (const sel of selectors) {
    const el = await page.$(sel);
    if (!el) continue;
    const visible = await page.evaluate(n => {
      if (!n) return false;
      const r = n.getBoundingClientRect();
      const s = getComputedStyle(n);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0;
    }, el);
    if (visible) { await el.click(); return sel; }
  }
  throw new Error('none of these are visible: ' + selectors.join(', '));
}

/* ===================== CUSTOMER ===================== */
console.log('\n— customer menu —');
{
  const page = await open('/index.html?table=04');
  await sleep(400);

  check('page title names the table', (await page.title()).includes('Table 04'), await page.title());
  const cards = await page.$$eval('.food-card', els => els.length);
  check('menu renders all 18 dishes', cards === 18, String(cards));
  const heroImg = await page.$eval('#heroImg', img => ({ src: !!img.src, ok: img.complete ? img.naturalWidth > 0 : true }));
  check('hero image loads', heroImg.src && heroImg.ok, JSON.stringify(heroImg));

  // add to cart
  await page.click('.food-card[data-item="8"] .add-btn');
  await sleep(350);
  const badge = await page.$eval('#cartBadge', el => el.textContent);
  check('cart badge updates after add', badge === '1', badge);

  // open cart sheet (header button on desktop, FAB on mobile)
  await clickVisible(page, ['#cartBtn', '#orderFab']);
  await sleep(600);
  const cartOpen = await page.$eval('#cartSheet', el => el.classList.contains('is-open'));
  check('cart sheet opens', cartOpen);
  check('cart shows the dish', (await page.$eval('#cartBody', el => el.textContent)).includes('Hyderabadi Chicken Biryani'));

  // water upsell copy + place order flow
  const upsell = await page.$('#upsellAdd');
  check('water upsell shown once', !!upsell);

  // place order (first tap triggers water nudge, second places)
  await page.click('#placeOrder');
  await sleep(400);
  const nudged = await page.$eval('#upsellCard', el => el.classList.contains('is-urgent')).catch(() => false);
  check('first Place order nudges water', nudged);
  await page.click('#placeOrder');
  await sleep(1400);
  const successOpen = await page.$eval('#success', el => el.classList.contains('is-open'));
  check('success dialog opens after order', successOpen);
  const successCode = await page.$eval('#successOrder', el => el.textContent);
  check('success shows a daily code', /^#\d+$/.test(successCode), successCode);

  // the success dialog is a real modal: not exposed while closed, focus moves
  // into it on open, Escape closes it and scrolling is released.
  const successA11y = await page.evaluate(() => {
    const s = document.querySelector('#success');
    return { aria: s.getAttribute('aria-hidden'), focusIn: s.contains(document.activeElement) };
  });
  check('success dialog exposes aria-hidden=false while open', successA11y.aria === 'false', 'aria-hidden=' + successA11y.aria);
  check('focus moves inside the success dialog', successA11y.focusIn);
  await page.keyboard.press('Escape');
  await sleep(250);
  const afterEsc = await page.evaluate(() => {
    const s = document.querySelector('#success');
    return { open: s.classList.contains('is-open'), aria: s.getAttribute('aria-hidden'), overflow: document.body.style.overflow };
  });
  check('Escape closes the success dialog', !afterEsc.open && afterEsc.aria === 'true' && afterEsc.overflow === '', JSON.stringify(afterEsc));

  // back to menu, check bill (re-open via the bill button)
  await sleep(400);
  await clickVisible(page, ['#billBtn']);
  await sleep(900);
  const billText = await page.$eval('#billBody', el => el.textContent);
  check('live bill lists the placed order', billText.includes('#') && billText.includes('Biryani'), billText.slice(0, 80).replace(/\s+/g, ' '));
  const billSub = await page.$eval('#billSub', el => el.textContent);
  check('bill shows a live timestamp', /updated/i.test(billSub), billSub);
  await page.screenshot({ path: path.join(SHOTS, 'customer-bill.png') });

  // request bill
  const reqBtn = await page.$('#requestBill');
  if (reqBtn) {
    await page.click('#requestBill');
    await sleep(1400);
    const billText2 = await page.$eval('#billBody', el => el.textContent);
    check('request bill marks the ticket', /Bill requested/i.test(billText2));
  } else {
    check('request bill button present', false, 'not rendered');
  }

  // search
  await page.click('[data-close-sheet="billSheet"]');
  await sleep(300);
  await page.type('#searchInput', 'biryani');
  await sleep(300);
  const visible = await page.$$eval('.food-card', els => els.filter(e => !e.classList.contains('is-hidden')).length);
  check('search filters the menu', visible === 3, String(visible));
  const summary = await page.$eval('#searchSummary', el => el.textContent);
  check('search summary counts matches', /3/.test(summary), summary.trim());
  await page.click('#clearSearch');

  // item sheet
  await page.click('.food-card[data-item="3"] .card-media');
  await sleep(800);
  const itemOpen = await page.$eval('#itemSheet', el => el.classList.contains('is-open'));
  check('dish detail sheet opens', itemOpen);
  check('detail sheet shows the name', (await page.$eval('#itemBody', el => el.textContent)).includes('Chicken 65'));
  await page.screenshot({ path: path.join(SHOTS, 'customer-item.png') });

  // keyboard: Escape closes
  await page.keyboard.press('Escape');
  await sleep(350);
  const closed = await page.$eval('#itemSheet', el => !el.classList.contains('is-open'));
  check('Escape closes the sheet', closed);

  // about sheet via footer
  await page.click('[data-open-about]');
  await sleep(500);
  check('about sheet opens', await page.$eval('#aboutSheet', el => el.classList.contains('is-open')));
  await page.keyboard.press('Escape');

  // mobile screenshot
  await page.screenshot({ path: path.join(SHOTS, 'customer-menu.png'), fullPage: false });
  await page.close();

  // invalid table (fresh page, opened after the heavy one is closed to keep memory low)
  const bad = await open('/index.html?table=abc');
  await sleep(200);
  const badText = await bad.$eval('body', el => el.innerText);
  check('invalid table shows a clear error', /not recognised|invalid/i.test(badText), badText.slice(0, 60).replace(/\s+/g, ' '));
  await bad.close();

  // well-formed but unknown table: rejected before the guest can order
  const unknown = await open('/index.html?table=99');
  await sleep(300);
  const unknownText = await unknown.$eval('body', el => el.innerText);
  check('unknown table is rejected with a helpful message', /not set up|not recognised/i.test(unknownText), unknownText.slice(0, 70).replace(/\s+/g, ' '));
  check('unknown table does not render a menu', (await unknown.$$eval('.food-card', els => els.length)) === 0);
  await unknown.close();

  // second load in the same browser must keep the data (store regression)
  const again = await open('/index.html?table=04');
  await sleep(300);
  const againCards = await again.$$eval('.food-card', els => els.length);
  check('menu survives a reload (local store intact)', againCards === 18, String(againCards));
  const againImg = await again.$eval('.food-card img', img => img.naturalWidth);
  check('dish photo (not the fallback) renders', againImg > 100, String(againImg));
  await again.close();
}

/* ===================== STAFF ===================== */
console.log('\n— staff panel —');
{
  const page = await open('/staff.html');
  await sleep(400);
  // login
  await page.type('#pw', 'staff123');
  await page.click('#loginForm button[type="submit"]');
  await sleep(900);
  const appVisible = await page.$eval('#app', el => getComputedStyle(el).display !== 'none');
  check('staff logs in with staff123', appVisible);

  const statText = await page.$eval('#dashStats', el => el.textContent);
  check('staff dashboard shows counters', /New orders/.test(statText), statText.slice(0, 60).replace(/\s+/g, ' '));

  // orders view
  await page.click('.side-link[data-view="orders"]');
  await sleep(300);
  const cards = await page.$$eval('#ordersList .order-card', els => els.length);
  check('orders board lists tickets', cards > 0, String(cards));
  await page.screenshot({ path: path.join(SHOTS, 'staff-orders.png') });

  // advance an order
  const firstBtn = await page.$('#ordersList .order-card [data-act]');
  if (firstBtn) {
    const label = await page.evaluate(el => el.textContent.trim(), firstBtn);
    await firstBtn.click();
    await sleep(800);
    const after = await page.$eval('#ordersList', el => el.textContent);
    check('order action updates the board (' + label + ')', /Preparing|Ready|Delivered|Done/.test(after));
  } else {
    check('staff has an actionable order', false);
  }

  // menu view + availability toggle
  await page.click('.side-link[data-view="menu"]');
  await sleep(350);
  const rows = await page.$$eval('#menuTable tr', els => els.length);
  check('menu table lists all items', rows === 18, String(rows));
  await page.screenshot({ path: path.join(SHOTS, 'staff-menu.png') });

  await page.click('[data-edit]');
  await sleep(400);
  check('item modal opens', await page.$eval('#itemModal', el => el.classList.contains('is-open')));
  await page.keyboard.press('Escape');

  // QR view
  await page.click('.side-link[data-view="qr"]');
  await sleep(350);
  const qrCards = await page.$$eval('#qrGrid .qr-card', els => els.length);
  const qrSvgs = await page.$$eval('#qrGrid .qr-card .qr-card__code svg', els => els.length);
  check('QR grid lists 16 tables', qrCards === 16, String(qrCards));
  check('QR artwork renders for every table', qrSvgs === 16, String(qrSvgs));
  await page.screenshot({ path: path.join(SHOTS, 'staff-qr.png') });

  // settings
  await page.click('.side-link[data-view="settings"]');
  await sleep(200);
  check('settings shows the restaurant', (await page.$eval('#setName', el => el.textContent)).length > 0);

  // Logout on a phone: the sidebar is off-canvas below 900px, so the topbar
  // button is the only way out. Assert it is actually on-screen before using it.
  const logoutReach = await page.evaluate(() => {
    const b = document.querySelector('#topLogout');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    const st = getComputedStyle(b);
    return { w: Math.round(r.width), h: Math.round(r.height), left: Math.round(r.left), right: Math.round(r.right),
      visible: r.width > 0 && r.height > 0 && st.display !== 'none' && st.visibility !== 'hidden' && r.right <= window.innerWidth && r.left >= 0 };
  });
  check('logout is reachable at phone width', !!(logoutReach && logoutReach.visible), JSON.stringify(logoutReach));
  await page.click('#topLogout');
  await sleep(900);
  const backToLogin = await page.$eval('#authScreen', el => getComputedStyle(el).display !== 'none');
  check('logout returns to login', backToLogin);
  await page.close();
}

/* ===================== ADMIN ===================== */
console.log('\n— owner dashboard —');
{
  const page = await open('/admin.html', { width: 1366, height: 900 });
  await sleep(300);
  await page.type('#pw', 'admin123');
  await page.click('#loginForm button[type="submit"]');
  await sleep(900);
  check('owner logs in with admin123', await page.$eval('#app', el => getComputedStyle(el).display !== 'none'));
  const kpi = await page.$eval('#kpis', el => el.textContent);
  check('KPI cards render', /revenue/i.test(kpi), kpi.slice(0, 70).replace(/\s+/g, ' '));
  const bars = await page.$$eval('#revChart .chart__bar', els => els.length);
  check('14-day revenue chart has 14 bars', bars === 14, String(bars));
  await page.screenshot({ path: path.join(SHOTS, 'admin-overview.png') });

  for (const v of ['revenue', 'menu', 'orders']) {
    await page.click('.side-link[data-view="' + v + '"]');
    await sleep(250);
    const visible = await page.$eval('#view-' + v, el => el.classList.contains('is-active'));
    check('view switches to ' + v, visible);
  }
  const orderCards = await page.$$eval('#adminOrderGrid .order-card', els => els.length);
  check('owner order monitor lists tickets', orderCards > 0, String(orderCards));
  await page.screenshot({ path: path.join(SHOTS, 'admin-orders.png') });
  await page.close();
}

/* ===================== console ===================== */
console.log('\n— runtime errors —');
// Expected network noise from deliberate invalid-table test is filtered out above.
check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '));
check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 4).join(' | '));

await browser.close();

console.log('\nChecks passed: ' + passed + ', failed: ' + failures.length);
if (failures.length) {
  console.log('Failures:\n  - ' + failures.join('\n  - '));
  process.exit(1);
}
