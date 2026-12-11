import { indexFromLink } from '@/lib/index-ops'
import { success } from '@/lib/haptics'
import { indexSummary } from '@/lib/share'
import { getState, setLegs } from '@/lib/store'
import { toast } from '@/lib/toast'

// Loads the index held in a link, a QR code or pasted text. False when there is none in it.
export function loadIndex(text: string) {
  const known = getState().meta
  const legs = indexFromLink(text, known)
  if (!legs) return false
  setLegs(legs)
  success()
  // An asset this phone has not seen yet has no ticker until CoinGecko's answer arrives.
  toast(`Index loaded: ${legs.every((leg) => known[leg.id]) ? indexSummary(legs) : legs.length + ' assets'}`)
  return true
}
