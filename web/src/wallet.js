import { connect, disconnect, getConnection, getConnectors, getPublicClient, reconnect, signMessage, signTypedData, switchChain, waitForTransactionReceipt, watchConnection, watchConnectors, writeContract } from 'wagmi/actions';
import { apiDelete, apiGet, apiPost } from './api.js';
import { getConfig } from './chain.js';
import { CHAIN_ID, CHAIN_NAME, PRIVY_APP_ID } from './env.js';
import { friendlyError } from './errors.js';

// The wallet, as a plain store the pages subscribe to. It does what the old site's useTrader hook did with React: it knows
// who is connected, and `run` hands the flows in trade.js a `ctx` that signs and sends through the wallet.

export const state = {
  ready: false,
  address: undefined,
  isConnected: false,
  chainId: undefined,
  wrongNetwork: false,
  connectorName: undefined,
  /** Privy's sign-in actions, or null when the site uses browser wallets only. */
  privy: null,
  /** Browser wallets that can connect (used when Privy is not configured). */
  choices: [],
  busy: false,
  step: null,
  hash: null,
  error: null,
};

const listeners = new Set();
export const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const emit = () => listeners.forEach((fn) => { try { fn(state); } catch { /* a bad listener must not stop the others */ } });
const set = (patch) => { Object.assign(state, patch); emit(); };

let config = null;
let actionDone = () => {};
/** Called after every wallet action finishes, so the data layer can refresh at once. */
export const onActionDone = (fn) => { actionDone = fn; };

function readConnection() {
  const c = getConnection(config);
  set({ address: c.address, isConnected: c.isConnected, chainId: c.chainId, wrongNetwork: c.isConnected && c.chainId !== CHAIN_ID, connectorName: c.connector?.name });
}

function readChoices() {
  const hasInjected = typeof window !== 'undefined' && Boolean(window.ethereum);
  const seen = new Set();
  // Two entries can describe one wallet (an announced MetaMask and the generic injected connector): keep one per name.
  const choices = getConnectors(config).filter((c) => {
    if (c.id === 'injected' && !hasInjected) return false;
    const key = c.name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  set({ choices });
}

let started = null;
export function start() {
  started ??= (async () => {
    try {
      const { config: cfg, privy } = await getConfig();
      config = cfg;
      if (privy) privy.mount((api) => set({ privy: api }));
      watchConnection(config, { onChange: readConnection });
      watchConnectors(config, { onChange: readChoices });
      readChoices();
      await reconnect(config).catch(() => {});
      readConnection();
      set({ ready: true });
    } catch (err) {
      set({ ready: true, error: friendlyError(err) });
    }
  })();
  return started;
}

/** The public client for the exchange's chain (reads and receipts), or null before the wallet module has started. */
export const publicClient = () => (config ? getPublicClient(config, { chainId: CHAIN_ID }) : null);

export async function connectWith(connector) {
  await start();
  await connect(config, { connector, chainId: CHAIN_ID });
}

/** Opens Privy's sign-in. Only meaningful when a Privy app id is configured. */
export async function login(methods) {
  await start();
  if (!state.privy) throw new Error('Sign-in is still loading. Try again in a moment.');
  state.privy.login(methods);
}

export async function logout() {
  await start();
  if (state.privy?.authenticated) await state.privy.logout();
  await disconnect(config).catch(() => {});
}

export async function switchNetwork() {
  await start();
  await switchChain(config, { chainId: CHAIN_ID });
}

const isTransientRpcError = (error) => {
  const seen = new Set();
  let current = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    if (current.status === 429 || current.status >= 500) return true;
    const message = [current.name, current.message, current.details, current.shortMessage].filter(Boolean).join(' ').toLowerCase();
    if (/\b429\b|too many requests|rate.?limit|failed to fetch|network request failed|timed? ?out|timeout/.test(message)) return true;
    current = current.cause;
  }
  return false;
};

let lock = false;

/**
 * Runs wallet actions. `work(ctx)` is one of the flows in trade.js. The wallet is moved to the exchange's network first. Resolves
 * { ok, result, hash } or { ok: false, message, error }; it never throws.
 */
export async function run(work, contracts) {
  if (lock) return { ok: false, message: 'Another action is still in progress.' };
  await start();
  const conn = getConnection(config);
  if (!conn.isConnected || !conn.address) return { ok: false, message: 'Connect a wallet first.' };
  if (!contracts) return { ok: false, message: 'The exchange contracts are not available yet.' };
  const address = conn.address;
  lock = true;
  set({ busy: true, step: 'wallet', hash: null });
  try {
    if (getConnection(config).chainId !== CHAIN_ID) {
      set({ step: 'network' });
      await switchNetwork();
    }
    if (getConnection(config).chainId !== CHAIN_ID) throw new Error(`Your wallet could not switch to ${CHAIN_NAME} (${CHAIN_ID}). Select it in your wallet and try again.`);
    const publicClient = getPublicClient(config, { chainId: CHAIN_ID });
    const ctx = {
      address,
      chainId: CHAIN_ID,
      contracts,
      api: { get: apiGet, post: apiPost, del: apiDelete },
      signTypedData: (typed) => signTypedData(config, typed),
      signMessage: (message) => signMessage(config, { message }),
      sendTx: async (call) => {
        set({ step: 'estimate' });
        let gas;
        try {
          gas = await publicClient.estimateContractGas({ ...call, account: address });
        } catch (err) {
          // A temporary public-RPC outage or rate limit should not block the wallet prompt. Let the wallet estimate gas through
          // its own RPC; genuine contract reverts still stop here with their real reason.
          if (!isTransientRpcError(err)) throw err;
          set({ step: 'wallet' });
          return writeContract(config, call);
        }
        set({ step: 'wallet' });
        return writeContract(config, { ...call, gas: (gas * 125n) / 100n });
      },
      waitForReceipt: async (txHash) => {
        const receipt = await waitForTransactionReceipt(config, { hash: txHash });
        if (receipt.status !== 'success') throw new Error('The transaction was reverted on-chain.');
        return receipt;
      },
      onStep: (name, detail) => {
        set({ step: name, ...(name === 'confirming' || name === 'done' ? { hash: detail } : {}) });
      },
    };
    const result = await work(ctx);
    return { ok: true, result, hash: typeof result === 'string' ? result : null };
  } catch (err) {
    return { ok: false, message: friendlyError(err), error: err };
  } finally {
    lock = false;
    set({ busy: false, step: null });
    try { actionDone(); } catch { /* refresh is best effort */ }
  }
}

/** Human labels for the progress steps trade.js reports. */
export const STEP_TEXT = {
  network: 'Switching network in your wallet…',
  quote: 'Requesting a price quote…',
  approve: 'Approve USDC in your wallet…',
  deposit: 'Confirm the USDC deposit in your wallet…',
  'sign-order': 'Sign the order in your wallet…',
  'sign-cancel': 'Sign the cancellation in your wallet…',
  submit: 'Sending to the order book…',
  keeper: 'Filling your order. No gas needed…',
  estimate: 'Checking transaction with the network…',
  wallet: 'Confirm the transaction in your wallet…',
  confirming: 'Waiting for the network to confirm…',
  done: 'Confirmed.',
};

export const usesPrivy = Boolean(PRIVY_APP_ID);
