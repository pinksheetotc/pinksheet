import { BPS, E18, abs, bpsOf, clamp0, e18ToUsdc, min, usdcToE18 } from './units.ts';
import type { MarketClass } from './types.ts';

// --- cap ladder (Overview section 7.1) ---

export type Rung = 'B0' | 'R0' | 'R1' | 'R2' | 'R3' | 'R4';

export interface RungParams {
  netSkewBps: number;
  grossOiBps: number;
  positionBps: number;
  totalNetBps: number;
  maxMarkets: number;
  /** Leverage ceiling by class at this rung. */
  leverage: Record<MarketClass, number>;
}

export const RUNGS: Record<Rung, RungParams> = {
  // B0, the $100 beta before R0: the spec's percentages would allow a $1 position, so per-market caps are 5x wider
  // (10% position, 20% net skew, 60% gross). The all-markets net cap stays 20% of V, so the worst case is the Counter.
  B0: { netSkewBps: 2_000, grossOiBps: 6_000, positionBps: 1_000, totalNetBps: 2_000, maxMarkets: 12, leverage: { micro: 2, small: 3, smid: 3, index: 3 } },
  R0: { netSkewBps: 400, grossOiBps: 1_200, positionBps: 100, totalNetBps: 2_000, maxMarkets: 4, leverage: { micro: 2, small: 3, smid: 3, index: 3 } },
  R1: { netSkewBps: 400, grossOiBps: 1_200, positionBps: 100, totalNetBps: 2_000, maxMarkets: 8, leverage: { micro: 3, small: 3, smid: 5, index: 5 } },
  R2: { netSkewBps: 400, grossOiBps: 1_200, positionBps: 100, totalNetBps: 2_000, maxMarkets: 12, leverage: { micro: 3, small: 3, smid: 5, index: 5 } },
  R3: { netSkewBps: 500, grossOiBps: 1_500, positionBps: 150, totalNetBps: 2_000, maxMarkets: 24, leverage: { micro: 3, small: 3, smid: 5, index: 5 } },
  R4: { netSkewBps: 500, grossOiBps: 1_500, positionBps: 150, totalNetBps: 2_000, maxMarkets: 64, leverage: { micro: 3, small: 3, smid: 5, index: 5 } },
};

/** Net skew cap as bps of V from a gap budget: 2% V budget / 50% stress gap = 4% V. */
export const netSkewBpsFromBudget = (gapBudgetBps: number, stressGapBps: number): number =>
  Math.floor((gapBudgetBps * 10_000) / stressGapBps);

export interface MarketCaps {
  netSkewUsdc: bigint;
  grossOiUsdc: bigint;
  positionUsdc: bigint;
  totalNetUsdc: bigint;
}

/** V is Counter NAV in USDC. absOiCapUsdc is 1% of the underlying's 20-day dollar ADV, written daily. */
export function marketCaps(navUsdc: bigint, p: RungParams, absOiCapUsdc?: bigint): MarketCaps {
  const gross = bpsOf(navUsdc, p.grossOiBps);
  return {
    netSkewUsdc: bpsOf(navUsdc, p.netSkewBps),
    grossOiUsdc: absOiCapUsdc && absOiCapUsdc > 0n ? min(gross, absOiCapUsdc) : gross,
    positionUsdc: bpsOf(navUsdc, p.positionBps),
    totalNetUsdc: bpsOf(navUsdc, p.totalNetBps),
  };
}

export interface OpenInterest {
  longUsdc: bigint;
  shortUsdc: bigint;
}

export const netOf = (oi: OpenInterest): bigint => oi.longUsdc - oi.shortUsdc;
export const grossOf = (oi: OpenInterest): bigint => oi.longUsdc + oi.shortUsdc;

