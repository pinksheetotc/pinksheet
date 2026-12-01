import { defineChain } from 'viem';

export const ELYSIUM_CHAIN_ID = 99901;
export const ROBINHOOD_SOURCE_CHAIN_ID = 4663;
const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11' as const;

export const elysiumChain = defineChain({
  id: ELYSIUM_CHAIN_ID,
  name: 'Elysium',
  nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.elysium.kinetiq.xyz'] } },
  blockExplorers: { default: { name: 'Elysium Explorer', url: 'https://elysium.kinetiq.xyz/explorer' } },
  // Canonical Multicall3 has bytecode on Elysium. Without this entry viem cannot batch reads and every multicall fails.
  contracts: { multicall3: { address: MULTICALL3_ADDRESS } },
});

/** Read-only price and stock-token reference source. Trading contracts always use Elysium. */
export const robinhoodSourceChain = defineChain({
  id: ROBINHOOD_SOURCE_CHAIN_ID,
  name: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.mainnet.chain.robinhood.com'] } },
  contracts: { multicall3: { address: MULTICALL3_ADDRESS } },
});

export const USDC_ADDRESS = '0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65' as const;
export const USDC_DECIMALS = 6;
