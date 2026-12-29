// ============================================================
// Dev/test bridge: serves deploy/ as static files and routes /api/* to the
// real Vercel handlers, backed by the in-memory Postgres (PGlite).
//
//   node test/helpers/api-host.mjs [--port 8091]
//
// Mirrors the production Vercel runtime closely enough to drive the built
// pages in a browser (cookies, JSON bodies, query strings, status codes).
// Not used in production.
// ============================================================
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { prepare, call } from './harness.mjs';
import { resetDb, _db } from './mem-db.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEPLOY = path.join(ROOT, 'deploy');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-session-secret-0123456789abcdef';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://test:test@localhost/test';

const ROUTES = {
  '/api/auth': 'auth',
  '/api/menu': 'menu',
  '/api/orders': 'orders',
  '/api/tables': 'tables',
  '/api/stats': 'stats',
  '/api/health': 'health',
  '/api/cron/cleanup': 'cron/cleanup'
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp'
};

export async function createHost(port = 0) {
  await prepare();
  await resetDb();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = url.pathname;

      // --- API ---------------------------------------------------------
      const apiName = ROUTES[pathname];
      if (apiName) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const raw = Buffer.concat(chunks).toString('utf8');
        let body;
        if (raw && (req.headers['content-type'] || '').includes('application/json')) {
          try { body = JSON.parse(raw); } catch { body = raw; }
        } else if (raw) {
          body = raw;
        }
        const query = Object.fromEntries(url.searchParams);
        const result = await call(apiName, req.method, { query, headers: req.headers, body });

        res.statusCode = result.status;
        for (const [key, value] of Object.entries(result.headers)) {
          if (key === 'set-cookie') {
            res.setHeader('set-cookie', String(value).split(/,(?=[^;]+=)/));
          } else {
            res.setHeader(key, value);
          }
        }
        if (result.status === 304 || result.body === undefined || result.body === null) res.end();
        else res.end(JSON.stringify(result.body));
        return;
      }
      if (pathname.startsWith('/api/')) {
        res.statusCode = 404;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ error: 'not found' }));
        return;
      }

      // --- rewrites (same table as vercel.json) -------------------------
      let filePath = null;
      const rewrites = [
        [/^\/(?:menu|table|t)\/([^/]+)\/?$/, m => ({ page: 'index.html', query: 'table=' + encodeURIComponent(m[1]) })],
        [/^\/q\/([^/]+)\/?$/, m => ({ page: 'index.html', query: 'token=' + encodeURIComponent(m[1]) })]
      ];
      let rewriteQuery = '';
      for (const [rx, map] of rewrites) {
        const m = rx.exec(pathname);
        if (m) { const r = map(m); filePath = path.join(DEPLOY, r.page); rewriteQuery = r.query; break; }
      }
      if (!filePath && (pathname === '/staff' || pathname === '/owner' || pathname === '/admin')) {
        filePath = path.join(DEPLOY, pathname === '/staff' ? 'staff.html' : 'admin.html');
      }
      if (!filePath) {
        let rel = pathname === '/' ? '/index.html' : pathname;
        filePath = path.join(DEPLOY, path.normalize(rel).replace(/^([/\\])+/, ''));
        if (!filePath.startsWith(DEPLOY)) { res.statusCode = 403; return res.end(); }
        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          const withHtml = filePath + '.html';
          if (fs.existsSync(withHtml)) filePath = withHtml;
          else { res.statusCode = 404; return res.end('not found'); }
        }
      }

      if (rewriteQuery) {
        // Serve the page; client.js reads the query string from location.search
        res.statusCode = 302;
        res.setHeader('location', '/index.html?' + rewriteQuery);
        return res.end();
      }

      const ext = path.extname(filePath).toLowerCase();
      res.statusCode = 200;
      res.setHeader('content-type', MIME[ext] || 'application/octet-stream');
      res.setHeader('cache-control', 'no-store');
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      console.error('host error', err);
      res.statusCode = 500;
      res.end('server error');
    }
  });

  await new Promise(resolve => server.listen(port, '0.0.0.0', resolve));
  const address = server.address();
  return {
    server,
    port: address.port,
    base: 'http://127.0.0.1:' + address.port,
    db: _db,
    close: () => new Promise(resolve => server.close(resolve))
  };
}

if (process.argv[1] && process.argv[1].endsWith('api-host.mjs')) {
  const portArg = process.argv.indexOf('--port');
  const port = portArg > -1 ? Number(process.argv[portArg + 1]) : 8091;
  const host = await createHost(port);
  console.log('API host on ' + host.base + ' (deploy/ + real handlers + in-memory Postgres)');
}
