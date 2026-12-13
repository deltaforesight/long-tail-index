import { useRouter } from 'expo-router'
import type { PropsWithChildren, ReactNode } from 'react'
import { KeyboardAvoidingView, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RoundRing } from '@/components/charts'
import { IconBtn, Txt } from '@/components/ui'
import { useNow } from '@/lib/clock'
import { color } from '@/lib/theme'
import { nextRound } from '@/shared/chain'
import { countdown } from '@/shared/format'

// A tab's page: title, pull to refresh, and an optional bar pinned above the tab bar.
export function Screen({
  title,
  right,
  footer,
  refreshing = false,
  onRefresh,
  children,
}: PropsWithChildren<{
  title: string
  right?: ReactNode
  footer?: ReactNode
  refreshing?: boolean
  onRefresh?: () => void
}>) {
  const insets = useSafeAreaInsets()
  return (
    <View style={styles.page}>
      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <Txt size={22} weight="700" style={{ flex: 1 }} numberOfLines={1}>
          {title}
        </Txt>
        {right}
      </View>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={color.violet}
              colors={[color.violet]}
              progressBackgroundColor={color.raised}
            />
          ) : undefined
        }
      >
        {children}
      </ScrollView>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  )
}

// A page opened over the tabs: title, close button, and an optional pinned bar.
export function Sheet({
  title,
  footer,
  scroll = true,
  onBack,
  children,
}: PropsWithChildren<{ title: string; footer?: ReactNode; scroll?: boolean; onBack?: () => void }>) {
  const insets = useSafeAreaInsets()
  const router = useRouter()
  return (
    <KeyboardAvoidingView behavior="padding" style={styles.page}>
      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        {onBack ? <IconBtn icon="arrow-back" label="Back" onPress={onBack} testID="builder-back" /> : null}
        <Txt size={20} weight="700" style={{ flex: 1 }} numberOfLines={1}>
          {title}
        </Txt>
        <IconBtn icon="close" label="Close" onPress={() => router.back()} testID="close" />
      </View>
      {scroll ? (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }}>{children}</View>
      )}
      {footer ? <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>{footer}</View> : null}
    </KeyboardAvoidingView>
  )
}

// Time to the next price round, the moment new orders and closes take their prices.
export function RoundPill({ interval, onPress }: { interval: number | undefined; onPress?: () => void }) {
  const time = useNow()
  if (!interval) return null
  const next = nextRound(time, interval)
  return (
    <View style={styles.pill} onTouchEnd={onPress} testID="round">
      <RoundRing progress={1 - (next - time) / interval} size={20} stroke={2.5} />
      <Txt size={13} weight="700" num>
        {countdown(next - time)}
      </Txt>
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 8 },
  content: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 28, gap: 14 },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    gap: 8,
    backgroundColor: color.panel,
    borderTopWidth: 1,
    borderTopColor: color.line,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 11,
    height: 34,
    borderRadius: 17,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.line,
  },
})
