import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Keypair, PublicKey } from '@solana/web3.js';
import { MintLayout, MINT_SIZE, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { USDC } from '../chain.mjs';

const dir = resolve(process.argv[2] || '.local/validator');
await mkdir(dir, {recursive:true,mode:0o700});
await chmod(dir,0o700);
async function wallet(name) {
  const file = resolve(dir, name + '.json');
  let key;
  try { key = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(file,'utf8')))); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    key = Keypair.generate();
    await writeFile(file, JSON.stringify([...key.secretKey]), {mode:0o600,flag:'wx'});
  }
  return { key, file };
}
const [authority, oracle, program, trader] = await Promise.all(['authority','oracle','program','trader'].map(wallet));
const mint = Buffer.alloc(MINT_SIZE);
MintLayout.encode({mintAuthorityOption:1,mintAuthority:authority.key.publicKey,supply:0n,decimals:6,
  isInitialized:true,freezeAuthorityOption:0,freezeAuthority:PublicKey.default}, mint);
await writeFile(resolve(dir,'usdc-account.json'), JSON.stringify({
  pubkey:USDC.toBase58(), account:{lamports:2_000_000,data:[mint.toString('base64'),'base64'],
    owner:TOKEN_PROGRAM_ID.toBase58(),executable:false,rentEpoch:0,space:mint.length}
}));
const env = {
  RPC_URL:'http://127.0.0.1:8899',
  PROGRAM_ID:program.key.publicKey.toBase58(),
  POOL_AUTHORITY:authority.key.publicKey.toBase58(),
  AUTHORITY_KEYPAIR:authority.file,
  ORACLE_KEYPAIR:oracle.file,
  SMOKE_KEYPAIR:trader.file,
  ROUND_SECONDS:120
};
await writeFile(resolve(dir,'local.env'), Object.entries(env).map(([key,value]) => key+'='+JSON.stringify(value)).join('\n')+'\n');
console.log(JSON.stringify({program:env.PROGRAM_ID,authority:env.POOL_AUTHORITY,oracle:oracle.key.publicKey.toBase58(),trader:trader.key.publicKey.toBase58()}));
