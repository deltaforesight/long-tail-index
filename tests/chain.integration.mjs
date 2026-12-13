import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Clock, FailedTransactionMetadata, LiteSVM } from 'litesvm';
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { AccountLayout, MintLayout, MINT_SIZE, TOKEN_PROGRAM_ID, createMintToInstruction } from '@solana/spl-token';
import { activateIx, advanceIx, ata, claimKey, claimRewardsIx, closeIx, firstExitRound, MAJORS_INDEX, MIN_HOLD_SECONDS, distributeIx, distributionKey, ensureAta, fixedUnits,
  initializeIx, openIx, payIx, poolKey, positionKey, PRESET, publishIx, quoteKeys, rawPrice, readClaim, readPool,
  readPosition, refundIx, rewardKey, settleIx, settlePnl, stakeIx, USDC } from '../chain.mjs';

const binary = process.env.PROGRAM_SO ?? fileURLToPath(new URL('../program/target/deploy/index_pool.so', import.meta.url));
const amount = n => fixedUnits(String(n));
const initial = 1_796_800_000;
const interval = 60;

function chain() {
  const svm = new LiteSVM();
  const program = Keypair.generate().publicKey;
  svm.addProgramFromFile(program, binary);
  const authority = Keypair.generate();
  const oracle = Keypair.generate();
  const pool = poolKey(program, authority.publicKey);
  const mint = rewardKey(program, pool);
  let slot = 1n;
  function setTime(time) {
    slot++;
    svm.setClock(new Clock(slot, BigInt(initial), 0n, 0n, BigInt(time)));
  }
  const airdrop = signer => svm.airdrop(signer.publicKey, 3_000_000_000n);

  function run(signer, instructions, failed = false) {
    svm.expireBlockhash();
    const transaction = new Transaction({feePayer:signer.publicKey,recentBlockhash:svm.latestBlockhash()}).add(...instructions);
    transaction.sign(signer);
    const result = svm.sendTransaction(transaction);
    if (result instanceof FailedTransactionMetadata) {
      if (failed) return result;
      throw Error(result.meta().logs().join('\n'));
    }
    assert.equal(failed, false, 'The instruction should have failed.');
    return result;
  }

  function account(key) {
    const value = svm.getAccount(key);
    assert.ok(value, 'Expected account ' + key.toBase58());
    return value.data;
  }

  function balance(owner, token = USDC) {
    const value = svm.getAccount(ata(owner.publicKey ?? owner, token));
    return value ? AccountLayout.decode(Buffer.from(value.data)).amount : 0n;
  }

  const read = position => readPosition(account(position));
  const info = () => readPool(account(pool));
  const claim = sequence => readClaim(account(claimKey(program, pool, sequence)));

  airdrop(authority); airdrop(oracle); setTime(initial);
  const mintData = Buffer.alloc(MINT_SIZE);
  MintLayout.encode({mintAuthorityOption:1,mintAuthority:authority.publicKey,supply:0n,decimals:6,
    isInitialized:true,freezeAuthorityOption:0,freezeAuthority:PublicKey.default},mintData);
  svm.setAccount(USDC, {data:mintData,lamports:2_000_000,executable:false,owner:TOKEN_PROGRAM_ID,rentEpoch:0});
  run(authority, [initializeIx(program,authority.publicKey,oracle.publicKey,interval)]);
  run(authority, [ensureAta(authority.publicKey,pool),ensureAta(authority.publicKey,pool,mint),
    ensureAta(authority.publicKey,distributionKey(program,pool))]);

  function trader() {
    const user = Keypair.generate();
    airdrop(user);
    run(authority, [ensureAta(authority.publicKey,user.publicKey),
      createMintToInstruction(USDC,ata(user.publicKey),authority.publicKey,amount(300)),
      ensureAta(authority.publicKey,user.publicKey,mint)]);
    return user;
  }
  function open(user, value, long, nonce = 1n, legs = PRESET, leverage = 1) {
    const position = positionKey(program,pool,user.publicKey,nonce);
    run(user,[ensureAta(user.publicKey,position), openIx(program,pool,user.publicKey,
      {margin:amount(value), long,leverage,nonce,legs})]);
    return position;
  }
  // `usd` is one price for every asset, or a price per CoinGecko ID.
  async function publish(round, usd, exclude = new Set(), illiquid = new Set(), assets = PRESET, offsets = {}) {
    setTime(round + Math.max(5, ...Object.values(offsets)));
    for (const asset of assets) {
      if (!exclude.has(asset.id)) run(oracle,[await publishIx(program,pool,oracle.publicKey,asset.id,
        round,rawPrice(usd[asset.id] ?? usd),round + (offsets[asset.id] ?? 1),!illiquid.has(asset.id))]);
    }
  }
  const quotes = (position, round) => quoteKeys(program,pool,read(position).assets,round);
  return { program, authority, oracle, pool, mint, run, setTime, balance, read, open, trader, publish, quotes, info, claim };
}

