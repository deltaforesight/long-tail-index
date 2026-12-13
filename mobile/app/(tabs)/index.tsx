import { useRouter } from 'expo-router'
import { View } from 'react-native'
import { Backtest } from '@/components/backtest'
import { IndexCard } from '@/components/index-card'
import { RoundPill, Screen } from '@/components/screen'
import { Btn, Txt } from '@/components/ui'
import { useNow } from '@/lib/clock'
import { useMarket } from '@/lib/market'
import { useHistories } from '@/lib/queries'
import { update } from '@/lib/store'
import { color } from '@/lib/theme'
import { isIndexReady } from '@/shared/index-math'

export default function TradeScreen() {
  const router = useRouter()
  const { legs, quotes, quotesFailed, view, offline, refreshing, refresh } = useMarket()
  const time = useNow(15000)
  const { histories, failed, retry } = useHistories(legs.map((leg) => leg.id))

  const ready = isIndexReady(legs)
  const open = (side: 'long' | 'short') => {
    update({ side })
    router.push('/order')
  }
  return (
    <Screen
      title="Long Tail Index"
      right={<RoundPill interval={view?.pool.interval} onPress={() => router.navigate('/pool')} />}
      refreshing={refreshing}
      onRefresh={() => void refresh()}
      footer={
        <>
          {ready ? null : (
            <Txt size={13} color={color.amber} style={{ textAlign: 'center' }}>
              {legs.length < 2 ? 'Add at least 2 assets' : 'Set weights to 100%'}
            </Txt>
          )}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Btn
              kind="short"
              icon="south-east"
              title="Short"
              onPress={() => open('short')}
              disabled={!ready}
              style={{ flex: 1 }}
              testID="go-short"
            />
            <Btn
              kind="long"
              icon="north-east"
              title="Long"
              onPress={() => open('long')}
              disabled={!ready}
              style={{ flex: 1 }}
              testID="go-long"
            />
          </View>
        </>
      }
    >
      {offline ? (
        <Txt size={14} color={color.amber} testID="offline">
          Connection unavailable. Pull down to try again.
        </Txt>
      ) : null}
      <Btn title="Build new index" icon="add" testID="build-index" onPress={() => router.push('/picker')} />
      <IndexCard quotes={quotes} histories={histories} time={time} quotesFailed={quotesFailed} />
      <Backtest legs={legs} quotes={quotes} histories={histories} failed={failed} time={time} onRetry={retry} />
    </Screen>
  )
}
