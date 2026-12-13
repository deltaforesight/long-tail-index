import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { PublicKey } from '@solana/web3.js';
import { AccountLayout, MintLayout } from '@solana/spl-token';
import { ata, claimKey, LIQUIDITY_MIN, MARGIN_MAX, MARGIN_MIN, MAX_EXPOSURE, NO_CLAIM, poolKey, PRESET, PROFIT_SHARE,
  QUOTE_WINDOW, MAX_LEVERAGE, STANDARD_LEVERAGE, HIGH_LEVERAGE_ASSETS, MIN_HOLD_SECONDS, readClaim, readPool, readStake, rewardKey, stakeKey, SUPPLY_UNIT, REWARD_SCALE } from './chain.mjs';
import { chainConfig, readKeypair } from './runtime.mjs';
import { coingecko, cacheAsync } from './market.mjs';
import { fetchPositions, makeKeeper } from './keeper.mjs';
import { makeFaucet } from './faucet.mjs';
import { callerAddress, rateLimit } from './limits.mjs';
import { seekerLookup } from './seeker.mjs';

const session = await chainConfig();
const { connection, program, authority, local } = session;
const pool = poolKey(program, authority);
const mint = rewardKey(program, pool);
const poolInfo = await connection.getAccountInfo(pool);
if (!poolInfo || !poolInfo.owner.equals(program)) throw Error('Run npm run initialize for this Devnet program and pool.');
// With the pool's oracle key this process also runs the keeper (prices, settlement, payouts).
// Without one it only serves the app, for a pool whose keeper runs elsewhere.
const oracleKey = process.env.ORACLE_KEYPAIR || (await stat('.local/oracle.json').then(() => '.local/oracle.json', () => ''));
const payer = oracleKey ? await readKeypair(oracleKey) : null;
if (payer && !readPool(poolInfo.data).oracle.equals(payer.publicKey)) throw Error('ORACLE_KEYPAIR does not match the pool.');
// The demo-wallet faucet is opt-in on Devnet. A local validator funds it from the fixture's mint authority.
const faucetKey = process.env.FAUCET_KEYPAIR || (local ? process.env.AUTHORITY_KEYPAIR : '');
const faucet = faucetKey ? makeFaucet({ connection, payer: await readKeypair(faucetKey) }) : null;
const market = coingecko();
// Slow-moving CoinGecko data is also kept on disk for a day, so a restart does not spend the API allowance again.
const cacheFolder = new URL('.local/cache/', import.meta.url);
const diskReady = await mkdir(cacheFolder, {recursive:true}).then(() => true, () => false);
// An entry older than a day is never served again, so it is removed at startup.
for (const name of diskReady ? await readdir(cacheFolder).catch(() => []) : []) {
  const entry = new URL(name, cacheFolder);
  if (name.endsWith('.json') && Date.now() - (await stat(entry)).mtimeMs > 86_400_000) await unlink(entry).catch(() => {});
}
const disk = name => {
  if (!diskReady) return null;
  const path = key => new URL(name + '-' + createHash('sha256').update(key).digest('hex').slice(0, 32) + '.json', cacheFolder);
  return {
    async read(key) {
      const entry = JSON.parse(await readFile(path(key), 'utf8'));
      return Date.now() - entry.time < 86_400_000 ? entry : null;
    },
    write: (key, entry) => writeFile(path(key), JSON.stringify(entry))
  };
};
const prices = cacheAsync(key => market.prices(key.split(',')), market.keyed ? 18_000 : 30_000);
const search = cacheAsync(query => market.search(query), 300_000);
const assets = cacheAsync(key => market.assets(key.split(',')), 600_000, 100, disk('assets'));
const theme = cacheAsync(id => market.theme(id), 600_000, 20, disk('theme'));
const history = cacheAsync(id => market.history(id), 900_000, 200, disk('history'));
// Seeker Genesis Token and .skr name of a wallet, from Solana mainnet. They change rarely.
const seeker = cacheAsync(seekerLookup(process.env.SEEKER_RPC_URL || 'https://api.mainnet-beta.solana.com'), 600_000, 500);
const keeper = payer ? makeKeeper({ connection, program, pool, payer, market }) : null;
const poll = keeper && setInterval(keeper.tick, 10_000);
void keeper?.tick();

const security = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
function send(req, res, status, type, payload, headers = {}) {
  let data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  if (data.length > 1400 && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
    data = gzipSync(data);
    headers['content-encoding'] = 'gzip';
  }
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', vary: 'accept-encoding', ...security, ...headers });
  res.end(data);
}
const json = (req, res, payload, status = 200) => send(req, res, status, 'application/json',
  JSON.stringify(payload, (_, value) => typeof value === 'bigint' ? value.toString() : value));
