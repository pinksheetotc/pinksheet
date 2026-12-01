import { erc20Abi } from 'viem';
import { exchangeAbi, payoutDeskAbi, vaultAbi } from './abis.js';
import { cancelMessage, orderBody, orderTypedData } from './orders.js';
import { revertName } from './errors.js';
import { big } from './units.js';

// Every action that moves money or signs for the trader. Each takes a `ctx` so the same code runs in the browser (wagmi) and
// in tests (fakes):
//   ctx.address, ctx.chainId, ctx.contracts { exchange, vault, usdc, payoutDesk }
//   ctx.api { get(path), post(path, body), del(path, body) }
//   ctx.signTypedData(typedData) -> hex signature      ctx.signMessage(text) -> hex signature
//   ctx.sendTx({ address, abi, functionName, args }) -> hash   (estimates gas with a margin; throws on a simulated revert)
//   ctx.waitForReceipt(hash) -> receipt (throws if the transaction reverted)
//   ctx.onStep(name, detail) optional progress callback for the screen
//
// USDC on Elysium has no EIP-2612 permit, so moving USDC into the exchange (or the Counter) is an ERC-20 approval followed by the
// deposit: two wallet confirmations the first time, one afterwards while the allowance lasts.

const step = (ctx, name, detail) => ctx.onStep?.(name, detail);

/** Retry a quote-and-send when the quote expired or the mark moved while the wallet was open. */
const RETRYABLE = new Set(['Expired', 'QuoteExpired', 'StaleSequence', 'SequenceGap']);
const MAX_QUOTE_ATTEMPTS = 3;
/** A deposit for a trade covers the shortfall plus this much, so a fresh quote with a slightly different fee still fits. */
const depositBuffer = (need) => (need / 100n > 10_000n ? need / 100n : 10_000n);

/** The wire quote (decimal strings) as the contract's TradeQuote struct. */
export const toQuoteArg = (q) => ({
  marketId: q.marketId,
  trader: q.trader,
  sizeDeltaE18: big(q.sizeDeltaE18),
  execPriceE18: big(q.execPriceE18),
  feeUsdc: big(q.feeUsdc),
  maxLeverageE18: big(q.maxLeverageE18),
  markSequence: big(q.markSequence),
  nonce: big(q.nonce),
  expiry: big(q.expiry),
});

async function confirmed(ctx, call, name = 'wallet') {
  step(ctx, name);
  const hash = await ctx.sendTx(call);
  step(ctx, 'confirming', hash);
  await ctx.waitForReceipt(hash);
  step(ctx, 'done', hash);
  return hash;
}

const accountState = (ctx) => ctx.api.get(`/v1/accounts/${ctx.address}/state`);

/** Approves `spender` to pull `amount` USDC when the current allowance is lower. Resolves the approval's hash, or null when none was needed. */
async function ensureAllowance(ctx, spender, amount, allowance) {
  if (big(allowance) >= amount) return null;
  return confirmed(ctx, { address: ctx.contracts.usdc, abi: erc20Abi, functionName: 'approve', args: [spender, amount] }, 'approve');
}

/**
 * Sends a server-signed quote from the wallet. When the deposited collateral does not cover the margin and fee, the shortfall
 * (plus a small buffer) is approved and deposited first, then a fresh quote is fetched, because approvals and deposits take
 * wallet time and a quote lives about 60 seconds. An Expired revert fetches yet another.
 */
