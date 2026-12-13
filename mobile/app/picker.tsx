import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { BackHandler, FlatList, Keyboard, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { Sheet } from '@/components/screen'
import { AssetMark, Attribution, Btn, Chip, Segmented, Txt } from '@/components/ui'
import type { Asset, Leg } from '@/lib/api'
import { useAssetDetails, useConfig, useSearch, useTheme } from '@/lib/queries'
import { remember, setLegs, useStore } from '@/lib/store'
import { color, legColors } from '@/lib/theme'
import { MAJORS_INDEX, PRESET } from '@/shared/chain'
import { number } from '@/shared/format'
import {
  equalIndexWeights,
  indexFromTheme,
  isIndexReady,
  parseWeightPercent,
  proportionalWeights,
  SEEKER_INDEX,
  totalWeight,
} from '@/shared/index-math'

const SEEKER_THEME = 'seeker-index'
const MAJORS_THEME = 'majors-index'
const toInputs = (legs: Leg[]) => Object.fromEntries(legs.map((leg) => [leg.id, String(leg.weight / 100)]))
const equalAllocation = (legs: Leg[]) => equalIndexWeights(legs).every((leg, i) => leg.weight === legs[i].weight)

export default function PickerScreen() {
  const router = useRouter()
  const { edit } = useLocalSearchParams<{ edit?: string }>()
  const config = useConfig().data
  const activeIndex = useStore((state) => state.legs)
  const meta = useStore((state) => state.meta)
  const initial = edit ? activeIndex : []
  const [selected, setSelected] = useState<Asset[]>(() => initial.map((leg) => ({ ...meta[leg.id], ...leg })))
  const [inputs, setInputs] = useState(() => toInputs(initial))
  const [mode, setMode] = useState<'equal' | 'custom'>(() => (equalAllocation(initial) ? 'equal' : 'custom'))
  const [step, setStep] = useState<'assets' | 'weights'>('assets')
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [theme, setTheme] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 250)
    return () => clearTimeout(timer)
  }, [text])

  const backToAssets = useCallback(() => {
    Keyboard.dismiss()
    setStep('assets')
  }, [])
  useFocusEffect(
    useCallback(() => {
      if (step === 'assets') return
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        backToAssets()
        return true
      })
      return () => subscription.remove()
    }, [backToAssets, step]),
  )

  const searching = text.trim().length >= 2
  const browseRemote = !searching && Boolean(theme) && theme !== SEEKER_THEME && theme !== MAJORS_THEME
  const search = useSearch(searching ? query : '')
  const themed = useTheme(browseRemote ? theme : '')
  const preset = theme === SEEKER_THEME ? SEEKER_INDEX : theme === MAJORS_THEME ? MAJORS_INDEX : PRESET
  useAssetDetails(searching || browseRemote ? [] : preset.map((asset) => asset.id))
  const source = searching ? search : themed
  const list: Asset[] =
    searching || browseRemote ? (source.data ?? []) : preset.map((asset) => ({ ...asset, ...meta[asset.id] }))
  const loading = searching ? query !== text.trim() || search.isLoading : browseRemote && themed.isLoading
  const message = loading
    ? searching
      ? 'Searching CoinGecko…'
      : 'Loading from CoinGecko…'
    : (searching || browseRemote) && source.isError
      ? searching
        ? 'Search unavailable'
        : 'Could not load this theme'
      : list.length === 0
        ? 'No assets found'
        : ''

  const ids = new Set(selected.map((asset) => asset.id))
  const canContinue = selected.length >= 2 && selected.length <= 5
  const weighted =
    mode === 'equal'
      ? equalIndexWeights(selected)
      : selected.map(({ id, symbol, name }) => ({
          id,
          symbol,
          name,
          weight: parseWeightPercent(Object.hasOwn(inputs, id) ? inputs[id] : ''),
        }))
  const total = totalWeight(weighted)
  const ready = isIndexReady(weighted)
  const caps = selected.map((asset) => asset.cap ?? meta[asset.id]?.cap ?? 0)
  const canUseCaps = caps.length >= 2 && caps.every((cap) => cap > 0)
  const suggested = browseRemote ? indexFromTheme(list) : preset

  function toggle(asset: Asset) {
    setSelected((current) =>
      current.some((leg) => leg.id === asset.id)
        ? current.filter((leg) => leg.id !== asset.id)
        : current.length === 5
          ? current
          : [...current, asset],
    )
  }

  function next() {
    if (!canContinue) return
    if (selected.length !== Object.keys(inputs).length || selected.some((asset) => !Object.hasOwn(inputs, asset.id))) {
      setMode('equal')
      setInputs(toInputs(equalIndexWeights(selected)))
    }
    Keyboard.dismiss()
    setStep('weights')
  }

  function usePreset() {
    if (!isIndexReady(suggested) || message) return
    setSelected(suggested.map((leg) => ({ ...meta[leg.id], ...list.find((asset) => asset.id === leg.id), ...leg })))
    setInputs(toInputs(suggested))
    setMode(equalAllocation(suggested) ? 'equal' : 'custom')
    Keyboard.dismiss()
    setStep('weights')
  }

  function setWeightMode(value: 'equal' | 'custom') {
    if (mode === value) return
    setInputs(toInputs(equalIndexWeights(selected)))
    setMode(value)
  }

  function rebalance(amounts: number[]) {
    const weights = proportionalWeights(amounts)
    setInputs(toInputs(weighted.map((leg, i) => ({ ...leg, weight: weights[i] }))))
    setMode('custom')
  }

  function apply() {
    if (!ready) return
    remember(selected)
    setLegs(weighted)
    router.back()
  }

  if (step === 'weights') {
    return (
      <Sheet
        title="Set weights"
        onBack={backToAssets}
        footer={<Btn title="Use this index" disabled={!ready} onPress={apply} testID="apply-index" />}
      >
        <Txt size={13} color={color.muted}>
          Step 2 of 2
        </Txt>
        <View style={styles.bar}>
          {weighted.map((leg, i) =>
            leg.weight > 0 ? (
              <View key={leg.id} style={{ flex: leg.weight, backgroundColor: legColors[i % legColors.length] }} />
            ) : null,
          )}
          {total < 10000 ? <View style={{ flex: 10000 - total }} /> : null}
        </View>
        <Segmented
          options={[
            { key: 'equal', label: 'Equal', tint: color.violet, ink: color.violetInk },
            { key: 'custom', label: 'Custom', tint: color.violet, ink: color.violetInk },
          ]}
          value={mode}
          onChange={setWeightMode}
          testID="weight-mode"
        />
        {weighted.map((leg, i) => (
          <View key={leg.id} style={styles.option}>
            <AssetMark symbol={leg.symbol} image={selected[i].image ?? meta[leg.id]?.image} tint={legColors[i]} />
            <Txt weight="700" style={{ flex: 1 }}>
              {leg.symbol}
            </Txt>
            <View style={[styles.weight, mode === 'custom' && styles.weightField]}>
              {mode === 'custom' ? (
                <TextInput
                  value={Object.hasOwn(inputs, leg.id) ? inputs[leg.id] : ''}
                  onChangeText={(value) => setInputs((current) => ({ ...current, [leg.id]: value }))}
                  accessibilityLabel={`${leg.symbol} weight`}
                  keyboardType="decimal-pad"
                  selectTextOnFocus
                  maxLength={6}
                  style={[styles.input, styles.weightInput]}
                  testID={`builder-weight-${leg.id}`}
                />
              ) : (
                <Txt size={16} weight="700" num>
                  {number(leg.weight / 100)}
                </Txt>
              )}
              <Txt color={color.muted}>%</Txt>
            </View>
          </View>
        ))}
        <View style={styles.total}>
          <Txt color={color.muted}>Total</Txt>
          <Txt size={16} weight="700" color={ready ? color.mint : color.amber} num testID="builder-total">
            {number(total / 100)}%
          </Txt>
        </View>
        {!ready ? (
          <Txt size={13} color={color.amber} testID="weight-error">
            {weighted.some((leg) => !leg.weight)
              ? 'Enter a weight from 0.01% to 100% for each asset.'
              : 'Your weights must add up to 100%.'}
          </Txt>
        ) : null}
        {mode === 'custom' ? (
          <View style={styles.chips}>
            {!ready && weighted.every((leg) => leg.weight > 0) ? (
              <Chip label="Fit to 100%" onPress={() => rebalance(weighted.map((leg) => leg.weight))} />
            ) : null}
            {canUseCaps ? <Chip label="By market cap" onPress={() => rebalance(caps)} /> : null}
          </View>
        ) : null}
      </Sheet>
    )
  }

  return (
    <Sheet
      title="Choose assets"
      scroll={false}
      footer={
        <>
          <Txt size={13} color={color.muted} testID="builder-selected-count" accessibilityLiveRegion="polite">
            {selected.length} selected
          </Txt>
          <Btn title="Next: Set weights" disabled={!canContinue} onPress={next} testID="builder-next" />
        </>
      }
    >
      <View style={styles.top}>
        <Txt size={13} color={color.muted}>
          Step 1 of 2
        </Txt>
        <Txt size={17} weight="700">
          Pick 2–5 assets
        </Txt>
        <TextInput
          accessibilityLabel="Search assets"
          value={text}
          onChangeText={setText}
          placeholder="Search CoinGecko assets"
          placeholderTextColor={color.faint}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          maxLength={70}
          style={[styles.search, styles.input]}
          testID="builder-search"
        />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {[
            { id: '', label: 'Example' },
            { id: SEEKER_THEME, label: 'Seeker' },
            { id: MAJORS_THEME, label: 'BTC + ETH' },
            ...(config?.themes ?? []),
          ].map((item) => (
            <Chip
              key={item.id || 'example'}
              label={item.label}
              selected={!searching && theme === item.id}
              onPress={() => {
                setText('')
                setQuery('')
                setTheme(item.id)
              }}
              testID={`picker-theme-${item.id || 'example'}`}
            />
          ))}
        </ScrollView>
        {!searching && !message && isIndexReady(suggested) ? (
          <Btn
            title="Use this preset"
            kind="ghost"
            small
            onPress={usePreset}
            testID="use-preset"
            style={styles.preset}
          />
        ) : null}
        {selected.length ? (
          <View accessibilityLabel="Selected assets" style={styles.selected}>
            {selected.map((asset) => (
              <Chip
                key={asset.id}
                label={asset.symbol}
                icon="close"
                selected
                onPress={() => toggle(asset)}
                testID={`selected-${asset.id}`}
              />
            ))}
          </View>
        ) : null}
      </View>
      <FlatList
        data={message ? [] : list}
        keyExtractor={(asset) => asset.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          <Txt color={color.muted} style={styles.message}>
            {message}
          </Txt>
        }
        ListFooterComponent={<Attribution />}
        renderItem={({ item: asset }) => {
          const checked = ids.has(asset.id)
          const low = asset.volume != null && asset.liquid === false
          const disabled = !checked && (low || selected.length === 5)
          const i = selected.findIndex((leg) => leg.id === asset.id)
          return (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel={`${asset.symbol} · ${asset.name}`}
              accessibilityState={{ checked, disabled }}
              disabled={disabled}
              onPress={() => toggle(asset)}
              android_ripple={{ color: '#ffffff14' }}
              style={[styles.option, disabled && styles.disabled]}
              testID={`option-${asset.id}`}
            >
              <AssetMark
                symbol={asset.symbol}
                image={asset.image ?? meta[asset.id]?.image}
                tint={legColors[Math.max(i, 0)]}
              />
              <View style={{ flex: 1 }}>
                <Txt weight="700" numberOfLines={1}>
                  {asset.symbol}
                </Txt>
                <Txt size={12} color={color.muted} numberOfLines={1}>
                  {asset.name}
                </Txt>
              </View>
              {low && !checked ? (
                <Txt size={12} color={color.faint}>
                  Low volume
                </Txt>
              ) : null}
              <MaterialIcons
                name={checked ? 'check-box' : 'check-box-outline-blank'}
                color={checked ? color.violet : color.muted}
                size={23}
              />
            </Pressable>
          )
        }}
      />
    </Sheet>
  )
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: 16, gap: 6, paddingBottom: 8 },
  chips: { flexDirection: 'row', gap: 6 },
  selected: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  preset: { alignSelf: 'flex-start' },
  input: { color: color.text, fontSize: 16 },
  search: {
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
    paddingHorizontal: 14,
  },
  list: { paddingHorizontal: 16, paddingBottom: 14 },
  message: { textAlign: 'center', paddingVertical: 20 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  disabled: { opacity: 0.45 },
  bar: { flexDirection: 'row', height: 14, backgroundColor: color.track, borderRadius: 6, overflow: 'hidden', gap: 2 },
  weight: {
    height: 42,
    minWidth: 86,
    paddingHorizontal: 9,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 3,
  },
  weightField: { borderRadius: 9, borderWidth: 1, borderColor: color.lineStrong },
  weightInput: { width: 60, height: 40, padding: 0, textAlign: 'right', fontWeight: '700' },
  total: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
})