test('five legs settle on-chain, then cash losses pay FIFO claims and mint rewards once', async () => {
  const c = chain();
  const [a, b, l, m] = [c.trader(),c.trader(),c.trader(),c.trader()];
  const pa = c.open(a,100,true), pb = c.open(b,50,true), pl = c.open(l,50,false), pm = c.open(m,100,false);
  assert.equal(c.balance(c.pool),0n);
  assert.equal(c.balance(a),amount(200));
  const start = c.read(pa).openRound;
  await c.publish(start,100);
  for (const p of [pa,pb,pl,pm]) c.run(c.authority,[activateIx(c.program,c.pool,p,await c.quotes(p,start))]);
  for (const [user,position] of [[a,pa],[b,pb],[l,pl],[m,pm]]) c.run(user,[closeIx(c.program,c.pool,user.publicKey,position)]);
  const exit = c.read(pa).closeRound;
  await c.publish(exit,120);
  async function settle(user, position, fail = false) {
    c.run(c.authority,[settleIx(c.program,c.pool,c.authority.publicKey,position,user.publicKey,c.info().tail,
      await c.quotes(position,exit))],fail);
  }
  await settle(a,pa);
  await settle(b,pb);
  assert.equal(c.balance(a),amount(300));
  assert.equal(c.claim(0n).remaining,amount(18));
  assert.equal(c.claim(1n).remaining,amount(9));
  assert.equal(c.info().owed,amount(27));
  c.run(c.authority,[distributeIx(c.program,c.pool)],true);
  await settle(l,pl);
  await settle(l,pl,true);
  assert.equal(c.balance(l,c.mint),amount(20));
  c.run(c.authority,[payIx(c.program,c.pool,1n,b.publicKey)],true);
  c.run(c.authority,[payIx(c.program,c.pool,0n,a.publicKey)]);
  assert.equal(c.balance(a),amount(310));
  assert.equal(c.claim(0n).remaining,amount(8));
  assert.equal(c.info().head,0n);
  await settle(m,pm);
  assert.equal(c.balance(m,c.mint),amount(37));
  c.run(c.authority,[payIx(c.program,c.pool,0n,a.publicKey)]);
  c.run(c.authority,[payIx(c.program,c.pool,1n,b.publicKey)]);
  c.run(c.authority,[payIx(c.program,c.pool,0n,a.publicKey)],true);
  assert.equal(c.balance(a),amount(318));
  assert.equal(c.balance(b),amount(309));
  assert.equal(c.info().owed,0n);
  assert.equal(c.balance(c.pool),amount(3));
  c.run(l,[stakeIx(c.program,c.pool,l.publicKey,amount(20))]);
  c.run(c.authority,[distributeIx(c.program,c.pool)]);
  c.run(l,[claimRewardsIx(c.program,c.pool,l.publicKey)]);
  c.run(l,[claimRewardsIx(c.program,c.pool,l.publicKey)],true);
  assert.equal(c.balance(l),amount(290.6));
  assert.equal(c.balance(c.pool),amount(2.4));
  c.run(l,[stakeIx(c.program,c.pool,l.publicKey,amount(20),true)]);
  assert.equal(c.balance(l,c.mint),amount(20));
});

