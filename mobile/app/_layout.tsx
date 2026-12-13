import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DarkTheme, Stack, ThemeProvider, useRouter } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useRef } from 'react'
import { AppState, View } from 'react-native'
import { ToastHost } from '@/components/toast-host'
import { failure, success } from '@/lib/haptics'
import { realized, useMarket } from '@/lib/market'
import { onNotificationOpened, setupNotifications } from '@/lib/notify'
import { hydrate, useStore } from '@/lib/store'
import { color } from '@/lib/theme'
import { toast } from '@/lib/toast'
import { WalletProvider } from '@/lib/wallet'
import { headlineUsdc } from '@/shared/format'

void SplashScreen.preventAutoHideAsync()

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } })
// Polling stops while the app is in the background and catches up when it returns.
focusManager.setEventListener((setFocused) => {
  const subscription = AppState.addEventListener('change', (state) => setFocused(state === 'active'))
  return () => subscription.remove()
})

const theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: color.background,
    card: color.panel,
    border: color.line,
    primary: color.violet,
    text: color.text,
  },
}

export default function RootLayout() {
  const ready = useStore((state) => state.ready)
  useEffect(() => {
    void hydrate()
    setupNotifications()
  }, [])
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync()
  }, [ready])
  if (!ready) return null
  return (
    <QueryClientProvider client={queryClient}>
      <WalletProvider>
        <ThemeProvider value={theme}>
          <View style={{ flex: 1, backgroundColor: color.background }}>
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.background } }}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="picker" options={{ presentation: 'modal' }} />
              <Stack.Screen name="order" options={{ presentation: 'modal' }} />
              <Stack.Screen name="share" options={{ presentation: 'modal' }} />
              <Stack.Screen name="scan" options={{ presentation: 'modal' }} />
              <Stack.Screen name="i" />
              <Stack.Screen name="+not-found" />
            </Stack>
            <Watchers />
            <ToastHost />
          </View>
          <StatusBar style="light" />
        </ThemeProvider>
      </WalletProvider>
    </QueryClientProvider>
  )
}

// Says so when a position moves on while the app is open, and opens Positions from a notification.
function Watchers() {
  const router = useRouter()
  const { address, positions } = useMarket()
  const seen = useRef<{ wallet: string | undefined; status: Record<string, number> }>({ wallet: undefined, status: {} })
  useEffect(() => {
    const previous = seen.current.wallet === address ? seen.current.status : null
    const status: Record<string, number> = {}
    for (const position of positions) {
      status[position.key] = position.status
      const before = previous?.[position.key]
      if (before === undefined || before === position.status) continue
      const side = `${position.long ? 'Long' : 'Short'} ${position.leverage}×`
      if (position.status === 1) {
        success()
        toast(`${side} is open: entry prices locked`)
      } else if (position.status === 3) {
        const result = realized(position)
        if (result < 0n) failure()
        else success()
        toast(`${side} settled: ${headlineUsdc(result)}`)
      } else if (position.status === 5) {
        failure()
        toast(`${side} liquidated: ${headlineUsdc(realized(position))}`, { error: true })
      } else if (position.status === 4) {
        toast(`${side} was not filled: collateral returned`, { error: true })
      }
    }
    seen.current = { wallet: address, status }
  }, [address, positions])
  useEffect(() => {
    const subscription = onNotificationOpened(() => router.navigate('/positions'))
    return () => subscription.remove()
  }, [router])
  return null
}
