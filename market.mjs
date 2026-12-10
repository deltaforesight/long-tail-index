import { setTimeout as delay } from 'node:timers/promises';
import { coinIdValid, LIQUIDITY_MIN, rawPrice } from './chain.mjs';

// Starting points offered in the asset picker. A plain entry is a CoinGecko category ID, ranked by
// 24h volume; `source` entries come from CoinGecko's own rankings. `paid` needs a paid-plan API key.
export const THEMES = [
  { id: 'tokenized-stock', label: 'Tokenized stocks', by: 'by 24h volume' },
  { id: 'tokenized-exchange-traded-funds-etfs', label: 'Tokenized ETFs', by: 'by 24h volume' },
  { id: 'tokenized-gold', label: 'Tokenized gold', by: 'by 24h volume' },
  { id: 'solana-meme-coins', label: 'Solana memes', by: 'by 24h volume' },
  { id: 'artificial-intelligence', label: 'AI', by: 'by 24h volume' },
  { id: 'depin', label: 'DePIN', by: 'by 24h volume' },
  { id: 'layer-1', label: 'Layer 1', by: 'by 24h volume' },
  { id: 'trending', label: 'Trending', by: 'by search interest', source: 'trending' },
  { id: 'top-gainers', label: 'Top gainers', by: 'by 24h gain', source: 'top_gainers', paid: true },
  { id: 'top-losers', label: 'Top losers', by: 'by 24h loss', source: 'top_losers', paid: true },
];

