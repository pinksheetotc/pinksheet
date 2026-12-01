import test from 'node:test';
import assert from 'node:assert/strict';
import { recoverMessageAddress, recoverTypedDataAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { DEFAULT_API_ORIGIN } from '../proxy-core.mjs';
import { ORDER_KIND, cancelMessage, entryOrder, marketOrder, orderBody, orderTypedData, protectionOrder } from '../src/orders.js';
import { ApiError } from '../src/api.js';
import { friendlyError } from '../src/errors.js';
import { CHAIN_ID } from '../src/env.js';

// The contract the frontend must keep, from frontend-api.md and the API source it describes
// (backend/apps/api/src/index.ts, backend/packages/chain/src/wire.ts, typed-data.ts). If the backend changes one of these, this is where
// the frontend finds out.

const account = privateKeyToAccount('0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e');
const EXCHANGE = '0xb28aDd3ED70Cd31E163c9d70457Cbdb51BC821e6';
const MARKET = `0x${'ab'.repeat(32)}`;

test('the site talks to the deployed API through its own server, on chain 99901', () => {
  assert.equal(DEFAULT_API_ORIGIN, 'https://pinksheet-api.onrender.com');
  assert.equal(CHAIN_ID, 99901);
});

test('an order is cancelled by signing pinksheetsotc:cancel-order:<nonce> (the message DELETE /v1/orders/:nonce verifies)', async () => {
  assert.equal(cancelMessage(12345n), 'pinksheetsotc:cancel-order:12345');
  const signature = await account.signMessage({ message: cancelMessage(12345n) });
  assert.equal(await recoverMessageAddress({ message: 'pinksheetsotc:cancel-order:12345', signature }), account.address);
});

test('POST /v1/orders carries exactly the documented fields, with large numbers as decimal strings', () => {
  const order = entryOrder({ type: 'limit', side: 'long', marketId: MARKET, trader: account.address, sizeE18: 10n ** 18n, triggerE18: 5n * 10n ** 18n, marginUsdc: 10_000_000n, validAfter: 100n, expiry: 200n, nonce: 7n });
  const body = orderBody(order, `0x${'11'.repeat(65)}`);
  assert.deepEqual(Object.keys(body).sort(), ['expiry', 'kind', 'marginUsdc', 'marketId', 'maxSlippageBps', 'nonce', 'reduceOnly', 'signature', 'sizeBps', 'sizeDeltaE18', 'trader', 'triggerAbove', 'triggerE18', 'validAfter']);
  for (const key of ['sizeDeltaE18', 'triggerE18', 'marginUsdc', 'validAfter', 'expiry', 'nonce']) assert.equal(typeof body[key], 'string', key);
  assert.equal(typeof body.kind, 'number');
  assert.equal(typeof body.sizeBps, 'number');
  assert.equal(typeof body.maxSlippageBps, 'number');
});

test('order kinds: 0 limit, 1 stop, 2 take-profit, 3 stop-loss, 4 market or TWAP slice (no trigger)', () => {
  assert.deepEqual(ORDER_KIND, { limit: 0, stop: 1, takeProfit: 2, stopLoss: 3, market: 4 });
  const slice = marketOrder({ marketId: MARKET, trader: account.address, sizeDeltaE18: 1n, marginUsdc: 1n, validAfter: 1n, nonce: 1n });
  assert.equal(slice.kind, 4);
  assert.equal(slice.triggerE18, 0n);
});

test('the order is signed for the PinksheetsExchange domain, version 1, chain 99901, the exchange from /v1/config', async () => {
  const order = protectionOrder({ kind: 'takeProfit', positionSide: 'long', marketId: MARKET, trader: account.address, triggerE18: 9n * 10n ** 18n, validAfter: 1n, expiry: 99n, nonce: 3n });
  const typed = orderTypedData(99901, EXCHANGE, order);
  assert.deepEqual(typed.domain, { name: 'PinksheetsExchange', version: '1', chainId: 99901, verifyingContract: EXCHANGE });
  assert.equal(typed.primaryType, 'Order');
  const signature = await account.signTypedData(typed);
  assert.equal(await recoverTypedDataAddress({ ...typed, signature }), account.address);
});

test('a 429 says how long to wait when the API sends Retry-After', async () => {
  const { request } = await import('../src/api.js');
  const fetchImpl = async () => new Response(JSON.stringify({ error: 'rate limit reached, slow down' }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '7' } });
  await assert.rejects(request('GET', '/v1/markets', { fetchImpl, base: 'https://api.example' }), (e) => e instanceof ApiError && e.status === 429 && e.retryAfterSec === 7);
  assert.match(friendlyError(new ApiError(429, 'rate limit reached, slow down', null, 7)), /7 seconds/);
  assert.match(friendlyError(new ApiError(429, 'rate limit reached, slow down')), /Wait a moment/);
});

test('a quote refusal with HTTP 200 and ok:false is read as a refusal, not as a quote', async () => {
  const { previewView } = await import('../src/model.js');
  const refused = previewView({ ok: false, code: 'low_confidence', message: 'mark confidence is too low for opens', markE18: '8260000000000000000' });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'low_confidence');
  assert.match(friendlyError({ name: 'ApiError', status: 422, message: 'low_confidence', body: { code: 'low_confidence', message: 'mark confidence is too low for opens' } }), /./);
});