/** Largest notional that can still be added on each side without breaching net skew, gross OI or position caps. */
export function capacity(oi: OpenInterest, caps: MarketCaps, globalNetRoomUsdc?: bigint): { longRoomUsdc: bigint; shortRoomUsdc: bigint } {
  const net = netOf(oi);
  const grossRoom = clamp0(caps.grossOiUsdc - grossOf(oi));
  let longRoom = min(clamp0(caps.netSkewUsdc - net), grossRoom);
  let shortRoom = min(clamp0(caps.netSkewUsdc + net), grossRoom);
  if (globalNetRoomUsdc !== undefined) {
    // A trade against the current net first shrinks it for free, then adds to the all-markets total.
    longRoom = min(longRoom, clamp0(globalNetRoomUsdc + (net < 0n ? -net : 0n)));
    shortRoom = min(shortRoom, clamp0(globalNetRoomUsdc + (net > 0n ? net : 0n)));
  }
  return { longRoomUsdc: longRoom, shortRoomUsdc: shortRoom };
}

// --- skew impact (SIP-279 style) ---

export const DEFAULT_SKEW_IMPACT_AT_CAP_BPS = 75;

/** skewScale such that a trade taking the market from flat to its net cap pays targetImpactBps on average. Returns E18 USD. */
export function skewScaleE18(netSkewCapUsdc: bigint, targetImpactBps = DEFAULT_SKEW_IMPACT_AT_CAP_BPS): bigint {
  return (usdcToE18(netSkewCapUsdc) * BPS) / (2n * BigInt(targetImpactBps));
}

/** fill = mark * (1 + (skewBefore + skewAfter) / 2 / skewScale). Skew is long notional minus short notional, E18 USD. */
export function skewFillPriceE18(markE18: bigint, skewBeforeE18: bigint, skewAfterE18: bigint, scaleE18: bigint): bigint {
  if (scaleE18 <= 0n) return markE18;
  const impactE18 = ((skewBeforeE18 + skewAfterE18) / 2n) * E18 / scaleE18;
  return (markE18 * (E18 + impactE18)) / E18;
}

// --- borrow ---

/** Dominant side pays base * (net / maxNet)^2 per hour, in bps/hour. For display; the contract is the source of truth. */
export function dominantBorrowBpsPerHour(baseBps: number, netUsdc: bigint, maxNetUsdc: bigint): number {
  if (maxNetUsdc <= 0n) return 0;
  const r = Number(abs(netUsdc)) / Number(maxNetUsdc);
  return baseBps * Math.min(r, 1) ** 2;
}

/** Both sides pay at least `base` once gross OI passes 80% of its cap (the M-2 fix). */
export const minimumBorrowApplies = (grossUsdc: bigint, grossCapUsdc: bigint): boolean => grossUsdc * 10n > grossCapUsdc * 8n;

// --- fees ---

export const DEFAULT_FEE_BPS: Record<MarketClass, number> = { micro: 12, small: 8, smid: 8, index: 8 };

export const tradeFeeUsdc = (notionalUsdc: bigint, feeBps: number): bigint => bpsOf(notionalUsdc, feeBps);

export type FeePhase = 'v1' | 'v2';
export interface FeeSplit {
  referralUsdc: bigint;
  counterUsdc: bigint;
  backstopUsdc: bigint;
  juniorUsdc: bigint;
  treasuryUsdc: bigint;
}

/**
 * Referral rebate (0-10%) first, then:
 * v1 counter 75 / backstop 20 / treasury 5; v2 counter 65 / backstop 10 / junior 15 / treasury 10.
 * Once the Backstop Fund holds 10% of V its share goes to the Counter.
 */
