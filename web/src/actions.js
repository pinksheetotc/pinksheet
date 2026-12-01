import * as live from './live.js';
import { ENTRY_SLIPPAGE_BPS, canGoGasless, entryOrder, marketCloseOrder, marketOrder, newNonce, protectionOrder } from './orders.js';
import { cancelOrderFully, claimPayout, closeAtMarkTx, closeTrade, counterDeposit, counterWithdraw, depositCollateral, gaslessOrder, openTrade, placeOrder, settleCounter, withdrawCollateral } from './trade.js';
import { big, parseE18 } from './units.js';
import * as wallet from './wallet.js';

// Every action that moves money or signs for the trader, as the screens call it. Each runs through the wallet (`run` hands the
// flows in trade.js their signing and sending) and resolves { ok, result, hash } or { ok: false, message, error }.

const DAY = 86_400n;
/** Orders are sized with a little leverage headroom: the fill price differs slightly from the trigger, and leverage is checked at the fill. */
export const ORDER_LEVERAGE_HEADROOM = 0.98;

let runner = (work) => wallet.run(work, live.contracts());
// Trading is switched off when the API reports another chain than the one this site was built for.
const run = (work) => (live.status.chainMismatch ? Promise.resolve({ ok: false, message: live.status.chainMismatch }) : runner(work));
/** Tests replace the wallet with a fake that hands the flows a recording `ctx`. */
export const useRunner = (fn) => { runner = fn ?? ((work) => wallet.run(work, live.contracts())); };
const chainNow = async (ctx) => big((await ctx.api.get('/v1/config')).chainTimeSec);
const collateralBig = () => BigInt(Math.floor(live.book().collateral * 1e6));

/** The size a limit or stop order is signed for: margin times leverage (with headroom), at the trigger price. */
export function limitOrderSize({ marginUsdc, leverage, triggerE18 }) {
  const notionalUsdc = (marginUsdc * BigInt(Math.round(leverage * ORDER_LEVERAGE_HEADROOM * 1000))) / 1000n;
  return { notionalUsdc, sizeE18: (notionalUsdc * 10n ** 30n) / triggerE18 }; // USDC (6 dp) * 1e30 / price(E18) = size in E18
}

async function placeProtection(ctx, { marketId, side, kind, price, now }) {
  return placeOrder(ctx, protectionOrder({ kind, positionSide: side, marketId, trader: ctx.address, triggerE18: parseE18(price), validAfter: now, expiry: now + 30n * DAY, nonce: newNonce() }));
}

/**
 * Opens or adds to a position at the market. `preview` is the API's ticket estimate. When the deposited collateral already
 * covers margin and fee the order is gasless (signed, a keeper fills it); otherwise any missing collateral is approved and deposited, and the quote is sent from the wallet.
 * Take-profit and stop-loss belong to the position, so they are placed once it exists.
 */
export function openMarket({ symbol, side, marginUsdc, preview, takeProfit, stopLoss }) {
  const m = live.market(symbol);
  const gasless = canGoGasless(live.book().collateral, Number(marginUsdc) / 1e6, preview.fee);
  return run(async (ctx) => {
    const now = await chainNow(ctx);
    const hash = gasless
      ? await gaslessOrder(ctx, marketOrder({ marketId: m.marketId, trader: ctx.address, sizeDeltaE18: preview.sizeDeltaE18, marginUsdc, validAfter: now, nonce: newNonce() }))
      : await openTrade(ctx, { symbol, sizeDeltaE18: preview.sizeDeltaE18, marginUsdc });
    if (takeProfit) await placeProtection(ctx, { marketId: m.marketId, side, kind: 'takeProfit', price: takeProfit, now });
    if (stopLoss) await placeProtection(ctx, { marketId: m.marketId, side, kind: 'stopLoss', price: stopLoss, now });
    return hash;
  });
}

