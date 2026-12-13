import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import { Sparkline } from '@/components/charts'
import { AssetMark, Attribution, Btn, Card, Chip, IconBtn, Txt } from '@/components/ui'
import type { History, Leg, Quotes } from '@/lib/api'
import { capWeights, equalWeights, redistribute, removeLeg, setWeight, totalWeight } from '@/lib/index-ops'
import { freshQuote, readyQuote } from '@/lib/market'
import { setLegs, useStore } from '@/lib/store'
import { color, legColors, toneColor } from '@/lib/theme'
import { number, percent, price, tone, volume } from '@/shared/format'

function WeightField({ leg, tint }: { leg: Leg; tint: string }) {
  const legs = useStore((state) => state.legs)
  const [draft, setDraft] = useState<string | null>(null)
  const change = (weight: number) => setLegs(setWeight(legs, leg.id, weight))
  return (
    <View style={styles.weight}>
      <IconBtn
        icon="remove"
        label={`Less ${leg.symbol}`}
        onPress={() => change(leg.weight - 100)}
        disabled={leg.weight <= 0}
        size={18}
        testID={`less-${leg.id}`}
      />
      <View style={[styles.weightBox, { borderColor: tint }]}>
        <TextInput
          accessibilityLabel={`${leg.symbol} weight`}
          value={draft ?? String(leg.weight / 100)}
          onFocus={() => setDraft(String(leg.weight / 100))}
          onChangeText={(text) => {
            setDraft(text)
            const value = Number(text.replace(',', '.'))
            if (Number.isFinite(value)) change(value * 100)
          }}
          onBlur={() => setDraft(null)}
          keyboardType="decimal-pad"
          selectTextOnFocus
          maxLength={6}
          style={styles.weightInput}
          testID={`weight-${leg.id}`}
        />
        <Txt size={13} color={color.muted}>
          %
        </Txt>
      </View>
      <IconBtn
        icon="add"
        label={`More ${leg.symbol}`}
        onPress={() => change(leg.weight + 100)}
        disabled={leg.weight >= 10000}
        size={18}
        testID={`more-${leg.id}`}
      />
    </View>
  )
}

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
  const router = useRouter()
  const legs = useStore((state) => state.legs)
  const image = useStore((state) => state.meta[leg.id]?.image)
  const quote = quotes[leg.id]
  const week = history?.slice(-168).map((point) => point[1]) ?? []
  return (
    <View style={styles.leg} testID={`leg-${leg.id}`}>
      <View style={styles.legLine}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Replace ${leg.symbol}`}
          onPress={() => router.push({ pathname: '/picker', params: { replace: leg.id } })}
          style={styles.identity}
        >
          <AssetMark symbol={leg.symbol} image={image} tint={tint} />
          <View style={{ flexShrink: 1 }}>
            <Txt size={15} weight="700" numberOfLines={1}>
              {leg.symbol}
            </Txt>
            <Txt size={12} color={color.muted} numberOfLines={1}>
              {leg.name}
            </Txt>
          </View>
        </Pressable>
        <Sparkline values={week} />
        <View style={{ alignItems: 'flex-end', minWidth: 78 }}>
          <Txt size={15} weight="600" num color={freshQuote(quote, time) ? color.text : color.faint}>
            {quote ? price(quote.usd) : '—'}
          </Txt>
          <Txt
            size={12}
            num
            color={
              toneColor(tone(quote?.change ?? 0)) === color.text ? color.muted : toneColor(tone(quote?.change ?? 0))
            }
          >
            {quote?.change == null ? '—' : percent(quote.change / 100)}
          </Txt>
        </View>
      </View>
      <View style={styles.legLine}>
        <View style={{ flex: 1 }}>
          {quote ? (
            <Txt size={12} color={quote.liquid ? color.faint : color.amber} numberOfLines={2}>
              {quote.liquid ? `24h volume ${volume(quote.volume)}` : `Under $100K volume: cannot open`}
            </Txt>
          ) : null}
        </View>
        <WeightField leg={leg} tint={tint} />
        <IconBtn
          icon="close"
          label={`Remove ${leg.symbol}`}
          onPress={() => setLegs(removeLeg(legs, leg.id))}
          size={18}
          tint={color.faint}
          testID={`remove-${leg.id}`}
        />
      </View>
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
  const meta = useStore((state) => state.meta)
  const total = totalWeight(legs)
  const shown = Math.max(10000, total)
  const live = legs.length > 0 && legs.every((leg) => readyQuote(quotes[leg.id], time))
  const capReady = legs.length >= 2 && legs.every((leg) => (meta[leg.id]?.cap ?? 0) > 0)
  return (
    <Card testID="index-card">
      <View style={styles.head}>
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
        <IconBtn icon="qr-code-scanner" label="Scan an index" onPress={() => router.push('/scan')} testID="scan" />
        <IconBtn
          icon="ios-share"
          label="Share this index"
          onPress={() => router.push('/share')}
          disabled={legs.length < 2 || total !== 10000}
          testID="share"
        />
      </View>
      <View style={styles.bar}>
        {legs
          .filter((leg) => leg.weight > 0)
          .map((leg) => {
            const share = (leg.weight * 100) / shown
            return (
              <View
                key={leg.id}
                style={[
                  styles.segment,
                  { flex: leg.weight, backgroundColor: legColors[legs.indexOf(leg) % legColors.length] },
                ]}
              >
                {share >= 11 ? (
                  <Txt size={11} weight="700" color={color.background} numberOfLines={1} ellipsizeMode="clip">
                    {share >= 26 ? `${leg.symbol} ${number(Math.round(leg.weight / 10) / 10)}%` : leg.symbol}
                  </Txt>
                ) : null}
              </View>
            )
          })}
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
      {legs.length < 2 ? (
        <Txt size={14} color={color.muted}>
          Add at least two assets to trade them as one index.
        </Txt>
      ) : null}
      <View style={styles.tools}>
        <Chip
          icon={legs.length === 5 ? 'swap-horiz' : 'add'}
          label={legs.length === 5 ? 'Replace asset' : 'Add asset'}
          onPress={() => router.push('/picker')}
          testID="add-asset"
        />
        <Chip label="Equal" onPress={() => setLegs(equalWeights(legs))} disabled={!legs.length} testID="equal" />
        <Chip
          label="By market cap"
          onPress={() =>
            setLegs(
              capWeights(
                legs,
                legs.map((leg) => meta[leg.id]?.cap ?? 0),
              ),
            )
          }
          disabled={!capReady}
          testID="by-cap"
        />
      </View>
      {total !== 10000 && total !== 0 && legs.length >= 2 ? (
        <Btn
          kind="outline"
          small
          title={`Weights add up to ${number(total / 100)}%. Fix to 100%`}
          onPress={() => setLegs(redistribute(legs))}
          testID="normalize"
        />
      ) : null}
      <View style={styles.status}>
        <Attribution live={live} />
        <Txt size={12} color={color.faint}>
          {live ? 'Live' : quotesFailed ? 'Prices unavailable' : legs.length ? 'Waiting for fresh prices' : ''}
        </Txt>
      </View>
    </Card>
  )
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  bar: { flexDirection: 'row', height: 22, borderRadius: 7, overflow: 'hidden', backgroundColor: color.track, gap: 2 },
  segment: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  leg: { gap: 2, paddingTop: 10, borderTopWidth: 1, borderTopColor: color.line },
  legLine: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  identity: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  weight: { flexDirection: 'row', alignItems: 'center' },
  weightBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 8,
    height: 36,
    width: 74,
    backgroundColor: color.surface,
  },
  weightInput: {
    width: 44,
    color: color.text,
    fontSize: 15,
    fontWeight: '700',
    padding: 0,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  tools: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  status: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
})
