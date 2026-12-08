import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { PublicKey } from '@solana/web3.js';
import { ata, claimKey, NO_CLAIM, poolKey, PRESET, readClaim, readPool, readStake, rewardKey,
  stakeKey, SUPPLY_UNIT, REWARD_SCALE } from './chain.mjs';
import { chainConfig, readKeypair } from './runtime.mjs';
import { coingecko, cacheAsync } from './market.mjs';
import { fetchPositions, makeKeeper } from './keeper.mjs';

const session = await chainConfig();
const { connection, program, authority, local } = session;
const pool = poolKey(program, authority);
const mint = rewardKey(program, pool);
const poolInfo = await connection.getAccountInfo(pool);
if (!poolInfo || !poolInfo.owner.equals(program)) throw Error('Run npm run initialize for this Devnet program and pool.');
const payer = await readKeypair(process.env.ORACLE_KEYPAIR || '.local/oracle.json');
if (!readPool(poolInfo.data).oracle.equals(payer.publicKey)) throw Error('ORACLE_KEYPAIR does not match the pool.');
const market = coingecko();
const prices = cacheAsync(key => market.prices(key.split(',')), 18000);
const search = cacheAsync(query => market.search(query), 60_000);
const keeper = makeKeeper({ connection, program, pool, payer, market: { prices: ids => prices([...ids].sort().join(',')) } });
const poll = setInterval(keeper.tick, 10_000);
void keeper.tick();

const json = (res, payload, status = 200) => {
  res.writeHead(status, {'content-type':'application/json', 'cache-control':'no-store', 'x-content-type-options':'nosniff'});
  res.end(JSON.stringify(payload, (_, value) => typeof value === 'bigint' ? value.toString() : value));
};
const staticRoutes = {
  '/': ['web/index.html', 'text/html; charset=utf-8'],
  '/style.css': ['web/style.css', 'text/css; charset=utf-8'],
  '/app.js': ['dist/app.js', 'text/javascript; charset=utf-8']
};
const rpcMethods = new Set(['getLatestBlockhash', 'getSignatureStatuses', 'sendTransaction', 'getBlockHeight']);
async function tokenBalance(owner, token) {
  const account = ata(owner, token);
  if (!await connection.getAccountInfo(account)) return 0n;
  return BigInt((await connection.getTokenAccountBalance(account)).value.amount);
}

async function getView(wallet) {
  const [poolAccount, cash, orders, units, rewardUnits, stakeAccount] = await Promise.all([
    connection.getAccountInfo(pool), tokenBalance(pool),
    wallet ? fetchPositions(connection, program, pool, wallet) : [],
    wallet ? tokenBalance(wallet) : 0n,
    wallet ? tokenBalance(wallet, mint) : 0n,
    wallet ? connection.getAccountInfo(stakeKey(program, pool, wallet)) : null
  ]);
  const state = readPool(poolAccount.data);
  const positions = await Promise.all(orders.map(async order => {
    let claim = null;
    if (order.claim !== NO_CLAIM) {
      const account = await connection.getAccountInfo(claimKey(program, pool, order.claim));
      if (account) claim = readClaim(account.data);
    }
    return {...order, claim};
  }));
  const stake = stakeAccount && readStake(stakeAccount.data);
  const available = stake ? stake.accrued + ((state.rewardPerUnit - stake.checkpoint) * stake.amount) / REWARD_SCALE : 0n;
  return { pool: state, cash, positions: positions.reverse(), units, rewardUnits, keeper: keeper.status(), available,
    staked: stake?.amount ?? 0n, unit: SUPPLY_UNIT };
}

function body(req, max = 12000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > max) {
        reject(Error('Request is too large.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks))); } catch (error) { reject(error); }
    });
    req.on('error', reject);
  });
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'POST' && url.pathname === '/rpc') {
      const input = await body(req);
      if (Array.isArray(input) || !rpcMethods.has(input?.method)) return json(res, {error:'Unsupported RPC method.'}, 400);
      const response = await fetch(session.url, {
        method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify(input), signal: AbortSignal.timeout(15000)
      });
      res.writeHead(response.status, {'content-type':'application/json', 'cache-control':'no-store'});
      return res.end(await response.text());
    }
    if (req.method !== 'GET') return json(res, {error:'Method not allowed.'}, 405);
    if (url.pathname === '/api/config') return json(res, {program, pool, mint, local, preset:PRESET});
    if (url.pathname === '/api/search') return json(res, await search(url.searchParams.get('q') ?? ''));
    if (url.pathname === '/api/prices') return json(res, await prices(
      [...new Set((url.searchParams.get('ids') ?? '').split(','))].sort().join(',')
    ));
    if (url.pathname === '/api/view') {
      let wallet = null;
      if (url.searchParams.has('wallet')) {
        try { wallet = new PublicKey(url.searchParams.get('wallet')); } catch { return json(res,{error:'Invalid Solana address.'},400); }
      }
      return json(res, await getView(wallet));
    }
    const asset = staticRoutes[url.pathname];
    if (!asset) return json(res, {error:'Page not found.'}, 404);
    res.writeHead(200, {'content-type': asset[1], 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"});
    return res.end(await readFile(new URL(asset[0], import.meta.url)));
  } catch (error) {
    console.warn('Request failed:', String(error.message).split('\n')[0]);
    if (!res.headersSent) json(res, {error:'Data is temporarily unavailable.'}, 503);
    else res.end();
  }
});
server.listen(Number(process.env.PORT || 4328), '127.0.0.1', () => {
  console.log('Long Tail Index · http://127.0.0.1:' + server.address().port + ' · ' + (local ? 'local validator' : 'Solana Devnet'));
});
process.on('SIGINT', () => { clearInterval(poll); keeper.stop(); server.close(); });
