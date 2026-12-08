import { coinIdValid, LIQUIDITY_MIN, rawPrice } from './chain.mjs';

export function coingecko(env = process.env, request = fetch) {
  const pro = env.COINGECKO_PRO_API_KEY;
  const demo = env.COINGECKO_DEMO_API_KEY;
  const base = pro ? 'https://pro-api.coingecko.com/api/v3/' : 'https://api.coingecko.com/api/v3/';
  const headers = { accept: 'application/json', 'cache-control': 'no-cache' };
  if (pro) headers['x-cg-pro-api-key'] = pro;
  else if (demo) headers['x-cg-demo-api-key'] = demo;

  async function get(path, params) {
    const url = new URL(path, base);
    url.search = new URLSearchParams(params);
    const response = await request(url, { headers, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw Error('CoinGecko returned HTTP ' + response.status);
    return response.json();
  }

  return {
    async prices(ids) {
      if (ids.length === 0 || ids.length > 100 || !ids.every(coinIdValid)) throw Error('Invalid CoinGecko IDs.');
      const data = await get('simple/price', {
        ids: [...new Set(ids)].join(','), vs_currencies: 'usd', include_last_updated_at: 'true',
        include_24hr_vol: 'true'
      });
      return Object.fromEntries(ids.flatMap(id => {
        const quote = data[id];
        if (!quote || rawPrice(quote.usd) === 0n || !Number.isSafeInteger(quote.last_updated_at)) return [];
        return [[id, { usd: quote.usd, updated: quote.last_updated_at,
          volume: quote.usd_24h_vol ?? 0, liquid: quote.usd_24h_vol >= LIQUIDITY_MIN }]];
      }));
    },
    async search(query) {
      if (typeof query !== 'string' || query.trim().length < 2 || query.length > 70) return [];
      const result = await get('search', { query: query.trim() });
      return (result.coins ?? []).filter(x => coinIdValid(x.id)).slice(0, 12).map(x => ({
        id: x.id, name: x.name, symbol: x.symbol
      }));
    }
  };
}

export function cacheAsync(call, ttl, limit = 100) {
  const cached = new Map();
  return async key => {
    const hit = cached.get(key);
    if (hit && hit.expires > Date.now()) return hit.promise;
    if (cached.size >= limit) cached.delete(cached.keys().next().value);
    const item = { expires: Date.now() + ttl };
    item.promise = Promise.resolve().then(() => call(key)).catch(error => {
      if (cached.get(key) === item) cached.delete(key);
      throw error;
    });
    cached.set(key, item);
    return item.promise;
  };
}
