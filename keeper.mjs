import { activateIx, advanceIx, ata, distributeIx, ensureAta, payIx, publishIx, quoteDeadline,
  quoteKeys, rawPrice, readClaim, readPool, readPosition, readQuote, refundIx, rewardKey, settleIx, STANDARD_LEVERAGE, HIGH_LEVERAGE_QUOTE_SKEW,
  claimKey, SIZE, CASH_BUFFER } from './chain.mjs';
import { AccountLayout } from '@solana/spl-token';
import { sendFrom } from './runtime.mjs';

export function synchronizedQuotes(quotes) {
  const times = quotes.map(quote => quote?.updated ?? 0);
  return times.length > 0 && times.every(time => time > 0)
    && Math.max(...times) - Math.min(...times) <= HIGH_LEVERAGE_QUOTE_SKEW;
}

export async function fetchPositions(connection, program, pool, owner) {
  const filters = [{dataSize: SIZE.position}, {memcmp: {offset: 34, bytes: pool.toBase58()}}];
  if (owner) filters.push({memcmp: {offset: 2, bytes: owner.toBase58()}});
  const result = await connection.getProgramAccounts(program, {filters});
  return result.map(({pubkey, account}) => ({key: pubkey, ...readPosition(account.data)}));
}

export function makeKeeper({ connection, program, pool, payer, market, log = console }) {
  const mint = rewardKey(program, pool);
  let running = null;
  let failure = null;
  let lastTick = null;
  let lastTransaction = null;
  let lastPriceFetch = 0;
  let latestSources = {};
  let working = true;

  async function send(...parts) {
    if (!working) return;
    lastTransaction = await sendFrom(connection, payer, ...parts);
  }

  async function run() {
    const current = Math.floor(Date.now() / 1000);
    let settings = readPool((await connection.getAccountInfo(pool)).data);
    const orders = (await fetchPositions(connection, program, pool))
      .filter(order => order.status === 0 || order.status === 2
        || (order.status === 1 && order.leverage > STANDARD_LEVERAGE))
      .map(order => {
        const nextMark = order.markedRound + settings.interval;
        const mark = order.leverage > STANDARD_LEVERAGE
          && (order.status === 1 || (order.status === 2 && nextMark < order.closeRound));
        return { ...order, mark, round: mark ? nextMark : order.status === 0 ? order.openRound : order.closeRound };
      })
      .filter(order => order.round <= current)
      .sort((l, r) => l.round - r.round || l.key.toBase58().localeCompare(r.key.toBase58()));
    const active = orders.filter(order => current <= quoteDeadline(order.round, settings.interval));
    let quotes = {};
    if (active.length && current - lastPriceFetch >= 20) {
      lastPriceFetch = current;
      const ids = [...new Set(active.flatMap(x => x.assets))].slice(0, 100);
      try {
        quotes = await market.prices(ids, Math.max(...active.map(order => order.round)));
        latestSources = Object.fromEntries(Object.entries(quotes).map(([id, quote]) => [id, quote.updated]));
      } catch (err) {
        failure = 'CoinGecko is temporarily unavailable.';
        log.warn('CoinGecko refresh failed:', err.message);
      }
    }
    const seen = new Set();
    const highRound = active.find(order => order.leverage > STANDARD_LEVERAGE)?.round;
    const coordinated = new Set(active.filter(order => order.round === highRound && order.leverage > STANDARD_LEVERAGE)
      .flatMap(order => order.assets));
    if (highRound && coordinated.size && Object.keys(quotes).length) {
      const assets = [...coordinated];
      const existing = await connection.getMultipleAccountsInfo(await quoteKeys(program, pool, assets, highRound));
      const batch = assets.map((id, i) => existing[i] ? readQuote(existing[i].data) : quotes[id]);
      const usable = batch.every(quote => quote && quote.updated >= highRound && quote.updated <= current);
      if (usable && synchronizedQuotes(batch)) {
        const instructions = await Promise.all(assets.flatMap((id, i) => existing[i] ? [] : [
          publishIx(program, pool, payer.publicKey, id, highRound, rawPrice(batch[i].usd), batch[i].updated, batch[i].liquid),
        ]));
        if (instructions.length) {
          try {
            await send(...instructions);
            for (const id of assets) seen.add(String(highRound) + '/' + id);
          } catch (err) {
            failure = 'A synchronized set of observations could not be published.';
            log.warn('Synchronized quote publication failed:', String(err.message).split('\n')[0]);
          }
        }
      }
    }
    for (const order of active) {
      const keys = await quoteKeys(program, pool, order.assets, order.round);
      const existing = await connection.getMultipleAccountsInfo(keys);
      for (const [i, id] of order.assets.entries()) {
        const quote = quotes[id];
        const unique = String(order.round) + '/' + id;
        // Keep these slots open for a coordinated set. A standard order may use the
        // remaining time in the round when the high-leverage set could not be published.
        if (order.round === highRound && coordinated.has(id)
            && (order.leverage > STANDARD_LEVERAGE || current + 25 < quoteDeadline(highRound, settings.interval))) continue;
        if (existing[i] || seen.has(unique) || !quote || quote.updated < order.round || quote.updated > current) continue;
        try {
          await send(await publishIx(program, pool, payer.publicKey, id, order.round,
            rawPrice(quote.usd), quote.updated, quote.liquid));
          seen.add(unique);
        } catch (err) {
          failure = 'A CoinGecko observation could not be published.';
          log.warn('Quote publication failed:', id, order.round, String(err.message).split('\n')[0]);
        }
      }
    }
    for (const order of orders) {
      try {
        const keys = await quoteKeys(program, pool, order.assets, order.round);
        const data = await connection.getMultipleAccountsInfo(keys);
        const published = data.map(info => info && readQuote(info.data));
        const synchronized = order.leverage <= STANDARD_LEVERAGE || synchronizedQuotes(published);
        const complete = synchronized && published.every(quote => quote && (order.status !== 0 || quote.liquid));
        if (order.mark && (complete || current > quoteDeadline(order.round, settings.interval))) {
          settings = readPool((await connection.getAccountInfo(pool)).data);
          const ix = settleIx(program, pool, payer.publicKey, order.key, order.owner, settings.tail, keys, true);
          await send(ensureAta(payer.publicKey, order.owner), ensureAta(payer.publicKey, order.owner, mint), ix);
        } else if (complete && order.status === 0) {
          await send(activateIx(program, pool, order.key, keys));
        } else if (complete) {
          settings = readPool((await connection.getAccountInfo(pool)).data);
          const ix = settleIx(program, pool, payer.publicKey, order.key, order.owner, settings.tail, keys);
          await send(ensureAta(payer.publicKey, order.owner), ensureAta(payer.publicKey, order.owner, mint), ix);
        } else if (current > quoteDeadline(order.round, settings.interval)) {
          if (order.status === 0) {
            await send(ensureAta(payer.publicKey, order.owner), refundIx(program, pool, order.key, order.owner, keys));
          } else {
            await send(advanceIx(program, pool, order.key, keys));
          }
        }
      } catch (err) {
        failure = 'An order could not be processed yet.';
        log.warn('Order processing failed:', order.key.toBase58(), String(err.message).split('\n')[0]);
      }
    }
    for (let i = 0; i < 8 && working; i++) {
      const [poolAccount, vault] = await connection.getMultipleAccountsInfo([pool, ata(pool)]);
      settings = readPool(poolAccount.data);
      const cash = AccountLayout.decode(vault.data).amount;
      if (settings.owed === 0n) {
        if (settings.rewardBudget > 0n && settings.totalStake > 0n && cash > settings.commitment + CASH_BUFFER) {
          await send(distributeIx(program, pool));
        }
        break;
      }
      if (cash === 0n) break;
      const head = readClaim((await connection.getAccountInfo(claimKey(program, pool, settings.head))).data);
      await send(ensureAta(payer.publicKey, head.owner), payIx(program, pool, settings.head, head.owner));
    }
  }

  function tick() {
    if (!working || running) return running;
    failure = null;
    running = run().catch(error => {
      failure = 'The Solana keeper is temporarily unavailable.';
      log.warn('Keeper tick failed:', String(error.message).split('\n')[0]);
    }).finally(() => { running = null; lastTick = Date.now(); });
    return running;
  }
  return {tick, stop() { working = false; }, status: () => ({failure, lastTick, lastTransaction, latestSources})};
}
