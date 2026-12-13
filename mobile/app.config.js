// Extends app.json with the two build settings that depend on the build.
// - A build pointed at a plain-HTTP server (an emulator talking to the machine it runs on) is allowed
//   cleartext traffic; a build for an HTTPS server is not.
// - Release builds are minified, and Mobile Wallet Adapter resolves some classes by name at runtime,
//   so those are kept.
const extraProguardRules = `
-keep class com.solana.mobilewalletadapter.** { *; }
-keep class com.solanamobile.** { *; }
`

module.exports = ({ config }) => {
  const usesCleartextTraffic = (process.env.EXPO_PUBLIC_API_URL ?? '').startsWith('http://')
  return {
    ...config,
    plugins: config.plugins.map((plugin) =>
      plugin === 'expo-build-properties'
        ? ['expo-build-properties', { android: { usesCleartextTraffic, extraProguardRules } }]
        : plugin,
    ),
  }
}
