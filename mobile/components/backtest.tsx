import { useMemo, useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { LineChart } from '@/components/charts'
import { Btn, Card, Metric, Txt } from '@/components/ui'
import type { History, Leg, Quotes } from '@/lib/api'
import { amount } from '@/lib/market'
import { update, useStore, type RangeKey } from '@/lib/store'
import { color, legColors, toneColor } from '@/lib/theme'
import { STANDARD_LEVERAGE, SUPPLY_UNIT } from '@/shared/chain'
import { number, percent, signedAmount, tone } from '@/shared/format'
import { RANGES, indexSeries, payoff, seriesStats, type Range, type Series } from '@/shared/index-math'

const day = (seconds: number) => new Date(seconds * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' })
const moment = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })

// How the index would have moved over the chosen window, from hourly CoinGecko prices.
export function Backtest({
  legs,
  quotes,
  histories,
  failed,
  time,
  onRetry,
}: {
  legs: Leg[]
  quotes: Quotes
  histories: Record<string, History | undefined>
  failed: string[]
  time: number
  onRetry: () => void
}) {
  const range = useStore((state) => state.range)
  const side = useStore((state) => state.side)
  const leverage = useStore((state) => state.leverage)
  const margin = useStore((state) => state.margin)
  const window = RANGES.find((item) => item.key === range) ?? RANGES[2]
  const minute = Math.floor(time / 60) * 60
  const { weighted, loaded, series } = useMemo(() => {
    const weighted = legs.filter((leg) => leg.weight > 0)
    const loaded = weighted.filter((leg) => histories[leg.id]).length
    if (!weighted.length || loaded < weighted.length) return { weighted, loaded, series: null }
    const total = weighted.reduce((sum, leg) => sum + leg.weight, 0)
    const rows = Object.fromEntries(
      weighted.map((leg) => {
        const quote = quotes[leg.id]
        const row = histories[leg.id]!
        const live: [number, number][] =
          quote && quote.updated > row[row.length - 1][0] ? [[quote.updated, quote.usd]] : []
        return [leg.id, [...row, ...live]]
      }),
    )
    const series = indexSeries(
      rows,
      weighted.map((leg) => ({ id: leg.id, weight: (leg.weight * 10000) / total })),
      window.hours,
      minute,
    )
    return { weighted, loaded, series }
  }, [legs, histories, quotes, window.hours, minute])

  const tabs = (
    <View style={styles.tabs}>
      {RANGES.map((item) => (
        <Pressable
          key={item.key}
          accessibilityRole="button"
          accessibilityState={{ selected: item.key === range }}
          onPress={() => update({ range: item.key as RangeKey })}
          style={[styles.tab, item.key === range && styles.tabOn]}
          testID={`range-${item.key}`}
        >
          <Txt size={12} weight="700" color={item.key === range ? color.text : color.muted}>
            {item.label}
          </Txt>
        </Pressable>
      ))}
    </View>
  )
  const failedLegs = weighted.filter((leg) => failed.includes(leg.id))
  const message = !weighted.length
    ? 'Add assets to see how the index has moved.'
    : failedLegs.length
      ? `CoinGecko history is unavailable for ${failedLegs.map((leg) => leg.symbol).join(', ')}.`
      : loaded < weighted.length
        ? `Loading price history… ${loaded} of ${weighted.length}`
        : !series
          ? 'Not enough price history for this window yet.'
          : ''
  if (!series || message) {
    return (
      <Card testID="backtest">
        <View style={styles.head}>
          <Txt size={17} weight="700" style={{ flex: 1 }}>
            Backtest
          </Txt>
          {tabs}
        </View>
        <View style={styles.message}>
          <Txt size={14} color={color.muted} style={{ textAlign: 'center' }}>
            {message}
          </Txt>
          {failedLegs.length ? <Btn kind="ghost" small title="Retry" onPress={onRetry} /> : null}
        </View>
      </Card>
    )
  }

  return (
    <Chart
      key={range}
      legs={legs}
      weighted={weighted}
      series={series}
      window={window}
      ticket={{ long: side === 'long', leverage, margin: Number(amount(margin)) / Number(SUPPLY_UNIT) }}
      tabs={tabs}
    />
  )
}

