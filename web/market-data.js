// The market sheet, from the backend. This module used to hold eight fixture issuers with generated prices; it now loads the
// real markets from the PinkSheetsOTC API (through /api, see server.mjs) before any page script runs, and the pages that
// import `markets` keep working unchanged. `markets` is updated in place as the API is polled, and `live.subscribe` says when.
import { CHAIN_NAME, actions, explorerAddress, explorerTx, friendlyError, isUserRejection, live, lp, protectionProblem, units, wallet } from "/live/pink.js";

await live.start();

export { CHAIN_NAME, actions, explorerAddress, explorerTx, friendlyError, isUserRejection, live, lp, protectionProblem, units, wallet };
export const markets = live.markets;
export const ranges = { "1D": 0, "5D": 5, "1M": 21, "3M": 63, "1Y": 252 };
export const quote = (price) =>
  Number.isFinite(price)
    ? new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: price < 1 ? 4 : 2,
        maximumFractionDigits: price < 0.01 ? 6 : 4,
      }).format(price)
    : "—";
export const change = (n) => (Number.isFinite(n) ? (n > 0 ? "+" : "") + n.toFixed(2) + "%" : "—");
export const compact = (n) =>
  Number.isFinite(n)
    ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(n)
    : "—";

// Price history for the charts, from the site's own server (see chart-core.mjs): the underlying stock's candles from Robinhood's
// public quotes, since the exchange keeps no history. Candles are { t (ms), open, high, low, close, volume }, oldest first.
const histories = new Map();
export async function history(symbol, range) {
  const key = symbol + "|" + range;
  const hit = histories.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.promise;
  const promise = fetch("/charts/" + encodeURIComponent(symbol) + "?range=" + encodeURIComponent(range)).then(async (res) => {
    if (!res.ok) throw new Error("price history is unavailable");
    return (await res.json()).candles;
  });
  histories.set(key, { at: Date.now(), promise });
  promise.catch(() => histories.delete(key));
  return promise;
}
