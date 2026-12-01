import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RANGES, chartFor, handleChart, parseCandles } from '../chart-core.mjs';
import { createServer } from '../server.mjs';

// Robinhood's historicals answer, in the shape the public endpoint returns (a test input, not site data).
const row = (begins, o, h, l, c, v, session = 'reg') => ({ begins_at: begins, open_price: o, high_price: h, low_price: l, close_price: c, volume: v, session, interpolated: false });
const BODY = { symbol: 'FLNC', interval: '5minute', span: 'day', historicals: [row('2026-11-30T14:35:00Z', '5.130000', '5.150000', '5.110000', '5.140000', 120000), row('2026-11-30T14:30:00Z', '5.270000', '5.290000', '5.100000', '5.130000', 456290), row('2026-11-30T14:40:00Z', '0', '0', '0', '0', 0)] };

test('candles are numbers, oldest first, and rows without a price are dropped', () => {
  const c = parseCandles(BODY);
  assert.equal(c.length, 2);
  assert.deepEqual(c.map((x) => x.close), [5.13, 5.14]);
  assert.deepEqual(c[0], { t: Date.parse('2026-11-30T14:30:00Z'), open: 5.27, high: 5.29, low: 5.1, close: 5.13, volume: 456290, session: 'reg' });
  assert.deepEqual(parseCandles({}), []);
  assert.deepEqual(parseCandles({ results: [BODY] }).length, 2);
});

test('each range asks Robinhood for the right candle size, and results are cached', async () => {
  const urls = [];
  const fetchImpl = async (url) => { urls.push(url); return new Response(JSON.stringify(BODY), { status: 200 }); };
  const first = await chartFor('FLNC', '1D', { fetchImpl, now: 1_000_000 });
  const second = await chartFor('FLNC', '1D', { fetchImpl, now: 1_000_000 + 5_000 });
  assert.equal(urls.length, 1);
  assert.equal(second, first);
  assert.match(urls[0], /\/quotes\/historicals\/FLNC\/\?interval=5minute&span=day&bounds=extended$/);
  await chartFor('FLNC', '1Y', { fetchImpl, now: 2_000_000 });
  assert.match(urls[1], /interval=day&span=year&bounds=regular$/);
  assert.deepEqual(Object.keys(RANGES), ['1D', '5D', '1M', '3M', '1Y']);
});

test('bad ranges and symbols never reach Robinhood; a failure shows the last good candles when there are some', async () => {
  let calls = 0;
  const ok = async () => { calls++; return new Response(JSON.stringify(BODY), { status: 200 }); };
  await assert.rejects(chartFor('FLNC', '10Y', { fetchImpl: ok }), { status: 400 });
  await assert.rejects(chartFor('../etc', '1D', { fetchImpl: ok }), { status: 404 });
  assert.equal(calls, 0);
  await chartFor('WYFI', '1D', { fetchImpl: ok, now: 5_000_000 });
  const down = async () => { throw new TypeError('fetch failed'); };
  const stale = await chartFor('WYFI', '1D', { fetchImpl: down, now: 5_000_000 + 600_000 });
  assert.equal(stale.candles.length, 2);
  await assert.rejects(chartFor('NNE', '1D', { fetchImpl: down }), { status: 502 });
});

test('only symbols the exchange lists can be charted', async () => {
  const fetchImpl = async (url) => String(url).endsWith('/v1/markets')
    ? new Response(JSON.stringify([{ symbol: 'FLNC' }, { symbol: 'WYFI' }]), { status: 200 })
    : new Response(JSON.stringify(BODY), { status: 200 });
  const listed = await handleChart({ symbol: 'flnc', range: '1D', apiOrigin: 'https://api.example', fetchImpl, now: 9_000_000 });
  assert.equal(listed.status, 200);
  assert.equal((await listed.json()).candles.length, 2);
  const other = await handleChart({ symbol: 'AAPL', range: '1D', apiOrigin: 'https://api.example', fetchImpl, now: 9_000_000 });
  assert.equal(other.status, 404);
});

test('the site server answers /charts/:symbol and refuses other methods', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pinksheets-charts-'));
  const fetchImpl = async (url) => String(url).endsWith('/v1/markets')
    ? new Response(JSON.stringify([{ symbol: 'POET' }]), { status: 200 })
    : new Response(JSON.stringify(BODY), { status: 200 });
  const server = createServer({ root, apiOrigin: 'https://api.example', fetch: fetchImpl });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await globalThis.fetch(`${base}/charts/POET?range=5D`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.symbol, 'POET');
    assert.equal(body.range, '5D');
    assert.equal(body.candles.length, 2);
    assert.equal((await globalThis.fetch(`${base}/charts/AAPL`)).status, 404);
    assert.equal((await globalThis.fetch(`${base}/charts/POET`, { method: 'POST' })).status, 405);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
