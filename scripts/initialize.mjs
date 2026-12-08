import { ata, distributionKey, ensureAta, initializeIx, poolKey, readPool, rewardKey } from '../chain.mjs';
import { chainConfig, readKeypair, sendFrom } from '../runtime.mjs';

const { connection, program, authority } = await chainConfig();
const payer = await readKeypair(process.env.AUTHORITY_KEYPAIR || '.local/authority.json');
const oracle = await readKeypair(process.env.ORACLE_KEYPAIR || '.local/oracle.json');
if (!payer.publicKey.equals(authority)) throw Error('AUTHORITY_KEYPAIR does not match POOL_AUTHORITY.');
const pool = poolKey(program, authority);
const mint = rewardKey(program, pool);
const distribution = distributionKey(program, pool);
const interval = Number(process.env.ROUND_SECONDS || 300);
const info = await connection.getAccountInfo(pool);
if (info) {
  const settings = readPool(info.data);
  if (!settings.oracle.equals(oracle.publicKey) || interval !== settings.interval) {
    throw Error('Pool already exists with different settings.');
  }
} else {
  console.log('Initialize:', await sendFrom(connection, payer,
    initializeIx(program, authority, oracle.publicKey, interval)));
}
const accounts = [[pool], [pool, mint], [distribution]];
for (const [owner, token] of accounts) {
  if (!await connection.getAccountInfo(ata(owner, token))) {
    console.log('Create vault:', await sendFrom(connection, payer, ensureAta(payer.publicKey, owner, token)));
  }
}
console.log(JSON.stringify({ program: program.toBase58(), pool: pool.toBase58(), rewardsMint: mint.toBase58() }));
