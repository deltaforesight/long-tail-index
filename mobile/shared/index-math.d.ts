// Types for ../../index-math.mjs, the index analytics shared with the web app.
export type Range = { key: '24h' | '7d' | '30d' | '90d'; label: string; hours: number }
export const RANGES: Range[]
export type SeriesPoint = { time: number; value: number; legs: number[] }
export type Series = { start: number; end: number; shortened: boolean; points: SeriesPoint[] }

export function basketReturn(entry: number[], exit: number[], weights: number[]): number
export function payoff(move: number, ticket: { long: boolean; leverage: number; margin: number }): number
export function indexSeries(
  histories: Record<string, [number, number][]>,
  legs: { id: string; weight: number }[],
  hours: number,
  now?: number,
): Series | null
export function seriesStats(points: SeriesPoint[]): {
  change: number
  high: number
  low: number
  drawdown: number
  dailyVolatility: number
}
export function proportionalWeights(amounts: number[]): number[]

type IndexAsset = { id: string; symbol: string; name: string }
type IndexLeg = IndexAsset & { weight: number }

export const SEEKER_INDEX: IndexLeg[]
export function totalWeight(legs: { weight: number }[]): number
export function isIndexReady(legs: { id: string; weight: number }[]): boolean
export function parseWeightPercent(input: string): number
export function equalIndexWeights(assets: IndexAsset[]): IndexLeg[]
export function indexFromTheme(assets: (IndexAsset & { liquid?: boolean })[]): IndexLeg[]