// The drawn chart. Scrubbing only re-renders this part, with the same series object.
function Chart({
  legs,
  weighted,
  series,
  window,
  ticket,
  tabs,
}: {
  legs: Leg[]
  weighted: Leg[]
  series: Series
  window: Range
  ticket: { long: boolean; leverage: number; margin: number }
  tabs: ReactNode
}) {
  const [hidden, setHidden] = useState<string[]>([])
  const [scrub, setScrub] = useState<number | null>(null)
  const stats = seriesStats(series.points)
  const point = series.points[Math.min(scrub ?? series.points.length - 1, series.points.length - 1)]
  const collateral = ticket.margin
  const result = payoff(stats.change, ticket)
  const worst = Math.min(...series.points.map((item) => payoff(item.value, ticket)))
  const opened = series.shortened ? day(series.start) : window.label + ' ago'
  return (
    <Card testID="backtest">
      <View style={styles.head}>
        <View style={{ flex: 1 }}>
          <Txt size={26} weight="700" num color={toneColor(tone(point.value))} testID="backtest-return">
            {percent(point.value)}
          </Txt>
          <Txt size={12} color={color.muted}>
            {scrub !== null
              ? moment(point.time)
              : series.shortened
                ? `Since ${day(series.start)} · newest asset`
                : `Past ${window.label} · hourly CoinGecko prices`}
          </Txt>
        </View>
        {tabs}
      </View>
      <LineChart
        points={series.points}
        lines={weighted.map((leg) => ({
          color: legColors[legs.indexOf(leg) % legColors.length],
          label: leg.symbol,
          hidden: hidden.includes(leg.id),
        }))}
        hours={window.hours}
        onScrub={setScrub}
      />
      <View style={styles.legend}>
        {weighted.map((leg, i) => {
          const off = hidden.includes(leg.id)
          const move = point.legs[i]
          return (
            <Pressable
              key={leg.id}
              accessibilityRole="button"
              accessibilityLabel={`Show or hide ${leg.symbol}`}
              onPress={() => setHidden(off ? hidden.filter((id) => id !== leg.id) : [...hidden, leg.id])}
              style={[styles.legendItem, { opacity: off ? 0.45 : 1 }]}
            >
              <View style={[styles.swatch, { backgroundColor: legColors[legs.indexOf(leg) % legColors.length] }]} />
              <Txt size={12} weight="600">
                {leg.symbol}
              </Txt>
              <Txt size={12} num color={toneColor(tone(move)) === color.text ? color.muted : toneColor(tone(move))}>
                {percent(move, 1)}
              </Txt>
            </Pressable>
          )
        })}
      </View>
      <View style={styles.stats}>
        <Metric
          label="Max drawdown"
          value={percent(stats.drawdown)}
          tint={stats.drawdown < 0 ? color.rose : color.text}
        />
        <Metric label="Daily volatility" value={percent(stats.dailyVolatility).replace('+', '')} />
        <Metric label="Range" value={`${percent(stats.low, 1)} to ${percent(stats.high, 1)}`} />
      </View>
      {collateral > 0 && ticket.leverage <= STANDARD_LEVERAGE ? (
        <Txt size={13} color={color.muted} testID="replay">
          {ticket.long ? 'Long' : 'Short'} {ticket.leverage}× with {number(collateral)} USDC, opened {opened}:{' '}
          <Txt size={13} weight="700" color={toneColor(tone(result))}>
            {signedAmount(result)} USDC
          </Txt>{' '}
          today
          {worst < Math.min(result, 0) ? (
            <>
              {' · worst point '}
              <Txt size={13} weight="700" color={color.rose}>
                {signedAmount(worst)} USDC
              </Txt>
            </>
          ) : null}
          .
        </Txt>
      ) : null}
    </Card>
  )
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tabs: { flexDirection: 'row', backgroundColor: color.surface, borderRadius: 10, padding: 3, gap: 2 },
  tab: { paddingHorizontal: 9, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  tabOn: { backgroundColor: color.raised },
  message: { minHeight: 150, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 12 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    height: 30,
    borderRadius: 15,
    backgroundColor: color.surface,
  },
  swatch: { width: 8, height: 8, borderRadius: 4 },
  stats: { flexDirection: 'row', gap: 10 },
})
