import { PublicKey } from '@solana/web3.js'
import { useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'
import { RoundRing } from '@/components/charts'
import { Screen } from '@/components/screen'
import { Btn, Card, Chip, Metric, SectionTitle, Txt } from '@/components/ui'
import { useNow } from '@/lib/clock'
import { amount, useMarket } from '@/lib/market'
import { useConfig } from '@/lib/queries'
import { useStore } from '@/lib/store'
import { color } from '@/lib/theme'
import { useTransact } from '@/lib/transact'
import { MAX_EXPOSURE, SUPPLY_UNIT, claimRewardsIx, ensureAta, nextRound, rewardKey, stakeIx } from '@/shared/chain'
import { clock, countdown, roughUsdc, shortKey, units, usdc } from '@/shared/format'

function RoundCard({ interval }: { interval: number }) {
  const time = useNow()
  const next = nextRound(time, interval)
  return (
    <Card>
      <View style={styles.round}>
        <RoundRing progress={1 - (next - time) / interval} size={64} stroke={6} />
        <View style={{ flex: 1 }}>
          <Txt size={12} color={color.faint}>
            Next price round
          </Txt>
          <Txt size={28} weight="700" num testID="round-countdown">
            {countdown(next - time)}
          </Txt>
          <Txt size={12} color={color.muted}>
            Round {clock(next)} · every {Math.round(interval / 60)} min
          </Txt>
        </View>
      </View>
      <Txt size={13} color={color.muted}>
        Orders use the next valid CoinGecko round. A queued close uses the first valid round after the 15-minute hold.
      </Txt>
    </Card>
  )
}

export default function PoolScreen() {
  const config = useConfig().data
  const { address, view, refreshing, refresh } = useMarket()
  const busy = useStore((state) => state.busy)
  const transact = useTransact()
  const [stake, setStake] = useState('')
  const connected = Boolean(address && view)
  const stakeable = BigInt(view?.rewardUnits ?? 0)
  const staked = BigInt(view?.staked ?? 0)
  const claimable = BigInt(view?.available ?? 0)
  const unfunded = view ? BigInt(view.pool.owed) + BigInt(view.pool.commitment) - BigInt(view.cash) : 0n
  const used = unfunded > 0n ? unfunded : 0n
  const share = Math.min(100, Number((used * 10000n) / MAX_EXPOSURE) / 100)

  function move(unstake: boolean) {
    if (!config) return
    const program = new PublicKey(config.program)
    const pool = new PublicKey(config.pool)
    void transact(
      (owner) => {
        const value = amount(stake)
        if (value === 0n) throw new Error('Enter a token amount')
        if (value > (unstake ? staked : stakeable)) {
          throw new Error(unstake ? 'More than the staked amount' : 'More than the reward tokens in this wallet')
        }
        return [ensureAta(owner, owner, rewardKey(program, pool)), stakeIx(program, pool, owner, value, unstake)]
      },
      unstake ? 'Reward tokens unstaked' : 'Reward tokens staked',
    ).then((signature) => signature && setStake(''))
  }
  function claim() {
    if (!config) return
    const program = new PublicKey(config.program)
    const pool = new PublicKey(config.pool)
    void transact((owner) => [ensureAta(owner, owner), claimRewardsIx(program, pool, owner)], 'USDC claimed')
  }

  return (
    <Screen title="Pool" refreshing={refreshing} onRefresh={() => void refresh()}>
      {view ? <RoundCard interval={view.pool.interval} /> : null}
      <Card testID="pool-card">
        <SectionTitle title="Zero-seed pool" />
        <Txt size={13} color={color.muted}>
          One pool takes the other side of every index. It starts empty: realized losses fund winners&apos; profits,
          oldest claim first.
        </Txt>
        <View style={styles.metrics}>
          <Metric label="Pool cash" value={view ? usdc(view.cash) : '—'} testID="pool-cash" />
          <Metric label="Profit queued" value={view ? usdc(view.pool.owed) : '—'} />
        </View>
        <View style={styles.metrics}>
          <Metric label="Open exposure" value={view ? usdc(view.pool.commitment) : '—'} />
          <Metric
            label="Claims waiting"
            value={view ? String(view.waiting) : '—'}
            note={view?.waiting ? 'oldest first' : undefined}
          />
        </View>
        {view ? (
          <View style={{ gap: 6 }}>
            <View style={styles.between}>
              <Txt size={12} color={color.faint}>
                Unfunded exposure
              </Txt>
              <Txt size={12} color={color.muted} num>
                {roughUsdc(used)} of {units(MAX_EXPOSURE)}
              </Txt>
            </View>
            <View style={styles.meter}>
              <View style={[styles.meterFill, { width: `${share}%` }]} />
            </View>
          </View>
        ) : null}
        {view?.queue.length ? (
          <View style={{ gap: 8 }}>
            <Txt size={14} weight="700">
              Payout queue
            </Txt>
            {view.queue.map((claimRow, i) => {
              const mine = address === claimRow.owner
              return (
                <View key={claimRow.sequence} style={styles.queue}>
                  <Txt size={12} color={color.faint} style={{ width: 36 }}>
                    {i === 0 ? 'Next' : '#' + (i + 1)}
                  </Txt>
                  <Txt
                    size={13}
                    weight={mine ? '700' : '400'}
                    color={mine ? color.violet : color.muted}
                    style={{ flex: 1 }}
                  >
                    {mine ? 'You' : shortKey(claimRow.owner)}
                  </Txt>
                  <Txt size={13} weight="600" num>
                    {usdc(claimRow.remaining)}
                  </Txt>
                  <Txt size={12} color={color.faint} style={{ width: 86, textAlign: 'right' }} num>
                    {BigInt(claimRow.paid) > 0n ? roughUsdc(claimRow.paid) + ' paid' : 'waiting'}
                  </Txt>
                </View>
              )
            })}
          </View>
        ) : null}
      </Card>
      <Card testID="rewards-card">
        <SectionTitle
          title="Rewards"
          right={
            view ? (
              <Txt size={12} color={color.faint}>
                {units(view.rewardSupply)} minted
              </Txt>
            ) : null
          }
        />
        <Txt size={13} color={color.muted}>
          A realized loss mints reward tokens to the trader who took it: 1 per USDC, 2 for the part that repays waiting
          winners. Stake them to share up to 20% of later losses in USDC once every claim is covered.
        </Txt>
        <View style={styles.metrics}>
          <Metric label="In wallet" value={connected ? units(stakeable) : '—'} testID="reward-wallet" />
          <Metric label="Staked" value={connected ? units(staked) : '—'} testID="reward-staked" />
          <Metric label="Claimable" value={connected ? usdc(claimable) : '—'} />
        </View>
        <View style={styles.amount}>
          <TextInput
            accessibilityLabel="Reward token amount"
            value={stake}
            onChangeText={(text) => setStake(text.replace(',', '.').replace(/[^0-9.]/g, ''))}
            placeholder="Token amount"
            placeholderTextColor={color.faint}
            keyboardType="decimal-pad"
            style={styles.input}
            testID="stake-amount"
          />
          <Chip
            label="Max"
            disabled={!connected || (stakeable === 0n && staked === 0n)}
            onPress={() => setStake(String(Number(stakeable > 0n ? stakeable : staked) / Number(SUPPLY_UNIT)))}
            testID="stake-max"
          />
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Btn
            title="Stake"
            onPress={() => move(false)}
            disabled={busy || !connected || stakeable === 0n}
            style={{ flex: 1 }}
            testID="stake"
          />
          <Btn
            kind="outline"
            title="Unstake"
            onPress={() => move(true)}
            disabled={busy || !connected || staked === 0n}
            style={{ flex: 1 }}
            testID="unstake"
          />
        </View>
        <Btn
          kind="outline"
          title={claimable > 0n ? `Claim ${usdc(claimable)}` : 'Claim USDC'}
          onPress={claim}
          disabled={busy || !connected || claimable === 0n}
          testID="claim"
        />
        {address ? null : (
          <Txt size={12} color={color.faint}>
            Connect a wallet in the Wallet tab to stake and claim.
          </Txt>
        )}
      </Card>
    </Screen>
  )
}

const styles = StyleSheet.create({
  round: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  metrics: { flexDirection: 'row', gap: 12 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  meter: { height: 8, borderRadius: 4, backgroundColor: color.track, overflow: 'hidden' },
  meterFill: { height: 8, borderRadius: 4, backgroundColor: color.violet },
  queue: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  amount: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  input: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
    color: color.text,
    fontSize: 16,
    paddingHorizontal: 12,
  },
})
