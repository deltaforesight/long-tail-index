import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { PublicKey } from '@solana/web3.js'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Linking, Pressable, StyleSheet, View } from 'react-native'
import { RoundPill, Screen } from '@/components/screen'
import { Attribution, Btn, Card, Empty, Metric, Row, Txt } from '@/components/ui'
import { explorerUrl, type Position, type Quotes } from '@/lib/api'
import { now, useNow } from '@/lib/clock'
import { basketLabel, estimate, realized, useMarket } from '@/lib/market'
import { notifyAtRound } from '@/lib/notify'
import { useConfig } from '@/lib/queries'
import { useStore } from '@/lib/store'
import { color, legColors, toneColor } from '@/lib/theme'
import { useConnect, useTransact } from '@/lib/transact'
import { PRICE_UNIT, closeIx, firstExitRound, quoteDeadline } from '@/shared/chain'
import {
  clock,
  countdown,
  headlineUsdc,
  number,
  percent,
  price,
  roughUsdc,
  signedUsdc,
  tone,
  units,
  usdc,
} from '@/shared/format'

const stages = ['Opening', 'Open', 'Close queued', 'Settled', 'Refunded', 'Liquidated']
const stageColors = [color.amber, color.mint, color.amber, color.muted, color.faint, color.rose]

function Timer({ until, before, after }: { until: number; before: string; after: string }) {
  const time = useNow()
  const left = until - time
  return (
    <Txt size={12} color={color.muted} num>
      {left > 0 ? before + countdown(left) : after}
    </Txt>
  )
}

