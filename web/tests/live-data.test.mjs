import test from 'node:test';
import assert from 'node:assert/strict';

// The data layer against API answers in the exact wire shape the backend sends (these fixtures are test inputs, not site data).
const E18 = (n) => (BigInt(Math.round(n * 1e6)) * 10n ** 12n).toString();
const USDC = (n) => String(Math.round(n * 1e6));
const WALLET = '0x1111111111111111111111111111111111111111';
const trading = (over = {}) => ({
  state: 1, opensAllowed: true, maxLeverage: 3, openSpreadBps: 0, frozenSpreadBps: 200, feeBps: 8, borrowBaseBpsPerHour: 2,
  borrowLongBpsPerHour: 1, borrowShortBpsPerHour: 0, maintenanceMarginBps: 500, minHoldSec: 60, positionCapUsdc: USDC(500), longRoomUsdc: USDC(900),
  shortRoomUsdc: USDC(900), deleveraging: false, navUsdc: USDC(10_000), longOiUsdc: USDC(100), shortOiUsdc: USDC(50), markE18: E18(8.59), markStatus: 1,
  markUpdatedAt: '1794928706', markConfidenceBps: 34, markSequence: '258', ...over,
});
const FIXTURES = {
  '/v1/config': { chainId: 99901, chainTimeSec: '1796082131', contracts: { exchange: '0xbeE6429a89D0DF77deE53d13EEF23027001b488F', vault: '0x9f3Cf453701104267D6537Ec3434269f597DB441', usdc: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', payoutDesk: '0xdF69A1D0E164291c382B98abf6Aa01C0fA07ca88' } },
  '/v1/markets': [
    { symbol: 'WYFI', class: 'small', stockToken: '0x9e7ABD3C9139D14E4c86DcE0e455AAB7A0C2FB3E', marketId: `0x${'a1'.repeat(32)}`, markFeedUp: true, mark: { symbol: 'WYFI', status: 'open', priceE18: E18(8.59), confidenceBps: 34, refCloseE18: E18(7.5) }, trading: trading() },
    { symbol: 'NNE', class: 'small', stockToken: '0xBEF75684C43c4ea7BD18Dd532a2244674Ee8b926', marketId: `0x${'b2'.repeat(32)}`, markFeedUp: false, mark: null, trading: trading({ opensAllowed: false, maxLeverage: 0, markE18: '0', markStatus: 0, markUpdatedAt: '0' }) },
  ],
  '/v1/scanner': { updatedAt: '2026-11-30T23:42:19.666Z', rows: [
    { symbol: 'WYFI', changePct: 16.57, last: 7.67, volume: 2512519, marketCap: 347357042.5, high52: 46.87, low52: 5.8, fromHigh52Pct: -83.64 },
    { symbol: 'NNE', changePct: 6.5, last: 10.16, volume: 2998010, marketCap: 626000000, high52: 40, low52: 8, fromHigh52Pct: -74.52 },
  ] },
  '/v1/counter': { navUsdc: USDC(10_000), cashUsdc: USDC(10_000), freeCashUsdc: USDC(9_000), navPerShareE18: E18(1.001), deleveraging: false },
  [`/v1/accounts/${WALLET}/state`]: {
    collateralUsdc: USDC(120), usdcBalance: USDC(30), usdcNonce: '0', vaultShares: '0', vaultSharesValueUsdc: '0',
    positions: [{ symbol: 'WYFI', marketId: `0x${'a1'.repeat(32)}`, sizeE18: E18(-20), entryE18: E18(8.2), marginUsdc: USDC(60), openedAt: '1794928000', markE18: E18(8.59), maintenanceMarginBps: 500, liquidationE18: E18(9.9), notionalUsdc: USDC(171.8), pnlUsdc: USDC(-7.8), equityUsdc: USDC(52.2), maintenanceUsdc: USDC(8.59) }],
  },
  [`/v1/accounts/${WALLET}`]: {
    openOrders: [
      { nonce: '111', symbol: 'WYFI', kind: 2, triggerE18: E18(7.9), triggerAbove: false, expiry: '2026-12-30T00:00:00Z', validAfter: '2026-11-30T00:00:00Z', status: 'open', body: { sizeDeltaE18: '0', marginUsdc: '0' } },
      { nonce: '222', symbol: 'WYFI', kind: 3, triggerE18: E18(9.5), triggerAbove: true, expiry: '2026-12-30T00:00:00Z', validAfter: '2026-11-30T00:00:00Z', status: 'open', body: { sizeDeltaE18: '0', marginUsdc: '0' } },
      { nonce: '333', symbol: 'NNE', kind: 0, triggerE18: E18(9), triggerAbove: false, expiry: '2026-12-07T00:00:00Z', validAfter: '2026-11-30T00:00:00Z', status: 'open', body: { sizeDeltaE18: E18(10), marginUsdc: USDC(30) } },
    ],
    recentTrades: [{ txHash: `0x${'cd'.repeat(32)}`, logIndex: 4, at: '2026-11-30T12:00:00Z', symbol: 'WYFI', sizeDeltaE18: E18(-20), priceE18: E18(8.2), feeUsdc: USDC(0.13), realizedPnlUsdc: '0', path: 0 }],
  },
};

const requested = [];
globalThis.fetch = async (url) => {
  const path = String(url).replace(/^\/api/, '');
  requested.push(path);
  if (!(path in FIXTURES)) return new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
  return new Response(JSON.stringify(FIXTURES[path]), { status: 200, headers: { 'content-type': 'application/json' } });
};

const live = await import('../src/live.js');
const wallet = await import('../src/wallet.js');

test('markets come from the API and carry nothing but backend figures', async () => {
  await live.start();
  assert.equal(live.markets.length, 2);
  const wyfi = live.market('wyfi');
  assert.equal(wyfi.id, 'WYFI');
  assert.equal(wyfi.last, 8.59);
  assert.equal(wyfi.daily, 16.57); // the stock's own session move from the scanner
  assert.equal(wyfi.five, -83.64);
  assert.equal(wyfi.volume, 2512519);
  assert.equal(wyfi.tier, 'Small');
  assert.equal(wyfi.view.canOpen, true);
  assert.equal(wyfi.view.limits.maxLeverage, 3);
  assert.match(wyfi.logo, /^data:image\/svg\+xml/);
  assert.equal(live.status.error, null);
});

test('a market with no published mark has no tradable price, but the research sheet still has the stock quote', () => {
  const nne = live.market('NNE');
  assert.equal(nne.last, 0);
  assert.equal(nne.quoteLast, 10.16);
  assert.equal(nne.view.canOpen, false);
  assert.match(nne.view.blockers.join(' '), /No price has been published/);
  assert.equal(live.market('NOPE'), null);
});

test('the counter and contract addresses are read from the backend', () => {
  assert.equal(live.contracts().exchange, '0xbeE6429a89D0DF77deE53d13EEF23027001b488F');
  assert.equal(live.counter().navUsdc, USDC(10_000));
});

test('with no wallet connected the book is empty and nothing account-shaped was requested', () => {
  const b = live.book();
  assert.equal(b.connected, false);
  assert.deepEqual(b.positions, []);
  assert.equal(b.equity, 0);
  assert.ok(!requested.some((p) => p.includes('/accounts/')));
});

test('a connected wallet gets its position, protection, orders, fills and funds from the account endpoints', async () => {
  wallet.state.address = WALLET;
  wallet.state.isConnected = true;
  await live.refreshAccount();
  const b = live.book();
  assert.equal(b.connected, true);
  assert.equal(b.loaded, true);
  assert.equal(b.collateral, 120);
  assert.equal(b.wallet, 30);
  assert.equal(b.available, 150);
  assert.equal(b.positions.length, 1);
  const p = b.positions[0];
  assert.equal(p.symbol, 'WYFI');
  assert.equal(p.side, 'short');
  assert.equal(p.quantity, 20);
  assert.equal(p.margin, 60);
  assert.equal(p.entry, 8.2);
  assert.equal(p.liquidationPrice, 9.9);
  assert.equal(p.takeProfit, 7.9); // the kind-2 order
  assert.equal(p.stopLoss, 9.5); // the kind-3 order
  assert.equal(p.takeProfitNonce, '111');
  assert.equal(p.stopLossNonce, '222');
  assert.equal(p.unrealized, -7.8);
  assert.equal(b.usedMargin, 60);
  assert.equal(b.equity, 120 + 60 - 7.8);
});

test('protective orders are not listed as limit orders, and a resting entry reserves its margin', () => {
  const b = live.book();
  assert.equal(b.orders.length, 1);
  assert.equal(b.orders[0].symbol, 'NNE');
  assert.equal(b.orders[0].limitPrice, 9);
  assert.equal(b.orders[0].reserved, 30);
  assert.equal(b.orders[0].notional, 90);
  assert.equal(b.reserved, 30);
  assert.equal(b.history.length, 1);
  assert.equal(b.history[0].side, 'sell');
  assert.equal(b.history[0].fee, 0.13);
});

test('a failed account read keeps the last good data and says why', async () => {
  const keep = FIXTURES[`/v1/accounts/${WALLET}`];
  delete FIXTURES[`/v1/accounts/${WALLET}`];
  await live.refreshAccount();
  assert.match(live.status.historyError, /unavailable|not found/i);
  assert.equal(live.book().positions.length, 1);
  FIXTURES[`/v1/accounts/${WALLET}`] = keep;
});

test('a disconnected wallet clears the account at once', async () => {
  wallet.state.address = undefined;
  wallet.state.isConnected = false;
  await live.refreshAccount();
  assert.deepEqual(live.book().positions, []);
  assert.equal(live.book().available, 0);
});
