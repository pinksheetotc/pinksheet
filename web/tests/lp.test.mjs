import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN_WITHDRAW_USDC, assetsFor, depositProblem, parseAmount, pendingRequests, requestFromRow, sharesFor, sharesText, withdrawProblem, withdrawShares } from '../src/lp.js';
import { vaultAbi } from '../src/abis.js';

// The vault maths follows contracts/src/CounterVault.sol: shares have 9 decimals, navPerShareE18 starts at 1e15, a deposit settles to
// assets * 1e18 / price and a withdrawal pays shares * price / 1e18.
const NPS_START = 10n ** 15n;
const USDC = (n) => BigInt(Math.round(n * 1e6));

test('at the starting price one USDC is one share, and the round trip is exact', () => {
  assert.equal(sharesFor(USDC(1), NPS_START), 10n ** 9n);
  assert.equal(sharesText(sharesFor(USDC(250), NPS_START)), '250.0000');
  assert.equal(assetsFor(sharesFor(USDC(250), NPS_START), NPS_START), USDC(250));
});

test('a pool that has grown gives fewer shares per USDC', () => {
  const nps = (NPS_START * 125n) / 100n; // +25%
  assert.equal(sharesFor(USDC(100), nps), 80n * 10n ** 9n);
  assert.equal(assetsFor(80n * 10n ** 9n, nps), USDC(100));
  assert.equal(sharesFor(USDC(1), 0n), 0n); // no price yet: nothing is promised
});

test('amounts are parsed as exact USDC, and rejected when malformed', () => {
  assert.equal(parseAmount('12.5'), 12_500_000n);
  assert.equal(parseAmount('0.000001'), 1n);
  assert.equal(parseAmount('1.0000001'), null);
  assert.equal(parseAmount('abc'), null);
  assert.equal(parseAmount(''), null);
});

test('a deposit is refused when empty, paused or larger than the wallet', () => {
  assert.match(depositProblem({ amount: null, walletUsdc: USDC(10), paused: false }), /above zero/);
  assert.match(depositProblem({ amount: 0n, walletUsdc: USDC(10), paused: false }), /above zero/);
  assert.match(depositProblem({ amount: USDC(5), walletUsdc: USDC(10), paused: true }), /paused/);
  assert.match(depositProblem({ amount: USDC(11), walletUsdc: USDC(10), paused: false }), /more USDC than your wallet/);
  assert.equal(depositProblem({ amount: USDC(10), walletUsdc: USDC(10), paused: false }), null);
});

test('a withdrawal needs shares, stays within them, and a partial one is at least 1 USDC (the vault reverts TooSmall otherwise)', () => {
  const shares = sharesFor(USDC(100), NPS_START);
  assert.match(withdrawProblem({ amount: USDC(5), shares: 0n, npsE18: NPS_START }), /no Counter shares/);
  assert.match(withdrawProblem({ amount: null, shares, npsE18: NPS_START }), /above zero/);
  assert.match(withdrawProblem({ amount: USDC(101), shares, npsE18: NPS_START }), /more than your shares are worth/);
  assert.match(withdrawProblem({ amount: USDC(0.5), shares, npsE18: NPS_START }), /at least 1 USDC/);
  assert.equal(withdrawProblem({ amount: MIN_WITHDRAW_USDC, shares, npsE18: NPS_START }), null);
  assert.equal(withdrawProblem({ amount: USDC(100), shares, npsE18: NPS_START }), null);
  // Everything is always allowed, even when the whole balance is worth less than 1 USDC.
  const dust = sharesFor(USDC(0.4), NPS_START);
  assert.equal(withdrawProblem({ amount: USDC(0.4), shares: dust, npsE18: NPS_START }), null);
});

test('asking for the whole balance sends every share, so no dust is left behind', () => {
  const shares = sharesFor(USDC(100), NPS_START) + 7n; // a balance that is not a round number
  const all = assetsFor(shares, NPS_START);
  assert.equal(withdrawShares({ amount: all, shares, npsE18: NPS_START }), shares);
  assert.equal(withdrawShares({ amount: USDC(40), shares, npsE18: NPS_START }), sharesFor(USDC(40), NPS_START));
});

test('a vault request row becomes a plain object', () => {
  const r = requestFromRow(7n, ['0xAbC0000000000000000000000000000000000001', true, false, 1_000n, 5_000_000n, 0n, 3n, NPS_START]);
  assert.deepEqual(r, { id: 7n, owner: '0xAbC0000000000000000000000000000000000001', kind: 'deposit', done: false, requestedAt: 1000, amount: 5_000_000n, filled: 0n });
  assert.equal(requestFromRow(8n, ['0x1', false, true, 1n, 2n, 2n, 1n, 1n]).kind, 'withdraw');
});

test('pending requests are the wallet\'s unsettled ones among the newest ids, newest first', async () => {
  const me = '0x1111111111111111111111111111111111111111';
  const other = '0x2222222222222222222222222222222222222222';
  const table = {
    1n: [me, true, true, 10n, 100n, 100n, 1n, NPS_START], // mine, settled: not pending
    2n: [other, true, false, 11n, 100n, 0n, 1n, NPS_START], // someone else's
    3n: [me, false, false, 12n, 50n * 10n ** 9n, 10n ** 9n, 2n, NPS_START], // mine, a withdrawal partly paid
    4n: [me, true, false, 13n, USDC(25), 0n, 2n, NPS_START], // mine, waiting
  };
  const asked = [];
  const client = {
    multicall: async ({ contracts }) => contracts.map((c) => { asked.push(c.args[0]); return table[c.args[0]]; }),
  };
  const rows = await pendingRequests(client, '0xVault', me, 5n);
  assert.deepEqual(rows.map((r) => [Number(r.id), r.kind]), [[4, 'deposit'], [3, 'withdraw']]);
  assert.deepEqual(asked, [4n, 3n, 2n, 1n]);
  assert.equal(rows[1].filled, 10n ** 9n);
  assert.deepEqual(await pendingRequests(client, '0xVault', me, 1n), []); // no request has ever been made
  assert.ok(vaultAbi.some((f) => f.name === 'requests'));
});

test('reads fall back to one call at a time when Multicall3 is not available', async () => {
  const me = '0x1111111111111111111111111111111111111111';
  const client = {
    multicall: async () => { throw new Error('no multicall'); },
    readContract: async ({ args }) => [me, true, false, 1n, BigInt(args[0]) * 1_000_000n, 0n, 1n, NPS_START],
  };
  const rows = await pendingRequests(client, '0xVault', me, 3n);
  assert.deepEqual(rows.map((r) => Number(r.id)), [2, 1]);
});

test('only the newest window of ids is read', async () => {
  let count = 0;
  const client = { multicall: async ({ contracts }) => { count = contracts.length; return contracts.map(() => ['0x9', true, true, 1n, 1n, 1n, 1n, 1n]); } };
  await pendingRequests(client, '0xVault', '0x1', 10_000n, 80);
  assert.equal(count, 80);
});
