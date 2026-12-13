import test from 'node:test';
import assert from 'node:assert/strict';
import { fixedUnits, maxProfit, nextRound, rawPrice, settlePnl } from '../chain.mjs';
import { basketReturn, equalIndexWeights, indexSeries, isIndexReady, parseWeightPercent, payoff, proportionalWeights, seriesStats } from '../index-math.mjs';
import { headlineUsdc, price, roughUsdc, signedUsdc, volume } from '../web/format.mjs';

const close = (actual, expected, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

test('a basket return weights each asset by its own change since entry', () => {
  close(basketReturn([100, 50], [110, 40], [6000, 4000]), 0.1 * 0.6 - 0.2 * 0.4);
  close(basketReturn([100, 50, 2], [100, 50, 2], [5000, 3000, 2000]), 0);
});

test('the payoff caps a loss at the collateral and a profit at 90% of it', () => {
  const order = { long: true, leverage: 2, margin: 10 };
  close(payoff(0.1, order), 1.8);
  close(payoff(-0.1, order), -2);
  close(payoff(0.5, order), 9);
  close(payoff(0.9, order), 9);
  close(payoff(-0.5, order), -10);
  close(payoff(-0.9, order), -10);
  close(payoff(3, { long: true, leverage: 1, margin: 10 }), 9);
  close(payoff(0.25, { long: false, leverage: 1, margin: 10 }), -2.5);
  close(payoff(-0.25, { long: false, leverage: 2, margin: 10 }), 4.5);
});

test('the estimate uses the program\'s integer math and agrees with the payoff shown before signing', () => {
  const position = (entry, exit, weights, margin, leverage, long) => ({
    entry: entry.map(rawPrice), exit: exit.map(rawPrice), weights, margin: fixedUnits(String(margin)), leverage, long });
  assert.equal(settlePnl(position([100], [120], [10000], 100, 1, true)), fixedUnits('18'));
  assert.equal(settlePnl(position([100], [120], [10000], 50, 1, false)), -fixedUnits('10'));
  assert.equal(settlePnl(position([100], [40], [10000], 10, 2, true)), -fixedUnits('10'));
  assert.equal(settlePnl(position([100], [1000], [10000], 10, 1, false)), -fixedUnits('10'));
  assert.equal(settlePnl(position([100], [1000], [10000], 10, 2, true)), maxProfit(fixedUnits('10')));
  assert.equal(settlePnl(position([100], [100], [10000], 10, 2, true)), 0n);

  const entry = [63.58, 48140, 131.98, 140.08, 722.36], exit = [63.63, 48151, 132.23, 139.52, 722.92];
  const weights = [2000, 3000, 2000, 1500, 1500];
  for (const long of [true, false]) for (const leverage of [1, 2]) {
    const exact = settlePnl(position(entry, exit, weights, 5, leverage, long));
    const shown = payoff(basketReturn(entry, exit, weights), { long, leverage, margin: 5 });
    close(Number(exact) / 1e6, shown, 2e-6);
  }
});

test('price rounds fall on multiples of the interval, strictly after now', () => {
  assert.equal(nextRound(299, 300), 300);
  assert.equal(nextRound(300, 300), 600);
  assert.equal(nextRound(301, 300), 600);
});

test('an index history forward-fills gaps and starts at the newest asset\'s first price', () => {
  const hour = 3600, now = 100 * hour;
  const steady = Array.from({ length: 101 }, (_, i) => [i * hour, 100 + i]);
  const sparse = [[90 * hour, 10], [95 * hour, 12], [100 * hour, 15]];
  const series = indexSeries({ a: steady, b: sparse }, [{ id: 'a', weight: 5000 }, { id: 'b', weight: 5000 }], 24, now);
  assert.equal(series.start, 90 * hour);
  assert.equal(series.end, now);
  assert.equal(series.shortened, true);
  assert.equal(series.points.length, 11);
  assert.deepEqual(series.points[0].legs, [0, 0]);
  close(series.points[4].legs[1], 0);            // 94h: still the 90h observation
  close(series.points[5].legs[1], 0.2);          // 95h
  close(series.points.at(-1).value, (200 / 190 - 1) / 2 + (15 / 10 - 1) / 2);

  const full = indexSeries({ a: steady }, [{ id: 'a', weight: 10000 }], 24, now);
  assert.equal(full.shortened, false);
  assert.equal(full.points.length, 25);
  assert.equal(indexSeries({ a: steady }, [{ id: 'a', weight: 5000 }, { id: 'b', weight: 5000 }], 24, now), null);
});

test('series statistics report the deepest fall from a peak', () => {
  const hour = 3600;
  const points = [0, 0.10, -0.01, 0.045, 0.21].map((value, i) => ({ time: i * hour, value }));
  const stats = seriesStats(points);
  close(stats.change, 0.21);
  close(stats.high, 0.21);
  close(stats.low, -0.01);
  close(stats.drawdown, 0.99 / 1.10 - 1);
  assert.ok(stats.dailyVolatility > 0);
  assert.equal(seriesStats([{ time: 0, value: 0 }, { time: hour, value: 0 }]).dailyVolatility, 0);
});

test('weights split 10,000 basis points in proportion and never drop an asset to zero', () => {
  assert.deepEqual(proportionalWeights([1, 1, 1]), [3334, 3333, 3333]);
  assert.deepEqual(proportionalWeights([0, 0]), [5000, 5000]);
  const skewed = proportionalWeights([1e12, 1, 1e9, 0, NaN]);
  assert.equal(skewed.reduce((sum, x) => sum + x, 0), 10000);
  assert.ok(skewed.every(x => x >= 1));
  assert.ok(skewed[0] > 9900);
});

test('index drafts require exactly 100% and 2–5 distinct assets with positive weights', () => {
  const assets = ['bitcoin', 'ethereum', 'solana'].map(id => ({id, name:id, symbol:id}));
  const equal = equalIndexWeights(assets);
  assert.deepEqual(equal.map(leg => leg.weight), [3334, 3333, 3333]);
  assert.equal(isIndexReady(equal), true);
  assert.equal(isIndexReady(equalIndexWeights(assets.slice(0, 1))), false);
  assert.equal(isIndexReady(equalIndexWeights([...assets, assets[0]])), false);
  assert.equal(isIndexReady(equalIndexWeights(Array.from({length:6}, (_, i) => ({...assets[0], id:String(i)})))), false);
  const custom = (first, second) => [first, second].map((input, i) => ({...assets[i], weight:parseWeightPercent(input)}));
  assert.equal(isIndexReady(custom('37,25', '62.75')), true);
  assert.equal(isIndexReady(custom('37.251', '62.75')), false);
  assert.equal(isIndexReady(custom('37.25', '62.74')), false);
  assert.equal(isIndexReady(custom('0', '100')), false);
  assert.equal(isIndexReady(custom('100.01', '.01')), false);
});

test('a small amount on screen is never rounded to zero', () => {
  assert.equal(roughUsdc(673n), '0.000673 USDC');
  assert.equal(roughUsdc(0n), '0 USDC');
  assert.equal(roughUsdc(12_345_678n), '12.35 USDC');
  assert.equal(headlineUsdc(6055n), '+0.0061 USDC');
  assert.equal(headlineUsdc(-6728n), '\u22120.0067 USDC');
  assert.equal(headlineUsdc(1_234_567n), '+1.23 USDC');
  assert.equal(signedUsdc(-6728n), '\u22120.006728 USDC');
});

test('prices and volumes read the same in every JavaScript engine', () => {
  assert.deepEqual([805_704_433, 31e9, 2_376_245_354, 12_197_113, 999_950, 1050, 950, 0.5, 4.2e15].map(volume),
    ['$805.7M', '$31B', '$2.4B', '$12.2M', '$1M', '$1.1K', '$950', '$0.5', '$4200T']);
  assert.equal(volume(0), '—');
  assert.deepEqual([46_795.4, 1000, 124.449, 1, 0.99996, 0.19042, 0.008185, 0.00000184, 1.84e-7, 0].map(price),
    ['$46,795', '$1,000', '$124.45', '$1.00', '$1', '$0.1904', '$0.008185', '$0.00000184', '$0.000000184', '$0']);
});
