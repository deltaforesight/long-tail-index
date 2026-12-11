import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { Image } from 'expo-image'
import { useState, type ComponentProps, type PropsWithChildren, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextProps,
  type ViewStyle,
} from 'react-native'
import { tap } from '@/lib/haptics'
import { color } from '@/lib/theme'

export type IconName = ComponentProps<typeof MaterialIcons>['name']

type TxtProps = TextProps & {
  size?: number
  weight?: '400' | '500' | '600' | '700'
  color?: string
  num?: boolean // figures that should line up
}
export function Txt({ size = 15, weight = '400', color: ink = color.text, num, style, ...rest }: TxtProps) {
  return (
    <Text
      maxFontSizeMultiplier={1.25}
      {...rest}
      style={[
        { color: ink, fontSize: size, fontWeight: weight, lineHeight: Math.round(size * 1.38) },
        num && styles.num,
        style,
      ]}
    />
  )
}

export function Card({
  children,
  style,
  testID,
}: PropsWithChildren<{ style?: StyleProp<ViewStyle>; testID?: string }>) {
  return (
    <View style={[styles.card, style]} testID={testID}>
      {children}
    </View>
  )
}

export function SectionTitle({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <View style={styles.sectionTitle}>
      <Txt size={17} weight="700">
        {title}
      </Txt>
      {right}
    </View>
  )
}

type Kind = 'primary' | 'long' | 'short' | 'outline' | 'ghost'
const kinds: Record<Kind, { background: string; ink: string; border: string }> = {
  primary: { background: color.violet, ink: color.violetInk, border: color.violet },
  long: { background: color.mint, ink: color.mintInk, border: color.mint },
  short: { background: color.rose, ink: color.roseInk, border: color.rose },
  outline: { background: 'transparent', ink: color.text, border: color.lineStrong },
  ghost: { background: 'transparent', ink: color.violet, border: 'transparent' },
}
export function Btn({
  title,
  onPress,
  kind = 'primary',
  disabled = false,
  busy = false,
  small = false,
  icon,
  style,
  testID,
}: {
  title: string
  onPress: () => void
  kind?: Kind
  disabled?: boolean
  busy?: boolean
  small?: boolean
  icon?: IconName
  style?: StyleProp<ViewStyle>
  testID?: string
}) {
  const look = kinds[kind]
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy }}
      disabled={disabled || busy}
      onPress={() => {
        tap()
        onPress()
      }}
      android_ripple={{ color: '#ffffff22' }}
      testID={testID}
      style={[
        styles.button,
        small && styles.buttonSmall,
        { backgroundColor: look.background, borderColor: look.border, opacity: disabled ? 0.45 : 1 },
        style,
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={look.ink} /> : null}
      {icon && !busy ? <MaterialIcons name={icon} size={small ? 16 : 18} color={look.ink} /> : null}
      <Txt size={small ? 13 : 16} weight="700" color={look.ink} numberOfLines={1}>
        {title}
      </Txt>
    </Pressable>
  )
}

export function IconBtn({
  icon,
  label,
  onPress,
  disabled = false,
  tint = color.muted,
  size = 22,
  testID,
}: {
  icon: IconName
  label: string
  onPress: () => void
  disabled?: boolean
  tint?: string
  size?: number
  testID?: string
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={8}
      onPress={() => {
        tap()
        onPress()
      }}
      android_ripple={{ color: '#ffffff22', borderless: true, radius: 22 }}
      testID={testID}
      style={[styles.iconButton, { opacity: disabled ? 0.35 : 1 }]}
    >
      <MaterialIcons name={icon} size={size} color={tint} />
    </Pressable>
  )
}

export function Chip({
  label,
  onPress,
  selected = false,
  disabled = false,
  icon,
  testID,
}: {
  label: string
  onPress: () => void
  selected?: boolean
  disabled?: boolean
  icon?: IconName
  testID?: string
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={() => {
        tap()
        onPress()
      }}
      android_ripple={{ color: '#ffffff22' }}
      testID={testID}
      style={[styles.chip, selected && styles.chipSelected, { opacity: disabled ? 0.45 : 1 }]}
    >
      {icon ? <MaterialIcons name={icon} size={15} color={selected ? color.violet : color.muted} /> : null}
      <Txt size={13} weight="600" color={selected ? color.violet : color.text}>
        {label}
      </Txt>
    </Pressable>
  )
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  testID,
}: {
  options: { key: T; label: string; tint?: string; ink?: string }[]
  value: T
  onChange: (key: T) => void
  testID?: string
}) {
  return (
    <View style={styles.segmented}>
      {options.map((option) => {
        const selected = option.key === value
        return (
          <Pressable
            key={String(option.key)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => {
              tap()
              onChange(option.key)
            }}
            testID={testID ? `${testID}-${option.key}` : undefined}
            style={[styles.segment, selected && { backgroundColor: option.tint ?? color.raised }]}
          >
            <Txt size={14} weight="700" color={selected ? (option.ink ?? color.text) : color.muted}>
              {option.label}
            </Txt>
          </Pressable>
        )
      })}
    </View>
  )
}

