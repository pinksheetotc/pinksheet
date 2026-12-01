import { vaultAbi } from './abis.js';
import { big, formatUnits, parseUnits } from './units.js';

// The Counter's liquidity providers, from the vault contract (contracts/src/CounterVault.sol). Pure maths and input checks, plus the read
// that lists a wallet's pending requests (the API has no route for them).
//
// Shares have 9 decimals (6 for USDC plus 3 for the vault's inflation guard). navPerShareE18 is the USDC value of one share-unit, E18.
//   deposit settles to  shares = assets * 1e18 / price      and withdrawal pays  assets = shares * price / 1e18
// where price is the worse of the request-time and settle-time navPerShareE18 for the provider (higher for a deposit, lower for a withdrawal).

export const SHARE_DECIMALS = 9;
/** The vault refuses a withdrawal worth less than this unless it is the provider's whole balance. */
export const MIN_WITHDRAW_USDC = 1_000_000n;
const E18 = 10n ** 18n;

export const sharesFor = (assetsUsdc, npsE18) => (npsE18 > 0n ? (assetsUsdc * E18) / npsE18 : 0n);
export const assetsFor = (shares, npsE18) => (shares * npsE18) / E18;
export const sharesText = (shares, dp = 4) => formatUnits(shares, SHARE_DECIMALS, dp);
/** Plain USDC text ("12.5") to base units, or null. */
export const parseAmount = (text) => parseUnits(text, 6);

/** Why a deposit cannot be requested, or null. All amounts are USDC base units (bigint). */
export function depositProblem({ amount, walletUsdc, paused }) {
  if (amount === null || amount <= 0n) return 'Enter an amount above zero.';
  if (paused) return 'Counter deposits are paused.';
  if (amount > walletUsdc) return 'That is more USDC than your wallet holds.';
  return null;
}

/** Why a withdrawal cannot be requested, or null. `amount` is the USDC value asked for; `shares` the provider's whole balance. */
export function withdrawProblem({ amount, shares, npsE18 }) {
  if (shares <= 0n) return 'You have no Counter shares to withdraw.';
  if (amount === null || amount <= 0n) return 'Enter an amount above zero.';
  const wanted = sharesFor(amount, npsE18);
  if (wanted > shares) return 'That is more than your shares are worth.';
  // Asking for (nearly) everything is a full withdrawal, which the vault always allows.
  if (wanted < shares && amount < MIN_WITHDRAW_USDC) return 'A partial withdrawal must be worth at least 1 USDC. Withdraw everything or ask for more.';
  return null;
}

/** The share amount to send for a withdrawal of `amount` USDC: everything when it asks for the whole balance (so no dust is left behind). */
export function withdrawShares({ amount, shares, npsE18 }) {
  const wanted = sharesFor(amount, npsE18);
  return wanted >= shares || assetsFor(shares, npsE18) <= amount ? shares : wanted;
}

/** One row of the vault's `requests(id)` as a plain object. */
export function requestFromRow(id, row) {
  const [owner, isDeposit, done, requestedAt, amount, filled] = Array.isArray(row) ? row : [row.owner, row.isDeposit, row.done, row.requestedAt, row.amount, row.filled];
  return { id: big(id), owner, kind: isDeposit ? 'deposit' : 'withdraw', done: Boolean(done), requestedAt: Number(big(requestedAt)), amount: big(amount), filled: big(filled) };
}

/**
 * The wallet's unsettled requests among the newest `window` ids, newest first. `client` is a viem public client; reads go through
 * Multicall3 when the chain has it and one by one otherwise.
 */
export async function pendingRequests(client, vault, owner, nextRequestId, window = 80) {
  const next = big(nextRequestId);
  const first = next > BigInt(window) ? next - BigInt(window) : 1n;
  const ids = [];
  for (let id = next - 1n; id >= first && id >= 1n; id--) ids.push(id);
  if (ids.length === 0) return [];
  const calls = ids.map((id) => ({ address: vault, abi: vaultAbi, functionName: 'requests', args: [id] }));
  let rows;
  try {
    rows = await client.multicall({ contracts: calls, allowFailure: false });
  } catch {
    rows = await Promise.all(calls.map((c) => client.readContract(c)));
  }
  const me = String(owner).toLowerCase();
  return ids
    .map((id, i) => requestFromRow(id, rows[i]))
    .filter((r) => r.owner.toLowerCase() === me && !r.done);
}
