import { vaultAbi } from './abis.js';
import { ApiError, apiGet, query } from './api.js';
import { CHAIN_ID, EXPLORER_URL } from './env.js';
import * as marks from './marks.js';
import { pendingRequests } from './lp.js';
import { companyName, marketView, orderView, positionView, previewView, tradeView } from './model.js';
import { big, e18Num, usdcNum } from './units.js';
import * as wallet from './wallet.js';

// The data layer of the site. Everything on screen comes from the PinkSheetsOTC API through here: markets and live marks,
// the runner scanner, and, for a connected wallet, the account, open orders and fills. Pages read it synchronously
// (`markets`, `book()`) and are told when it changes (`subscribe`). A failed poll keeps the last good data and flags `status`.

export const markets = [];
const bySymbol = new Map();

export const status = {
  /** Set when the markets could not be loaded at all. */
  error: null,
  /** Why an account's orders and fills are missing (the database is down or not configured), or null. */
  historyError: null,
  accountError: null,
  /** Set when the API reports a different chain from the one this site was built for. */
  chainMismatch: null,
  updatedAt: 0,
  loaded: false,
};

const data = { lp: { pending: [], paused: false, at: 0 }, config: null, scanner: new Map(), scannerAt: null, account: null, history: null, claims: null, counter: null, version: 0 };
const listeners = new Set();
export const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
function emit() {
  data.version++;
  cachedBook = null;
  listeners.forEach((fn) => { try { fn(); } catch { /* one bad listener must not stop the others */ } });
}

const HUES = ['#ff9dd3', '#97fce4', '#d9d0d7', '#f6c177'];
/** A tile with the ticker's letters: the API carries no logos, and a stand-in drawn from the real symbol invents nothing. */
export function monogram(symbol) {
  const ink = HUES[[...symbol].reduce((n, c) => n + c.charCodeAt(0), 0) % HUES.length];
  const text = symbol.slice(0, 4);
  const size = text.length > 3 ? 20 : 24;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#171518"/><text x="32" y="${32 + size * 0.35}" text-anchor="middle" font-family="Geist,Arial,sans-serif" font-weight="700" font-size="${size}" fill="${ink}">${text}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function merge(raw) {
  const view = marketView(raw);
  const scan = data.scanner.get(raw.symbol) ?? null;
  const next = {
    id: raw.symbol,
    name: companyName(raw.symbol),
    tier: view.classLabel,
    class: raw.class,
    logo: monogram(raw.symbol),
    source: `${EXPLORER_URL}/address/${raw.stockToken}`,
    sourceDate: view.markUpdatedAt ? new Date(view.markUpdatedAt * 1000).toISOString().slice(0, 10) : '',
    stockToken: raw.stockToken,
    marketId: raw.marketId,
    last: view.price,
    /** The price the research sheet shows: the mark when there is one, else the underlying stock's last trade from the scanner. */
    quoteLast: view.price || scan?.last || 0,
    /** Session change in percent: the stock's own regular-session move from the scanner, else the mark against its reference close. */
    daily: scan?.changePct ?? view.change ?? 0,
    hasChange: scan?.changePct != null || view.change != null,
    /** Distance of the stock from its 52-week high, in percent (zero or below). */
    five: scan?.fromHigh52Pct ?? null,
    volume: scan?.volume ?? 0,
    scan,
    view,
  };
  const existing = bySymbol.get(raw.symbol);
  if (existing) return Object.assign(existing, next);
  bySymbol.set(raw.symbol, next);
  markets.push(next);
  return next;
}

export const market = (symbol) => bySymbol.get(String(symbol ?? '').toUpperCase()) ?? null;
export const config = () => data.config;
/** The contract addresses a wallet action needs, or null before /v1/config has answered. */
export const contracts = () => data.config?.contracts ?? null;
export const counter = () => data.counter;
export const scannerAt = () => data.scannerAt;

