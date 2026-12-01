import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.mjs';

async function start() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pinksheets-site-'));
  await fs.mkdir(path.join(root, 'assets'));
  await fs.mkdir(path.join(root, 'live'));
  await fs.mkdir(path.join(root, 'src'));
  for (const [name, body] of Object.entries({
    'index.html': '<title>home</title>',
    'dashboard.html': '<title>dashboard</title>',
    'perp.html': '<title>perp</title>',
    'perp.js': 'export {}',
    'package.json': '{"secret":true}',
    'server.mjs': '// server',
    'vite.config.js': '// config',
    'assets/clip.mp4': '0123456789',
    'assets/logo.webp': 'img',
    'live/pink.js': 'export {}',
    'live/chunk-a-1234.js': 'export {}',
    'src/live.js': '// source',
  })) await fs.writeFile(path.join(root, name), body);
  const calls = [];
  const fetch = async (url) => { calls.push(url); return new Response('{}', { headers: { 'content-type': 'application/json' } }); };
  const server = createServer({ root, apiOrigin: 'https://api.example', fetch });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, calls, close: () => new Promise((r) => server.close(r)) };
}

test('the three pages are served at their routes and revalidated', async () => {
  const s = await start();
  try {
    for (const [route, title] of [['/', 'home'], ['/dashboard', 'dashboard'], ['/dashboard/', 'dashboard'], ['/perp.html?symbol=WYFI', 'perp']]) {
      const res = await fetch(`${s.base}${route}`);
      assert.equal(res.status, 200, route);
      assert.match(await res.text(), new RegExp(`<title>${title}</title>`));
      assert.equal(res.headers.get('cache-control'), 'no-cache');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    }
    assert.equal((await fetch(`${s.base}/perp.js`)).headers.get('content-type'), 'text/javascript; charset=utf-8');
  } finally {
    await s.close();
  }
});

test('only the site is served: source, config, tests and traversal are refused', async () => {
  const s = await start();
  try {
    for (const bad of ['/package.json', '/server.mjs', '/vite.config.js', '/src/live.js', '/node_modules/x.js', '/tests/site.test.mjs', '/nope.html', '/unknown']) {
      assert.equal((await fetch(`${s.base}${bad}`)).status, 404, bad);
    }
    assert.ok([403, 404].includes((await fetch(`${s.base}/..%2f..%2fetc%2fpasswd`)).status));
    assert.equal(s.calls.length, 0);
  } finally {
    await s.close();
  }
});

test('built wallet module is always revalidated, other build files are cached, video supports byte ranges', async () => {
  const s = await start();
  try {
    assert.equal((await fetch(`${s.base}/live/pink.js`)).headers.get('cache-control'), 'no-cache');
    assert.equal((await fetch(`${s.base}/live/chunk-a-1234.js`)).headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal((await fetch(`${s.base}/assets/logo.webp`)).headers.get('cache-control'), 'public, max-age=31536000, immutable');
    const part = await fetch(`${s.base}/assets/clip.mp4`, { headers: { range: 'bytes=2-5' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), 'bytes 2-5/10');
    assert.equal(await part.text(), '2345');
    assert.equal((await fetch(`${s.base}/assets/clip.mp4`, { headers: { range: 'bytes=20-30' } })).status, 416);
  } finally {
    await s.close();
  }
});