const staticRoutes = {
  '/': ['web/index.html', 'text/html; charset=utf-8'],
  '/style.css': ['web/style.css', 'text/css; charset=utf-8'],
  '/app.js': ['dist/app.js', 'text/javascript; charset=utf-8'],
  '/favicon.svg': ['web/favicon.svg', 'image/svg+xml'],
  // What a wallet shows beside the app's name when the Android app asks it to connect.
  '/icon.png': ['web/icon.png', 'image/png'],
  // How that wallet checks that the app asking is the one signed with the release key. Mobile Wallet
  // Adapter's verifier accepts this type only as written, without a charset.
  '/.well-known/assetlinks.json': ['web/assetlinks.json', 'application/json']
};
const contentPolicy = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; "
  + "img-src 'self' data: https://coin-images.coingecko.com https://assets.coingecko.com; frame-ancestors 'none'; base-uri 'none'";
const files = new Map();
async function file(path) {
  const url = new URL(path, import.meta.url);
  const { mtimeMs } = await stat(url);
  const hit = files.get(path);
  if (hit?.mtimeMs === mtimeMs) return hit.data;
  const data = await readFile(url);
  files.set(path, { mtimeMs, data });
  return data;
}
const rpcMethods = new Set(['getLatestBlockhash', 'getSignatureStatuses', 'sendTransaction', 'getBlockHeight']);
// Reads are batched into one getMultipleAccounts call each: the public Devnet endpoint limits calls per
// address, and every open page asks for a view every few seconds.
const tokenAmount = info => info ? AccountLayout.decode(info.data).amount : 0n;

// Pool-wide state is the same for every visitor, so one read serves them all for a few seconds.
const poolView = cacheAsync(async () => {
  const [poolAccount, vault, reward] = await connection.getMultipleAccountsInfo([pool, ata(pool), mint]);
  const state = readPool(poolAccount.data);
  const waiting = Number(state.tail - state.head);
  const keys = Array.from({ length: Math.min(waiting, 100) }, (_, i) => claimKey(program, pool, state.head + BigInt(i)));
  const queue = keys.length ? (await connection.getMultipleAccountsInfo(keys)).flatMap(info => info ? [readClaim(info.data)] : []) : [];
  return { state, cash: tokenAmount(vault), queue, waiting, rewardSupply: MintLayout.decode(reward.data).supply };
}, 3000, 1);

