import { erc20Abi, type Address, type ContractFunctionReturnType, type Hex } from 'viem';
import { backstopAbi, exchangeAbi, oracleAbi, payoutDeskAbi, vaultAbi } from './abis.ts';
import type { ChainClient } from './client.ts';
import { USDC_ADDRESS } from './chain.ts';

/** Contract addresses after a deploy. Written to deployments/99901.json. */
export interface Deployment {
  usdc: Address;
  oracle: Address;
  exchange: Address;
  vault: Address;
  backstop: Address;
  firstLoss: Address;
  feeRouter: Address;
  payoutDesk: Address;
  bell?: {
    counterImplementation: Address;
    settlementOracle: Address;
    optionsBook: Address;
    quoteSigner: Address;
    settlementSigners: Address[];
    deployedAt: number;
  };
  /** Unix seconds of the deploy; the indexer finds its start block from this. */
  deployedAt: number;
}

export type OracleMark = ContractFunctionReturnType<typeof oracleAbi, 'view', 'markOf'>;
export type OracleConfig = ContractFunctionReturnType<typeof oracleAbi, 'view', 'configOf'>;
export type ExchangeConfig = ContractFunctionReturnType<typeof exchangeAbi, 'view', 'configOf'>;
export type ExchangePosition = ContractFunctionReturnType<typeof exchangeAbi, 'view', 'positionOf'>;

export interface MarketSnapshot {
  mark: OracleMark;
  cfg: ExchangeConfig;
  longOI: bigint;
  shortOI: bigint;
  longSize: bigint;
  shortSize: bigint;
  badDebt: bigint;
  navUsdc: bigint;
  deleveraging: boolean;
  totalAbsNet: bigint;
  /** Unix seconds the market last entered Open on-chain: the contract's open guard runs from here. */
  openSince: bigint;
}

/** Everything the quote builder needs about one market, in a single multicall. */
export async function readMarket(client: ChainClient, dep: Deployment, marketId: Hex): Promise<MarketSnapshot> {
  const [mark, cfg, info, navUsdc, deleveraging, totalAbsNet, refs] = await client.multicall({
    allowFailure: false,
    contracts: [
      { address: dep.oracle, abi: oracleAbi, functionName: 'markOf', args: [marketId] },
      { address: dep.exchange, abi: exchangeAbi, functionName: 'configOf', args: [marketId] },
      { address: dep.exchange, abi: exchangeAbi, functionName: 'marketInfo', args: [marketId] },
      { address: dep.vault, abi: vaultAbi, functionName: 'navUsdc' },
      { address: dep.vault, abi: vaultAbi, functionName: 'deleveraging' },
      { address: dep.exchange, abi: exchangeAbi, functionName: 'totalAbsNet' },
      { address: dep.oracle, abi: oracleAbi, functionName: 'referencesOf', args: [marketId] },
    ],
  });
  const [longOI, shortOI, longSize, shortSize, badDebt] = info;
  return {
    mark,
    cfg,
    longOI: BigInt(longOI),
    shortOI: BigInt(shortOI),
    longSize: BigInt(longSize),
    shortSize: BigInt(shortSize),
    badDebt: BigInt(badDebt),
    navUsdc,
    deleveraging,
    totalAbsNet,
    openSince: BigInt(refs[2]),
  };
}

/** Read many market snapshots with a fixed number of multicalls instead of one RPC round trip per market. */
export async function readMarkets(client: ChainClient, dep: Deployment, marketIds: readonly Hex[]): Promise<MarketSnapshot[]> {
  if (marketIds.length === 0) return [];
  const [marks, configs, infos, [navUsdc, deleveraging, totalAbsNet], references] = await Promise.all([
    client.multicall({ allowFailure: false, contracts: marketIds.map((id) => ({ address: dep.oracle, abi: oracleAbi, functionName: 'markOf' as const, args: [id] as const })) }),
    client.multicall({ allowFailure: false, contracts: marketIds.map((id) => ({ address: dep.exchange, abi: exchangeAbi, functionName: 'configOf' as const, args: [id] as const })) }),
    client.multicall({ allowFailure: false, contracts: marketIds.map((id) => ({ address: dep.exchange, abi: exchangeAbi, functionName: 'marketInfo' as const, args: [id] as const })) }),
    client.multicall({ allowFailure: false, contracts: [
      { address: dep.vault, abi: vaultAbi, functionName: 'navUsdc' },
      { address: dep.vault, abi: vaultAbi, functionName: 'deleveraging' },
      { address: dep.exchange, abi: exchangeAbi, functionName: 'totalAbsNet' },
    ] }),
    client.multicall({ allowFailure: false, contracts: marketIds.map((id) => ({ address: dep.oracle, abi: oracleAbi, functionName: 'referencesOf' as const, args: [id] as const })) }),
  ]);
  return marketIds.map((_, i) => {
    const [longOI, shortOI, longSize, shortSize, badDebt] = infos[i]!;
    return {
      mark: marks[i]!,
      cfg: configs[i]!,
      longOI: BigInt(longOI),
      shortOI: BigInt(shortOI),
      longSize: BigInt(longSize),
      shortSize: BigInt(shortSize),
      badDebt: BigInt(badDebt),
      navUsdc,
      deleveraging,
      totalAbsNet,
      openSince: BigInt(references[i]![2]),
    };
  });
}

