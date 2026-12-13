import { useEffect, useState } from 'react'

// Rounds are counted on the server's clock, so the phone's own clock error is taken out.
let offset = 0
export const syncClock = (serverNow: number) => {
  offset = serverNow - Date.now() / 1000
}
export const now = () => Date.now() / 1000 + offset

// The current server time as state, so a countdown re-renders every second.
export function useNow(everyMs = 1000) {
  const [time, setTime] = useState(now)
  useEffect(() => {
    const timer = setInterval(() => setTime(now()), everyMs)
    return () => clearInterval(timer)
  }, [everyMs])
  return time
}
