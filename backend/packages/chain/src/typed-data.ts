import type { Address, Hex } from 'viem';
import { ELYSIUM_CHAIN_ID } from './chain.ts';

// EIP-712 definitions. They must match the contracts exactly: Exchange.QUOTE_TYPEHASH / ORDER_TYPEHASH and
// MarkOracle.ATTESTATION_TYPEHASH.

export const quoteTypes = {
  TradeQuote: [
    { name: 'marketId', type: 'bytes32' },
    { name: 'trader', type: 'address' },
    { name: 'sizeDeltaE18', type: 'int256' },
    { name: 'execPriceE18', type: 'uint256' },
    { name: 'feeUsdc', type: 'uint256' },
    { name: 'maxLeverageE18', type: 'uint64' },
    { name: 'markSequence', type: 'uint64' },
    { name: 'nonce', type: 'uint64' },
    { name: 'expiry', type: 'uint64' },
  ],
} as const;

export const orderTypes = {
  Order: [
    { name: 'marketId', type: 'bytes32' },
    { name: 'trader', type: 'address' },
    { name: 'kind', type: 'uint8' },
    { name: 'sizeDeltaE18', type: 'int256' },
    { name: 'sizeBps', type: 'uint16' },
    { name: 'triggerE18', type: 'uint256' },
    { name: 'triggerAbove', type: 'bool' },
    { name: 'reduceOnly', type: 'bool' },
    { name: 'maxSlippageBps', type: 'uint16' },
    { name: 'marginUsdc', type: 'uint128' },
    { name: 'validAfter', type: 'uint64' },
    { name: 'expiry', type: 'uint64' },
    { name: 'nonce', type: 'uint64' },
  ],
} as const;

export const attestationTypes = {
  Attestation: [
    { name: 'marketId', type: 'bytes32' },
    { name: 'markE18', type: 'uint256' },
    { name: 'refCloseE18', type: 'uint256' },
    { name: 'confidenceBps', type: 'uint16' },
    { name: 'status', type: 'uint8' },
    { name: 'sequence', type: 'uint64' },
    { name: 'observedAt', type: 'uint64' },
    { name: 'expiry', type: 'uint64' },
  ],
} as const;

export const bellQuoteTypes = {
  BellQuote: [
    { name: 'trader', type: 'address' },
    { name: 'marketId', type: 'bytes32' },
    { name: 'expiry', type: 'uint64' },
    { name: 'strikeE18', type: 'uint256' },
    { name: 'optionType', type: 'uint8' },
    { name: 'payoutUsdc', type: 'uint256' },
    { name: 'premiumUsdc', type: 'uint256' },
    { name: 'markSequence', type: 'uint64' },
    { name: 'validUntil', type: 'uint64' },
    { name: 'nonce', type: 'uint256' },
  ],
} as const;

export const seriesReferenceTypes = {
  SeriesReference: [
    { name: 'marketId', type: 'bytes32' },
    { name: 'expiry', type: 'uint64' },
    { name: 'sourcePriceA', type: 'uint256' },
    { name: 'sourcePriceB', type: 'uint256' },
    { name: 'sourceIdA', type: 'bytes32' },
    { name: 'sourceIdB', type: 'bytes32' },
    { name: 'observedAtA', type: 'uint64' },
    { name: 'observedAtB', type: 'uint64' },
    { name: 'nonce', type: 'uint64' },
  ],
} as const;

export const bellSettlementTypes = {
  Settlement: [
    { name: 'marketId', type: 'bytes32' },
    { name: 'expiry', type: 'uint64' },
    { name: 'closingPriceE18', type: 'uint256' },
    { name: 'markA', type: 'uint256' },
    { name: 'markB', type: 'uint256' },
    { name: 'markC', type: 'uint256' },
    { name: 'twap30mE18', type: 'uint256' },
    { name: 'marksObservedAt', type: 'uint64' },
    { name: 'closeObservedAt', type: 'uint64' },
    { name: 'twapStart', type: 'uint64' },
    { name: 'twapEnd', type: 'uint64' },
    { name: 'halted', type: 'bool' },
    { name: 'fallbackMarkE18', type: 'uint256' },
    { name: 'fallbackObservedAt', type: 'uint64' },
    { name: 'nonce', type: 'uint64' },
  ],
} as const;

export const exchangeDomain = (exchange: Address) =>
  ({ name: 'PinksheetsExchange', version: '1', chainId: ELYSIUM_CHAIN_ID, verifyingContract: exchange }) as const;

export const markDomain = (oracle: Address) =>
  ({ name: 'PinksheetsMark', version: '1', chainId: ELYSIUM_CHAIN_ID, verifyingContract: oracle }) as const;

export const bellOptionsDomain = (book: Address) =>
  ({ name: 'Pinksheets OTC Bell Options', version: '1', chainId: ELYSIUM_CHAIN_ID, verifyingContract: book }) as const;

export const bellSettlementDomain = (oracle: Address) =>
  ({ name: 'Pinksheets OTC Bell Settlement', version: '1', chainId: ELYSIUM_CHAIN_ID, verifyingContract: oracle }) as const;

export interface TradeQuoteMsg {
  marketId: Hex;
  trader: Address;
  sizeDeltaE18: bigint;
  execPriceE18: bigint;
  feeUsdc: bigint;
  maxLeverageE18: bigint;
  markSequence: bigint;
  nonce: bigint;
  expiry: bigint;
}

export interface OrderMsg {
  marketId: Hex;
  trader: Address;
  kind: number;
  sizeDeltaE18: bigint;
  sizeBps: number;
  triggerE18: bigint;
  triggerAbove: boolean;
  reduceOnly: boolean;
  maxSlippageBps: number;
  marginUsdc: bigint;
  validAfter: bigint;
  expiry: bigint;
  nonce: bigint;
}

export interface AttestationMsg {
  marketId: Hex;
  markE18: bigint;
  refCloseE18: bigint;
  confidenceBps: number;
  status: number;
  sequence: bigint;
  observedAt: bigint;
  expiry: bigint;
}

export interface BellQuoteMsg {
  trader: Address;
  marketId: Hex;
  expiry: bigint;
  strikeE18: bigint;
  optionType: number;
  payoutUsdc: bigint;
  premiumUsdc: bigint;
  markSequence: bigint;
  validUntil: bigint;
  nonce: bigint;
}

export interface SeriesReferenceMsg {
  marketId: Hex;
  expiry: bigint;
  sourcePriceA: bigint;
  sourcePriceB: bigint;
  sourceIdA: Hex;
  sourceIdB: Hex;
  observedAtA: bigint;
  observedAtB: bigint;
  nonce: bigint;
}

export interface BellSettlementMsg {
  marketId: Hex;
  expiry: bigint;
  closingPriceE18: bigint;
  markA: bigint;
  markB: bigint;
  markC: bigint;
  twap30mE18: bigint;
  marksObservedAt: bigint;
  closeObservedAt: bigint;
  twapStart: bigint;
  twapEnd: bigint;
  halted: boolean;
  fallbackMarkE18: bigint;
  fallbackObservedAt: bigint;
  nonce: bigint;
}