export async function sendQuoted(ctx, getQuote, marginUsdc) {
  step(ctx, 'quote');
  let q = await getQuote();
  // `execute` spends deposited collateral only, so compare it with what this trade needs (the API's approvalRequired only says whether
  // the allowance is short, not whether the collateral is).
  const state = await accountState(ctx);
  const need = (q.reducing ? 0n : marginUsdc) + big(q.quote.feeUsdc);
  const have = big(state.collateralUsdc);
  if (need > have) {
    const amount = need - have + depositBuffer(need - have);
    await ensureAllowance(ctx, ctx.contracts.exchange, amount, state.usdcAllowanceExchange);
    await confirmed(ctx, { address: ctx.contracts.exchange, abi: exchangeAbi, functionName: 'deposit', args: [amount] }, 'deposit');
    step(ctx, 'quote');
    q = await getQuote(); // fresh: the approval and the deposit took wallet time
  }
  for (let attempt = 1; ; attempt++) {
    const call = { address: ctx.contracts.exchange, abi: exchangeAbi, functionName: 'execute', args: [toQuoteArg(q.quote), q.signature, marginUsdc] };
    try {
      return await confirmed(ctx, call);
    } catch (err) {
      if (attempt >= MAX_QUOTE_ATTEMPTS || !RETRYABLE.has(revertName(err))) throw err;
      step(ctx, 'quote');
      q = await getQuote();
    }
  }
}

/** Open or add to a position. `sizeDeltaE18` is signed (negative is short) and normally comes from the ticket preview. */
export function openTrade(ctx, { symbol, sizeDeltaE18, marginUsdc }) {
  const body = { market: symbol, trader: ctx.address, sizeDeltaE18: sizeDeltaE18.toString(), marginUsdc: marginUsdc.toString() };
  return sendQuoted(ctx, () => ctx.api.post('/v1/quote/trade', body), marginUsdc);
}

/**
 * Close part or all of a position with a signed quote. When the quote service cannot answer, the API error carries the
 * closeAtMark call (err.body.closeAtMark) and the screen offers closeAtMarkTx instead.
 */
export function closeTrade(ctx, { symbol, sizeBps }) {
  const body = { market: symbol, trader: ctx.address, sizeBps };
  return sendQuoted(ctx, () => ctx.api.post('/v1/quote/close', body), 0n);
}

/** The permissionless exit: no quote, no backend, just the on-chain mark. */
export function closeAtMarkTx(ctx, { marketId, sizeBps }) {
  return confirmed(ctx, { address: ctx.contracts.exchange, abi: exchangeAbi, functionName: 'closeAtMark', args: [marketId, sizeBps] });
}

// ---------------------------------------------------------------- collateral

/** Deposits USDC into the exchange: an approval first if the allowance is short, then the deposit. */
export async function depositCollateral(ctx, amountUsdc) {
  const state = await accountState(ctx);
  await ensureAllowance(ctx, ctx.contracts.exchange, amountUsdc, state.usdcAllowanceExchange);
  return confirmed(ctx, { address: ctx.contracts.exchange, abi: exchangeAbi, functionName: 'deposit', args: [amountUsdc] }, 'deposit');
}

export function withdrawCollateral(ctx, amountUsdc) {
  return confirmed(ctx, { address: ctx.contracts.exchange, abi: exchangeAbi, functionName: 'withdraw', args: [amountUsdc] });
}

/** Adds margin to an open position, depositing first if the free collateral does not cover it. */
export async function addMarginTx(ctx, { marketId, amountUsdc, collateralUsdc }) {
  if (collateralUsdc < amountUsdc) await depositCollateral(ctx, amountUsdc - collateralUsdc);
  return confirmed(ctx, { address: ctx.contracts.exchange, abi: exchangeAbi, functionName: 'addMargin', args: [marketId, amountUsdc] });
}

// ---------------------------------------------------------------- trigger orders

/** Signs an order and hands it to the API; a keeper executes it once the trigger is met. Nothing is sent on-chain. */
export async function placeOrder(ctx, order) {
  step(ctx, 'sign-order');
  const sig = await ctx.signTypedData(orderTypedData(ctx.chainId, ctx.contracts.exchange, order));
  step(ctx, 'submit');
  return ctx.api.post('/v1/orders', orderBody(order, sig));
}

// ---------------------------------------------------------------- gasless market orders

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UNFILLED = {
  expired: 'The order lapsed before it could fill (the price moved or the market paused). Nothing was spent.',
  cancelled: 'The order was cancelled before it filled. Nothing was spent.',
  InsufficientCollateral: 'Not enough deposited USDC for this order. Deposit more first.',
  NotReducing: 'There is no position left to close.',
};