async function getView(wallet) {
  const [shared, orders, [usdcAccount, rewardAccount, stakeAccount, walletAccount]] = await Promise.all([
    poolView('pool'),
    wallet ? fetchPositions(connection, program, pool, wallet) : [],
    wallet ? connection.getMultipleAccountsInfo([ata(wallet), ata(wallet, mint), stakeKey(program, pool, wallet), wallet]) : []
  ]);
  const units = tokenAmount(usdcAccount), rewardUnits = tokenAmount(rewardAccount), lamports = walletAccount?.lamports ?? 0;
  const { state, cash, queue, waiting, rewardSupply } = shared;
  const claimed = orders.filter(order => order.claim !== NO_CLAIM);
  const claimAccounts = claimed.length
    ? await connection.getMultipleAccountsInfo(claimed.map(order => claimKey(program, pool, order.claim))) : [];
  const positions = orders.map(order => {
    let claim = null;
    const account = claimAccounts[claimed.indexOf(order)];
    if (account) {
      claim = readClaim(account.data);
      // USDC owed to earlier winners that must be paid before this claim is reached.
      const covered = order.claim < state.head + BigInt(queue.length);
      claim.ahead = claim.remaining === 0n || !covered ? null
        : queue.filter(entry => entry.sequence < order.claim).reduce((sum, entry) => sum + entry.remaining, 0n);
    }
    return {...order, claim};
  });
  positions.sort((l, r) => (l.status >= 3) - (r.status >= 3)
    || Math.max(r.openRound, r.closeRound) - Math.max(l.openRound, l.closeRound));
  const stake = stakeAccount && readStake(stakeAccount.data);
  const available = stake ? stake.accrued + ((state.rewardPerUnit - stake.checkpoint) * stake.amount) / REWARD_SCALE : 0n;
  return { now: Math.floor(Date.now() / 1000), pool: state, cash, waiting, rewardSupply,
    queue: queue.slice(0, 5).map(({ sequence, owner, remaining, paid }) => ({ sequence, owner, remaining, paid })),
    positions, units, lamports, rewardUnits, keeper: keeper?.status() ?? null, available,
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
const idList = text => [...new Set((text ?? '').split(',').filter(Boolean))].sort().join(',');
const proxies = Number(process.env.TRUST_PROXY) || 0;
// A page asks for a view every few seconds and for market data a few times a minute. These limits
// stop one caller from flooding the RPC proxy or spending the CoinGecko allowance the price rounds need.
const allowed = { chain: rateLimit(120, 4), market: rateLimit(60, 1), seeker: rateLimit(10, 0.1) };
const limitOf = { '/rpc': 'chain', '/api/view': 'chain', '/api/faucet': 'chain', '/api/search': 'market', '/api/prices': 'market',
  '/api/assets': 'market', '/api/theme': 'market', '/api/history': 'market', '/api/seeker': 'seeker' };

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const caller = callerAddress(req, proxies);
    const limit = limitOf[url.pathname];
    if (limit && !allowed[limit](caller)) return json(req, res, {error:'Too many requests. Try again in a moment.'}, 429);
    if (req.method === 'POST' && url.pathname === '/rpc') {
      const input = await body(req);
      if (Array.isArray(input) || !rpcMethods.has(input?.method)) return json(req, res, {error:'Unsupported RPC method.'}, 400);
      const response = await fetch(session.url, {
        method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify(input), signal: AbortSignal.timeout(15000)
      });
      return send(req, res, response.status, 'application/json', await response.text());
    }
    if (req.method === 'POST' && url.pathname === '/api/faucet') {
      if (!faucet) return json(req, res, {error:'The faucet is not enabled here.'}, 404);
      let wallet;
      try { wallet = new PublicKey((await body(req, 200)).wallet); } catch { return json(req, res, {error:'Invalid Solana address.'}, 400); }
      return json(req, res, await faucet.drip(wallet, caller));
    }
    if (req.method !== 'GET') return json(req, res, {error:'Method not allowed.'}, 405);
    if (url.pathname === '/healthz') return json(req, res, {ok:true, keeper:keeper?.status().lastTick ?? null});
    if (url.pathname === '/api/config') return json(req, res, {program, pool, mint, local, preset:PRESET, themes:market.themes,
      faucet:faucet?.offer ?? null, limits:{marginMin:MARGIN_MIN, marginMax:MARGIN_MAX, exposure:MAX_EXPOSURE,
        profitShare:PROFIT_SHARE, liquidity:LIQUIDITY_MIN, quoteWindow:QUOTE_WINDOW,
        maxLeverage:MAX_LEVERAGE, standardLeverage:STANDARD_LEVERAGE, highLeverageAssets:HIGH_LEVERAGE_ASSETS, minHoldSeconds:MIN_HOLD_SECONDS}});
    if (url.pathname === '/api/search') return json(req, res, await search(url.searchParams.get('q') ?? ''));
    if (url.pathname === '/api/prices') return json(req, res, await prices(idList(url.searchParams.get('ids'))));
    if (url.pathname === '/api/assets') return json(req, res, await assets(idList(url.searchParams.get('ids'))));
    if (url.pathname === '/api/theme') return json(req, res, await theme(url.searchParams.get('id') ?? ''));
    if (url.pathname === '/api/history') return json(req, res, await history(url.searchParams.get('id') ?? ''));
    if (url.pathname === '/api/seeker') {
      let wallet;
      try { wallet = new PublicKey(url.searchParams.get('wallet') ?? '').toBase58(); } catch { return json(req, res, {error:'Invalid Solana address.'}, 400); }
      return json(req, res, await seeker(wallet));
    }
    if (url.pathname === '/api/view') {
      let wallet = null;
      if (url.searchParams.has('wallet')) {
        try { wallet = new PublicKey(url.searchParams.get('wallet')); } catch { return json(req, res,{error:'Invalid Solana address.'},400); }
      }
      return json(req, res, await getView(wallet));
    }
    const asset = staticRoutes[url.pathname];
    if (!asset) return json(req, res, {error:'Page not found.'}, 404);
    return send(req, res, 200, asset[1], await file(asset[0]), {'cache-control':'no-cache', 'content-security-policy':contentPolicy});
  } catch (error) {
    if (error.visible && !res.headersSent) return json(req, res, {error:error.message}, error.status);
    console.warn('Request failed:', String(error.message).split('\n')[0]);
    if (!res.headersSent) json(req, res, {error:error.status === 429 ? 'CoinGecko is rate limiting requests. Try again shortly.'
      : 'Data is temporarily unavailable.'}, 503);
    else res.end();
  }
});
server.listen(Number(process.env.PORT || 4328), process.env.HOST || '127.0.0.1', () => {
  const { address, port } = server.address();
  console.log('Long Tail Index · http://' + address + ':' + port + ' · ' + (local ? 'local validator' : 'Solana Devnet')
    + (keeper ? ' · keeper on' : ' · app only, no keeper') + (faucet ? ' · demo faucet on' : ''));
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { clearInterval(poll); keeper?.stop(); server.close(); });
