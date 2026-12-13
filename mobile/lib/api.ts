import { API_URL } from '@/lib/config'

export type Leg = { id: string; symbol: string; name: string; weight: number }
export type Theme = { id: string; label: string; by: string }
export type Config = {
  program: string
  pool: string
  mint: string
  local: boolean
  themes: Theme[]
  faucet: { usdc: string; sol: number } | null
}
export type Quote = { usd: number; updated: number; volume: number; liquid: boolean; change: number | null }
export type Quotes = Record<string, Quote>
export type Asset = {
  id: string
  symbol: string
  name: string
  image?: string | null
  usd?: number | null
  change?: number | null
  volume?: number
  cap?: number
  rank?: number | null
  liquid?: boolean
}
export type History = [number, number][]
// What Solana mainnet says about the wallet as a Seeker owner. `name` is its primary .skr name.
export type Seeker = { genesis: boolean; name: string | null }
export type Claim = { sequence: string; remaining: string; paid: string; ahead: string | null }
// Status: 0 opening, 1 open, 2 closing, 3 settled, 4 refunded, 5 liquidated. Amounts are integer strings in USDC base units.
export type Position = {
  key: string
  status: number
  nonce: string
  openRound: number
  closeRound: number
  activatedAt?: number
  extended?: boolean
  margin: string
  leverage: number
  long: boolean
  assets: string[]
  weights: number[]
  entry: string[]
  exit: string[]
  returned: string
  profit: string
  reward: string
  claim: Claim | null
}
export type View = {
  now: number
  pool: { interval: number; owed: string; commitment: string }
  cash: string
  waiting: number
  rewardSupply: string
  queue: { sequence: string; owner: string; remaining: string; paid: string }[]
  positions: Position[]
  units: string
  lamports: number
  rewardUnits: string
  available: string
  staked: string
}
export type Drip = { signature: string; sol: number; usdc: string }

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export async function api<T>(path: string, params: Record<string, string> = {}, init?: RequestInit): Promise<T> {
  const query = Object.entries(params)
    .map(([key, value]) => encodeURIComponent(key) + '=' + encodeURIComponent(value))
    .join('&')
  let response: Response
  try {
    response = await fetch(API_URL + path + (query ? '?' + query : ''), init)
  } catch {
    throw new ApiError('Connection unavailable', 0)
  }
  const payload = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(payload?.error || 'Connection unavailable', response.status)
  return payload as T
}

export const requestFunds = (wallet: string) =>
  api<Drip>(
    '/api/faucet',
    {},
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet }) },
  )

// A local validator has no public explorer, so links are left out there.
let local = false
export const setLocal = (value: boolean) => {
  local = value
}
export const explorerUrl = (kind: 'tx' | 'address', value: string) =>
  local ? undefined : `https://explorer.solana.com/${kind}/${value}?cluster=devnet`
