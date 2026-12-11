import { indexFromLink } from '@/lib/index-ops'
import { success } from '@/lib/haptics'
import { indexSummary } from '@/lib/share'
import { getState, setLegs } from '@/lib/store'
import { toast } from '@/lib/toast'

// Loads the index held in a link, a QR code or pasted text. False when there is none in it.
export function loadIndex(text: string) {
  const legs = indexFromLink(text, getState().meta)
  if (!legs) return false
  setLegs(legs)
  success()
  toast(`Index loaded: ${indexSummary(legs)}`)
  return true
}
