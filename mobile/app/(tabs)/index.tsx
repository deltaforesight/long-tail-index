import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { Backtest } from '@/components/backtest'
import { IndexCard } from '@/components/index-card'
import { RoundPill, Screen } from '@/components/screen'
import { Btn, Chip, Txt } from '@/components/ui'
import { api, type Asset, type Theme } from '@/lib/api'
import { useNow } from '@/lib/clock'
import { indexFromList, totalWeight } from '@/lib/index-ops'
import { useMarket } from '@/lib/market'
import { useConfig, useHistories } from '@/lib/queries'
import { remember, setLegs, update } from '@/lib/store'
import { color } from '@/lib/theme'
import { toast } from '@/lib/toast'
import { PRESET } from '@/shared/chain'

// SKR, the Seeker's own token, with the Solana assets a Seeker owner is likely to hold.
const SEEKER = [
  { id: 'seeker', symbol: 'SKR', name: 'Seeker', weight: 4000 },
  { id: 'solana', symbol: 'SOL', name: 'Solana', weight: 3000 },
  { id: 'jupiter-exchange-solana', symbol: 'JUP', name: 'Jupiter', weight: 1500 },
  { id: 'bonk', symbol: 'BONK', name: 'Bonk', weight: 1500 },
]

export default function TradeScreen() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const config = useConfig()
  const { legs, quotes, quotesFailed, view, offline, refreshing, refresh } = useMarket()
  const time = useNow(15000)
  const [loadingTheme, setLoadingTheme] = useState('')
  const { histories, failed, retry } = useHistories(legs.map((leg) => leg.id))

  // One tap builds an equal-weight index from the first five liquid assets of a CoinGecko category or ranking.
  async function startFrom(theme: Theme) {
    setLoadingTheme(theme.id)
    try {
      const list = await queryClient.fetchQuery({
        queryKey: ['theme', theme.id],
        queryFn: () => api<Asset[]>('/api/theme', { id: theme.id }),
        staleTime: 60_000,
      })
      const next = indexFromList(list)
      if (!next) throw new Error('Not enough liquid assets in this theme right now')
      remember(list.filter((asset) => next.some((leg) => leg.id === asset.id)))
      setLegs(next)
      toast(`${theme.label}: top ${next.length} ${theme.by}, equal weight`)
    } catch (error) {
      toast(String((error as Error).message), { error: true })
    } finally {
      setLoadingTheme('')
    }
  }

  const ready = legs.length >= 2 && totalWeight(legs) === 10000 && legs.every((leg) => leg.weight >= 1)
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
      <View style={{ gap: 6 }}>
        <Txt size={12} color={color.faint}>
          Start from a CoinGecko theme
        </Txt>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          <Chip label="Demo" onPress={() => setLegs(PRESET.map((asset) => ({ ...asset })))} testID="theme-demo" />
          <Chip label="Seeker" onPress={() => setLegs(SEEKER.map((asset) => ({ ...asset })))} testID="theme-seeker" />
          {(config.data?.themes ?? []).map((theme) => (
            <Chip
              key={theme.id}
              label={theme.label}
              onPress={() => void startFrom(theme)}
              disabled={loadingTheme !== ''}
              selected={loadingTheme === theme.id}
              testID={`theme-${theme.id}`}
            />
          ))}
        </ScrollView>
      </View>
      <IndexCard quotes={quotes} histories={histories} time={time} quotesFailed={quotesFailed} />
      <Backtest legs={legs} quotes={quotes} histories={histories} failed={failed} time={time} onRetry={retry} />
    </Screen>
  )
}