/** A resting limit order: a signed instruction a keeper carries out later, funded from deposited collateral (any shortfall is deposited first). */
export function openLimit({ symbol, side, marginUsdc, leverage, trigger, days = 7 }) {
  const m = live.market(symbol);
  const feeBps = BigInt(m.view.limits?.feeBps ?? 8);
  const triggerE18 = parseE18(trigger);
  const { notionalUsdc, sizeE18 } = limitOrderSize({ marginUsdc, leverage, triggerE18 });
  return run(async (ctx) => {
    const now = await chainNow(ctx);
    const needed = marginUsdc + (notionalUsdc * feeBps) / 10_000n + 10_000n;
    const have = collateralBig();
    if (have < needed) await depositCollateral(ctx, needed - have);
    await placeOrder(ctx, entryOrder({ type: 'limit', side, marketId: m.marketId, trader: ctx.address, sizeE18, triggerE18, marginUsdc, validAfter: now, expiry: now + BigInt(days) * DAY, nonce: newNonce(), maxSlippageBps: ENTRY_SLIPPAGE_BPS }));
    return null;
  });
}

/**
 * Sets a position's exits. For each of `takeProfit` and `stopLoss`: undefined keeps it, null removes it, a price sets it.
 * The old order is cancelled (a signed message) before a replacement is placed.
 */
export function setExits({ position, takeProfit, stopLoss }) {
  return run(async (ctx) => {
    const now = await chainNow(ctx);
    for (const [kind, want, nonce, current] of [
      ['takeProfit', takeProfit, position.takeProfitNonce, position.takeProfit],
      ['stopLoss', stopLoss, position.stopLossNonce, position.stopLoss],
    ]) {
      if (want === undefined) continue;
      const unchanged = want !== null && current !== null && Number(want) === current;
      if (unchanged) continue;
      if (nonce) await cancelOrderFully(ctx, nonce);
      if (want !== null) await placeProtection(ctx, { marketId: position.marketId, side: position.side, kind, price: String(want), now });
    }
    return null;
  });
}

/** Cancels an open order (an entry or an exit): a signed message, plus the on-chain cancel when a keeper may already hold it. */
export const cancelOrder = (nonce) => run((ctx) => cancelOrderFully(ctx, nonce));

/** Closes `sizeBps` of a position (10_000 is all) with a gasless reduce-only market order. */
export function closePosition({ position, sizeBps }) {
  return run(async (ctx) => gaslessOrder(ctx, marketCloseOrder({ marketId: position.marketId, trader: ctx.address, sizeBps, validAfter: await chainNow(ctx), nonce: newNonce() })));
}

/** Closes with a signed quote from the API, sent from the wallet (the wallet pays gas). The next step down when the gasless close cannot fill. */
export const closeWithQuote = ({ position, sizeBps }) => run((ctx) => closeTrade(ctx, { symbol: position.symbol, sizeBps }));

/** Collects a deferred payout (the PayoutDesk pays profits above the hourly limit late; anyone may send it, the money goes to the trader). */
export const claim = (id) => run((ctx) => claimPayout(ctx, id));

/** The permissionless exit at the on-chain mark: no quote, no keeper. Offered when a normal close cannot go through. */
export const closeAtMark = ({ position, sizeBps }) => run((ctx) => closeAtMarkTx(ctx, { marketId: position.marketId, sizeBps }));

// The Counter (the liquidity pool): provide USDC (approve the vault, then request a deposit), ask for it back (a withdrawal request, paid
// from free cash), or settle what is pending.
export const lpDeposit = (assetsUsdc) => run((ctx) => counterDeposit(ctx, assetsUsdc));
export const lpWithdraw = (shares) => run((ctx) => counterWithdraw(ctx, shares));
export const lpSettle = () => run((ctx) => settleCounter(ctx));

export const deposit = (amountUsdc) => run((ctx) => depositCollateral(ctx, amountUsdc));
export const withdraw = (amountUsdc) => run((ctx) => withdrawCollateral(ctx, amountUsdc));
