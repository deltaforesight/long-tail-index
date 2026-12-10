// One command for the whole stack on this machine: a fresh local validator with the program loaded,
// an empty pool, the keeper, the web app and the demo-wallet faucet. Prices are live CoinGecko data.
// Usage: npm run local   (after npm run build:program). A CoinGecko key in .env is used if present.
import { spawn, spawnSync } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { Connection, Keypair, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { USDC } from '../chain.mjs';

const dir = '.local/validator';
const binary = 'program/target/deploy/index_pool.so';
const fail = message => { console.error(message); process.exit(1); };
await access(binary).catch(() => fail(`${binary} is missing. Run: npm run build:program`));
if (spawnSync('solana-test-validator', ['--version']).error) fail('solana-test-validator is not on PATH. Install the Solana CLI first.');

// Children get the fixture's settings plus the CoinGecko key, and nothing else from a Devnet .env.
const keep = ['PATH', 'HOME', 'PORT', 'HOST', 'COINGECKO_DEMO_API_KEY', 'COINGECKO_PRO_API_KEY'];
const env = Object.fromEntries(keep.filter(name => process.env[name]).map(name => [name, process.env[name]]));
const once = (command, ...args) => {
  const result = spawnSync(command, args, { stdio: 'inherit', env });
  if (result.status !== 0) fail(`${command} ${args.join(' ')} failed.`);
};
once(process.execPath, 'scripts/local-fixture.mjs', dir);
const publicKey = async name => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(`${dir}/${name}.json`, 'utf8')))).publicKey;

const children = [];
const stop = () => { for (const child of children) child.kill('SIGINT'); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
const run = (command, args, options) => {
  const child = spawn(command, args, options);
  children.push(child);
  child.on('exit', code => { stop(); process.exitCode ||= code ?? 0; });
  return child;
};

run('solana-test-validator', ['--ledger', `${dir}/ledger`, '--reset', '--quiet', '--bind-address', '127.0.0.1',
  '--account', USDC.toBase58(), `${dir}/usdc-account.json`,
  '--bpf-program', (await publicKey('program')).toBase58(), binary], { stdio: 'ignore' });
const connection = new Connection('http://127.0.0.1:8899', 'confirmed');
for (let attempt = 0; ; attempt++) {
  try { await connection.getLatestBlockhash(); break; }
  catch { if (attempt === 60) { stop(); fail('The local validator did not start.'); } await delay(1000); }
}
for (const name of ['authority', 'oracle']) {
  const signature = await connection.requestAirdrop(await publicKey(name), 5 * LAMPORTS_PER_SOL);
  await connection.confirmTransaction({ signature, ...await connection.getLatestBlockhash() });
}
const settings = `--env-file=${dir}/local.env`;
once(process.execPath, settings, 'scripts/initialize.mjs');
once('npm', 'run', '--silent', 'build');
run(process.execPath, [settings, 'server.mjs'], { stdio: 'inherit', env });
