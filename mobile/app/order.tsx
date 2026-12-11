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
  MARGIN_MAX,
  MARGIN_MIN,
  SUPPLY_UNIT,
  ensureAta,
  maxProfit,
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
  const issue = orderIssue({ legs, quotes, margin: collateral, view, connected, time })
  const move = leverage === 1 ? '100%' : '50%'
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
      `${long ? 'Long' : 'Short'} ${leverage}× entry prices locked`,
      `${basket}: your position is open. Tap to follow it.`,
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
      <Segmented
        options={[
          { key: 1, label: '1× leverage' },
          { key: 2, label: '2× leverage' },
        ]}
        value={leverage}
        onChange={(key) => update({ leverage: key })}
        testID="leverage"
      />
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
            disabled={!connected || available < SUPPLY_UNIT}
            onPress={() =>
              update({ margin: String(Number(available < MARGIN_MAX ? available : MARGIN_MAX) / Number(SUPPLY_UNIT)) })
            }
            testID="margin-max"
          />
        </View>
      </Card>
      <Card>
        <PayoffChart long={long} leverage={leverage} />
        <Row label="Position size" value={usdc(collateral * BigInt(leverage))} />
        <Row
          label="Max loss"
          value={signedUsdc(-collateral)}
          tint={color.rose}
          note={`if the index ${long ? 'falls' : 'rises'} ${move}`}
        />
        <Row
          label="Max profit"
          value={signedUsdc(maxProfit(collateral))}
          tint={color.mint}
          note={`if it ${long ? 'rises' : 'falls'} ${move} · pool keeps 10% of gains`}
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
  chips: { flexDirection: 'row', gap: 8 },
})
