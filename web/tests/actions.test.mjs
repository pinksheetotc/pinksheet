import test from 'node:test';
import assert from 'node:assert/strict';

// Every money-moving action, run against a wallet that records what it is asked to sign and send. API answers are fixtures in the
// backend's wire shape (test inputs, not site data).
const E18 = (n) => (BigInt(Math.round(n * 1e6)) * 10n ** 12n).toString();
const USDC = (n) => String(Math.round(n * 1e6));
const WALLET = '0x1111111111111111111111111111111111111111';
const MARKET_ID = `0x${'a1'.repeat(32)}`;
const CONTRACTS = { exchange: '0xbeE6429a89D0DF77deE53d13EEF23027001b488F', vault: '0x9f3Cf453701104267D6537Ec3434269f597DB441', usdc: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', payoutDesk: '0xdF69A1D0E164291c382B98abf6Aa01C0fA07ca88' };
const FIXTURES = {
  '/v1/config': { chainId: 99901, chainTimeSec: '1796082131', contracts: CONTRACTS },
  '/v1/markets': [{
    symbol: 'WYFI', class: 'small', stockToken: '0x9e7ABD3C9139D14E4c86DcE0e455AAB7A0C2FB3E', marketId: MARKET_ID, markFeedUp: true, mark: null,
    trading: { state: 1, opensAllowed: true, maxLeverage: 3, openSpreadBps: 0, frozenSpreadBps: 200, feeBps: 8, borrowBaseBpsPerHour: 2, maintenanceMarginBps: 500, positionCapUsdc: USDC(500), longRoomUsdc: USDC(900), shortRoomUsdc: USDC(900), deleveraging: false, navUsdc: USDC(10_000), longOiUsdc: '0', shortOiUsdc: '0', markE18: E18(8.59), markStatus: 1, markUpdatedAt: '1794928706', markConfidenceBps: 34, markSequence: '258' },
  }],
  '/v1/scanner': { updatedAt: '2026-11-30T23:42:19.666Z', rows: [] },
  '/v1/counter': {},
  [`/v1/accounts/${WALLET}/state`]: {
    collateralUsdc: USDC(120), usdcBalance: USDC(30), usdcAllowanceExchange: '0', usdcAllowanceVault: '0', vaultShares: '0', vaultSharesValueUsdc: '0',
    positions: [{ symbol: 'WYFI', marketId: MARKET_ID, sizeE18: E18(-20), entryE18: E18(8.2), marginUsdc: USDC(60), openedAt: '1794928000', markE18: E18(8.59), maintenanceMarginBps: 500, liquidationE18: E18(9.9), notionalUsdc: USDC(171.8), pnlUsdc: USDC(-7.8), equityUsdc: USDC(52.2), maintenanceUsdc: USDC(8.59) }],
  },
  [`/v1/accounts/${WALLET}`]: {
    openOrders: [
      { nonce: '111', symbol: 'WYFI', kind: 2, triggerE18: E18(7.9), triggerAbove: false, expiry: '2026-12-30T00:00:00Z', status: 'open', body: { sizeDeltaE18: '0', marginUsdc: '0' } },
      { nonce: '222', symbol: 'WYFI', kind: 3, triggerE18: E18(9.5), triggerAbove: true, expiry: '2026-12-30T00:00:00Z', status: 'open', body: { sizeDeltaE18: '0', marginUsdc: '0' } },
    ],
    recentTrades: [],
  },
  [`/v1/accounts/${WALLET}/claims`]: {
    claims: [
      { id: '5', amountUsdc: USDC(12.5), claimableAt: '100', frozenUntil: '0', claimed: false, claimableNow: true },
      { id: '6', amountUsdc: USDC(3), claimableAt: '4102444800', frozenUntil: '0', claimed: false, claimableNow: false },
      { id: '4', amountUsdc: USDC(9), claimableAt: '50', frozenUntil: '0', claimed: true, claimableNow: false },
    ],
  },
};
globalThis.fetch = async (url) => {
  const path = String(url).replace(/^\/api/, '');
  return path in FIXTURES
    ? new Response(JSON.stringify(FIXTURES[path]), { status: 200, headers: { 'content-type': 'application/json' } })
    : new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
};

const live = await import('../src/live.js');
const wallet = await import('../src/wallet.js');
const actions = await import('../src/actions.js');
const SIG = `0x${'11'.repeat(64)}1b`;
await live.start();
wallet.state.address = WALLET;
wallet.state.isConnected = true;
await live.refreshAccount();

function fakeWallet({ orderStatus = { status: 'filled', fillTx: '0xfill' }, cancelledOffChain = true } = {}) {
  const calls = { posts: [], deletes: [], sends: [], signs: [], messages: [] };
  const ctx = {
    address: WALLET,
    chainId: 99901,
    contracts: CONTRACTS,
    api: {
      get: async (path) => {
        if (path === '/v1/config') return { chainTimeSec: '1796082131' };
        if (path === `/v1/accounts/${WALLET}/state`) return FIXTURES[path];
        if (path.startsWith(`/v1/orders/${WALLET}/`)) return orderStatus;
        throw new Error(`unexpected GET ${path}`);
      },
      post: async (path, body) => {
        calls.posts.push({ path, body });
        if (path === '/v1/quote/trade' || path === '/v1/quote/close') return { quote: { marketId: MARKET_ID, trader: WALLET, sizeDeltaE18: body.sizeDeltaE18, execPriceE18: E18(8.6), feeUsdc: '40000', maxLeverageE18: E18(3), markSequence: '1', nonce: '5', expiry: '1796082191' }, signature: SIG, permit: null };
        return { ok: true };
      },
      del: async (path, body) => { calls.deletes.push({ path, body }); return { cancelledOffChain, onChain: { to: CONTRACTS.exchange, data: '0x' } }; },
    },
    signTypedData: async (typed) => { calls.signs.push(typed); return SIG; },
    signMessage: async (message) => { calls.messages.push(message); return SIG; },
    sendTx: async (call) => { calls.sends.push(call); return `0x${String(calls.sends.length).padStart(64, '0')}`; },
    waitForReceipt: async () => ({ status: 'success' }),
    onStep: () => {},
  };
  actions.useRunner(async (work) => {
    try {
      const result = await work(ctx);
      return { ok: true, result, hash: typeof result === 'string' ? result : null };
    } catch (error) {
      return { ok: false, message: error.message, error };
    }
  });
  return calls;
}

const preview = { ok: true, sizeDeltaE18: 10n * 10n ** 18n, execPrice: 8.6, fee: 0.07, notional: 86 };

test('a market order is gasless when deposited collateral covers it: one signed order, no transaction', async () => {
  const calls = fakeWallet(); // 120 USDC is deposited
  const r = await actions.openMarket({ symbol: 'WYFI', side: 'long', marginUsdc: 50_000_000n, preview });
  assert.equal(r.ok, true);
  assert.equal(r.hash, '0xfill');
  assert.equal(calls.sends.length, 0);
  assert.equal(calls.posts.length, 1);
  assert.equal(calls.posts[0].path, '/v1/orders');
  assert.equal(calls.posts[0].body.kind, 4);
  assert.equal(calls.posts[0].body.sizeDeltaE18, String(10n * 10n ** 18n));
  assert.equal(calls.posts[0].body.marginUsdc, '50000000');
  assert.equal(calls.signs[0].primaryType, 'Order');
});

test('protection is placed after the position exists, one reduce-only order per exit', async () => {
  const calls = fakeWallet();
  const r = await actions.openMarket({ symbol: 'WYFI', side: 'long', marginUsdc: 50_000_000n, preview, takeProfit: '9.5', stopLoss: '8' });
  assert.equal(r.ok, true);
  assert.deepEqual(calls.posts.map((p) => p.body.kind), [4, 2, 3]);
  assert.equal(calls.posts[1].body.reduceOnly, true);
  assert.equal(calls.posts[1].body.sizeBps, 10000);
  assert.equal(calls.posts[1].body.triggerE18, String(9_500_000n * 10n ** 12n));
  assert.equal(calls.posts[1].body.triggerAbove, true); // a long's take-profit waits for a rise
  assert.equal(calls.posts[2].body.triggerAbove, false); // its stop waits for a fall
});

test('without enough deposited collateral the quote is sent from the wallet, not as a gasless order', async () => {
  const calls = fakeWallet();
  const r = await actions.openMarket({ symbol: 'WYFI', side: 'long', marginUsdc: 200_000_000n, preview });
  assert.equal(r.ok, true);
  assert.equal(calls.posts[0].path, '/v1/quote/trade');
  assert.deepEqual(calls.sends.map((c) => c.functionName), ['approve', 'deposit', 'execute']); // USDC has no permit: approve, deposit, trade
  assert.equal(calls.sends[0].address, CONTRACTS.usdc);
  assert.equal(calls.sends[2].address, CONTRACTS.exchange);
  assert.equal(calls.signs.length, 0);
});

test('a limit order deposits any shortfall first, then signs the resting order', async () => {
  const calls = fakeWallet();
  const r = await actions.openLimit({ symbol: 'WYFI', side: 'long', marginUsdc: 200_000_000n, leverage: 2, trigger: '8.00' });
  assert.equal(r.ok, true);
  assert.deepEqual(calls.sends.map((c) => c.functionName), ['approve', 'deposit']);
  assert.equal(calls.signs.length, 1);
  assert.equal(calls.signs[0].primaryType, 'Order');
  const body = calls.posts.at(-1).body;
  assert.equal(body.kind, 0);
  assert.equal(body.triggerE18, String(8n * 10n ** 18n));
  assert.equal(body.marginUsdc, '200000000');
  assert.equal(body.reduceOnly, false);
  assert.equal(body.triggerAbove, false); // a buy limit waits for a fall
  assert.ok(BigInt(body.sizeDeltaE18) > 0n);
});

test('a limit order that is already funded deposits nothing', async () => {
  const calls = fakeWallet();
  const r = await actions.openLimit({ symbol: 'WYFI', side: 'short', marginUsdc: 20_000_000n, leverage: 2, trigger: '9.5' });
  assert.equal(r.ok, true);
  assert.equal(calls.sends.length, 0);
  assert.equal(calls.posts.length, 1);
  assert.ok(BigInt(calls.posts[0].body.sizeDeltaE18) < 0n);
  assert.equal(calls.posts[0].body.triggerAbove, true); // a sell limit waits for a rise
});

test('editing an exit cancels the old order with a signed message, then places the new one; unchanged exits are left alone', async () => {
  const position = live.book().positions[0];
  assert.equal(position.takeProfitNonce, '111');
  const calls = fakeWallet();
  const r = await actions.setExits({ position, takeProfit: 7.5, stopLoss: position.stopLoss });
  assert.equal(r.ok, true);
  assert.equal(calls.deletes.length, 1);
  assert.equal(calls.deletes[0].path, '/v1/orders/111');
  assert.equal(calls.messages[0], 'pinksheetsotc:cancel-order:111');
  assert.equal(calls.posts.length, 1);
  assert.equal(calls.posts[0].body.kind, 2);
  assert.equal(calls.posts[0].body.triggerAbove, false); // a short's take-profit waits for a fall
});

test('removing an exit only cancels it', async () => {
  const position = live.book().positions[0];
  const calls = fakeWallet();
  const r = await actions.setExits({ position, stopLoss: null });
  assert.equal(r.ok, true);
  assert.deepEqual(calls.deletes.map((d) => d.path), ['/v1/orders/222']);
  assert.equal(calls.posts.length, 0);
});

test('closing part of a position is a gasless reduce-only order for that share', async () => {
  const position = live.book().positions[0];
  const calls = fakeWallet();
  const r = await actions.closePosition({ position, sizeBps: 5000 });
  assert.equal(r.ok, true);
  assert.equal(calls.posts[0].body.sizeBps, 5000);
  assert.equal(calls.posts[0].body.reduceOnly, true);
  assert.equal(calls.posts[0].body.kind, 4);
});

test('a close the keeper cannot fill says why, and the on-chain exit needs no API', async () => {
  const position = live.book().positions[0];
  let calls = fakeWallet({ orderStatus: { status: 'failed', failReason: 'NotReducing' } });
  const failed = await actions.closePosition({ position, sizeBps: 10_000 });
  assert.equal(failed.ok, false);
  assert.match(failed.message, /no position left to close/i);
  calls = fakeWallet();
  const exit = await actions.closeAtMark({ position, sizeBps: 10_000 });
  assert.equal(exit.ok, true);
  assert.equal(calls.sends[0].functionName, 'closeAtMark');
  assert.deepEqual(calls.sends[0].args, [position.marketId, 10_000]);
  assert.equal(calls.posts.length, 0);
});

test('cancelling a resting order signs the cancel message', async () => {
  const calls = fakeWallet();
  const r = await actions.cancelOrder('333');
  assert.equal(r.ok, true);
  assert.equal(calls.deletes[0].path, '/v1/orders/333');
  assert.equal(calls.deletes[0].body.trader, WALLET);
});

test('deposit approves then deposits; withdraw calls the exchange', async () => {
  let calls = fakeWallet();
  assert.equal((await actions.deposit(25_000_000n)).ok, true);
  assert.deepEqual(calls.sends.map((c) => c.functionName), ['approve', 'deposit']);
  assert.deepEqual(calls.sends[0].args, [CONTRACTS.exchange, 25_000_000n]);
  assert.deepEqual(calls.sends[1].args, [25_000_000n]);
  calls = fakeWallet();
  assert.equal((await actions.withdraw(10_000_000n)).ok, true);
  assert.equal(calls.sends[0].functionName, 'withdraw');
  assert.deepEqual(calls.sends[0].args, [10_000_000n]);
  actions.useRunner(null);
});

test('a cancel the API could not apply (the order may be with a keeper) is also sent on-chain', async () => {
  let calls = fakeWallet({ cancelledOffChain: false });
  assert.equal((await actions.cancelOrder('444')).ok, true);
  assert.equal(calls.deletes[0].path, '/v1/orders/444');
  assert.deepEqual(calls.sends.map((c) => c.functionName), ['cancelOrder']);
  assert.deepEqual(calls.sends[0].args, [444n]);
  assert.equal(calls.sends[0].address, CONTRACTS.exchange);
  calls = fakeWallet({ cancelledOffChain: true });
  await actions.cancelOrder('445');
  assert.equal(calls.sends.length, 0); // cancelled off-chain: no gas spent
});

test('an exit that is replaced is cancelled for good before the new one is placed', async () => {
  const position = live.book().positions[0];
  const calls = fakeWallet({ cancelledOffChain: false });
  assert.equal((await actions.setExits({ position, takeProfit: 7.5 })).ok, true);
  assert.deepEqual(calls.sends.map((c) => c.functionName), ['cancelOrder']);
  assert.equal(calls.posts.length, 1);
});

test('closing with a signed quote (the step after a failed gasless close) asks the API for a close quote and sends execute', async () => {
  const position = live.book().positions[0];
  const calls = fakeWallet();
  assert.equal((await actions.closeWithQuote({ position, sizeBps: 10_000 })).ok, true);
  assert.equal(calls.posts[0].path, '/v1/quote/close');
  assert.deepEqual(calls.posts[0].body, { market: 'WYFI', trader: WALLET, sizeBps: 10_000 });
  assert.equal(calls.sends.at(-1).functionName, 'execute');
  assert.equal(calls.sends.at(-1).args[2], 0n); // a close brings no new margin
});

test('payouts the PayoutDesk holds are listed from the claims route and claimed one by one', async () => {
  const b = live.book();
  assert.equal(b.claims.length, 2); // the claimed one is left out
  assert.equal(b.claimable.length, 1);
  assert.equal(b.claimableTotal, 12.5);
  assert.equal(b.pendingTotal, 3);
  assert.equal(b.nextClaimAt, 4102444800);
  const calls = fakeWallet();
  assert.equal((await actions.claim('5')).ok, true);
  assert.equal(calls.sends[0].functionName, 'claim');
  assert.equal(calls.sends[0].address, CONTRACTS.payoutDesk);
  assert.deepEqual(calls.sends[0].args, [5n]);
  actions.useRunner(null);
});

test('providing liquidity approves the vault (not the exchange), then requests the deposit', async () => {
  const calls = fakeWallet();
  assert.equal((await actions.lpDeposit(250_000_000n)).ok, true);
  assert.deepEqual(calls.sends.map((c) => c.functionName), ['approve', 'requestDeposit']);
  assert.equal(calls.sends[0].address, CONTRACTS.usdc);
  assert.deepEqual(calls.sends[0].args, [CONTRACTS.vault, 250_000_000n]);
  assert.equal(calls.sends[1].address, CONTRACTS.vault);
  assert.deepEqual(calls.sends[1].args, [250_000_000n]);
  assert.equal(calls.signs.length, 0); // no permit on Elysium USDC
});

test('a vault allowance that already covers the deposit is not approved again', async () => {
  const key = `/v1/accounts/${WALLET}/state`;
  const keep = FIXTURES[key];
  FIXTURES[key] = { ...keep, usdcAllowanceVault: '999999999999' };
  const calls = fakeWallet();
  assert.equal((await actions.lpDeposit(5_000_000n)).ok, true);
  assert.deepEqual(calls.sends.map((c) => c.functionName), ['requestDeposit']);
  FIXTURES[key] = keep;
});

test('a withdrawal request sends the share amount to the vault', async () => {
  const calls = fakeWallet();
  assert.equal((await actions.lpWithdraw(40n * 10n ** 9n)).ok, true);
  assert.deepEqual(calls.sends.map((c) => c.functionName), ['requestWithdraw']);
  assert.equal(calls.sends[0].address, CONTRACTS.vault);
  assert.deepEqual(calls.sends[0].args, [40n * 10n ** 9n]);
});

test('settling pending Counter requests is a permissionless settle call on the vault', async () => {
  const calls = fakeWallet();
  assert.equal((await actions.lpSettle()).ok, true);
  assert.deepEqual(calls.sends.map((c) => c.functionName), ['settle']);
  assert.equal(calls.sends[0].address, CONTRACTS.vault);
  assert.deepEqual(calls.sends[0].args, [20n]);
  actions.useRunner(null);
});
