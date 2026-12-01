// A throwaway browser wallet for manual and browser QA: an EIP-6963 provider backed by a key. It signs typed data and messages for
// real (so the API's signature checks run). With `rpcUrl` (a local test chain whose accounts are unlocked, such as anvil) it also forwards
// transactions and chain reads there; without it, it never sends a transaction. Never point it at a public chain.
// Build with `npx vite build --config tests/fake-wallet/vite.config.js`, serve .fake-wallet/ on any local port, and import it
// from the page under test.
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

export function installFakeWallet({ chainId = 99901, privateKey = generatePrivateKey(), rpcUrl = null } = {}) {
  const account = privateKeyToAccount(privateKey);
  let connected = false;
  const listeners = new Map();
  const log = [];
  const provider = {
    request: async ({ method, params = [] }) => {
      log.push({ method, params });
      switch (method) {
        case 'eth_chainId': return `0x${chainId.toString(16)}`;
        case 'net_version': return String(chainId);
        case 'eth_accounts': return connected ? [account.address] : [];
        case 'eth_requestAccounts': connected = true; return [account.address];
        case 'wallet_switchEthereumChain': return null;
        case 'wallet_requestPermissions': connected = true; return [{ parentCapability: 'eth_accounts' }];
        case 'wallet_getPermissions': return connected ? [{ parentCapability: 'eth_accounts' }] : [];
        case 'eth_signTypedData_v4': {
          const typed = JSON.parse(params[1]);
          const { EIP712Domain, ...types } = typed.types;
          return account.signTypedData({ domain: typed.domain, types, primaryType: typed.primaryType, message: typed.message });
        }
        case 'personal_sign': return account.signMessage({ message: { raw: params[0] } });
        default: {
          if (!rpcUrl) throw Object.assign(new Error(`The fake wallet does not support ${method}`), { code: 4200 });
          const res = await fetch(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
          const body = await res.json();
          if (body.error) throw Object.assign(new Error(body.error.message), { code: body.error.code, data: body.error.data });
          return body.result;
        }
      }
    },
    on: (event, fn) => { listeners.set(event, [...(listeners.get(event) ?? []), fn]); },
    removeListener: (event, fn) => { listeners.set(event, (listeners.get(event) ?? []).filter((f) => f !== fn)); },
  };
  const detail = Object.freeze({ info: { uuid: 'fake-wallet-0001', name: 'Test Wallet', icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=', rdns: 'test.fake.wallet' }, provider });
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
  window.addEventListener('eip6963:requestProvider', announce);
  announce();
  return { address: account.address, privateKey, log, provider };
}
