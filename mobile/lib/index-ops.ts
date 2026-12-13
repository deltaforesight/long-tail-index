// Editing an index: the same rules as the web app's builder (web/app.mjs).
import type { Asset, Leg } from '@/lib/api'
import { coinIdValid } from '@/shared/chain'
import { proportionalWeights } from '@/shared/index-math'

export const totalWeight = (legs: Leg[]) => legs.reduce((sum, leg) => sum + leg.weight, 0)

// Rescales weights to `budget` basis points, keeping proportions and at least 1 bp each.
export function redistribute(legs: Leg[], budget = 10000): Leg[] {
  const weights = totalWeight(legs)
  let allocated = 0
  let seen = 0
  return legs.map((leg, i) => {
    seen += leg.weight
    const cumulative = Math.floor((budget - legs.length) * (weights ? seen / weights : (i + 1) / legs.length))
    const weight = 1 + cumulative - allocated
    allocated = cumulative
    return { ...leg, weight }
  })
}

export const equalWeights = (legs: Leg[]) => redistribute(legs.map((leg) => ({ ...leg, weight: 0 })))

export function capWeights(legs: Leg[], caps: number[]): Leg[] {
  const weights = proportionalWeights(caps)
  return legs.map((leg, i) => ({ ...leg, weight: weights[i] }))
}

export function addLeg(legs: Leg[], asset: Asset): Leg[] {
  const weight = Math.floor(10000 / (legs.length + 1))
  return [...redistribute(legs, 10000 - weight), { id: asset.id, symbol: asset.symbol, name: asset.name, weight }]
}

export const replaceLeg = (legs: Leg[], id: string, asset: Asset): Leg[] =>
  legs.map((leg) =>
    leg.id === id ? { id: asset.id, symbol: asset.symbol, name: asset.name, weight: leg.weight } : leg,
  )

export const removeLeg = (legs: Leg[], id: string) => redistribute(legs.filter((leg) => leg.id !== id))

// Sets one weight and leaves the others alone; the builder asks for a fix when the total is not 100%.
export const setWeight = (legs: Leg[], id: string, weight: number): Leg[] =>
  legs.map((leg) => (leg.id === id ? { ...leg, weight: Math.max(0, Math.min(10000, Math.round(weight))) } : leg))

// An equal-weight index of the first five liquid assets of a CoinGecko list, one wrapper per underlying name.
export function indexFromList(list: Asset[]): Leg[] | null {
  const seen = new Set<string>()
  const chosen = list
    .filter((asset) => {
      const issuer = asset.name.split(/[\s(]/)[0].toLowerCase()
      if (!asset.liquid || seen.has(issuer)) return false
      seen.add(issuer)
      return true
    })
    .slice(0, 5)
  if (chosen.length < 2) return null
  const weights = proportionalWeights(chosen.map(() => 1))
  return chosen.map((asset, i) => ({ id: asset.id, symbol: asset.symbol, name: asset.name, weight: weights[i] }))
}

// The index in a link or QR code: `id~weight,id~weight`, as the web app's ?i= parameter.
export const encodeIndex = (legs: Leg[]) => legs.map((leg) => leg.id + '~' + leg.weight).join(',')

export function decodeIndex(text: string, known: Record<string, Asset> = {}): Leg[] | null {
  const legs = text.split(',').map((part) => {
    const [id, weight] = part.split('~')
    return { id, symbol: known[id]?.symbol ?? id.toUpperCase(), name: known[id]?.name ?? id, weight: Number(weight) }
  })
  const valid =
    legs.length >= 2 &&
    legs.length <= 5 &&
    legs.every((leg) => coinIdValid(leg.id) && Number.isInteger(leg.weight) && leg.weight > 0) &&
    totalWeight(legs) === 10000 &&
    new Set(legs.map((leg) => leg.id)).size === legs.length
  return valid ? legs : null
}

// Reads an index out of anything a QR code or a link may hold: the web app's URL, this app's
// longtail:// link, or the bare `id~weight` list.
export function indexFromLink(link: string, known?: Record<string, Asset>): Leg[] | null {
  const match = /[?&]i=([^&#]+)/.exec(link)
  let text = match ? match[1] : link
  try {
    text = decodeURIComponent(text)
  } catch {
    // Not percent-encoded: use it as it is.
  }
  return decodeIndex(text.trim(), known)
}
