// Extends app.json. A build pointed at a plain-HTTP server (an emulator talking to the machine it
// runs on) is allowed cleartext traffic; a build for an HTTPS server is not.
module.exports = ({ config }) => {
  const cleartext = (process.env.EXPO_PUBLIC_API_URL ?? '').startsWith('http://')
  return {
    ...config,
    plugins: config.plugins.map((plugin) =>
      plugin === 'expo-build-properties'
        ? ['expo-build-properties', { android: { usesCleartextTraffic: cleartext } }]
        : plugin,
    ),
  }
}
