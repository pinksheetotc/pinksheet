import test from 'node:test';
import assert from 'node:assert/strict';

// The API reports another chain than the one this site was built for: the site says so and refuses to trade.
globalThis.fetch = async (url) => {
  const path = String(url).replace(/^\/api/, '');
  const bodies = {
    '/v1/config': { chainId: 4663, chainTimeSec: '1', contracts: { exchange: '0x1111111111111111111111111111111111111111', usdc: '0x2222222222222222222222222222222222222222', vault: '0x3333333333333333333333333333333333333333', payoutDesk: '0x4444444444444444444444444444444444444444' } },
    '/v1/markets': [],
    '/v1/scanner': { updatedAt: 'x', rows: [] },
    '/v1/counter': {},
  };
  return path in bodies ? new Response(JSON.stringify(bodies[path]), { status: 200 }) : new Response('{}', { status: 404 });
};

const live = await import('../src/live.js');
const actions = await import('../src/actions.js');

test('a chain mismatch is reported and every wallet action is refused with that message', async () => {
  await live.start();
  assert.match(live.status.chainMismatch, /built for chain 99901.*chain 4663/);
  const res = await actions.deposit(1_000_000n);
  assert.equal(res.ok, false);
  assert.match(res.message, /chain 99901/);
  live.stop();
});
