import { defineChain } from 'viem';

export const ELYSIUM_CHAIN_ID = 99901;
export const ROBINHOOD_SOURCE_CHAIN_ID = 4663;

export const elysiumChain = defineChain({
  id: ELYSIUM_CHAIN_ID,
  name: 'Elysium',
  nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.elysium.kinetiq.xyz'] } },
  blockExplorers: { default: { name: 'Elysium Explorer', url: 'https://elysium.kinetiq.xyz/explorer' } },
});

/** Read-only price and stock-token reference source. Trading contracts always use Elysium. */
export const robinhoodSourceChain = defineChain({
  id: ROBINHOOD_SOURCE_CHAIN_ID,
  name: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.mainnet.chain.robinhood.com'] } },
});

export const USDC_ADDRESS = '0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65' as const;
export const USDC_DECIMALS = 6;
