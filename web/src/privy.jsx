import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { PrivyProvider, usePrivy } from '@privy-io/react-auth';
import { WagmiProvider, createConfig } from '@privy-io/wagmi';
import { http } from 'wagmi';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PRIVY_APP_ID, RPC_URL } from './env.js';
import { chain } from './chain.js';

// Privy owns the connection: email, passkey and Google sign-ins get an embedded wallet (a plain EOA, so permits, order
// signatures and gasless orders work exactly as with a browser wallet), and browser wallets connect through the same modal.
// The site is not a React app, so this mounts one hidden React root that only hosts Privy and reports its sign-in actions.
export const config = createConfig({ chains: [chain], transports: { [chain.id]: http(RPC_URL) } });

const queryClient = new QueryClient();

function Bridge({ report }) {
  const { ready, authenticated, login, logout } = usePrivy();
  useEffect(() => {
    report({ ready, authenticated, login: (methods) => login(methods ? { loginMethods: methods } : undefined), logout });
  }, [ready, authenticated, login, logout, report]);
  return null;
}

const theme = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

export function mount(report) {
  const host = document.createElement('div');
  host.hidden = true;
  host.id = 'privy-host';
  document.body.append(host);
  createRoot(host).render(
    <PrivyProvider
      appId={PRIVY_APP_ID}
      config={{
        loginMethods: ['email', 'passkey', 'google', 'wallet'],
        defaultChain: chain,
        supportedChains: [chain],
        appearance: { theme: theme(), walletChainType: 'ethereum-only' },
        embeddedWallets: { ethereum: { createOnLogin: 'users-without-wallets' } },
      }}
    >
      <QueryClientProvider client={queryClient}>
        <WagmiProvider config={config}>
          <Bridge report={report} />
        </WagmiProvider>
      </QueryClientProvider>
    </PrivyProvider>,
  );
}
