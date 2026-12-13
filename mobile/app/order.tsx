import { PublicKey } from '@solana/web3.js'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'
import { PayoffChart } from '@/components/charts'
import { Sheet } from '@/components/screen'
import { Attribution, Btn, Card, Chip, Row, Segmented, Txt } from '@/components/ui'
import { requestFunds, explorerUrl } from '@/lib/api'
import { now, useNow } from '@/lib/clock'
import { RENT_PER_ORDER, amount, orderIssue, useMarket } from '@/lib/market'
import { notifyAtRound } from '@/lib/notify'
import { useConfig } from '@/lib/queries'
import { update, useStore } from '@/lib/store'
import { color } from '@/lib/theme'
import { toast } from '@/lib/toast'
import { useConnect, useTransact } from '@/lib/transact'
import {
  LEVERAGE_OPTIONS,
  STANDARD_LEVERAGE,
  lossMove,
  profitMove,
  MARGIN_MIN,
  SUPPLY_UNIT,
  ensureAta,
  maxProfit,
  maxOrderMargin,
  nextRound,
  openIx,
  positionKey,
} from '@/shared/chain'
import { clock, countdown, number, roughUsdc, signedUsdc, usdc } from '@/shared/format'

// A random u64 for the position's address, without BigUint64Array (not in every JavaScript engine).
function randomNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return bytes.reduce((value, byte) => (value << 8n) | BigInt(byte), 0n)
}