export function coingecko(env = process.env, request = fetch, pause = delay) {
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
    if (!response.ok) {
      const error = Error('CoinGecko returned HTTP ' + response.status);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  // Chart and discovery calls wait their turn and retry a rate-limit response, so a page load
  // cannot crowd out the keeper's price rounds. Without an API key the shared public allowance
  // is a handful of calls a minute, so those calls are spaced out.
  const gap = pro || demo ? 250 : 2500;
  let line = Promise.resolve();
  let waiting = 0;
  function queued(path, params) {
    // A long line would only time out its callers, so new calls are refused until it shortens.
    if (waiting >= 40) throw Object.assign(Error('Too many CoinGecko requests are waiting'), { status: 429 });
    waiting++;
    const result = line.then(async () => {
      try {
        for (let attempt = 0; ; attempt++) {
          try { return await get(path, params); }
          catch (error) {
            if (error.status !== 429 || attempt === 2) throw error;
            await pause(attempt ? 20_000 : 8000);
          }
        }
      } finally { waiting--; }
    });
    line = result.then(() => pause(gap), () => pause(gap));
    return result;
  }

  const quote = (usd, updated, volume, change, endpoint) => {
    if (rawPrice(usd) === 0n || !Number.isSafeInteger(updated)) return undefined;
    return { usd, updated, volume: volume ?? 0, liquid: volume >= LIQUIDITY_MIN,
      change: Number.isFinite(change) ? change : null, endpoint };
  };
  const listing = row => ({
    id: row.id, symbol: String(row.symbol ?? '').toUpperCase(), name: row.name, image: row.image ?? null,
    usd: row.current_price ?? null, change: row.price_change_percentage_24h ?? null,
    volume: row.total_volume ?? 0, cap: row.market_cap ?? 0, rank: row.market_cap_rank ?? null,
    liquid: (row.total_volume ?? 0) >= LIQUIDITY_MIN
  });
  const listings = async params => (await queued('coins/markets', { vs_currency: 'usd', ...params }))
    .filter(row => coinIdValid(row.id)).map(listing);
  // Market rows for a ranked list of IDs, kept in that order.
  async function ranked(ids) {
    const wanted = [...new Set(ids.filter(coinIdValid))].slice(0, 20);
    if (!wanted.length) return [];
    const rows = new Map((await listings({ ids: wanted.join(','), per_page: '50' })).map(row => [row.id, row]));
    return wanted.flatMap(id => rows.get(id) ?? []);
  }
  const themes = THEMES.filter(theme => pro || !theme.paid);

  return {
    keyed: Boolean(pro || demo),
    themes: themes.map(({ id, label, by }) => ({ id, label, by })),
    async prices(ids, minUpdated) {
      if (ids.length === 0 || ids.length > 100 || !ids.every(coinIdValid)) throw Error('Invalid CoinGecko IDs.');
      const data = await get('simple/price', {
        ids: [...new Set(ids)].join(','), vs_currencies: 'usd', include_last_updated_at: 'true',
        include_24hr_vol: 'true', include_24hr_change: 'true'
      });
      const received = Object.fromEntries(ids.flatMap(id => {
        const source = data[id];
        const price = source && quote(source.usd, source.last_updated_at, source.usd_24h_vol, source.usd_24h_change, 'simple/price');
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
            row.total_volume, row.price_change_percentage_24h, 'coins/markets');
          if (price && price.updated > (received[row.id]?.updated ?? 0)) received[row.id] = price;
        }
      } catch {
        // A failed fallback leaves the primary observations available.
      }
      return received;
    },
    // Names, logos, market cap and volume for known IDs.
    async assets(ids) {
      if (ids.length === 0 || ids.length > 50 || !ids.every(coinIdValid)) throw Error('Invalid CoinGecko IDs.');
      return listings({ ids: [...new Set(ids)].join(','), per_page: '50' });
    },
    // The most traded assets in one CoinGecko category, or one of CoinGecko's own rankings.
    async theme(id) {
      const theme = themes.find(theme => theme.id === id);
      if (!theme) throw Error('Unknown theme.');
      if (theme.source === 'trending') return ranked(((await queued('search/trending', {})).coins ?? []).map(coin => coin.item?.id));
      if (theme.source) {
        const movers = await queued('coins/top_gainers_losers', { vs_currency: 'usd', duration: '24h', top_coins: '1000' });
        // The market rows are a little newer than the ranking, so the list is put back in order of their 24h change.
        const direction = theme.source === 'top_gainers' ? 1 : -1;
        return (await ranked((movers[theme.source] ?? []).map(coin => coin.id)))
          .sort((l, r) => direction * ((r.change ?? 0) - (l.change ?? 0)));
      }
      return listings({ category: id, order: 'volume_desc', per_page: '20', page: '1' });
    },
    async search(query) {
      if (typeof query !== 'string' || query.trim().length < 2 || query.length > 70) return [];
      const result = await queued('search', { query: query.trim() });
      const found = (result.coins ?? []).filter(x => coinIdValid(x.id)).slice(0, 12).map(x => ({
        id: x.id, name: x.name, symbol: String(x.symbol ?? '').toUpperCase(), image: x.thumb ?? null, rank: x.market_cap_rank ?? null
      }));
      if (!found.length) return found;
      try {
        const market = new Map((await listings({ ids: found.map(x => x.id).join(','), per_page: '50' })).map(x => [x.id, x]));
        return found.map(x => ({ ...x, ...market.get(x.id) }));
      } catch {
        return found;   // Search stays usable when the market lookup is rate limited.
      }
    },
    // Hourly USD prices for the last 90 days as [unixSeconds, usd] pairs.
    async history(id) {
      if (!coinIdValid(id)) throw Error('Invalid CoinGecko ID.');
      const data = await queued('coins/' + id + '/market_chart', { vs_currency: 'usd', days: '90' });
      return (data.prices ?? []).filter(row => Number.isFinite(row[0]) && row[1] > 0)
        .map(([time, usd]) => [Math.floor(time / 1000), Number(usd.toPrecision(8))]);
    }
  };
}

// Shares one upstream call between concurrent requests and keeps its result for `ttl`.
// When a refresh fails, the last good value is served instead (from memory, or from `disk` after
// a restart), so a rate-limited minute degrades to slightly older data rather than an error.
export function cacheAsync(call, ttl, limit = 100, disk = null) {
  const cached = new Map();
  return async key => {
    const hit = cached.get(key);
    if (hit && hit.expires > Date.now()) return hit.promise;
    if (!hit && cached.size >= limit) cached.delete(cached.keys().next().value);
    const item = { expires: Date.now() + ttl };
    item.promise = (async () => {
      let saved = hit?.saved;
      if (!saved && disk) saved = await disk.read(key).catch(() => null);
      item.saved = saved;
      if (saved && Date.now() - saved.time < ttl) return saved.value;
      try {
        const value = await call(key);
        item.saved = { time: Date.now(), value };
        if (disk) void disk.write(key, item.saved).catch(() => {});
        return value;
      } catch (error) {
        if (!saved) {
          if (cached.get(key) === item) cached.delete(key);
          throw error;
        }
        item.expires = Date.now() + Math.min(ttl, 30_000);
        return saved.value;
      }
    })();
    cached.set(key, item);
    return item.promise;
  };
}
