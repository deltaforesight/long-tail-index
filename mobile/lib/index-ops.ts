import type { Asset, Leg } from '@/lib/api'
import { coinIdValid } from '@/shared/chain'
import { isIndexReady } from '@/shared/index-math'

// The index in a link or QR code: `id~weight,id~weight`, as the web app's ?i= parameter.
export const encodeIndex = (legs: Leg[]) => legs.map((leg) => leg.id + '~' + leg.weight).join(',')

export function decodeIndex(text: string, known: Record<string, Asset> = {}): Leg[] | null {
  const legs = text.split(',').map((part) => {
    const [id, weight] = part.split('~')
    return { id, symbol: known[id]?.symbol ?? id.toUpperCase(), name: known[id]?.name ?? id, weight: Number(weight) }
  })
  return legs.every((leg) => coinIdValid(leg.id)) && isIndexReady(legs) ? legs : null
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