export function splitFee(feeUsdc: bigint, phase: FeePhase, opts: { referralBps?: number; backstopAtTarget?: boolean } = {}): FeeSplit {
  const referralBps = Math.min(Math.max(opts.referralBps ?? 0, 0), 1_000);
  const referralUsdc = bpsOf(feeUsdc, referralBps);
  const net = feeUsdc - referralUsdc;
  const shares = phase === 'v1' ? { backstop: 2_000, junior: 0, treasury: 500 } : { backstop: 1_000, junior: 1_500, treasury: 1_000 };
  let backstopUsdc = bpsOf(net, shares.backstop);
  const juniorUsdc = bpsOf(net, shares.junior);
  const treasuryUsdc = bpsOf(net, shares.treasury);
  if (opts.backstopAtTarget) backstopUsdc = 0n;
  const counterUsdc = net - backstopUsdc - juniorUsdc - treasuryUsdc;
  return { referralUsdc, counterUsdc, backstopUsdc, juniorUsdc, treasuryUsdc };
}

// --- liquidation ---

export interface PositionView {
  /** Signed size in token units, E18. */
  sizeE18: bigint;
  entryE18: bigint;
  marginUsdc: bigint;
}

export const unrealizedPnlUsdc = (p: PositionView, markE18: bigint): bigint => e18ToUsdc((p.sizeE18 * (markE18 - p.entryE18)) / E18);

export interface LiquidationParams {
  maintenanceMarginBps: number;
  /** Borrow accrued since open, USDC. The chain is authoritative; callers pass an estimate or 0. */
  accruedBorrowUsdc?: bigint;
}

export function equityUsdc(p: PositionView, markE18: bigint, accruedBorrowUsdc = 0n): bigint {
  return p.marginUsdc + unrealizedPnlUsdc(p, markE18) - accruedBorrowUsdc;
}

export function isLiquidatable(p: PositionView, markE18: bigint, lp: LiquidationParams): boolean {
  if (p.sizeE18 === 0n) return false;
  const notional = e18ToUsdc((abs(p.sizeE18) * markE18) / E18);
  return equityUsdc(p, markE18, lp.accruedBorrowUsdc ?? 0n) < bpsOf(notional, lp.maintenanceMarginBps);
}

/** Penalty is 5% of margin: 2.5% to the liquidator, 2.5% to the Backstop Fund. */
export function liquidationPenalty(marginUsdc: bigint): { liquidatorUsdc: bigint; backstopUsdc: bigint; totalUsdc: bigint } {
  const liquidatorUsdc = bpsOf(marginUsdc, 250);
  const backstopUsdc = bpsOf(marginUsdc, 250);
  return { liquidatorUsdc, backstopUsdc, totalUsdc: liquidatorUsdc + backstopUsdc };
}

// --- payout limits ---

/** Realised trader profit above this per rolling hour goes through the payout desk. */
export const hourlyProfitLimitUsdc = (navUsdc: bigint): bigint => bpsOf(navUsdc, 200);
/** A profitable reduce inside minHoldSec has its profit capped at 25 bp of notional. */
export const minHoldProfitCapUsdc = (notionalUsdc: bigint): bigint => bpsOf(notionalUsdc, 25);

// --- stress ---

/** NAV after every market gaps `gapBps` against the Counter on its net side. */
export function stressNavUsdc(navUsdc: bigint, netByMarketUsdc: bigint[], gapBps = 2_500): { stressNavUsdc: bigint; lossUsdc: bigint } {
  let exposure = 0n;
  for (const n of netByMarketUsdc) exposure += abs(n);
  const lossUsdc = bpsOf(exposure, gapBps);
  return { stressNavUsdc: navUsdc - lossUsdc, lossUsdc };
}

/** Deleverage mode when a withdrawal has waited past the hard maximum: opens stop and caps halve. */
export const WITHDRAW_HARD_MAX_SEC = 72 * 3_600;
export const isDeleveraging = (oldestPendingWithdrawAgeSec: number): boolean => oldestPendingWithdrawAgeSec > WITHDRAW_HARD_MAX_SEC;
export function halveCaps(c: MarketCaps): MarketCaps {
  return { netSkewUsdc: c.netSkewUsdc / 2n, grossOiUsdc: c.grossOiUsdc / 2n, positionUsdc: c.positionUsdc / 2n, totalNetUsdc: c.totalNetUsdc / 2n };
}
