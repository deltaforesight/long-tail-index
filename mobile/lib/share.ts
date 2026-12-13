import type { Leg } from '@/lib/api'
import { API_URL, APP_SCHEME } from '@/lib/config'
import { encodeIndex } from '@/lib/index-ops'
import { number } from '@/shared/format'

// An HTTPS server also hosts the web app, so its link opens anywhere; this app reads the same link
// from a QR code. Without one, the link opens this app directly.
export const indexLink = (legs: Leg[]) =>
  API_URL.startsWith('https://') ? `${API_URL}/?i=${encodeIndex(legs)}` : `${APP_SCHEME}://i?i=${encodeIndex(legs)}`

export const indexSummary = (legs: Leg[]) => legs.map((leg) => `${leg.symbol} ${number(leg.weight / 100)}%`).join(' · ')
