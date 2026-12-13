import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, Transaction } from '@solana/web3.js';
import { ata, ensureAta, fixedUnits, openIx, poolKey, positionKey, PRESET, quoteKey, rawPrice } from '../chain.mjs';
import { makeKeeper, synchronizedQuotes } from '../keeper.mjs';
import { cacheAsync, coingecko } from '../market.mjs';

test('five CoinGecko assets fit a signed Solana open request', async () => {
  const program = Keypair.generate().publicKey;
  const owner = Keypair.generate();
  const pool = poolKey(program, owner.publicKey);
  const nonce = 710n;
  const position = positionKey(program, pool, owner.publicKey, nonce);
  const tx = new Transaction({ feePayer: owner.publicKey, recentBlockhash: Keypair.generate().publicKey.toBase58() })
    .add(ensureAta(owner.publicKey, position), openIx(program, pool, owner.publicKey, {
      nonce, margin:fixedUnits('100'), leverage:2, long:true, legs:PRESET
    }));
  tx.sign(owner);
  assert.ok(tx.serialize().length < 1232);
  assert.notEqual(ata(position).toBase58(), ata(pool).toBase58());
  assert.notEqual((await quoteKey(program, pool, 'bitcoin', 300)).toBase58(),
    (await quoteKey(program, pool, 'bitcoin', 600)).toBase58());
  assert.equal(fixedUnits('1.123456'), 1123456n);
  assert.equal(rawPrice(.00003123), 312300n);
});

test('CoinGecko queries by ID and keeps its timestamp and liquidity gate', async () => {
  let request;
  const cg = coingecko({COINGECKO_DEMO_API_KEY:'fixture'}, async (url, options) => {
    request = {url, options};
    return Response.json({
      bitcoin:{usd:50000,last_updated_at:1200,usd_24h_vol:1e7},
      'spacex-xstocks':{usd:120,last_updated_at:1210,usd_24h_vol:2},
      'sp500-xstock':{usd:null,last_updated_at:1210}
    });
  });
  const ids = ['bitcoin','spacex-xstocks','sp500-xstock'];
  const result = await cg.prices(ids);
  assert.equal(request.url.searchParams.get('ids'), ids.join(','));
  assert.equal(request.url.searchParams.get('vs_currencies'), 'usd');
  assert.equal(request.options.headers['x-cg-demo-api-key'], 'fixture');
  assert.deepEqual(result.bitcoin, {usd:50000,updated:1200,volume:1e7,liquid:true,change:null,endpoint:'simple/price'});
  assert.equal(request.url.searchParams.get('include_24hr_change'), 'true');
  assert.equal(result['spacex-xstocks'].liquid, false);
  assert.equal(result['sp500-xstock'], undefined);
  await assert.rejects(cg.prices(['@selected']), /Invalid/);
});

test('concurrent market requests share one attempt and can retry a failure', async () => {
  let count = 0;
  const cached = cacheAsync(async () => {
    count++;
    if (count === 1) throw Error('rate limited');
    return 'market';
  }, 1000);
  const original = await Promise.allSettled([cached('bitcoin'), cached('bitcoin')]);
  assert.deepEqual(original.map(x => x.status), ['rejected','rejected']);
  assert.equal(count, 1);
  assert.deepEqual(await Promise.all([cached('bitcoin'),cached('bitcoin')]), ['market','market']);
  assert.equal(count, 2);
});

test('a failed refresh serves the last good market data, from memory or from disk', async t => {
  t.mock.timers.enable({apis:['Date']});
  let fail = false, calls = 0;
  const cached = cacheAsync(async () => {
    calls++;
    if (fail) throw Error('CoinGecko returned HTTP 429');
    return 'v' + calls;
  }, 1000);
  assert.equal(await cached('theme'), 'v1');
  fail = true;
  t.mock.timers.tick(1500);
  assert.equal(await cached('theme'), 'v1');
  fail = false;
  t.mock.timers.tick(31_000);
  assert.equal(await cached('theme'), 'v3');

  const stored = new Map([['history', {time: Date.now() - 5000, value: 'saved'}]]);
  const disk = {read: async key => stored.get(key) ?? null, write: async (key, value) => void stored.set(key, value)};
  const restarted = cacheAsync(async () => { throw Error('CoinGecko returned HTTP 429'); }, 1000, 100, disk);
  assert.equal(await restarted('history'), 'saved');
  await assert.rejects(restarted('never fetched'), /429/);
});

test('discovery calls queue behind one another and retry a rate-limit response', async () => {
  const waits = [];
  let attempts = 0;
  const cg = coingecko({}, async url => {
    attempts++;
    if (attempts === 1) return new Response('', {status:429});
    return Response.json(url.pathname.endsWith('/market_chart')
      ? {prices:[[1796720000000,100.123456789],[1796723600000,0],[1796727200000,101]]}
      : [{id:'bitcoin',symbol:'btc',name:'Bitcoin',image:'https://coin-images.coingecko.com/b.png',current_price:50000,
          price_change_percentage_24h:1.5,total_volume:5e9,market_cap:1e12,market_cap_rank:1},
         {id:'Not A Valid ID',symbol:'x',name:'x'}]);
  }, async ms => void waits.push(ms));
  assert.equal(cg.keyed, false);
  const [history, assets] = await Promise.all([cg.history('bitcoin'), cg.assets(['bitcoin'])]);
  assert.deepEqual(history, [[1796720000,100.12346],[1796727200,101]]);
  assert.deepEqual(assets, [{id:'bitcoin',symbol:'BTC',name:'Bitcoin',image:'https://coin-images.coingecko.com/b.png',
    usd:50000,change:1.5,volume:5e9,cap:1e12,rank:1,liquid:true}]);
  assert.equal(attempts, 3);
  assert.deepEqual(waits.slice(0, 2), [8000, 2500]);
  await assert.rejects(cg.theme('not-a-theme'), /Unknown theme/);
});

