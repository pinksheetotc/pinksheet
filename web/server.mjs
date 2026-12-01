// Production server for the trading site: serves the static pages and forwards /api/* to the PinkSheetsOTC API from the
// server, so the browser only ever talks to this one origin (no CORS, and the API's address is never in the page).
//
//   API_ORIGIN       where the API lives (default https://pinksheet-api.onrender.com)
//   WEB_PROXY_TOKEN  shared with the API; lets it rate-limit each visitor by their own address instead of this server's
//   TRUST_PROXY      true when this server sits behind a proxy that sets x-forwarded-for (Render does)
//   PORT             default 4189
//   HOST             default 0.0.0.0
import http from 'node:http';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_API_ORIGIN, MAX_BODY, METHODS, SECURITY_HEADERS, forward } from './proxy-core.mjs';
import { handleChart } from './chart-core.mjs';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain; charset=utf-8',
};

// The pages, and the only places files are served from: the site's own pages and scripts at the top level, /assets (images,
// fonts, video, the landing chunks) and /live (the built wallet and data module). Source, tests and config are never served.
const PAGES = {
  '/': 'index.html',
  '/dashboard': 'dashboard.html', '/dashboard/': 'dashboard.html',
  '/perp': 'perp.html', '/perp/': 'perp.html',
  '/whitepaper': 'whitepaper.html', '/whitepaper/': 'whitepaper.html',
  '/roadmap': 'roadmap.html', '/roadmap/': 'roadmap.html',
  '/admin': 'admin.html', '/admin/': 'admin.html',
};
const SERVABLE = /^(?:(?:assets|live)\/[\w.-]+|[\w-]+\.(?:css|js|html))$/;

/** The visitor's address: from the proxy's x-forwarded-for when trusted, else the socket. */
export function visitorIp(req, trustProxy) {
  if (trustProxy) {
    const fwd = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('body too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, body) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function proxy(req, res, url, cfg) {
  if (!METHODS.has(req.method)) return sendJson(res, 405, { error: 'method not allowed' });
  let body;
  if (req.method === 'POST' || req.method === 'DELETE') {
    try {
      body = await readBody(req);
    } catch (err) {
      return sendJson(res, err.status ?? 400, { error: err.status === 413 ? 'request too large' : 'bad request' });
    }
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  const request = new Request(`http://localhost${req.url}`, { method: req.method, headers, body: body?.length ? body : undefined });
  const response = await forward(request, {
    apiOrigin: cfg.apiOrigin,
    path: url.pathname.slice('/api'.length) || '/',
    search: url.search,
    visitorIp: visitorIp(req, cfg.trustProxy),
    proxyToken: cfg.proxyToken,
    fetchImpl: cfg.fetch,
  });
  const data = Buffer.from(await response.arrayBuffer());
  res.writeHead(response.status, { ...Object.fromEntries(response.headers), 'content-length': data.length });
  res.end(req.method === 'HEAD' ? undefined : data);
}

async function serveFile(req, res, url, root) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, SECURITY_HEADERS);
    return res.end();
  }
  let route;
  try {
    route = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, SECURITY_HEADERS);
    return res.end('Bad request');
  }
  const relative = PAGES[route] ?? route.replace(/^\/+/, '');
  if (!SERVABLE.test(relative)) {
    res.writeHead(404, SECURITY_HEADERS);
    return res.end('Page not found');
  }
  const file = path.resolve(root, relative);
  if (!file.startsWith(root + path.sep)) {
    res.writeHead(403, SECURITY_HEADERS);
    return res.end('Forbidden');
  }
  let info;
  try {
    info = await fs.stat(file);
    if (!info.isFile()) throw new Error('not a file');
  } catch {
    res.writeHead(404, SECURITY_HEADERS);
    return res.end('Page not found');
  }
  const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
  // Everything under /assets and /live is fingerprinted or rebuilt with the site; the pages themselves are always revalidated.
  const immutable = /^\/(?:assets|live)\//.test(route) && !route.endsWith('/pink.js');
  const headers = {
    ...SECURITY_HEADERS,
    'content-type': type,
    'accept-ranges': 'bytes',
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  };
  // Byte ranges are needed for the embedded video.
  const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  if (match) {
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
    if (start > end) {
      res.writeHead(416, { ...SECURITY_HEADERS, 'content-range': `bytes */${info.size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${info.size}`, 'content-length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    return createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'content-length': info.size });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
}

export function createServer({
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url))),
  apiOrigin = DEFAULT_API_ORIGIN,
  proxyToken,
  trustProxy = false,
  fetch = globalThis.fetch,
} = {}) {
  const cfg = { apiOrigin: apiOrigin.replace(/\/$/, ''), proxyToken, trustProxy, fetch };
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/healthz') return sendJson(res, 200, { ok: true });
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return await proxy(req, res, url, cfg);
      if (url.pathname.startsWith('/charts/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method not allowed' });
        const response = await handleChart({ symbol: decodeURIComponent(url.pathname.slice('/charts/'.length)), range: url.searchParams.get('range') ?? '1D', apiOrigin: cfg.apiOrigin, fetchImpl: cfg.fetch });
        const data = Buffer.from(await response.arrayBuffer());
        res.writeHead(response.status, { ...SECURITY_HEADERS, ...Object.fromEntries(response.headers), 'content-length': data.length });
        return res.end(req.method === 'HEAD' ? undefined : data);
      }
      return await serveFile(req, res, url, root);
    } catch {
      if (!res.headersSent) sendJson(res, 500, { error: 'internal error' });
      else res.destroy();
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const port = Number(env.PORT) || 4189;
  if (!env.WEB_PROXY_TOKEN) console.warn('WEB_PROXY_TOKEN is not set: the API will rate-limit every visitor as this one server');
  createServer({
    apiOrigin: env.API_ORIGIN || undefined,
    proxyToken: env.WEB_PROXY_TOKEN || undefined,
    trustProxy: env.TRUST_PROXY === 'true',
  }).listen(port, env.HOST || '0.0.0.0', () => console.log(`PinkSheetsOTC site on :${port}, API at ${env.API_ORIGIN || DEFAULT_API_ORIGIN}`));
}