export function Metric({
  label,
  value,
  note,
  tint = color.text,
  align = 'left',
  testID,
}: {
  label: string
  value: string
  note?: string
  tint?: string
  align?: 'left' | 'right'
  testID?: string
}) {
  const textAlign = align
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Txt size={12} color={color.faint} style={{ textAlign }}>
        {label}
      </Txt>
      <Txt size={16} weight="700" color={tint} num style={{ textAlign }} testID={testID}>
        {value}
      </Txt>
      {note ? (
        <Txt size={12} color={color.muted} style={{ textAlign }}>
          {note}
        </Txt>
      ) : null}
    </View>
  )
}

export function Row({
  label,
  value,
  tint = color.text,
  note,
}: {
  label: string
  value: string
  tint?: string
  note?: string
}) {
  return (
    <View style={styles.row}>
      <Txt size={14} color={color.muted}>
        {label}
      </Txt>
      <View style={{ alignItems: 'flex-end', flexShrink: 1 }}>
        <Txt size={15} weight="600" color={tint} num>
          {value}
        </Txt>
        {note ? (
          <Txt size={12} color={color.faint} style={{ textAlign: 'right' }}>
            {note}
          </Txt>
        ) : null}
      </View>
    </View>
  )
}

// A CoinGecko logo, or the first letters of the symbol when there is none.
export function AssetMark({
  symbol,
  image,
  tint,
  size = 34,
}: {
  symbol: string
  image?: string | null
  tint: string
  size?: number
}) {
  const [failed, setFailed] = useState(false)
  return (
    <View style={[styles.mark, { width: size, height: size, borderRadius: size / 2, borderColor: tint }]}>
      {image && !failed ? (
        <Image
          source={{ uri: image }}
          style={{ width: size - 6, height: size - 6, borderRadius: (size - 6) / 2 }}
          onError={() => setFailed(true)}
        />
      ) : (
        <Txt size={size * 0.32} weight="700" color={tint}>
          {symbol.slice(0, 2).toUpperCase()}
        </Txt>
      )}
    </View>
  )
}

// CoinGecko is credited wherever its data is on screen.
export function Attribution({ live }: { live?: boolean }) {
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => void Linking.openURL('https://www.coingecko.com/?utm_source=long-tail-index')}
      style={styles.attribution}
    >
      {live === undefined ? null : <View style={[styles.dot, { backgroundColor: live ? color.mint : color.faint }]} />}
      <Txt size={12} color={color.faint}>
        Price data by CoinGecko
      </Txt>
    </Pressable>
  )
}

export function Empty({ icon, title, children }: PropsWithChildren<{ icon: IconName; title: string }>) {
  return (
    <View style={styles.empty}>
      <MaterialIcons name={icon} size={34} color={color.faint} />
      <Txt size={15} color={color.muted} style={{ textAlign: 'center' }}>
        {title}
      </Txt>
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  num: { fontVariant: ['tabular-nums'] },
  card: {
    backgroundColor: color.panel,
    borderColor: color.line,
    borderWidth: 1,
    borderRadius: 18,
    padding: 16,
    gap: 12,
  },
  sectionTitle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  button: {
    minHeight: 52,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    overflow: 'hidden',
  },
  buttonSmall: { minHeight: 38, borderRadius: 11, paddingHorizontal: 12 },
  iconButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 20 },
  chip: {
    minHeight: 36,
    paddingHorizontal: 13,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    overflow: 'hidden',
  },
  chipSelected: { borderColor: color.violet, backgroundColor: '#b79cff1f' },
  segmented: {
    flexDirection: 'row',
    backgroundColor: color.surface,
    borderRadius: 13,
    padding: 4,
    gap: 4,
    borderWidth: 1,
    borderColor: color.line,
  },
  segment: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  row: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  mark: { borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', backgroundColor: color.surface },
  attribution: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 28, paddingHorizontal: 12 },
})
