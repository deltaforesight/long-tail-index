import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, Transaction } from '@solana/web3.js';
import { ata, ensureAta, fixedUnits, openIx, poolKey, positionKey, PRESET, quoteKey, rawPrice } from '../chain.mjs';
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
  assert.deepEqual(result.bitcoin, {usd:50000,updated:1200,volume:1e7,liquid:true,endpoint:'simple/price'});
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
