import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { Connection, Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { DEVNET_GENESIS } from './chain.mjs';

export const RPC_DEFAULT = 'https://api.devnet.solana.com';
// A keypair setting is a path to a Solana CLI key file, or the file's JSON array itself
// (for hosts that hand secrets to a process as environment variables rather than files).
export const readKeypair = async source => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(
  source.trim().startsWith('[') ? source : await readFile(source, 'utf8'))));

export async function chainConfig(env = process.env) {
  const url = new URL(env.RPC_URL || RPC_DEFAULT);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) throw Error('Use HTTPS for Solana Devnet.');
  if (!env.PROGRAM_ID || !env.POOL_AUTHORITY) throw Error('Set PROGRAM_ID and POOL_AUTHORITY in .env.');
  const connection = new Connection(url.href, { commitment: 'confirmed', confirmTransactionInitialTimeout: 40_000 });
  if (!local && await connection.getGenesisHash() !== DEVNET_GENESIS) throw Error('This MVP requires Solana Devnet.');
  return {connection, url: url.href, local, program: new PublicKey(env.PROGRAM_ID), authority: new PublicKey(env.POOL_AUTHORITY)};
}

// Confirmation is polled over HTTP. A WebSocket subscription per transaction is refused by the public
// Devnet endpoint under load, and its reconnects then use up the connection allowance of every other call.
export async function sendFrom(connection, payer, ...instructions) {
  const latest = await connection.getLatestBlockhash();
  const transaction = new Transaction({ feePayer: payer.publicKey, ...latest }).add(...instructions);
  transaction.sign(payer);
  const signature = await connection.sendRawTransaction(transaction.serialize(), { maxRetries: 5 });
  for (let attempt = 1; ; attempt++) {
    await delay(attempt < 4 ? 400 : 1000);
    const status = (await connection.getSignatureStatuses([signature])).value[0];
    if (status?.err) throw Error('Transaction ' + signature + ' failed: ' + JSON.stringify(status.err));
    if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return signature;
    if (attempt % 5 === 0 && await connection.getBlockHeight() > latest.lastValidBlockHeight) {
      throw Error('Transaction ' + signature + ' expired before it was confirmed.');
    }
  }
}
