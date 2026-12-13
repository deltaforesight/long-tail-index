import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createMintToInstruction, createTransferInstruction } from '@solana/spl-token';
import { SystemProgram } from '@solana/web3.js';
import { ata, claimKey, closeIx, ensureAta, fixedUnits, NO_CLAIM, openIx, poolKey, positionKey, PRESET, readClaim, readPool, readPosition, USDC } from '../chain.mjs';
import { chainConfig, readKeypair, sendFrom } from '../runtime.mjs';
import { coingecko } from '../market.mjs';

const { connection, program, authority, local } = await chainConfig();
const pool = poolKey(program, authority);
const user = await readKeypair(process.env.SMOKE_KEYPAIR || '.local/smoke.json');
const sponsor = await readKeypair(process.env.AUTHORITY_KEYPAIR || '.local/authority.json');
assert.equal(sponsor.publicKey.toBase58(),authority.toBase58());
const mode = local ? 'local validator' : 'Devnet';
const owner = user.publicKey;
const poolState = readPool((await connection.getAccountInfo(pool)).data);
const nonce = BigInt(Date.now());
const margin = fixedUnits('1');

async function waitFor(name, read, ready, seconds = poolState.interval * 3 + 150) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    const result = await read();
    if (ready(result)) return result;
    await delay(2500);
  }
  throw Error('Timed out waiting for ' + name + ' on ' + mode + '. Check the keeper logs.');
}

const assetIds = PRESET.map(x => x.id);
const live = await coingecko().prices(assetIds);
assert.equal(Object.keys(live).length,5,'A live CoinGecko observation is required for all five demo assets.');
console.log(JSON.stringify({phase:'coinGecko',source:'CoinGecko /simple/price',prices:live}));
if (await connection.getBalance(owner) < 10_000_000) {
  console.log('Fund tester:',await sendFrom(connection,sponsor,SystemProgram.transfer({
    fromPubkey:authority,toPubkey:owner,lamports:20_000_000
  })));
}
const balance = async () => (await connection.getAccountInfo(ata(owner))) ?
  BigInt((await connection.getTokenAccountBalance(ata(owner))).value.amount) : 0n;
if (await balance() < margin) {
  const value = fixedUnits('5');
  const fund = local ? createMintToInstruction(USDC,ata(owner),authority,value)
    : createTransferInstruction(ata(authority),ata(owner),authority,value);
  console.log('Test collateral:',await sendFrom(connection,sponsor,ensureAta(authority,owner),fund));
}
const initial = await balance();
const position = positionKey(program,pool,owner,nonce);
const opening = await sendFrom(connection,user,ensureAta(owner,position),openIx(program,pool,owner,
  {nonce,margin,leverage:1,long:true,legs:PRESET}));
assert.equal(await balance(),initial-margin);
console.log('Open requested:', opening);
const read = async () => {
  const account = await connection.getAccountInfo(position);
  return account ? readPosition(account.data) : null;
};
const entry = await waitFor('entry',read,x=>x?.status===1||x?.status===4);
assert.equal(entry.status,1,'The entry round expired before all prices arrived.');
const closing = await sendFrom(connection,user,closeIx(program,pool,owner,position));
console.log('Close requested:', closing);
const final = await waitFor('settlement',read,x=>x?.status===3, 900 + poolState.interval * 3 + 150);
const claim = final.claim === NO_CLAIM ? null
  : readClaim((await connection.getAccountInfo(claimKey(program,pool,final.claim))).data);
const received = await balance();
assert.ok(received >= initial-margin+final.returned,'Collateral return is missing.');
assert.equal((await connection.getTokenAccountBalance(ata(position))).value.amount,'0');
assert.ok(final.entry.every(price=>price>0n)&&final.exit.every(price=>price>0n));
const history = await connection.getSignaturesForAddress(position,{limit:12},'confirmed');
console.log(JSON.stringify({phase:'settled',mode,position:position.toBase58(),opening,closing,
  transactionSignatures:history.map(x=>x.signature),
  entry:final.entry,exit:final.exit,returned:final.returned,profit:final.profit,
  rewardsMinted:final.reward,paid:claim?.paid??0n,waiting:claim?.remaining??0n,
  before:initial,after:received},(_,value)=>typeof value==='bigint'?value.toString():value));