test('the program prevents price substitution and returns an unfilled entry after its deadline', async () => {
  const c = chain();
  const user = c.trader();
  const position = c.open(user,10,true);
  const round = c.read(position).openRound;
  const keys = await c.quotes(position, round);
  c.setTime(round + 5);
  c.run(c.authority,[await publishIx(c.program,c.pool,c.authority.publicKey,'bitcoin',round,rawPrice(100),round,true)],true);
  c.run(c.oracle,[await publishIx(c.program,c.pool,c.oracle.publicKey,'bitcoin',round,rawPrice(100),round-1,true)],true);
  await c.publish(round,100,new Set(['spacex-xstocks']));
  c.run(c.authority,[activateIx(c.program,c.pool,position,keys)],true);
  c.run(c.authority,[refundIx(c.program,c.pool,position,user.publicKey,keys)],true);
  c.setTime(round + interval);
  c.run(c.authority,[refundIx(c.program,c.pool,position,user.publicKey,[...keys].reverse())],true);
  c.run(c.authority,[refundIx(c.program,c.pool,position,user.publicKey,keys)]);
  assert.equal(c.balance(user),amount(300));
  assert.equal(c.info().commitment,0n);
  assert.equal(c.read(position).status,4);
});

test('missing close prices advance in order and positions have no holding deadline', async () => {
  const c = chain();
  const user = c.trader();
  const position = c.open(user,10,true);
  const start = c.read(position).openRound;
  await c.publish(start,100);
  c.run(c.authority,[activateIx(c.program,c.pool,position,await c.quotes(position,start))]);
  c.setTime(start + 90 * 24 * 3600);
  c.run(user,[closeIx(c.program,c.pool,user.publicKey,position)]);
  const requested = c.read(position).closeRound;
  const first = await c.quotes(position,requested);
  c.setTime(requested + interval);
  c.run(c.authority,[advanceIx(c.program,c.pool,position,first)]);
  assert.equal(c.read(position).closeRound,requested+interval);
  await c.publish(requested+interval,105);
  c.setTime(requested + 2 * interval);
  const second = await c.quotes(position,requested+interval);
  c.run(c.authority,[advanceIx(c.program,c.pool,position,second)],true);
  c.run(c.authority,[settleIx(c.program,c.pool,c.authority.publicKey,position,user.publicKey,0n,second)]);
  assert.equal(c.claim(0n).remaining,amount(.45));
});

test('the browser estimate equals the settled amount for each side, leverage and cap', async () => {
  const prices = (...usd) => Object.fromEntries(PRESET.map((asset, i) => [asset.id, usd[i]]));
  const entry = prices(63.58, 48140, 131.98, 140.08, 722.36);
  const scenarios = [
    prices(63.63, 48151, 132.23, 139.52, 722.92),      // +0.01%: rounding matters
    prices(70.1, 44000.5, 151.2, 120.33, 731.07),      // mixed moves
    prices(25, 19000, 52, 56, 289),                    // −60%: the loss cap binds at 2×
    prices(160, 121000, 330, 351, 1810)                // +150%: the profit cap binds
  ];
  for (const exit of scenarios) {
    const c = chain();
    const orders = [[true,1],[true,2],[false,1],[false,2]].map(([long, leverage]) => {
      const user = c.trader();
      return { user, long, leverage, position: c.open(user,'7.123457',long,1n,PRESET,leverage) };
    });
    const start = c.read(orders[0].position).openRound;
    await c.publish(start,entry);
    for (const {user, position} of orders) {
      c.run(c.authority,[activateIx(c.program,c.pool,position,await c.quotes(position,start))]);
      c.run(user,[closeIx(c.program,c.pool,user.publicKey,position)]);
    }
    const end = c.read(orders[0].position).closeRound;
    await c.publish(end,exit);
    for (const {user, long, leverage, position} of orders) {
      const before = c.read(position);
      const expected = settlePnl({...before, exit: PRESET.map(asset => rawPrice(exit[asset.id]))});
      c.run(c.authority,[settleIx(c.program,c.pool,c.authority.publicKey,position,user.publicKey,c.info().tail,
        await c.quotes(position,end))]);
      const after = c.read(position);
      assert.equal(after.status,3);
      assert.equal(after.returned - after.margin + after.profit,expected,`${long ? 'long' : 'short'} ${leverage}×`);
      assert.ok(expected >= -after.margin && expected <= after.margin * 9n / 10n);
      if (expected < 0n) assert.equal(c.balance(user),amount(300) + expected);
    }
  }
});


