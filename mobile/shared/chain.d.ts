// Types for ../../chain.mjs, the instruction builders shared with the web app and the server.
import type { PublicKey, TransactionInstruction } from '@solana/web3.js'

export const USDC: PublicKey
export const SUPPLY_UNIT: bigint
export const PRICE_UNIT: number
export const LIQUIDITY_MIN: number
export const MAX_EXPOSURE: bigint
export const MARGIN_MIN: bigint
export const MARGIN_MAX: bigint
export const PROFIT_SHARE: number
export const QUOTE_WINDOW: number
export const LEVERAGE_OPTIONS: number[]
export const STANDARD_LEVERAGE: number
export const MAJORS_INDEX: { id: string; symbol: string; name: string; weight: number }[]
export function eligibleLeverage(leverage: number, legs: { id: string }[]): boolean
export function firstExitRound(now: number, interval: number, activatedAt?: number): number
export function profitMove(leverage: number): number
export function lossMove(leverage: number): number
export const PRESET: { id: string; symbol: string; name: string; weight: number }[]

export function coinIdValid(id: unknown): id is string
export function quoteDeadline(round: number, interval: number): number
export function nextRound(now: number, interval: number): number
export function maxOrderMargin(
  balance: bigint | string,
  leverage: number,
  cash: bigint | string,
  owed: bigint | string,
  commitment: bigint | string,
): bigint
export function maxProfit(margin: bigint, leverage?: number): bigint
export function rewardKey(program: PublicKey, pool: PublicKey): PublicKey
export function positionKey(program: PublicKey, pool: PublicKey, owner: PublicKey, nonce: bigint): PublicKey
export function ata(owner: PublicKey, mint?: PublicKey): PublicKey
export function ensureAta(payer: PublicKey, owner: PublicKey, mint?: PublicKey): TransactionInstruction
export function openIx(
  program: PublicKey,
  pool: PublicKey,
  user: PublicKey,
  order: { nonce: bigint; margin: bigint; leverage: number; long: boolean; legs: { id: string; weight: number }[] },
): TransactionInstruction
export function closeIx(
  program: PublicKey,
  pool: PublicKey,
  user: PublicKey,
  position: PublicKey,
): TransactionInstruction
export function stakeIx(
  program: PublicKey,
  pool: PublicKey,
  user: PublicKey,
  amount: bigint,
  unstake?: boolean,
): TransactionInstruction
export function claimRewardsIx(program: PublicKey, pool: PublicKey, user: PublicKey): TransactionInstruction
export function settlePnl(position: {
  entry: (bigint | string)[]
  exit: (bigint | string)[]
  weights: number[]
  margin: bigint | string
  leverage: number
  long: boolean
  extended?: boolean
}): bigint
export function rawPrice(quote: number): bigint
export function fixedUnits(value: string): bigint
