import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, SystemProgram } from '@solana/web3.js';
import { MintLayout, MINT_SIZE, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { ata, fixedUnits, USDC } from '../chain.mjs';
import { makeFaucet } from '../faucet.mjs';
import { readKeypair } from '../runtime.mjs';

function fixture({ mintAuthority, env = {} }) {
  const payer = Keypair.generate();
  const mint = Buffer.alloc(MINT_SIZE);
  MintLayout.encode({ mintAuthorityOption: 1, mintAuthority: mintAuthority ?? payer.publicKey, supply: 0n, decimals: 6,
    isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: SystemProgram.programId }, mint);
  const sol = new Map(), tokens = new Map(), sent = [];
  let time = 1_000_000;
  const connection = {
    getBalance: async key => sol.get(key.toBase58()) ?? 0,
    getAccountInfo: async key => key.equals(USDC) ? { data: mint } : tokens.has(key.toBase58()) ? {} : null,
    getTokenAccountBalance: async key => ({ value: { amount: String(tokens.get(key.toBase58())) } })
  };
  const faucet = makeFaucet({ connection, payer, env, now: () => time, send: async (_, signer, ...instructions) => {
    assert.equal(signer, payer);
    sent.push(instructions.map(ix => ix.programId.toBase58()));
    return 'signature' + sent.length;
  } });
  return { faucet, payer, sol, tokens, sent, wait: ms => { time += ms; } };
}
const refused = status => error => error.status === status && error.visible === true;

test('the faucet funds an empty wallet once an hour and tops up only what is missing', async () => {
  const { faucet, sol, tokens, sent, wait } = fixture({});
  const wallet = Keypair.generate().publicKey;
  assert.deepEqual(faucet.offer, { usdc: fixedUnits('10'), sol: 50_000_000 });
  assert.deepEqual(await faucet.drip(wallet, '10.0.0.1'), { signature: 'signature1', sol: 50_000_000, usdc: fixedUnits('10') });
  assert.equal(sent[0][0], SystemProgram.programId.toBase58());
  assert.equal(sent[0].at(-1), TOKEN_PROGRAM_ID.toBase58());
  await assert.rejects(faucet.drip(wallet, '10.0.0.2'), refused(429));

  wait(3_600_001);
  sol.set(wallet.toBase58(), 50_000_000);
  tokens.set(ata(wallet).toBase58(), fixedUnits('10'));
  await assert.rejects(faucet.drip(wallet, '10.0.0.1'), refused(409));
  tokens.set(ata(wallet).toBase58(), 0n);
  assert.deepEqual(await faucet.drip(wallet, '10.0.0.1'), { signature: 'signature2', sol: 0, usdc: fixedUnits('10') });
  assert.ok(!sent[1].includes(SystemProgram.programId.toBase58()));
});

test('the faucet limits each address and the whole hour, and stops when it has no test USDC', async () => {
  const next = () => Keypair.generate().publicKey;
  const busy = fixture({ env: { FAUCET_HOURLY_LIMIT: '4' } });
  for (let i = 0; i < 3; i++) await busy.faucet.drip(next(), '10.0.0.1');
  await assert.rejects(busy.faucet.drip(next(), '10.0.0.1'), refused(429));
  await busy.faucet.drip(next(), '10.0.0.2');
  await assert.rejects(busy.faucet.drip(next(), '10.0.0.3'), refused(429));
  assert.equal(busy.sent.length, 4);

  // On Devnet the faucet cannot mint Circle's USDC, so it hands out its own balance.
  const devnet = fixture({ mintAuthority: Keypair.generate().publicKey, env: { FAUCET_USDC: '5' } });
  await assert.rejects(devnet.faucet.drip(next(), '10.0.0.1'), refused(503));
  devnet.tokens.set(ata(devnet.payer.publicKey).toBase58(), fixedUnits('5'));
  assert.equal((await devnet.faucet.drip(next(), '10.0.0.1')).usdc, fixedUnits('5'));
});

test('a keypair setting can be the key file\'s JSON array', async () => {
  const key = Keypair.generate();
  assert.ok((await readKeypair(JSON.stringify([...key.secretKey]))).publicKey.equals(key.publicKey));
  await assert.rejects(readKeypair('.local/does-not-exist.json'), { code: 'ENOENT' });
});
