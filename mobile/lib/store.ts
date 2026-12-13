import AsyncStorage from '@react-native-async-storage/async-storage'
import { useSyncExternalStore } from 'react'
import type { Asset, Leg } from '@/lib/api'
import { decodeIndex, encodeIndex } from '@/lib/index-ops'
import { LEVERAGE_OPTIONS, PRESET } from '@/shared/chain'

export type Side = 'long' | 'short'
export type RangeKey = '24h' | '7d' | '30d' | '90d'
type Saved = {
  index: string
  names: Record<string, [string, string]>
  side: Side
  leverage: number
  margin: string
  range: RangeKey
  alerts: boolean
}
export type State = {
  ready: boolean // the saved state has been read
  legs: Leg[]
  side: Side
  leverage: number
  margin: string // as typed, in USDC
  range: RangeKey
  alerts: boolean // notify when a position's price round arrives
  meta: Record<string, Asset> // what CoinGecko said about each asset seen so far
  busy: boolean // a transaction is with the wallet or being confirmed
}

const KEY = 'lti.state'
let state: State = {
  ready: false,
  legs: PRESET.map((asset) => ({ ...asset })),
  side: 'long',
  leverage: 2,
  margin: '1',
  range: '30d',
  alerts: true,
  meta: Object.fromEntries(PRESET.map((asset) => [asset.id, { id: asset.id, symbol: asset.symbol, name: asset.name }])),
  busy: false,
}
const listeners = new Set<() => void>()

function save() {
  const saved: Saved = {
    index: encodeIndex(state.legs),
    names: Object.fromEntries(state.legs.map((leg) => [leg.id, [leg.symbol, leg.name]])),
    side: state.side,
    leverage: state.leverage,
    margin: state.margin,
    range: state.range,
    alerts: state.alerts,
  }
  AsyncStorage.setItem(KEY, JSON.stringify(saved)).catch(() => {})
}

export function update(patch: Partial<State>, persist = true) {
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
  if (persist && state.ready) save()
}
export const getState = () => state
export function useStore<T>(select: (state: State) => T): T {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => select(state),
    () => select(state),
  )
}

export async function hydrate() {
  try {
    const saved = JSON.parse((await AsyncStorage.getItem(KEY)) ?? 'null') as Partial<Saved> | null
    if (saved) {
      const patch: Partial<State> = {}
      const legs = typeof saved.index === 'string' ? decodeIndex(saved.index) : null
      if (legs) {
        patch.legs = legs.map((leg) => {
          const [symbol, name] = saved.names?.[leg.id] ?? [leg.symbol, leg.name]
          return { ...leg, symbol, name }
        })
        patch.meta = { ...state.meta }
        for (const leg of patch.legs) patch.meta[leg.id] ??= { id: leg.id, symbol: leg.symbol, name: leg.name }
      }
      if (saved.side === 'long' || saved.side === 'short') patch.side = saved.side
      if (saved.leverage !== undefined && LEVERAGE_OPTIONS.includes(saved.leverage)) patch.leverage = saved.leverage
      if (typeof saved.margin === 'string') patch.margin = saved.margin
      if (saved.range && ['24h', '7d', '30d', '90d'].includes(saved.range)) patch.range = saved.range
      if (typeof saved.alerts === 'boolean') patch.alerts = saved.alerts
      update(patch, false)
    }
  } catch {
    // A damaged saved state is ignored; the app starts from the demo index.
  }
  update({ ready: true }, false)
}

export function setLegs(legs: Leg[]) {
  const meta = { ...state.meta }
  for (const leg of legs) meta[leg.id] ??= { id: leg.id, symbol: leg.symbol, name: leg.name }
  update({ legs, meta })
}

// Keeps what CoinGecko returned for an asset (logo, market cap, proper symbol) and corrects the index's labels.
export function remember(assets: Asset[]) {
  if (!assets.length) return
  const meta = { ...state.meta }
  for (const asset of assets) meta[asset.id] = { ...meta[asset.id], ...asset }
  const legs = state.legs.map((leg) => {
    const known = meta[leg.id]
    return known?.symbol && (known.symbol !== leg.symbol || known.name !== leg.name)
      ? { ...leg, symbol: known.symbol, name: known.name }
      : leg
  })
  update({ meta, legs: legs.some((leg, i) => leg !== state.legs[i]) ? legs : state.legs })
}
