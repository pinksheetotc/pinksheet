// Price history for the charts. The exchange keeps no price history, so the site's own server reads the underlying stock's candles
// from Robinhood's public quotes (the same public source the price service reads) and hands them to the page as plain JSON.
// Shared by server.mjs (any Node host) and api/charts.js (Vercel). Only symbols the exchange lists can be asked for.

export const RH_BASE = 'https://api.robinhood.com';
export const SYMBOL = /^[A-Z][A-Z0-9.]{0,9}$/;

/** What each chart range asks Robinhood for: candle size, how far back, and whether extended hours are included. */
export const RANGES = {
  '1D': { interval: '5minute', span: 'day', bounds: 'extended', ttlMs: 30_000 },
  '5D': { interval: '10minute', span: 'week', bounds: 'extended', ttlMs: 120_000 },
  '1M': { interval: 'hour', span: 'month', bounds: 'regular', ttlMs: 300_000 },
  '3M': { interval: 'day', span: '3month', bounds: 'regular', ttlMs: 600_000 },
  '1Y': { interval: 'day', span: 'year', bounds: 'regular', ttlMs: 600_000 },
};

const number = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Robinhood's historicals body to candles, oldest first: { t (ms), open, high, low, close, volume, session }. */
export function parseCandles(body) {
  const rows = body?.historicals ?? body?.results?.[0]?.historicals;
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r) => ({ t: Date.parse(r.begins_at), open: number(r.open_price), high: number(r.high_price), low: number(r.low_price), close: number(r.close_price), volume: number(r.volume) ?? 0, session: r.session ?? null }))
    .filter((c) => Number.isFinite(c.t) && [c.open, c.high, c.low, c.close].every((v) => v !== null && v > 0))
    .sort((a, b) => a.t - b.t);
}

const cache = new Map();

/** The candles for one symbol and range. Throws with a `status` when the symbol or range is not valid or Robinhood fails. */
export async function chartFor(symbol, range, { fetchImpl = globalThis.fetch, base = RH_BASE, now = Date.now() } = {}) {
  const spec = RANGES[range];
  if (!spec) throw Object.assign(new Error('unknown range'), { status: 400 });
  if (!SYMBOL.test(symbol)) throw Object.assign(new Error('unknown symbol'), { status: 404 });
  const key = `${symbol}|${range}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < spec.ttlMs) return hit.body;
  let res;
  try {
    res = await fetchImpl(`${base}/quotes/historicals/${symbol}/?interval=${spec.interval}&span=${spec.span}&bounds=${spec.bounds}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    if (hit) return hit.body; // a slow or unreachable source shows the last good candles rather than nothing
    throw Object.assign(new Error('price history is unavailable'), { status: 502 });
  }
  if (!res.ok) {
    if (hit) return hit.body;
    throw Object.assign(new Error('price history is unavailable'), { status: res.status === 404 ? 404 : 502 });
  }
  const candles = parseCandles(await res.json());
  const body = { symbol, range, source: 'public stock quotes', updatedAt: new Date(now).toISOString(), candles };
  cache.set(key, { at: now, body });
  return body;
}

let listed = { at: 0, symbols: null };

/** The symbols the exchange lists, from the API's /v1/markets (which answers even before contracts are deployed). Cached for five minutes. */
export async function listedSymbols({ apiOrigin, fetchImpl = globalThis.fetch, now = Date.now() }) {
  if (listed.symbols && now - listed.at < 300_000) return listed.symbols;
  const res = await fetchImpl(`${apiOrigin.replace(/\/$/, '')}/v1/markets`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw Object.assign(new Error('the exchange API is unavailable'), { status: 502 });
  const body = await res.json();
  listed = { at: now, symbols: new Set((Array.isArray(body) ? body : []).map((m) => m.symbol)) };
  return listed.symbols;
}

/** Answers one chart request as a web-standard Response (used by both servers). */
export async function handleChart({ symbol, range, apiOrigin, fetchImpl, base, now }) {
  const headers = { 'content-type': 'application/json', 'cache-control': 'public, max-age=15', 'x-content-type-options': 'nosniff' };
  try {
    const sym = String(symbol ?? '').toUpperCase();
    if (!SYMBOL.test(sym)) throw Object.assign(new Error('unknown symbol'), { status: 404 });
    const symbols = await listedSymbols({ apiOrigin, fetchImpl, now });
    if (!symbols.has(sym)) throw Object.assign(new Error('unknown symbol'), { status: 404 });
    return new Response(JSON.stringify(await chartFor(sym, range ?? '1D', { fetchImpl, base, now })), { status: 200, headers });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: err.status ?? 502, headers: { ...headers, 'cache-control': 'no-store' } });
  }
}
