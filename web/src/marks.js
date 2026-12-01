// The backend stores no price history, so the chart is built from the marks this browser has seen: every poll of
// GET /v1/markets records the live mark into a 5-minute candle, kept per market in localStorage. Nothing here is invented:
// before a market has been watched, its chart is empty and says so.

const KEY = 'pinksheets.marks.v1';
const BUCKET_MS = 5 * 60_000;
const MAX_BUCKETS = 3_000; // about 10 days of continuous watching per market
const WINDOWS = { '1D': 86_400_000, '5D': 5 * 86_400_000, '1M': 30 * 86_400_000, '3M': 90 * 86_400_000, '1Y': 365 * 86_400_000 };

const TICKS_KEY = 'pinksheets.ticks.v1';
const MAX_TICKS = 60;
let store = null;
let tickStore = null;
let dirty = false;
let timer = null;

function storage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function load() {
  if (store) return store;
  store = {};
  try {
    const parsed = JSON.parse(storage()?.getItem(KEY) ?? '{}');
    if (parsed && typeof parsed === 'object') {
      for (const [symbol, rows] of Object.entries(parsed)) {
        if (Array.isArray(rows)) store[symbol] = rows.filter((r) => Array.isArray(r) && r.length === 5 && r.every(Number.isFinite));
      }
    }
  } catch {
    /* unreadable or unavailable storage: start with an empty history */
  }
  return store;
}

function persist() {
  dirty = true;
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    if (!dirty) return;
    dirty = false;
    try {
      storage()?.setItem(KEY, JSON.stringify(store));
      storage()?.setItem(TICKS_KEY, JSON.stringify(loadTicks()));
    } catch {
      /* storage full or blocked: the chart keeps working from memory */
    }
  }, 15_000);
}

/** Records one observed mark. Candles are [bucketStartMs, open, high, low, close]. */
function loadTicks() {
  if (tickStore) return tickStore;
  tickStore = {};
  try {
    const parsed = JSON.parse(storage()?.getItem(TICKS_KEY) ?? '{}');
    for (const [symbol, rows] of Object.entries(parsed ?? {})) {
      if (Array.isArray(rows)) tickStore[symbol] = rows.filter((r) => Array.isArray(r) && r.length === 2 && r.every(Number.isFinite));
    }
  } catch {
    /* unreadable storage: start empty */
  }
  return tickStore;
}

export function record(symbol, price, now = Date.now()) {
  if (!(price > 0)) return;
  // Every change of the mark is kept for the tape (newest last); an unchanged mark is added at most once a minute.
  const ticks = (loadTicks()[symbol] ??= []);
  const lastTick = ticks.at(-1);
  if (!lastTick || (lastTick[1] !== price && now > lastTick[0]) || now - lastTick[0] >= 60_000) {
    if (!lastTick || now > lastTick[0]) {
      ticks.push([now, price]);
      if (ticks.length > MAX_TICKS) ticks.splice(0, ticks.length - MAX_TICKS);
    }
  }
  const rows = (load()[symbol] ??= []);
  const t = Math.floor(now / BUCKET_MS) * BUCKET_MS;
  const last = rows.at(-1);
  if (last && last[0] === t) {
    last[2] = Math.max(last[2], price);
    last[3] = Math.min(last[3], price);
    last[4] = price;
  } else if (!last || last[0] < t) {
    rows.push([t, price, price, price, price]);
    if (rows.length > MAX_BUCKETS) rows.splice(0, rows.length - MAX_BUCKETS);
  } else {
    return; // a clock that went backwards: ignore rather than reorder
  }
  persist();
}

const pad = (n) => String(n).padStart(2, '0');

/** Candles for a range ("1D", "5D", "1M", "3M", "1Y"), oldest first: { t, time, open, high, low, close, volume }. */
export function candles(symbol, range = '1D', now = Date.now()) {
  const from = now - (WINDOWS[range] ?? WINDOWS['1D']);
  return (load()[symbol] ?? [])
    .filter((r) => r[0] >= from)
    .map(([t, open, high, low, close]) => {
      const d = new Date(t);
      return { t, time: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`, open, high, low, close, volume: 0 };
    });
}

/** The newest observed marks, newest first, for the tape: { t, close }. */
export function recent(symbol, count = 15) {
  return (loadTicks()[symbol] ?? []).slice(-count).reverse().map(([t, close]) => ({ t, close }));
}

export const hasHistory = (symbol) => (load()[symbol]?.length ?? 0) > 0;

/** For tests: forget everything held in memory. */
export function reset() {
  store = null;
  tickStore = null;
}
