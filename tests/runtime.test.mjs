import assert from 'node:assert/strict';
import test from 'node:test';
import { Connection, SystemProgram } from '@solana/web3.js';
import { chainConfig } from '../runtime.mjs';

test('the runtime accepts the full Devnet genesis hash and rejects a different cluster', async t => {
  const env = {
    RPC_URL: 'https://api.devnet.solana.com',
    PROGRAM_ID: SystemProgram.programId.toBase58(),
    POOL_AUTHORITY: SystemProgram.programId.toBase58(),
  };
  const genesis = t.mock.method(Connection.prototype, 'getGenesisHash', async () =>
    'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
  assert.equal((await chainConfig(env)).local, false);
  genesis.mock.mockImplementation(async () => '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d');
  await assert.rejects(chainConfig(env), /requires Solana Devnet/);
});