test('1,000× uses a versioned order, reserves the expanded payout and holds for 15 minutes', async () => {
  const c = chain();
  const user = c.trader();
  const margin = 10;
  assert.throws(() => c.open(user, margin, true, 2n, PRESET, 1000), /Above 10×/);
  const position = c.open(user, margin, true, 1n, MAJORS_INDEX, 1000);
  assert.throws(() => c.open(user, margin, true, 3n, MAJORS_INDEX, 1000), /custom program error: 0x8/);
  const entryRound = c.read(position).openRound;
  await c.publish(entryRound, 100, new Set(), new Set(), MAJORS_INDEX);
  c.run(c.authority, [activateIx(c.program, c.pool, position, await c.quotes(position, entryRound))]);
  const opened = c.read(position);
  assert.equal(opened.leverage, 1000);
  assert.equal(c.info().commitment, amount(900));
  c.run(user, [closeIx(c.program, c.pool, user.publicKey, position)]);
  const exit = c.read(position).closeRound;
  assert.equal(exit, firstExitRound(opened.activatedAt, interval, opened.activatedAt));
  assert.ok(exit >= opened.activatedAt + MIN_HOLD_SECONDS);
  const check = async round => settleIx(c.program, c.pool, c.authority.publicKey, position, user.publicKey, c.info().tail,
    await c.quotes(position, round), true);
  c.run(c.authority, [await check(entryRound + interval)], true);
  for (let round = entryRound + interval; round < exit; round += interval) {
    await c.publish(round, 100, new Set(), new Set(), MAJORS_INDEX);
    c.run(c.authority, [await check(round)]);
  }
  await c.publish(exit, 101, new Set(), new Set(), MAJORS_INDEX);
  c.run(c.authority, [settleIx(c.program, c.pool, c.authority.publicKey, position, user.publicKey, 0n,
    await c.quotes(position, exit))]);
  const settled = c.read(position);
  assert.equal(settled.status, 3);
  assert.equal(settled.profit, amount(90));
  assert.equal(settlePnl(settled), amount(90));
  assert.equal(c.claim(0n).remaining, amount(90));
  assert.equal(c.info().commitment, 0n);
  assert.equal(c.info().owed, amount(90));
});

test('a complete liquidation mark precedes voluntary exit, and incomplete or unsynchronized marks are not prices', async () => {
  const c = chain(), user = c.trader();
  const position = c.open(user, 1, true, 1n, MAJORS_INDEX, 1000);
  const entry = c.read(position).openRound;
  await c.publish(entry, 100, new Set(), new Set(), MAJORS_INDEX);
  c.run(c.authority, [activateIx(c.program, c.pool, position, await c.quotes(position, entry))]);
  c.run(user, [closeIx(c.program, c.pool, user.publicKey, position)]);
  const first = entry + interval, second = first + interval;
  const mark = async round => settleIx(c.program, c.pool, c.authority.publicKey, position, user.publicKey, 0n,
    await c.quotes(position, round), true);
  await c.publish(first, 99.94, new Set(), new Set(), MAJORS_INDEX, {ethereum: 17});
  c.run(c.authority, [await mark(first)], true);
  await c.publish(second, 99.94, new Set(), new Set(), MAJORS_INDEX);
  c.run(c.authority, [await mark(second)], true);
  c.run(c.authority, [await mark(first)]);
  assert.equal(c.read(position).markedRound, first);
  c.run(c.authority, [await mark(second)]);
  const result = c.read(position);
  assert.equal(result.status, 5);
  assert.equal(result.closeRound, second);
  assert.equal(result.returned, 0n);
  assert.equal(c.balance(c.pool), amount(1));
  assert.equal(c.info().commitment, 0n);
  c.run(c.authority, [await mark(second)], true);
});
