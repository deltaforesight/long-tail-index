import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { FlatList, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { Sheet } from '@/components/screen'
import { AssetMark, Attribution, Chip, Txt } from '@/components/ui'
import type { Asset } from '@/lib/api'
import { addLeg, replaceLeg } from '@/lib/index-ops'
import { useConfig, useSearch, useTheme } from '@/lib/queries'
import { remember, setLegs, useStore } from '@/lib/store'
import { color, legColors, toneColor } from '@/lib/theme'
import { PRESET } from '@/shared/chain'
import { percent, price, tone, volume } from '@/shared/format'

export default function PickerScreen() {
  const router = useRouter()
  const params = useLocalSearchParams<{ replace?: string }>()
  const config = useConfig().data
  const legs = useStore((state) => state.legs)
  const meta = useStore((state) => state.meta)
  // A full index can only swap an asset; the last one is offered first.
  const [replacing, setReplacing] = useState(params.replace || (legs.length === 5 ? legs[legs.length - 1].id : ''))
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const demo = PRESET.filter((asset) => !legs.some((leg) => leg.id === asset.id)).map((asset) => ({
    ...asset,
    ...meta[asset.id],
  }))
  const [theme, setTheme] = useState(demo.length ? '' : (config?.themes[0]?.id ?? ''))
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 250)
    return () => clearTimeout(timer)
  }, [text])
  const search = useSearch(query)
  const themed = useTheme(query.length >= 2 ? '' : theme)
  const searching = query.length >= 2
  const source = searching ? search : themed
  const list: Asset[] = searching ? (search.data ?? []) : theme ? (themed.data ?? []) : demo
  const message = searching
    ? search.isLoading
      ? 'Searching CoinGecko…'
      : search.isError
        ? 'Search unavailable'
        : !list.length
          ? 'No results'
          : ''
    : theme
      ? themed.isLoading
        ? 'Loading from CoinGecko…'
        : themed.isError
          ? String(themed.error?.message ?? 'Connection unavailable')
          : !list.length
            ? 'No assets in this theme right now'
            : ''
      : ''
  const current = new Set(legs.map((leg) => leg.id))

  function pick(asset: Asset) {
    remember([asset])
    setLegs(replacing ? replaceLeg(legs, replacing, asset) : addLeg(legs, asset))
    router.back()
  }

  return (
    <Sheet title={replacing ? 'Replace asset' : 'Add asset'} scroll={false}>
      <View style={styles.top}>
        {replacing ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            <Txt size={13} color={color.muted} style={{ alignSelf: 'center' }}>
              Replace
            </Txt>
            {legs.map((leg) => (
              <Chip
                key={leg.id}
                label={leg.symbol}
                selected={leg.id === replacing}
                onPress={() => setReplacing(leg.id)}
              />
            ))}
          </ScrollView>
        ) : null}
        <TextInput
          accessibilityLabel="Search CoinGecko"
          value={text}
          onChangeText={setText}
          placeholder="Search 17,000+ assets on CoinGecko"
          placeholderTextColor={color.faint}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          style={styles.search}
          testID="search"
        />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {[{ id: '', label: 'Demo assets' }, ...(config?.themes ?? [])].map((item) => (
            <Chip
              key={item.id || 'demo'}
              label={item.label}
              selected={!searching && theme === item.id}
              onPress={() => {
                setText('')
                setQuery('')
                setTheme(item.id)
              }}
              testID={`picker-theme-${item.id || 'demo'}`}
            />
          ))}
        </ScrollView>
      </View>
      <FlatList
        data={message ? [] : list}
        keyExtractor={(asset) => asset.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.list}
        refreshing={source.isRefetching}
        ListEmptyComponent={
          <Txt size={14} color={color.muted} style={{ textAlign: 'center', paddingVertical: 28 }}>
            {message || 'Every demo asset is already in the index. Pick a theme or search.'}
          </Txt>
        }
        ListFooterComponent={<Attribution />}
        renderItem={({ item: asset }) => {
          const low = asset.volume != null && asset.liquid === false
          const taken = current.has(asset.id)
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${asset.symbol} · ${asset.name}`}
              disabled={taken || low}
              onPress={() => pick(asset)}
              android_ripple={{ color: '#ffffff14' }}
              style={[styles.option, { opacity: taken || low ? 0.5 : 1 }]}
              testID={`option-${asset.id}`}
            >
              <AssetMark symbol={asset.symbol} image={asset.image ?? meta[asset.id]?.image} tint={legColors[0]} />
              <View style={{ flex: 1 }}>
                <Txt size={15} weight="700" numberOfLines={1}>
                  {asset.symbol}
                </Txt>
                <Txt size={12} color={color.muted} numberOfLines={1}>
                  {asset.name}
                  {asset.volume ? ` · ${volume(asset.volume)} vol` : ''}
                </Txt>
              </View>
              {asset.usd != null ? (
                <View style={{ alignItems: 'flex-end' }}>
                  <Txt size={14} weight="600" num>
                    {price(asset.usd)}
                  </Txt>
                  <Txt
                    size={12}
                    num
                    color={
                      toneColor(tone(asset.change ?? 0)) === color.text
                        ? color.muted
                        : toneColor(tone(asset.change ?? 0))
                    }
                  >
                    {asset.change == null ? '' : percent(asset.change / 100)}
                  </Txt>
                </View>
              ) : null}
              <Txt
                size={12}
                weight="700"
                color={taken || low ? color.faint : color.violet}
                style={{ width: 64, textAlign: 'right' }}
              >
                {taken ? 'In index' : low ? 'Low volume' : replacing ? 'Swap' : 'Add'}
              </Txt>
            </Pressable>
          )
        }}
      />
    </Sheet>
  )
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: 16, gap: 10, paddingBottom: 8 },
  chips: { gap: 8 },
  search: {
    height: 48,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
    color: color.text,
    fontSize: 16,
    paddingHorizontal: 14,
  },
  list: { paddingHorizontal: 16, paddingBottom: 28 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
})