export default function OrderScreen() {
  const router = useRouter()
  const config = useConfig().data
  const { address, legs, quotes, view } = useMarket()
  const side = useStore((state) => state.side)
  const leverage = useStore((state) => state.leverage)
  const margin = useStore((state) => state.margin)
  const busy = useStore((state) => state.busy)
  const [funding, setFunding] = useState(false)
  const time = useNow()
  const connect = useConnect()
  const transact = useTransact()

  const long = side === 'long'
  const collateral = amount(margin)
  const connected = Boolean(address)
  const available = BigInt(view?.units ?? 0)
  const limit = view ? maxOrderMargin(available, leverage, view.cash, view.pool.owed, view.pool.commitment) : 0n
  const issue = orderIssue({ legs, quotes, margin: collateral, leverage, view, connected, time })
  const spare = view ? BigInt(view.cash) - BigInt(view.pool.owed) : 0n
  const round = view ? nextRound(time, view.pool.interval) : 0
  const needsFunds = connected && Boolean(view) && (available < MARGIN_MIN || view!.lamports < RENT_PER_ORDER)
  const label = busy
    ? 'Confirming…'
    : !connected
      ? 'Connect wallet'
      : !view
        ? 'Loading balance…'
        : issue || `Open ${long ? 'long' : 'short'}`

  async function fund() {
    if (!address || funding) return
    setFunding(true)
    try {
      const drip = await requestFunds(address)
      const parts = [BigInt(drip.usdc) > 0n ? usdc(drip.usdc) : '', drip.sol ? number(drip.sol / 1e9) + ' SOL' : '']
      toast(`Test funds received: ${parts.filter(Boolean).join(' and ')}`, { link: explorerUrl('tx', drip.signature) })
    } catch (error) {
      toast(String((error as Error).message), { error: true })
    } finally {
      setFunding(false)
    }
  }

  async function submit() {
    if (!connected) {
      await connect()
      return
    }
    if (!config || !view || issue) return
    const program = new PublicKey(config.program)
    const pool = new PublicKey(config.pool)
    const interval = view.pool.interval
    const signature = await transact(
      (owner) => {
        const nonce = randomNonce()
        return [
          ensureAta(owner, positionKey(program, pool, owner, nonce)),
          openIx(program, pool, owner, {
            nonce,
            margin: collateral,
            leverage,
            long,
            legs: legs.map(({ id, weight }) => ({ id, weight })),
          }),
        ]
      },
      () => `Order submitted: entry locks at ${clock(nextRound(now(), interval))}`,
    )
    if (!signature) return
    const basket = legs.map((leg) => leg.symbol).join(' · ')
    void notifyAtRound(
      interval,
      `${long ? 'Long' : 'Short'} ${leverage}× entry round`,
      `${basket}: open Positions to check the fill.`,
    )
    router.back()
    router.navigate('/positions')
  }

  return (
    <Sheet
      title="Open a position"
      footer={
        <>
          <Btn
            kind={connected && view && !issue ? (long ? 'long' : 'short') : 'primary'}
            title={label}
            onPress={() => void submit()}
            disabled={busy || !config || (connected && (!view || Boolean(issue)))}
            busy={busy}
            testID="submit-order"
          />
          {needsFunds && config?.faucet ? (
            <Btn
              kind="outline"
              title={funding ? 'Sending test funds…' : 'Get test funds'}
              onPress={() => void fund()}
              busy={funding}
              testID="fund"
            />
          ) : null}
        </>
      }
    >
      <Txt size={13} color={color.muted} testID="order-basket">
        {legs.map((leg) => `${leg.symbol} ${number(leg.weight / 100)}%`).join(' · ')}
      </Txt>
      <Segmented
        options={[
          { key: 'long', label: 'Long', tint: color.mint, ink: color.mintInk },
          { key: 'short', label: 'Short', tint: color.rose, ink: color.roseInk },
        ]}
        value={side}
        onChange={(key) => update({ side: key })}
        testID="side"
      />
      <Txt size={14} weight="600">
        Leverage
      </Txt>
      <View style={styles.chips}>
        {LEVERAGE_OPTIONS.map((value) => (
          <Chip
            key={value}
            label={number(value) + '×'}
            selected={value === leverage}
            onPress={() => update({ leverage: value })}
            testID={`leverage-${value}`}
          />
        ))}
      </View>
      <Txt size={12} color={color.muted}>
        Above 10×, use a basket of BTC, ETH and SOL.
      </Txt>
      <Card>
        <View style={styles.between}>
          <Txt size={14} color={color.muted}>
            Collateral
          </Txt>
          <Txt size={13} color={color.faint} testID="balance">
            Balance {connected && view ? usdc(available) : '—'}
          </Txt>
        </View>
        <View style={styles.amount}>
          <TextInput
            accessibilityLabel="Collateral in USDC"
            value={margin}
            onChangeText={(text) => update({ margin: text.replace(',', '.').replace(/[^0-9.]/g, '') })}
            keyboardType="decimal-pad"
            selectTextOnFocus
            maxLength={10}
            style={styles.input}
            testID="margin"
          />
          <Txt size={16} weight="700" color={color.muted}>
            USDC
          </Txt>
        </View>
        <View style={styles.chips}>
          {['1', '5', '10'].map((value) => (
            <Chip
              key={value}
              label={value}
              selected={margin === value}
              onPress={() => update({ margin: value })}
              testID={`margin-${value}`}
            />
          ))}
          <Chip
            label="Max"
            disabled={!connected || limit < SUPPLY_UNIT}
            onPress={() => update({ margin: String(Number(limit) / Number(SUPPLY_UNIT)) })}
            testID="margin-max"
          />
        </View>
      </Card>
      <Card>
        <PayoffChart long={long} leverage={leverage} />
        <Row label="Minimum hold" value="15 minutes" note="Queue a close once your position opens" />
        <Row label="Position size" value={usdc(collateral * BigInt(leverage))} />
        <Row
          label={leverage > STANDARD_LEVERAGE ? 'Loss at liquidation' : 'Max loss'}
          value={signedUsdc(-collateral)}
          tint={color.rose}
          note={`if the index ${long ? 'falls' : 'rises'} ${number(lossMove(leverage) * 100)}%`}
        />
        <Row
          label="Max profit"
          value={signedUsdc(maxProfit(collateral, leverage))}
          tint={color.mint}
          note={`if it ${long ? 'rises' : 'falls'} ${number(profitMove(leverage) * 100)}% · after 10% profit share`}
        />
        {view ? (
          <Row
            label="Profit payout"
            value={
              spare < 0n
                ? `${roughUsdc(-spare)} queued ahead`
                : spare > 0n
                  ? `${roughUsdc(spare)} ready now`
                  : 'Pool is empty'
            }
            tint={spare < 0n ? color.amber : color.text}
            note={
              spare > 0n
                ? 'Paid from pool cash, first in, first out'
                : 'Profit waits for later realized losses, first in, first out'
            }
          />
        ) : null}
        {view ? (
          <Row label="Entry price" value={`Round ${clock(round)}`} note={`locks in ${countdown(round - time)}`} />
        ) : null}
      </Card>
      <Attribution />
    </Sheet>
  )
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  amount: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  input: {
    flex: 1,
    minWidth: 0,
    color: color.text,
    fontSize: 34,
    fontWeight: '700',
    padding: 0,
    fontVariant: ['tabular-nums'],
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
})
