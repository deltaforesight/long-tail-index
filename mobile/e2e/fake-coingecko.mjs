// Test double for CoinGecko, for the Android end-to-end run only. Loaded before server.mjs with
// `node --import`, it answers the calls market.mjs makes to api.coingecko.com from a small synthetic
// market, so a CI runner neither needs an API key nor depends on the public rate limit.
// History is a few slow waves; from the moment the server starts every price falls steadily, so a long
// position is certain to settle at a loss and the run can go on to stake the reward tokens it mints.
const image = (path) => 'https://coin-images.coingecko.com/coins/images/' + path
const assets = [
  ['hyperliquid', 'HYPE', 'Hyperliquid', 59, 8.0e8, 1.4e10, '50882/large/hyperliquid.jpg'],
  ['bitcoin', 'BTC', 'Bitcoin', 46800, 3.1e10, 9.4e11, '1/large/bitcoin.png'],
  [
    'nvidia-xstock',
    'NVDAX',
    'NVIDIA xStock',
    124,
    1.2e7,
    1.2e8,
    '55633/large/Ticker_NVDA__Company_Name_NVIDIA_Corp__size_200x200_2x.png',
  ],
  ['spacex-xstocks', 'SPCXX', 'SpaceX xStock', 137, 8.1e6, 8.1e7, '102173688/large/SPCXx.png'],
  [
    'sp500-xstock',
    'SPYX',
    'SP500 xStock',
    700,
    8.4e6,
    8.0e7,
    '66695/large/Ticker_SPX__Company_Name_SP500__size_200x200_2x.png',
  ],
  ['ethereum', 'ETH', 'Ethereum', 2300, 9.0e9, 1.8e11, '279/large/ethereum.png'],
  ['solana', 'SOL', 'Solana', 96, 2.4e9, 3.4e10, '4128/large/solana.png'],
  ['seeker', 'SKR', 'Seeker', 0.021, 1.1e6, 6.1e7, '70974/large/seeker-logo.jpg'],
  ['jupiter-exchange-solana', 'JUP', 'Jupiter', 0.19, 3.6e7, 6.0e8, '34188/large/jup.png'],
  ['bonk', 'BONK', 'Bonk', 0.0000018, 1.4e7, 1.5e8, '28600/large/bonk.jpg'],
  ['thin-token', 'THIN', 'Thin Token', 0.5, 4.0e4, 1.0e6, null],
].map(([id, symbol, name, base, volume, cap, logo], rank) => ({
  id,
  symbol,
  name,
  base,
  volume,
  cap,
  rank: rank + 1,
  image: logo && image(logo),
}))
const byId = new Map(assets.map((asset) => [asset.id, asset]))

const started = Math.floor(Date.now() / 1000)
function priceAt(asset, seconds) {
  const phase = asset.rank * 1.7
  const wave =
    0.07 * Math.sin(seconds / 420000 + phase) +
    0.03 * Math.sin(seconds / 95000 + phase * 2) +
    0.008 * Math.sin(seconds / 11000 + phase * 5)
  const fall = Math.max(0.5, 1 - 0.0001 * Math.max(0, seconds - started))
  return Number((asset.base * (1 + wave) * fall).toPrecision(8))
}
const change = (asset, now) => (priceAt(asset, now) / priceAt(asset, now - 86400) - 1) * 100
const market = (asset, now) => ({
  id: asset.id,
  symbol: asset.symbol.toLowerCase(),
  name: asset.name,
  image: asset.image,
  current_price: priceAt(asset, now),
  price_change_percentage_24h: change(asset, now),
  total_volume: asset.volume,
  market_cap: asset.cap,
  market_cap_rank: asset.rank,
  last_updated: new Date(now * 1000).toISOString(),
})

// CoinGecko reports when it last observed a price, and that is always some seconds ago. The program
// rejects an observation newer than the chain's clock, which itself trails this machine's, so the
// double keeps the same distance.
const OBSERVATION_AGE = 12

function answer(url) {
  const now = Math.floor(Date.now() / 1000) - OBSERVATION_AGE
  const path = url.pathname.replace(/^\/api\/v3\//, '')
  const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean)
  if (path === 'simple/price') {
    return Object.fromEntries(
      ids.flatMap((id) => {
        const asset = byId.get(id)
        return asset
          ? [
              [
                id,
                {
                  usd: priceAt(asset, now),
                  usd_24h_vol: asset.volume,
                  usd_24h_change: change(asset, now),
                  last_updated_at: now,
                },
              ],
            ]
          : []
      }),
    )
  }
  if (path === 'coins/markets') {
    const list = ids.length ? ids.flatMap((id) => byId.get(id) ?? []) : [...assets].sort((l, r) => r.volume - l.volume)
    return list.map((asset) => market(asset, now))
  }
  const chart = /^coins\/([^/]+)\/market_chart$/.exec(path)
  if (chart) {
    const asset = byId.get(chart[1])
    if (!asset) return null
    const end = Math.floor(now / 3600) * 3600
    return {
      prices: Array.from({ length: 2160 }, (_, i) => end - (2159 - i) * 3600).map((time) => [
        time * 1000,
        priceAt(asset, time),
      ]),
    }
  }
  if (path === 'search') {
    const query = (url.searchParams.get('query') ?? '').toLowerCase()
    const found = assets.filter((asset) => (asset.id + asset.symbol + asset.name).toLowerCase().includes(query))
    return {
      coins: found.map((asset) => ({
        id: asset.id,
        name: asset.name,
        symbol: asset.symbol,
        thumb: asset.image,
        market_cap_rank: asset.rank,
      })),
    }
  }
  if (path === 'search/trending') return { coins: assets.slice(0, 7).map((asset) => ({ item: { id: asset.id } })) }
  return null
}

const real = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  if (!/(^|\.)coingecko\.com$/.test(url.hostname)) return real(input, init)
  const body = answer(url)
  return new Response(JSON.stringify(body ?? { error: 'not found' }), {
    status: body ? 200 : 404,
    headers: { 'content-type': 'application/json' },
  })
}
console.log('CoinGecko calls are answered by mobile/e2e/fake-coingecko.mjs')
