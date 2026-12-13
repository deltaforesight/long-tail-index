import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { Sparkline } from '@/components/charts'
import { AssetMark, Attribution, Btn, Card, IconBtn, Txt } from '@/components/ui'
import type { History, Leg, Quotes } from '@/lib/api'
import { freshQuote, readyQuote } from '@/lib/market'
import { useStore } from '@/lib/store'
import { color, legColors, toneColor } from '@/lib/theme'
import { number, percent, price, tone, volume } from '@/shared/format'
import { isIndexReady, totalWeight } from '@/shared/index-math'

function LegRow({
  leg,
  tint,
  quotes,
  history,
  time,
}: {
  leg: Leg
  tint: string
  quotes: Quotes
  history: History | undefined
  time: number
}) {
  const image = useStore((state) => state.meta[leg.id]?.image)
  const quote = quotes[leg.id]
  const week = history?.slice(-168).map((point) => point[1]) ?? []
  return (
    <View style={styles.leg} testID={`leg-${leg.id}`}>
      <View style={styles.line}>
        <View style={styles.identity}>
          <AssetMark symbol={leg.symbol} image={image} tint={tint} />
          <View style={{ flexShrink: 1 }}>
            <Txt size={15} weight="700" numberOfLines={1}>
              {leg.symbol}
            </Txt>
            <Txt size={12} color={color.muted} numberOfLines={1}>
              {leg.name}
            </Txt>
          </View>
        </View>
        <Sparkline values={week} />
        <View style={styles.price}>
          <Txt size={14} weight="600" num color={freshQuote(quote, time) ? color.text : color.faint}>
            {quote ? price(quote.usd) : '—'}
          </Txt>
          <Txt size={12} num color={quote?.change ? toneColor(tone(quote.change)) : color.muted}>
            {quote?.change == null ? '—' : percent(quote.change / 100)}
          </Txt>
        </View>
        <Txt size={14} weight="700" color={tint} num testID={`index-weight-${leg.id}`} style={styles.weight}>
          {number(leg.weight / 100)}%
        </Txt>
      </View>
      {quote ? (
        <Txt size={12} color={quote.liquid ? color.faint : color.amber}>
          {quote.liquid ? `24h volume ${volume(quote.volume)}` : 'Under $100K volume'}
        </Txt>
      ) : null}
    </View>
  )
}

export function IndexCard({
  quotes,
  histories,
  time,
  quotesFailed,
}: {
  quotes: Quotes
  histories: Record<string, History | undefined>
  time: number
  quotesFailed: boolean
}) {
  const router = useRouter()
  const legs = useStore((state) => state.legs)
  const total = totalWeight(legs)
  const shown = Math.max(10000, total)
  const live = legs.length > 0 && legs.every((leg) => readyQuote(quotes[leg.id], time))
  return (
    <Card testID="index-card">
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Txt size={17} weight="700">
            Your index
          </Txt>
          <Txt size={13} color={color.muted}>
            {legs.length} {legs.length === 1 ? 'asset' : 'assets'} ·{' '}
            <Txt size={13} weight="700" color={total === 10000 ? color.muted : color.amber} testID="weight-total">
              {number(total / 100)}%
            </Txt>
          </Txt>
        </View>
        <Btn
          title="Edit"
          kind="ghost"
          small
          testID="edit-index"
          onPress={() => router.push({ pathname: '/picker', params: { edit: '1' } })}
        />
      </View>
      <View style={styles.bar}>
        {legs.map((leg, i) =>
          leg.weight > 0 ? (
            <View
              key={leg.id}
              style={[styles.segment, { flex: leg.weight, backgroundColor: legColors[i % legColors.length] }]}
            >
              {leg.weight / shown >= 0.15 ? (
                <Txt size={11} weight="700" color={color.background} numberOfLines={1}>
                  {leg.symbol}
                </Txt>
              ) : null}
            </View>
          ) : null,
        )}
        {total < 10000 ? <View style={{ flex: 10000 - total }} /> : null}
      </View>
      {legs.map((leg, i) => (
        <LegRow
          key={leg.id}
          leg={leg}
          tint={legColors[i % legColors.length]}
          quotes={quotes}
          history={histories[leg.id]}
          time={time}
        />
      ))}
      <View style={styles.footer}>
        <View style={{ flex: 1 }}>
          <Attribution live={live} />
          <Txt size={12} color={color.faint}>
            {live ? 'Live' : quotesFailed ? 'Prices unavailable' : legs.length ? 'Waiting for fresh prices' : ''}
          </Txt>
        </View>
        <IconBtn icon="qr-code-scanner" label="Scan an index" onPress={() => router.push('/scan')} testID="scan" />
        <IconBtn
          icon="ios-share"
          label="Share this index"
          onPress={() => router.push('/share')}
          disabled={!isIndexReady(legs)}
          testID="share"
        />
      </View>
    </Card>
  )
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  bar: { flexDirection: 'row', height: 22, borderRadius: 7, overflow: 'hidden', backgroundColor: color.track, gap: 2 },
  segment: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  leg: { gap: 3, paddingTop: 9, borderTopWidth: 1, borderTopColor: color.line },
  line: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  identity: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  price: { alignItems: 'flex-end' },
  weight: { minWidth: 49, textAlign: 'right' },
  footer: { flexDirection: 'row', alignItems: 'center' },
})
