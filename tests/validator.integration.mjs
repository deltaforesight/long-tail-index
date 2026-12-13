import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { Keypair, SystemProgram } from '@solana/web3.js';
import { createMintToInstruction } from '@solana/spl-token';
import { activateIx, ata, claimKey, closeIx, ensureAta, fixedUnits, openIx, payIx, poolKey, positionKey,
  PRESET, publishIx, quoteKeys, rawPrice, readClaim, readPool, readPosition, rewardKey, settleIx, settlePnl, USDC } from '../chain.mjs';
import { chainConfig, readKeypair, sendFrom } from '../runtime.mjs';

const { connection, program, authority, local } = await chainConfig();
assert.ok(local, 'Controlled prices and minting are restricted to the local validator.');
const sponsor = await readKeypair(process.env.AUTHORITY_KEYPAIR);
const oracle = await readKeypair(process.env.ORACLE_KEYPAIR);
const pool = poolKey(program, authority);
const mint = rewardKey(program, pool);
const load = async (key, decode) => {
  const account = await connection.getAccountInfo(key);
  assert.ok(account, 'Expected on-chain account ' + key.toBase58());
  return decode(account.data);
};
const info = () => load(pool, readPool);
const tokenBalance = async (owner, token = USDC) =>
  BigInt((await connection.getTokenAccountBalance(ata(owner, token))).value.amount);
const send = (key, ...ix) => sendFrom(connection, key, ...ix);
const interval = (await info()).interval;
const budget = fixedUnits('100');
const clock = async () => connection.getBlockTime(await connection.getSlot('confirmed'));
async function waitUntil(ready, seconds = interval + 25) {
  for (let i = 0; i < seconds; i += 2) {
    const now = await clock();
    if (now !== null && ready(now)) return;
    await delay(2000);
  }
  throw Error('Validator did not reach the expected price round.');
}

assert.equal(await tokenBalance(pool), 0n, 'Counterparty pool must start with zero USDC.');
const winner = Keypair.generate();
const loser = Keypair.generate();
for (const user of [winner, loser]) {
  const owner = user.publicKey;
  await send(sponsor,
    SystemProgram.transfer({fromPubkey:authority,toPubkey:owner,lamports:20_000_000}),
    ensureAta(authority,owner),ensureAta(authority,owner,mint),
    createMintToInstruction(USDC,ata(owner),authority,budget));
}
const long = positionKey(program,pool,winner.publicKey,1n);
const short = positionKey(program,pool,loser.publicKey,1n);

await waitUntil(now => now % interval < interval - 10);
for (const [user, isLong, position] of [[winner,true,long],[loser,false,short]]) {
  const owner = user.publicKey;
  await send(user,ensureAta(owner,position), openIx(program,pool,owner, {
    nonce:1n,margin:budget,leverage:1,long:isLong,legs:PRESET
  }));
  assert.equal(await tokenBalance(position),budget);
}
const enterRound = (await load(long,readPosition)).openRound;
assert.equal((await load(short,readPosition)).openRound,enterRound);

async function roundPrices(round, usd) {
  await waitUntil(now => now >= round + 1, 900 + interval * 2 + 25);
  const prices = await Promise.all(PRESET.map(asset => publishIx(program,pool,oracle.publicKey,
    asset.id,round,rawPrice(usd),round,true)));
  await send(oracle,...prices);
  return quoteKeys(program,pool,PRESET.map(asset=>asset.id),round);
}
const entry = await roundPrices(enterRound,100);
await send(sponsor,activateIx(program,pool,long,entry),activateIx(program,pool,short,entry));
await waitUntil(now => now % interval < interval - 10);
await send(winner,closeIx(program,pool,winner.publicKey,long));
await send(loser,closeIx(program,pool,loser.publicKey,short));
const exitRound = (await load(long,readPosition)).closeRound;
assert.equal((await load(short,readPosition)).closeRound,exitRound);
const exit = await roundPrices(exitRound,120);
await send(sponsor,settleIx(program,pool,authority,long,winner.publicKey,0n,exit));
assert.equal(await tokenBalance(winner.publicKey),budget);
assert.equal((await load(claimKey(program,pool,0n),readClaim)).remaining,fixedUnits('18'));
await send(sponsor,settleIx(program,pool,authority,short,loser.publicKey,1n,exit));
assert.equal(await tokenBalance(loser.publicKey,mint),fixedUnits('38'));
// The estimate the browser shows, computed from the recorded prices, equals what the program settled.
for (const [position, expected] of [[long,fixedUnits('18')],[short,-fixedUnits('20')]]) {
  const settled = await load(position,readPosition);
  assert.equal(settlePnl(settled),expected);
  assert.equal(settled.returned - settled.margin + settled.profit,expected);
}
await send(sponsor,payIx(program,pool,0n,winner.publicKey));
assert.equal(await tokenBalance(winner.publicKey),fixedUnits('118'));
assert.equal(await tokenBalance(loser.publicKey),fixedUnits('80'));
assert.equal(await tokenBalance(pool),fixedUnits('2'));
assert.equal((await info()).owed,0n);
console.log('Synthetic prices on local validator: 0 USDC seed, 18 USDC queued and paid, 38 reward tokens minted.');
