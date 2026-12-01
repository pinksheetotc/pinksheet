import { describe, expect, test } from 'bun:test';
import { toFunctionSelector, type AbiFunction } from 'viem';
import { bellOptionsBookAbi, bellOptionsDomain, bellQuoteTypes, ELYSIUM_CHAIN_ID, exchangeAbi, exchangeDomain, orderTypes, payoutDeskAbi, vaultAbi } from '../src/index.ts';

// The website (web/src) keeps its own small copies of the contract functions and signed-message shapes it uses, so the
// site builds without the backend packages. These tests are the tie between the two: if a contract or message changes
// and the site is not updated, they fail here rather than in a trader's wallet.

const WEB = '../../../../web/src/';
const web = (name: string) => import(`${WEB}${name}`) as Promise<Record<string, any>>;

const selectors = (abi: readonly unknown[]) => new Map((abi as AbiFunction[]).filter((i) => i.type === 'function').map((i) => [i.name, toFunctionSelector(i)]));

describe('the site calls the contracts with the signatures they really have', () => {
  const cases: Array<[string, string, readonly unknown[]]> = [
    ['exchangeAbi', 'exchange', exchangeAbi],
    ['vaultAbi', 'vault', vaultAbi],
    ['payoutDeskAbi', 'payout desk', payoutDeskAbi],
    ['bellOptionsBookAbi', 'Bell options book', bellOptionsBookAbi],
  ];
  for (const [exportName, label, backend] of cases) {
    test(`${label}: every function on the site exists on-chain with the same selector`, async () => {
      const site = selectors((await web('abis.js'))[exportName]);
      const chain = selectors(backend);
      expect(site.size).toBeGreaterThan(0);
      for (const [name, selector] of site) {
        expect(chain.has(name)).toBe(true); // otherwise the contract no longer has this function
        expect(selector).toBe(chain.get(name)!); // otherwise its signature changed
      }
    });
  }
});

describe('the site signs the messages the contracts verify', () => {
  test('Order typed data is identical', async () => {
    expect((await web('orders.js')).orderTypes).toEqual(orderTypes as never);
  });

  test('Bell quote typed data and domain are identical', async () => {
    const orders = await web('orders.js');
    const book = '0x1111111111111111111111111111111111111111';
    expect(orders.bellQuoteTypes).toEqual(bellQuoteTypes as never);
    expect(orders.bellOptionsDomain(ELYSIUM_CHAIN_ID, book)).toEqual(bellOptionsDomain(book) as never);
  });

  test('the exchange domain is identical', async () => {
    const orders = await web('orders.js');
    const exchange = '0x1111111111111111111111111111111111111111';
    expect(orders.exchangeDomain(ELYSIUM_CHAIN_ID, exchange)).toEqual(exchangeDomain(exchange) as never);
  });

  test('the site has no permit code: Elysium USDC has no EIP-2612 permit, so USDC moves by approval', async () => {
    const orders = await web('orders.js');
    expect(orders.permitTypes).toBeUndefined();
    expect(orders.permitTypedData).toBeUndefined();
  });
});

describe('the site and the backend agree on the chain', () => {
  test('the site defaults to the chain the contracts are deployed on', async () => {
    expect((await web('env.js')).CHAIN_ID).toBe(ELYSIUM_CHAIN_ID);
  });
});

describe('the site can name every revert the contracts can raise', () => {
  test('every custom error in the backend ABIs is in the site list', async () => {
    const site = new Set(((await web('contract-errors.js')).contractErrors as Array<{ name: string }>).map((e) => e.name));
    for (const abi of [exchangeAbi, vaultAbi, payoutDeskAbi, bellOptionsBookAbi] as readonly any[][]) {
      for (const item of abi) if (item.type === 'error') expect(site.has(item.name)).toBe(true);
    }
  });
});