// ---------------------------------------------------------------- reads

async function loadConfig() {
  try {
    data.config = await apiGet('/v1/config');
    status.chainMismatch = Number(data.config.chainId) === CHAIN_ID ? null : `This site is built for chain ${CHAIN_ID}, but the API reports chain ${data.config.chainId}. Trading is disabled until they match.`;
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 503) throw err;
  }
}

let rawMarkets = [];

async function loadMarkets() {
  const raw = await apiGet('/v1/markets');
  rawMarkets = raw;
  const now = Date.now();
  for (const m of raw) {
    const row = merge(m);
    if (row.last > 0) marks.record(row.id, row.last, now);
  }
  status.error = null;
  status.loaded = true;
  status.updatedAt = now;
}

async function loadScanner() {
  try {
    const body = await apiGet('/v1/scanner');
    data.scanner = new Map(body.rows.map((r) => [r.symbol, r]));
    data.scannerAt = body.updatedAt;
  } catch {
    /* the scanner is context, not trading data: keep what we had */
  }
}

async function loadCounter() {
  try {
    data.counter = await apiGet('/v1/counter');
  } catch {
    /* shown as unavailable */
  }
}

async function loadAccount() {
  const address = wallet.state.address;
  if (!address) {
    if (data.account || data.history || data.claims) {
      data.account = null;
      data.history = null;
      data.claims = null;
    }
    return;
  }
  const [state, history, claims] = await Promise.allSettled([apiGet(`/v1/accounts/${address}/state`), apiGet(`/v1/accounts/${address}`), apiGet(`/v1/accounts/${address}/claims`)]);
  if (wallet.state.address !== address) return; // the wallet changed while we waited
  if (state.status === 'fulfilled') {
    data.account = state.value;
    status.accountError = null;
  } else {
    status.accountError = state.reason?.message ?? 'The account could not be read.';
  }
  if (claims.status === 'fulfilled') data.claims = claims.value; // a failed read keeps the last good list
  if (history.status === 'fulfilled') {
    data.history = history.value;
    status.historyError = null;
  } else {
    status.historyError = history.reason?.status === 503 ? 'Open orders and fill history are unavailable right now.' : (history.reason?.message ?? 'Open orders and fill history are unavailable right now.');
  }
}

let timers = [];
const visible = () => typeof document === 'undefined' || !document.hidden;
let booted = null;

async function tick(kind) {
  try {
    if (kind === 'markets') {
      await loadMarkets();
    } else if (kind === 'scanner') {
      await loadScanner();
      for (const m of rawMarkets) merge(m);
    } else if (kind === 'account') {
      await loadAccount();
    } else if (kind === 'counter') {
      await loadCounter();
    }
  } catch (err) {
    if (kind === 'markets') status.error = err?.message ?? 'The markets could not be loaded.';
  }
  emit();
}

/** Loads the markets, config and scanner once, then keeps everything fresh. Safe to call more than once. */
export function start() {
  booted ??= (async () => {
    wallet.onActionDone(() => { void refreshAccount(); void loadCounter().then(emit); void refreshLp(); });
    let lastAddress = wallet.state.address;
    wallet.subscribe((s) => {
      if (s.address !== lastAddress) {
        lastAddress = s.address;
        data.account = null;
        data.history = null;
        status.accountError = null;
        status.historyError = null;
        void tick('account');
      } else {
        emit();
      }
    });
    wallet.start();
    // The scanner is context for the markets, so it is awaited with them, but all three requests go out at once.
    const [, , marketsResult] = await Promise.allSettled([loadConfig(), loadScanner(), loadMarkets()]);
    if (marketsResult.status === 'rejected') status.error = marketsResult.reason?.message ?? 'The markets could not be loaded.';
    else for (const m of rawMarkets) merge(m); // merge again now the scanner has answered
    emit();
    void loadCounter().then(emit);
    timers = [
      // The API caches most live values for 2 to 3 seconds and rate-limits each visitor, so polling stops while the tab is hidden.
      setInterval(() => visible() && void tick('markets'), 6_000),
      setInterval(() => visible() && void tick('scanner'), 30_000),
      setInterval(() => visible() && void tick('account'), 5_000),
      setInterval(() => visible() && void tick('counter'), 15_000),
    ];
    for (const t of timers) t?.unref?.(); // in a browser these are plain numbers; under node they must not keep the process alive
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!document.hidden) { void tick('markets'); void tick('account'); } });
  })();
  return booted;
}

