// What the screens share: the index being built, the wallet's state on the server, and CoinGecko quotes.
import type { Leg, Position, Quote, Quotes, View } from '@/lib/api'
import { isIndexReady } from '@/shared/index-math'
import { useAssetDetails, useQuotes, useView } from '@/lib/queries'
import { useStore } from '@/lib/store'
import { useWallet } from '@/lib/wallet'
import {
  MARGIN_MAX,
  MARGIN_MIN,
  MAX_EXPOSURE,
  eligibleLeverage,
  fixedUnits,
  maxProfit,
  rawPrice,
  settlePnl,
} from '@/shared/chain'

// Lamports an order needs: rent for the position (4,788,480) and its escrow (2,039,280), the fee,
// and the minimum the wallet itself must keep (890,880).
export const RENT_PER_ORDER = 7_750_000

export const freshQuote = (quote: Quote | undefined, time: number) => Boolean(quote) && time - quote!.updated <= 300
export const readyQuote = (quote: Quote | undefined, time: number) => freshQuote(quote, time) && quote!.liquid

export function amount(value: string) {
  try {
    return fixedUnits(value)
  } catch {
    return 0n
  }
}

export function useMarket() {
  const wallet = useWallet()
  const address = wallet.address?.toBase58()
  const legs = useStore((state) => state.legs)
  const view = useView(address)
  const positions = address ? (view.data?.positions ?? []) : []
  const held = positions.filter((position) => position.status < 3).flatMap((position) => position.assets)
  const quotes = useQuotes([...legs.map((leg) => leg.id), ...held])
  useAssetDetails([...legs.map((leg) => leg.id), ...positions.flatMap((position) => position.assets)])
  return {
    wallet,
    address,
    legs,
    view: view.data,
    positions,
    quotes: quotes.data ?? ({} as Quotes),
    quotesFailed: quotes.isError,
    offline: view.isError && !view.data,
    refreshing: view.isRefetching,
    refresh: () => Promise.all([view.refetch(), quotes.refetch()]),
  }
}

// Why an order cannot be sent now, or '' when it can. The same checks, in the same order, as the web app.
export function orderIssue({
  legs,
  quotes,
  margin,
  leverage,
  view,
  connected,
  time,
}: {
  legs: Leg[]
  quotes: Quotes
  margin: bigint
  leverage: number
  view: View | undefined
  connected: boolean
  time: number
}) {
  if (legs.length < 2) return 'Add at least 2 assets'
  if (!isIndexReady(legs)) return 'Set weights to 100%'
  const thin = legs.find((leg) => quotes[leg.id] && !quotes[leg.id].liquid)
  if (thin) return `${thin.symbol} is under $100K volume`
  if (!legs.every((leg) => readyQuote(quotes[leg.id], time))) return 'Waiting for CoinGecko prices'
  if (margin < MARGIN_MIN || margin > MARGIN_MAX) return 'Enter 1–100 USDC'
  if (!eligibleLeverage(leverage, legs)) return 'Use a BTC, ETH or SOL basket above 10×'
  if (!view || !connected) return ''
  if (
    BigInt(view.pool.owed) + BigInt(view.pool.commitment) + maxProfit(margin, leverage) - BigInt(view.cash) >
    MAX_EXPOSURE
  ) {
    return 'Pool is at its exposure cap'
  }
  if (BigInt(view.units) < margin) return 'Not enough test USDC'
  if (view.lamports < RENT_PER_ORDER) return 'Wallet needs test SOL'
  return ''
}

// Live value of an active position from the latest CoinGecko quotes, in the program's own integer math.
export function estimate(position: Position, quotes: Quotes) {
  if (position.status !== 1 && position.status !== 2) return null
  const current = position.assets.map((id) => (quotes[id] ? rawPrice(quotes[id].usd) : 0n))
  if (current.some((value) => value === 0n)) return null
  return settlePnl({
    entry: position.entry,
    exit: current,
    weights: position.weights,
    margin: position.margin,
    leverage: position.leverage,
    long: position.long,
    extended: position.extended,
  })
}

export const realized = (position: Position) =>
  BigInt(position.returned) - BigInt(position.margin) + BigInt(position.profit)

export const basketLabel = (position: Position, symbolOf: (id: string) => string) =>
  position.assets.map((id, i) => `${symbolOf(id)} ${Math.round(position.weights[i] / 100)}%`).join(' · ')
