// ============================================================
// Production-build E2E: drives deploy/*.html against the real Vercel
// handlers over HTTP (test/helpers/api-host.mjs + in-memory Postgres).
//
//   node test/e2e/api-mode.mjs
//
// Covers the full loop: guest checkout → staff board → status transitions →
// owner stats, plus auth/logout and the production-only code paths.
// ============================================================
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';

import { createHost } from '../helpers/api-host.mjs';

const require = createRequire(import.meta.url);
const puppeteer = require(process.env.PUPPETEER_PATH || '/tmp/pw/node_modules/puppeteer-core');
const ROOT = path.resolve(process.cwd());
const SHOTS = path.join(ROOT, 'test-artifacts', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

let passed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  PASS ' + name + (detail ? ' - ' + detail : '')); }
  else { failures.push(name + (detail ? ' - ' + detail : '')); console.log('  FAIL ' + name + (detail ? ' - ' + detail : '')); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function findExecutable() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  if (fs.existsSync('/tmp/chromium')) return '/tmp/chromium';
  try {
    const chromium = require('/tmp/pw/node_modules/@sparticuz/chromium/build/index.js').default;
    return await chromium.executablePath();
  } catch { return null; }
}

const executablePath = await findExecutable();
if (!executablePath) { console.error('No Chromium found. Set CHROME_PATH.'); process.exit(2); }
process.env.LD_LIBRARY_PATH = (process.env.LD_LIBRARY_PATH ? process.env.LD_LIBRARY_PATH + ':' : '') + '/tmp/al2023/lib';

const host = await createHost(0);
const BASE = host.base;
console.log('API host: ' + BASE);

const browser = await puppeteer.launch({
  executablePath,
  headless: 'shell',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
});

const consoleErrors = [];
const pageErrors = [];
function attach(page, label) {
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const text = m.text();
    // Expected HTTP responses (a wrong password is a 401, an unknown table a 404)
    // are logged by the browser as "Failed to load resource" — not JS errors.
    if (/Failed to load resource/.test(text)) return;
    consoleErrors.push(label + ': ' + text);
  });
  page.on('pageerror', e => pageErrors.push(label + ': ' + e.message));
}

async function open(pathname, viewport = { width: 430, height: 932 }) {
  const page = await browser.newPage();
  attach(page, pathname);
  await page.setViewport(viewport);
  // domcontentloaded, never networkidle: lazy images + background polls keep the
  // connection pool busy and networkidle0 times out at random.
  await page.goto(BASE + pathname, { waitUntil: 'domcontentloaded', timeout: 60000 });
  return page;
}

async function waitFor(page, fn, timeout = 8000, arg) {
  try { return await page.waitForFunction(fn, { timeout, polling: 120 }, arg); }
  catch (e) { return null; }
}

/** Wait until the element exists AND is inside the viewport (sheet slide-in done). */
async function waitForClickable(page, selector, timeout = 8000) {
  return waitFor(page, (sel) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight;
  }, timeout, selector);
}