export function stop() {
  timers.forEach(clearInterval);
  timers = [];
  booted = null;
}

export const refreshAccount = () => tick('account');

// ---------------------------------------------------------------- the Counter as a liquidity provider sees it

/**
 * Reads the wallet's unsettled Counter requests (the API has no route for them: they come from the vault contract) and whether
 * deposits are paused. Called while the Counter dialog is open and after every wallet action.
 */
export async function refreshLp() {
  const address = wallet.state.address;
  const client = wallet.publicClient();
  const vault = contracts()?.vault;
  if (!address || !client || !vault) {
    data.lp = { pending: [], paused: false, at: 0 };
    return emit();
  }
  try {
    const [next, paused] = await Promise.all([
      client.readContract({ address: vault, abi: vaultAbi, functionName: 'nextRequestId' }),
      client.readContract({ address: vault, abi: vaultAbi, functionName: 'depositsPaused' }),
    ]);
    const pending = await pendingRequests(client, vault, address, next);
    if (wallet.state.address === address) data.lp = { pending, paused, at: Date.now() };
  } catch {
    /* keep the last good list: a failed read must not make a pending request disappear */
  }
  emit();
}

/** The connected wallet's place in the Counter: shares and their value, USDC it could deposit, and what is still pending. */
export function lp() {
  const s = data.account;
  const c = data.counter;
  return {
    connected: wallet.state.isConnected,
    address: wallet.state.address ?? null,
    loaded: Boolean(s),
    shares: big(s?.vaultShares ?? 0),
    sharesValue: big(s?.vaultSharesValueUsdc ?? 0),
    walletUsdc: big(s?.usdcBalance ?? 0),
    allowance: big(s?.usdcAllowanceVault ?? 0),
    npsE18: big(c?.navPerShareE18 ?? 0),
    nav: big(c?.navUsdc ?? 0),
    freeCash: big(c?.freeCashUsdc ?? 0),
    deleveraging: Boolean(c?.deleveraging),
    oldestWithdrawAgeSec: Number(big(c?.oldestPendingWithdrawAgeSec ?? 0)),
    paused: data.lp.paused,
    pending: data.lp.pending,
    pendingAt: data.lp.at,
  };
}
export const refreshMarkets = () => tick('markets');

// ---------------------------------------------------------------- the account, shaped for the screens

let cachedBook = null;

const protectiveOf = (orders, symbol, kind) => orders.find((o) => o.symbol === symbol && o.kind === kind) ?? null;

/**
 * The connected wallet as the terminal draws it. `available` is what can fund a new trade: deposited collateral plus the
 * wallet's USDC (an approval and a deposit move it in first).
 */
