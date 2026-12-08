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

  const quote = (usd, updated, volume, endpoint) => {
    if (rawPrice(usd) === 0n || !Number.isSafeInteger(updated)) return undefined;
    return { usd, updated, volume: volume ?? 0, liquid: volume >= LIQUIDITY_MIN, endpoint };
  };

  return {
    async prices(ids, minUpdated) {
      if (ids.length === 0 || ids.length > 100 || !ids.every(coinIdValid)) throw Error('Invalid CoinGecko IDs.');
      const data = await get('simple/price', {
        ids: [...new Set(ids)].join(','), vs_currencies: 'usd', include_last_updated_at: 'true',
        include_24hr_vol: 'true'
      });
      const received = Object.fromEntries(ids.flatMap(id => {
        const source = data[id];
        const price = source && quote(source.usd, source.last_updated_at, source.usd_24h_vol, 'simple/price');
        return price ? [[id,price]] : [];
      }));
      if (!minUpdated) return received;
      const missing = ids.filter(id => (received[id]?.updated ?? 0) < minUpdated);
      if (!missing.length) return received;
      try {
        const fallback = await get('coins/markets', { vs_currency: 'usd', ids: missing.join(',') });
        for (const row of fallback) {
          if (!missing.includes(row.id)) continue;
          const price = quote(row.current_price, Math.floor(Date.parse(row.last_updated) / 1000),
            row.total_volume, 'coins/markets');
          if (price && price.updated > (received[row.id]?.updated ?? 0)) received[row.id] = price;
        }
      } catch {
        // A failed fallback leaves the primary observations available.
      }
      return received;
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