/**
 * Signs a market order and waits for the keeper to fill it. The trader pays no gas: the keeper sends the transaction.
 * Resolves with the fill transaction hash, or throws with the reason it did not fill.
 */
export async function gaslessOrder(ctx, order, { timeoutMs = 60_000, pollMs = 1_000, wait = sleep } = {}) {
  await placeOrder(ctx, order);
  step(ctx, 'keeper');
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    await wait(pollMs);
    const o = await ctx.api.get(`/v1/orders/${order.trader}/${order.nonce}`);
    if (o.status === 'filled') {
      step(ctx, 'done', o.fillTx);
      return o.fillTx;
    }
    if (o.status !== 'open') throw new Error(UNFILLED[o.failReason] ?? UNFILLED[o.status] ?? `The order did not fill (${o.failReason ?? o.status}). Nothing was spent.`);
    if (Date.now() > deadline) throw new Error('The order has not filled yet. It stays live for 2 minutes; check Open orders.');
  }
}

/** Cancels off-chain with a signed message. The response also has the on-chain cancel call for a stronger guarantee. */
export async function cancelOrderRequest(ctx, nonce) {
  step(ctx, 'sign-cancel');
  const signature = await ctx.signMessage(cancelMessage(nonce));
  return ctx.api.del(`/v1/orders/${nonce}`, { trader: ctx.address, signature });
}

export function cancelOrderOnChain(ctx, nonce) {
  return confirmed(ctx, { address: ctx.contracts.exchange, abi: exchangeAbi, functionName: 'cancelOrder', args: [big(nonce)] });
}

/**
 * Cancels an order for good: a signed message to the API (no gas). When the API reports nothing cancelled off-chain (the order is
 * no longer open there, so a keeper may already hold it), the cancel is also sent on-chain, the only cancel that binds a keeper.
 */
export async function cancelOrderFully(ctx, nonce) {
  const res = await cancelOrderRequest(ctx, nonce);
  if (!res?.cancelledOffChain) await cancelOrderOnChain(ctx, nonce);
  return res;
}

/** Binds a trader to a referrer. The contract permits this only once per wallet. */
export function bindReferrer(ctx, referrer) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(referrer) || referrer.toLowerCase() === ctx.address.toLowerCase()) {
    throw new Error('Choose a valid referral wallet other than your own.');
  }
  return confirmed(ctx, { address: ctx.contracts.exchange, abi: exchangeAbi, functionName: 'setReferrer', args: [referrer] });
}

// ---------------------------------------------------------------- the Counter (liquidity pool)

/** Requests a Counter deposit: an approval first if the allowance is short. It settles after the next mark, at the worse of two prices. */
export async function counterDeposit(ctx, assetsUsdc) {
  const state = await accountState(ctx);
  await ensureAllowance(ctx, ctx.contracts.vault, assetsUsdc, state.usdcAllowanceVault);
  return confirmed(ctx, { address: ctx.contracts.vault, abi: vaultAbi, functionName: 'requestDeposit', args: [assetsUsdc] }, 'deposit');
}

/**
 * Settles pending Counter requests. Anyone may call it (the keeper normally does): a deposit settles once a new mark has been
 * published since it was requested, or at once while nobody holds a position. Does nothing when there is nothing it may settle yet.
 */
export function settleCounter(ctx, maxRequests = 20n) {
  return confirmed(ctx, { address: ctx.contracts.vault, abi: vaultAbi, functionName: 'settle', args: [maxRequests] });
}

export function counterWithdraw(ctx, shares) {
  return confirmed(ctx, { address: ctx.contracts.vault, abi: vaultAbi, functionName: 'requestWithdraw', args: [shares] });
}

export function claimPayout(ctx, id) {
  return confirmed(ctx, { address: ctx.contracts.payoutDesk, abi: payoutDeskAbi, functionName: 'claim', args: [big(id)] });
}