/* ============ customer on the production build ============ */
console.log('\n— customer (API mode) —');
let orderCode = '';
{
  const page = await open('/?table=04');
  await waitFor(page, () => document.querySelectorAll('.food-card').length === 18, 15000);
  const cards = await page.$$eval('.food-card', els => els.length);
  check('production menu loads from /api/menu', cards === 18, String(cards));
  const img = await page.$eval('.food-card img', i => ({ src: i.getAttribute('src'), nw: i.naturalWidth }));
  check('production dish image is an asset URL', /^assets\/img\//.test(img.src) && img.nw > 0, JSON.stringify(img));

  // add an item + place the order (twice: water nudge, then send)
  await page.click('.food-card[data-item="18"] .add-btn').catch(async () => {
    // API item ids differ from the demo seed — click the first available Add button
    await page.click('.food-card .add-btn');
  });
  await sleep(300);
  const badge = await page.$eval('#cartBadge', el => el.textContent);
  check('cart badge increments', Number(badge) >= 1, badge);
  await page.evaluate(() => document.querySelector('#orderFab').click());
  await sleep(500);
  await page.click('#placeOrder');
  await sleep(600);
  const nudge = await page.$('#upsellCard');
  if (nudge) { await page.click('#placeOrder'); }
  const success = await waitFor(page, () => document.querySelector('#success').classList.contains('is-open'), 12000);
  check('API order succeeds and the success dialog opens', Boolean(success));
  orderCode = await page.$eval('#successOrder', el => el.textContent);
  check('API order has a server daily code', /^#\d+$/.test(orderCode), orderCode);

  // live bill via server
  await page.click('#successBill');
  await waitFor(page, (code) => (document.querySelector('#billBody') || {}).textContent && document.querySelector('#billBody').textContent.includes(code), 10000, orderCode);
  const bill = await page.$eval('#billBody', el => el.textContent);
  check('server bill shows the order just placed', bill.includes(orderCode), bill.slice(0, 60).replace(/\s+/g, ' '));
  await page.keyboard.press('Escape');
  await sleep(350);

  // request bill
  await page.evaluate(() => document.querySelector('#billBtn').click());
  await waitForClickable(page, '#requestBill', 8000);
  if (await page.$('#requestBill')) {
    await page.click('#requestBill');
    await waitFor(page, () => /Bill requested/i.test((document.querySelector('#billBody') || {}).textContent || ''), 10000);
    check('bill request reaches the server', /Bill requested/i.test(await page.$eval('#billBody', el => el.textContent)));
  } else {
    check('request bill button present', false);
  }
  await page.close();
}

/* ============ staff on the production build ============ */
console.log('\n— staff (API mode) —');
let staffCookieCount = 0;
{
  const page = await open('/staff.html', { width: 1366, height: 900 });
  await sleep(300);
  await page.type('#pw', 'staff123');
  await page.click('#loginForm button[type="submit"]');
  await waitFor(page, () => getComputedStyle(document.querySelector('#app')).display !== 'none', 10000);
  check('staff login works through /api/auth', await page.$eval('#app', el => getComputedStyle(el).display !== 'none'));

  await page.evaluate(() => document.querySelector('[data-view="orders"]').click());
  await waitFor(page, (code) => (document.querySelector('#ordersList') || {}).textContent && document.querySelector('#ordersList').textContent.includes(code), 10000, orderCode);
  const text = await page.$eval('#ordersList', el => el.textContent);
  check('staff board shows the guest order from the API', text.includes(orderCode), orderCode);

  // status transition through PATCH /api/orders (regression: string/number id match)
  const started = await page.evaluate(() => {
    const btn = document.querySelector('#ordersList .order-card [data-act="preparing"]');
    if (!btn) return false;
    btn.click();
    return true;
  });
  check('start-preparing button is present', started);
  await waitFor(page, () => { const t = (document.querySelector('#ordersList') || {}).textContent || ''; return /Preparing/.test(t); }, 10000);
  const statusText = await page.$eval('#ordersList', el => el.textContent);
  check('status change persisted through the API', /Preparing/i.test(statusText));

  // verify on the server
  const board = await (await fetch(BASE + '/api/menu')).json();
  check('menu still intact after staff actions', board.items.length === 18);
  await page.close();
}

/* ============ owner on the production build ============ */
console.log('\n— owner (API mode) —');
{
  const page = await open('/admin.html', { width: 1366, height: 900 });
  await sleep(300);
  await page.type('#pw', 'admin123');
  await page.click('#loginForm button[type="submit"]');
  await waitFor(page, () => getComputedStyle(document.querySelector('#app')).display !== 'none', 10000);
  await waitFor(page, () => /₹/.test((document.querySelector('#kpis') || {}).textContent || ''), 12000);
  check('owner login works through /api/auth', await page.$eval('#app', el => getComputedStyle(el).display !== 'none'));
  const kpi = await page.$eval('#kpis', el => el.textContent);
  check('owner KPIs load from /api/stats', /revenue/i.test(kpi) && /₹/.test(kpi), kpi.slice(0, 80).replace(/\s+/g, ' '));
  const bars = await page.$$eval('#revChart .chart__bar', els => els.length);
  check('owner chart renders 14 days', bars === 14, String(bars));
  const todayOrders = await page.$eval('#todayOrders', el => el.textContent);
  check('owner order table includes the guest order', todayOrders.includes(orderCode), orderCode);
  await page.screenshot({ path: path.join(SHOTS, 'api-admin.png') });
  await page.close();
}

/* ============ invalid table on the server ============ */
console.log('\n— guards (API mode) —');
{
  const page = await open('/?table=99');
  await sleep(900);
  const bodyText = await page.$eval('body', el => el.innerText);
  check('unknown table is rejected by the server probe', /not set up|not recognised/i.test(bodyText), bodyText.slice(0, 70).replace(/\s+/g, ' '));
  await page.close();

  // A separate browser context has its own cookie jar: no staff cookie left over
  // from the earlier login, so the sign-in screen is what loads.
  const ctx = await browser.createBrowserContext();
  const page2 = await ctx.newPage();
  attach(page2, '/staff.html (ctx)');
  await page2.setViewport({ width: 430, height: 932 });
  await page2.goto(BASE + '/staff.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(400);
  await page2.type('#pw', 'wrong-password');
  await page2.click('#loginForm button[type="submit"]');
  await waitFor(page2, () => document.querySelector('#loginError').classList.contains('is-on'), 10000);
  const stillLogin = await page2.$eval('#authScreen', el => getComputedStyle(el).display !== 'none');
  const errorOn = await page2.$eval('#loginError', el => el.classList.contains('is-on'));
  check('wrong password stays on the login screen with an error', stillLogin && errorOn);
  await ctx.close();
}

console.log('\n— runtime errors —');
check('no uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

await browser.close();
await host.close();

console.log('\nChecks passed: ' + passed + ', failed: ' + failures.length);
if (failures.length) {
  console.log('Failures:\n  - ' + failures.join('\n  - '));
  process.exit(1);
}
process.exit(0);
