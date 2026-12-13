// The server that proxies CoinGecko and Solana RPC for this app (server.mjs in the repository root).
// It is fixed when the app is built: the CoinGecko key stays on that server and never ships in the APK.
// The default is the address an Android emulator uses for the machine it runs on.
export const API_URL = (process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:4328').replace(/\/+$/, '')

export const APP_NAME = 'Long Tail Index'
export const APP_SCHEME = 'longtail'
