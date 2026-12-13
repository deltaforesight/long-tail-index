// Index analytics shared by the browser and the tests. Everything here is display-side:
// settlement itself only ever uses the prices the oracle publishes on-chain.
import { lossMove, profitMove, PROFIT_SHARE, STANDARD_LEVERAGE } from './chain.mjs';

const HOUR = 3600;
export const RANGES = [
  { key: '24h', label: '24H', hours: 24 },
  { key: '7d', label: '7D', hours: 168 },
  { key: '30d', label: '30D', hours: 720 },
  { key: '90d', label: '90D', hours: 2160 },
];

// The weighted return of a basket held from `entry` to `exit` (weights in basis points).
// This is the same definition the program settles with: weights apply to each asset's
// own price change since entry, so the basket is not rebalanced while it is held.
export function basketReturn(entry, exit, weights) {
  let total = 0;
  for (let i = 0; i < weights.length; i++) total += (exit[i] / entry[i] - 1) * weights[i] / 10000;
  return total;
}

// PnL in collateral units for an index move, with the on-chain caps and profit share.
export function payoff(move, { long, leverage, margin }) {
  const bounded = Math.max(-1, Math.min(1, move));
  const signed = bounded * (long ? 1 : -1);
  if (leverage > STANDARD_LEVERAGE && signed <= -lossMove(leverage)) return -margin;
  const raw = Math.max(-margin, margin * leverage * Math.min(signed, profitMove(leverage)));
  return raw > 0 ? raw * PROFIT_SHARE : raw;
}

// histories: { id: [[unixSeconds, usd], …] } ascending. legs: [{ id, weight }] in basis points.
// Returns hourly points from the later of (now − hours) and the latest first observation,
// so a recently listed asset shortens the window instead of being silently back-filled.
export function indexSeries(histories, legs, hours, now = Math.floor(Date.now() / 1000)) {
  const rows = legs.map(leg => histories[leg.id]);
  if (!legs.length || rows.some(row => !row || row.length < 2)) return null;
  const wanted = now - hours * HOUR;
  const available = Math.max(...rows.map(row => row[0][0]));
  const start = Math.max(wanted, available);
  const end = Math.min(now, Math.max(...rows.map(row => row.at(-1)[0])));
  if (end - start < HOUR) return null;
  const cursors = rows.map(() => 0);
  const priceAt = (i, time) => {
    const row = rows[i];
    while (cursors[i] + 1 < row.length && row[cursors[i] + 1][0] <= time) cursors[i]++;
    return row[cursors[i]][1];
  };
  const times = [];
  for (let time = start; time < end; time += HOUR) times.push(time);
  times.push(end);
  const weights = legs.map(leg => leg.weight);
  const entry = legs.map((_, i) => priceAt(i, start));
  const points = times.map(time => {
    const prices = legs.map((_, i) => priceAt(i, time));
    return { time, value: basketReturn(entry, prices, weights), legs: prices.map((price, i) => price / entry[i] - 1) };
  });
  // CoinGecko's first hourly point can sit up to an hour inside the window, and cached history ages;
  // only a start that is clearly late means an asset is newer than the window.
  return { start, end, shortened: start - wanted > Math.max(HOUR, hours * HOUR * 0.02), points };
}

export function seriesStats(points) {
  let peak = -Infinity, drawdown = 0, high = -Infinity, low = Infinity;
  const changes = [];
  for (const [i, point] of points.entries()) {
    const level = 1 + point.value;
    peak = Math.max(peak, level);
    drawdown = Math.min(drawdown, level / peak - 1);
    high = Math.max(high, point.value);
    low = Math.min(low, point.value);
    if (i) {
      const previous = 1 + points[i - 1].value;
      const hoursApart = (point.time - points[i - 1].time) / HOUR;
      if (previous > 0 && level > 0 && hoursApart > 0.5) changes.push(Math.log(level / previous) / Math.sqrt(hoursApart));
    }
  }
  const mean = changes.reduce((sum, x) => sum + x, 0) / (changes.length || 1);
  const variance = changes.reduce((sum, x) => sum + (x - mean) ** 2, 0) / Math.max(1, changes.length - 1);
  return { change: points.at(-1).value, high, low, drawdown, dailyVolatility: Math.sqrt(variance * 24) };
}

// Largest-remainder split of 10,000 basis points in proportion to `amounts`, at least 1 bp each.
export function proportionalWeights(amounts) {
  const count = amounts.length;
  const clean = amounts.map(x => Number.isFinite(x) && x > 0 ? x : 0);
  const total = clean.reduce((sum, x) => sum + x, 0);
  const budget = 10000 - count;
  const exact = clean.map(x => total ? x / total * budget : budget / count);
  const weights = exact.map(x => 1 + Math.floor(x));
  let left = 10000 - weights.reduce((sum, x) => sum + x, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i]).sort((l, r) => r[0] - l[0] || l[1] - r[1]);
  for (let i = 0; left > 0; i = (i + 1) % count, left--) weights[order[i][1]]++;
  return weights;
}

// The built-in Seeker preset uses fixed weights, like the example index.
export const SEEKER_INDEX = [
  { id: 'seeker', symbol: 'SKR', name: 'Seeker', weight: 4000 },
  { id: 'solana', symbol: 'SOL', name: 'Solana', weight: 3000 },
  { id: 'jupiter-exchange-solana', symbol: 'JUP', name: 'Jupiter', weight: 1500 },
  { id: 'bonk', symbol: 'BONK', name: 'Bonk', weight: 1500 },
];

export const totalWeight = legs => legs.reduce((sum, leg) => sum + leg.weight, 0);

export function isIndexReady(legs) {
  return legs.length >= 2 && legs.length <= 5 && new Set(legs.map(leg => leg.id)).size === legs.length
    && legs.every(leg => Number.isInteger(leg.weight) && leg.weight > 0) && totalWeight(legs) === 10000;
}

// An unfinished or invalid percentage contributes zero and keeps the draft from being applied.
export function parseWeightPercent(input) {
  const text = input.trim();
  if (!/^(?:\d{1,3}(?:[.,]\d{0,2})?|[.,]\d{1,2})$/.test(text)) return 0;
  const weight = Math.round(Number(text.replace(',', '.')) * 100);
  return weight <= 10000 ? weight : 0;
}

export function equalIndexWeights(assets) {
  const weights = assets.length ? proportionalWeights(assets.map(() => 1)) : [];
  return assets.map(({ id, symbol, name }, i) => ({ id, symbol, name, weight: weights[i] }));
}

export function indexFromTheme(assets) {
  const seen = new Set();
  const chosen = [];
  for (const asset of assets) {
    const issuer = asset.name.split(/[\s(]/)[0].toLowerCase();
    if (!asset.liquid || seen.has(issuer)) continue;
    seen.add(issuer);
    chosen.push(asset);
    if (chosen.length === 5) break;
  }
  return equalIndexWeights(chosen);
}