test('a round only replaces an observation with a newer CoinGecko timestamp', async () => {
  const cg = coingecko({}, async url => Response.json(url.pathname.endsWith('/coins/markets') ? [
    {id:'bitcoin',current_price:60000,last_updated:'2026-12-08T09:00:20Z',total_volume:1000000},
    {id:'hyperliquid',current_price:20,last_updated:'2026-12-08T08:59:00Z',total_volume:1000000}
  ] : {
    bitcoin:{usd:50000,last_updated_at:1796720350,usd_24h_vol:1000000},
    hyperliquid:{usd:30,last_updated_at:1796720350,usd_24h_vol:1000000}
  }));
  const minimum=Date.parse('2026-12-08T09:00:00Z')/1000;
  const round = await cg.prices(['bitcoin','hyperliquid'],minimum);
  assert.equal(round.bitcoin.endpoint,'coins/markets');
  assert.equal(round.bitcoin.usd,60000);
  assert.ok(round.bitcoin.updated >= minimum);
  assert.equal(round.hyperliquid.endpoint,'simple/price');
  assert.equal(round.hyperliquid.usd,30);
});

test('CoinGecko rankings keep their order and paid-plan rankings need a paid key', async () => {
  const calls = [];
  const respond = async url => {
    calls.push(url.pathname.split('/api/v3/')[1] + (url.searchParams.get('ids') ? '?' + url.searchParams.get('ids') : ''));
    if (url.pathname.endsWith('/search/trending')) return Response.json({coins:[{item:{id:'sui'}},{item:{id:'Bad ID'}},{item:{id:'bitcoin'}}]});
    if (url.pathname.endsWith('/top_gainers_losers')) return Response.json({top_gainers:[{id:'uma'},{id:'rain'}],top_losers:[{id:'initia'}]});
    const change = {uma:30, rain:90, initia:-20};
    return Response.json(url.searchParams.get('ids').split(',').reverse().map(id => ({id,symbol:id,name:id,
      total_volume:id === 'rain' ? 5 : 1e6,price_change_percentage_24h:change[id]})));
  };
  const paid = coingecko({COINGECKO_PRO_API_KEY:'fixture'}, respond, async () => {});
  assert.deepEqual((await paid.theme('trending')).map(asset => asset.id), ['sui','bitcoin']);
  assert.deepEqual((await paid.theme('top-gainers')).map(asset => [asset.id, asset.liquid]), [['rain',false],['uma',true]]);
  assert.deepEqual((await paid.theme('top-losers')).map(asset => asset.id), ['initia']);
  assert.deepEqual(calls, ['search/trending','coins/markets?sui,bitcoin','coins/top_gainers_losers','coins/markets?uma,rain',
    'coins/top_gainers_losers','coins/markets?initia']);
  assert.ok(paid.themes.some(theme => theme.id === 'top-gainers'));

  const free = coingecko({COINGECKO_DEMO_API_KEY:'fixture'}, respond, async () => {});
  assert.deepEqual(free.themes.filter(theme => /^t(op|rending)/.test(theme.id)).map(theme => theme.id), ['trending']);
  await assert.rejects(free.theme('top-gainers'), /Unknown theme/);
});

test('discovery calls are refused while forty are already waiting', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const market = coingecko({}, async () => { await gate; return Response.json({coins: []}); }, async () => {});
  const calls = Array.from({length: 40}, (_, i) => market.search('coin ' + i));
  await assert.rejects(market.search('one more'), {status: 429});
  release();
  assert.deepEqual(await Promise.all(calls), Array(40).fill([]));
  assert.deepEqual(await market.search('after the line clears'), []);
});

test('the keeper can start without an active round', async () => {
  const poolAccount = {data: Buffer.concat([Buffer.from([1]), Buffer.alloc(191)])};
  const keeper = makeKeeper({
    connection: {
      getAccountInfo: async () => poolAccount,
      getProgramAccounts: async () => [],
      getMultipleAccountsInfo: async () => [poolAccount, {data: Buffer.alloc(165)}],
    },
    program: Keypair.generate().publicKey,
    pool: Keypair.generate().publicKey,
    payer: Keypair.generate(),
    market: {prices: () => { throw Error('No due orders should fetch prices'); }},
  });
  await keeper.tick();
  assert.equal(keeper.status().failure, null);
  assert.ok(keeper.status().lastTick);
});

test('a high-leverage snapshot requires every observation and at most 15 seconds of timestamp skew', () => {
  assert.equal(synchronizedQuotes([{updated:120}, {updated:135}]), true);
  assert.equal(synchronizedQuotes([{updated:120}, {updated:136}]), false);
  assert.equal(synchronizedQuotes([{updated:120}, null]), false);
  assert.equal(synchronizedQuotes([]), false);
});
