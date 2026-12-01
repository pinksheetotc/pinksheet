import { createConfig, http } from 'wagmi';
import { injected } from 'wagmi/connectors';
import { defineChain } from 'viem';
import { CHAIN_ID, CHAIN_NAME, EXPLORER_URL, PRIVY_APP_ID, RPC_URL } from './env.js';

/** The exchange's network (id, name, RPC and explorer come from the build settings). The same definition is what a wallet is offered when it has to add the network. */
export const chain = defineChain({
  id: CHAIN_ID,
  name: CHAIN_NAME,
  nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  blockExplorers: { default: { name: 'Elysium Explorer', url: EXPLORER_URL } },
});

export const explorerTx = (hash) => `${EXPLORER_URL}/tx/${hash}`;
export const explorerAddress = (address) => `${EXPLORER_URL}/address/${address}`;

let pending = null;

/**
 * The wagmi config the whole page shares. Without a Privy app id, browser wallets announce themselves (EIP-6963) and each
 * appears as its own choice, with `injected()` as the fallback for a wallet that does not announce itself. With one, Privy
 * owns the connection and its SDK is fetched only now, so a site without Privy never downloads it.
 */
export function getConfig() {
  pending ??= PRIVY_APP_ID
    ? import('./privy.jsx').then((m) => ({ config: m.config, privy: m }))
    : Promise.resolve({
        config: createConfig({ chains: [chain], connectors: [injected()], transports: { [chain.id]: http(RPC_URL) }, multiInjectedProviderDiscovery: true }),
        privy: null,
      });
  return pending;
}