export function book() {
  if (cachedBook) return cachedBook;
  const state = data.account;
  const orders = (data.history?.openOrders ?? []).map(orderView);
  const positions = (state?.positions ?? []).map(positionView).map((p) => {
    const tp = protectiveOf(orders, p.symbol, 2);
    const sl = protectiveOf(orders, p.symbol, 3);
    return {
      id: p.symbol,
      symbol: p.symbol,
      marketId: p.marketId,
      side: p.side,
      leverage: Math.round(p.leverage * 10) / 10,
      margin: p.margin,
      entry: p.entry,
      mark: p.mark,
      quantity: p.quantity,
      notional: p.notional,
      equity: p.equity,
      unrealized: p.pnl,
      healthPercent: p.healthPercent,
      liquidationPrice: p.liquidation ?? 0,
      takeProfit: tp ? tp.trigger : null,
      stopLoss: sl ? sl.trigger : null,
      takeProfitNonce: tp ? tp.nonceText : null,
      stopLossNonce: sl ? sl.nonceText : null,
      openedAt: p.openedAt,
    };
  });
  const entries = orders
    .filter((o) => !o.protective && o.kind !== 4)
    .map((o) => {
      const qty = o.quantity ?? 0;
      return {
        id: o.nonceText,
        nonce: o.nonceText,
        symbol: o.symbol,
        side: o.side,
        type: o.label,
        limitPrice: o.trigger,
        notional: qty * o.trigger,
        reserved: o.margin,
        margin: o.margin,
        leverage: o.margin > 0 ? Math.round(((qty * o.trigger) / o.margin) * 10) / 10 : 0,
        expiresAt: o.expiresAt,
        takeProfit: null,
        stopLoss: null,
      };
    });
  const history = (data.history?.recentTrades ?? []).map(tradeView);
  // Payouts above the hourly limit are paid late through the PayoutDesk: an IOU the trader collects once it is claimable.
  const claims = (data.claims?.claims ?? []).filter((c) => !c.claimed).map((c) => ({ id: String(c.id), amount: usdcNum(c.amountUsdc), claimableAt: Number(big(c.claimableAt)), claimableNow: Boolean(c.claimableNow) }));
  const collateral = usdcNum(state?.collateralUsdc ?? 0);
  const walletUsdc = usdcNum(state?.usdcBalance ?? 0);
  const usedMargin = positions.reduce((s, p) => s + p.margin, 0);
  const unrealized = positions.reduce((s, p) => s + p.unrealized, 0);
  const reserved = entries.reduce((s, o) => s + o.reserved, 0);
  cachedBook = {
    connected: wallet.state.isConnected,
    address: wallet.state.address ?? null,
    loaded: Boolean(state),
    error: status.accountError ?? '',
    historyError: status.historyError ?? '',
    collateral,
    wallet: walletUsdc,
    available: collateral + walletUsdc,
    usedMargin,
    reserved,
    unrealized,
    equity: collateral + usedMargin + unrealized,
    positions,
    orders: entries,
    history,
    marks: Object.fromEntries(markets.map((m) => [m.id, m.last])),
    allOrders: orders,
    claims,
    claimable: claims.filter((c) => c.claimableNow),
    claimableTotal: claims.filter((c) => c.claimableNow).reduce((s, c) => s + c.amount, 0),
    pendingTotal: claims.filter((c) => !c.claimableNow).reduce((s, c) => s + c.amount, 0),
    nextClaimAt: claims.filter((c) => !c.claimableNow).reduce((t, c) => (t === 0 || c.claimableAt < t ? c.claimableAt : t), 0),
  };
  return cachedBook;
}

// ---------------------------------------------------------------- ticket estimates

const cache = new Map();
const CACHE_MS = 2_000;

/** The API's estimate for a ticket (execution price, fee, liquidation, shortfall) or a refusal. Cached for two seconds. */
export async function preview(params, { signal } = {}) {
  const key = query(params);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = previewView(await apiGet(`/v1/quote/preview${key}`, { signal }));
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 50) cache.delete(cache.keys().next().value);
  return value;
}

/** The price service's own readiness (GET /v1/status): per market status and reason, and how fresh each feed is. */
export const priceService = () => apiGet('/v1/status');

export const series = (symbol, range) => marks.candles(symbol, range);
export const recentMarks = (symbol, count) => marks.recent(symbol, count);
export const hasHistory = (symbol) => marks.hasHistory(symbol);

/** Reads a bigint-ish figure from the API as a number, for display only. */
export const num = { usdc: usdcNum, e18: e18Num, big };