export interface TraderSnapshot {
  position: ExchangePosition;
  collateralUsdc: bigint;
  walletNotionalUsdc: bigint;
}

export async function readTrader(client: ChainClient, dep: Deployment, marketId: Hex, trader: Address): Promise<TraderSnapshot> {
  const [position, collateralUsdc, walletNotionalUsdc] = await client.multicall({
    allowFailure: false,
    contracts: [
      { address: dep.exchange, abi: exchangeAbi, functionName: 'positionOf', args: [trader, marketId] },
      { address: dep.exchange, abi: exchangeAbi, functionName: 'collateral', args: [trader] },
      { address: dep.exchange, abi: exchangeAbi, functionName: 'walletNotional', args: [trader] },
    ],
  });
  return { position, collateralUsdc, walletNotionalUsdc };
}

export interface CounterSnapshot {
  navUsdc: bigint;
  cashUsdc: bigint;
  freeCashUsdc: bigint;
  totalShares: bigint;
  navPerShareE18: bigint;
  oldestPendingWithdrawAgeSec: bigint;
  deleveraging: boolean;
  traderUnrealizedPnlUsdc: bigint;
  reserveUsdc: bigint;
  deferredOutstandingUsdc: bigint;
  backstopUsdc: bigint;
  backstopTargetUsdc: bigint;
  firstLossUsdc: bigint;
  totalBadDebtUsdc: bigint;
  nextRequestId: bigint;
}

export async function readCounter(client: ChainClient, dep: Deployment): Promise<CounterSnapshot> {
  const r = await client.multicall({
    allowFailure: false,
    contracts: [
      { address: dep.vault, abi: vaultAbi, functionName: 'navUsdc' },
      { address: dep.vault, abi: vaultAbi, functionName: 'cashUsdc' },
      { address: dep.vault, abi: vaultAbi, functionName: 'freeCash' },
      { address: dep.vault, abi: vaultAbi, functionName: 'totalSupply' },
      { address: dep.vault, abi: vaultAbi, functionName: 'navPerShareE18' },
      { address: dep.vault, abi: vaultAbi, functionName: 'oldestPendingWithdrawAge' },
      { address: dep.vault, abi: vaultAbi, functionName: 'deleveraging' },
      { address: dep.exchange, abi: exchangeAbi, functionName: 'traderUnrealizedPnlUsdc' },
      { address: dep.exchange, abi: exchangeAbi, functionName: 'counterReserveUsdc' },
      { address: dep.payoutDesk, abi: payoutDeskAbi, functionName: 'outstanding' },
      { address: USDC_ADDRESS, abi: erc20Abi, functionName: 'balanceOf', args: [dep.backstop] },
      { address: dep.backstop, abi: backstopAbi, functionName: 'targetUsdc' },
      { address: USDC_ADDRESS, abi: erc20Abi, functionName: 'balanceOf', args: [dep.firstLoss] },
      { address: dep.exchange, abi: exchangeAbi, functionName: 'totalBadDebt' },
      { address: dep.vault, abi: vaultAbi, functionName: 'nextRequestId' },
    ],
  });
  return {
    navUsdc: r[0],
    cashUsdc: r[1],
    freeCashUsdc: r[2],
    totalShares: r[3],
    navPerShareE18: r[4],
    oldestPendingWithdrawAgeSec: BigInt(r[5]),
    deleveraging: r[6],
    traderUnrealizedPnlUsdc: r[7],
    reserveUsdc: r[8],
    deferredOutstandingUsdc: r[9],
    backstopUsdc: r[10],
    backstopTargetUsdc: r[11],
    firstLossUsdc: r[12],
    totalBadDebtUsdc: r[13],
    nextRequestId: r[14],
  };
}