// Each asset's entry, latest or exit price and its share of the index move.
function Legs({
  position,
  quotes,
  symbolOf,
}: {
  position: Position
  quotes: Quotes
  symbolOf: (id: string) => string
}) {
  const settled = position.status >= 3
  const rows = position.assets.map((id, i) => {
    const entry = Number(BigInt(position.entry[i])) / PRICE_UNIT
    const exit = Number(BigInt(position.exit[i])) / PRICE_UNIT
    const latest = exit || (position.status === 1 || position.status === 2 ? quotes[id]?.usd : 0) || 0
    const change = entry && latest ? latest / entry - 1 : null
    return { id, entry, latest, change, weight: position.weights[i], tint: legColors[i % legColors.length] }
  })
  const complete = rows.every((row) => row.change != null)
  const total = rows.reduce((sum, row) => sum + ((row.change ?? 0) * row.weight) / 10000, 0)
  return (
    <View style={{ gap: 8 }}>
      <View style={styles.legHead}>
        <Txt size={11} color={color.faint} style={{ flex: 1.3 }}>
          Asset
        </Txt>
        <Txt size={11} color={color.faint} style={styles.legCell}>
          Entry → {settled ? 'exit' : 'now'}
        </Txt>
        <Txt size={11} color={color.faint} style={styles.legNarrow}>
          Change
        </Txt>
      </View>
      {rows.map((row) => (
        <View key={row.id} style={styles.legHead}>
          <View style={{ flex: 1.3, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={[styles.dot, { backgroundColor: row.tint }]} />
            <Txt size={13} weight="600" numberOfLines={1} style={{ flexShrink: 1 }}>
              {symbolOf(row.id)}
            </Txt>
            <Txt size={12} color={color.muted}>
              {number(row.weight / 100)}%
            </Txt>
          </View>
          <Txt size={12} num color={color.muted} style={styles.legCell} numberOfLines={1}>
            {row.entry ? price(row.entry) : '—'} → {row.latest ? price(row.latest) : '—'}
          </Txt>
          <Txt size={12} weight="600" num color={toneColor(tone(row.change ?? 0))} style={styles.legNarrow}>
            {row.change == null ? '—' : percent(row.change)}
          </Txt>
        </View>
      ))}
      {complete ? (
        // The index move is the weighted sum of the changes; PnL is that move × leverage × side, inside the caps.
        <View style={[styles.legHead, styles.legTotal]}>
          <Txt size={13} weight="600" style={{ flex: 1 }}>
            Index move
          </Txt>
          <Txt size={13} weight="700" num color={toneColor(tone(total))}>
            {percent(total, 3)}
          </Txt>
        </View>
      ) : null}
    </View>
  )
}

function Settlement({ position }: { position: Position }) {
  const remaining = BigInt(position.claim?.remaining ?? 0)
  const ahead = position.claim?.ahead
  return (
    <View style={{ gap: 8 }}>
      <Row
        label="Realized PnL"
        value={signedUsdc(realized(position))}
        tint={toneColor(tone(Number(realized(position))))}
      />
      <Row label="Collateral returned" value={usdc(position.returned)} />
      {BigInt(position.profit) > 0n ? (
        <Row label="Profit paid" value={usdc(position.claim?.paid ?? position.profit)} />
      ) : null}
      {remaining > 0n ? (
        <Row
          label="Profit queued"
          value={usdc(remaining)}
          tint={color.amber}
          note={
            ahead == null
              ? 'Paid from later losses, in order'
              : BigInt(ahead) > 0n
                ? `${roughUsdc(ahead)} of earlier claims ahead`
                : 'Next in line for pool cash'
          }
        />
      ) : null}
      {BigInt(position.reward) > 0n ? <Row label="Reward tokens minted" value={units(position.reward)} /> : null}
    </View>
  )
}

function PositionCard({
  position,
  quotes,
  interval,
  busy,
  onClose,
}: {
  position: Position
  quotes: Quotes
  interval: number
  busy: boolean
  onClose: () => void
}) {
  const meta = useStore((state) => state.meta)
  const [open, setOpen] = useState(false)
  const symbolOf = (id: string) => meta[id]?.symbol ?? id
  const link = explorerUrl('address', position.key)
  const value = estimate(position, quotes)
  const result = realized(position)
  const collateral = Number(BigInt(position.margin))
  return (
    <Card testID={`position-${position.status}`}>
      <View style={styles.cardHead}>
        <View style={[styles.side, { backgroundColor: position.long ? color.mint : color.rose }]}>
          <Txt size={13} weight="700" color={position.long ? color.mintInk : color.roseInk}>
            {position.long ? 'Long' : 'Short'} {position.leverage}×
          </Txt>
        </View>
        <View style={{ flex: 1 }} />
        <View style={[styles.badge, { borderColor: stageColors[position.status] }]}>
          <Txt size={12} weight="700" color={stageColors[position.status]} testID="position-status">
            {stages[position.status]}
          </Txt>
        </View>
      </View>
      <Txt size={13} color={color.muted}>
        {basketLabel(position, symbolOf)}
      </Txt>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Metric label="Collateral" value={usdc(position.margin)} />
        {position.status === 3 || position.status === 5 ? (
          <Metric
            label="Realized PnL"
            value={headlineUsdc(result)}
            tint={toneColor(tone(Number(result)))}
            note={percent(Number(result) / collateral) + ' on collateral'}
            align="right"
            testID="position-pnl"
          />
        ) : position.status === 4 ? (
          <Metric label="Result" value="No fill" note={'Returned ' + usdc(position.returned)} align="right" />
        ) : position.status === 0 ? (
          <Metric label="Entry price" value={'Round ' + clock(position.openRound)} align="right" />
        ) : (
          <Metric
            label="Est. PnL"
            value={value == null ? '—' : headlineUsdc(value)}
            tint={toneColor(tone(Number(value ?? 0)))}
            note={value == null ? 'Waiting for prices' : percent(Number(value) / collateral) + ' on collateral'}
            align="right"
            testID="position-pnl"
          />
        )}
      </View>
      <View style={styles.cardHead}>
        <View style={{ flex: 1 }}>
          {position.status === 0 ? (
            <Timer
              until={position.openRound}
              before="Entry locks in "
              after={
                now() > quoteDeadline(position.openRound, interval)
                  ? 'Waiting for collateral refund'
                  : 'Publishing CoinGecko prices'
              }
            />
          ) : position.status === 2 ? (
            <Timer until={position.closeRound} before="Exit locks in " after="Publishing CoinGecko prices" />
          ) : (
            <Txt size={12} color={color.muted}>
              {position.status === 1
                ? 'Next eligible exit ' + clock(firstExitRound(now(), interval, position.activatedAt))
                : position.status === 3 || position.status === 5
                  ? 'Exit round ' + clock(position.closeRound)
                  : 'A price was missing or under $100K volume'}
            </Txt>
          )}
        </View>
        {position.status === 1 ? (
          <Btn kind="outline" small title="Queue close" onPress={onClose} disabled={busy} testID="close-position" />
        ) : null}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={styles.more}
        testID="position-details"
      >
        <Txt size={13} weight="600" color={color.violet}>
          Prices and settlement
        </Txt>
        <MaterialIcons name={open ? 'expand-less' : 'expand-more'} size={20} color={color.violet} />
      </Pressable>
      {open ? (
        <View style={{ gap: 14 }}>
          <Legs position={position} quotes={quotes} symbolOf={symbolOf} />
          {position.status === 3 || position.status === 5 ? <Settlement position={position} /> : null}
          {link ? (
            <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(link)}>
              <Txt size={13} weight="600" color={color.violet}>
                Position account on Explorer ↗
              </Txt>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </Card>
  )
}

export default function PositionsScreen() {
  const router = useRouter()
  const config = useConfig().data
  const { address, view, positions, quotes, refreshing, refresh } = useMarket()
  const busy = useStore((state) => state.busy)
  const meta = useStore((state) => state.meta)
  const connect = useConnect()
  const transact = useTransact()
  const active = positions.filter((position) => position.status < 3).length

  async function close(position: Position) {
    if (!config || !view) return
    const interval = view.pool.interval
    const signature = await transact(
      (owner) => [
        closeIx(new PublicKey(config.program), new PublicKey(config.pool), owner, new PublicKey(position.key)),
      ],
      () => 'Close requested: exit locks at ' + clock(firstExitRound(now(), interval, position.activatedAt)),
    )
    if (!signature) return
    void notifyAtRound(
      interval,
      `${position.long ? 'Long' : 'Short'} ${position.leverage}× exit round`,
      `${position.assets.map((id) => meta[id]?.symbol ?? id).join(' · ')}: open Positions to check settlement.`,
      firstExitRound(now(), interval, position.activatedAt),
    )
  }

  return (
    <Screen
      title="Positions"
      right={<RoundPill interval={view?.pool.interval} onPress={() => router.navigate('/pool')} />}
      refreshing={refreshing}
      onRefresh={() => void refresh()}
    >
      {!address ? (
        <Empty icon="account-balance-wallet" title="Connect a wallet to see your positions.">
          <Btn title="Connect wallet" onPress={() => void connect()} busy={busy} testID="connect" />
        </Empty>
      ) : !view ? (
        <Empty icon="hourglass-empty" title="Loading positions…" />
      ) : !positions.length ? (
        <Empty icon="show-chart" title="No positions yet. Build an index and go long or short.">
          <Btn kind="outline" title="Build an index" onPress={() => router.navigate('/')} />
        </Empty>
      ) : (
        <>
          <Txt size={13} color={color.muted} testID="position-count">
            {active ? `${active} active` : `${positions.length} closed`}
          </Txt>
          {positions.map((position) => (
            <PositionCard
              key={position.key}
              position={position}
              quotes={quotes}
              interval={view.pool.interval}
              busy={busy}
              onClose={() => void close(position)}
            />
          ))}
          <Attribution />
        </>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  side: { paddingHorizontal: 10, height: 26, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  badge: {
    paddingHorizontal: 9,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  more: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: color.line,
  },
  legHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  legCell: { flex: 1.6, textAlign: 'right' },
  legNarrow: { width: 66, textAlign: 'right' },
  legTotal: { paddingTop: 8, borderTopWidth: 1, borderTopColor: color.line },
  dot: { width: 8, height: 8, borderRadius: 4 },
})
