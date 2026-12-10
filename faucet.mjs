import { SystemProgram } from '@solana/web3.js';
import { createMintToInstruction, createTransferInstruction, MintLayout } from '@solana/spl-token';
import { ata, ensureAta, fixedUnits, SUPPLY_UNIT, USDC } from './chain.mjs';
import { sendFrom } from './runtime.mjs';

const HOUR = 3_600_000;
const refuse = (status, message) => Object.assign(Error(message), { status, visible: true });

// Sends a little test SOL and test USDC to a wallet that has none, so the demo wallet can trade
// without a browser extension or a trip to two faucets. Test assets only: the server refuses to
// start a faucet outside a local validator or Solana Devnet (see runtime.mjs).
export function makeFaucet({ connection, payer, env = process.env, now = Date.now, send = sendFrom }) {
  const usdc = fixedUnits(env.FAUCET_USDC || '10');
  const lamports = Math.round(Number(env.FAUCET_SOL || '0.05') * 1e9);
  const hourly = Number(env.FAUCET_HOURLY_LIMIT || 40);
  const recent = [];            // { time, wallet, address } for the last hour
  let line = Promise.resolve();

  async function tokens(owner) {
    const account = ata(owner);
    if (!await connection.getAccountInfo(account)) return 0n;
    return BigInt((await connection.getTokenAccountBalance(account)).value.amount);
  }

  async function drip(wallet, address) {
    const time = now();
    while (recent.length && time - recent[0].time > HOUR) recent.shift();
    const owner = wallet.toBase58();
    if (recent.some(entry => entry.wallet === owner)) throw refuse(429, 'This wallet was funded recently. Try again in an hour.');
    if (recent.filter(entry => entry.address === address).length >= 3) throw refuse(429, 'Faucet limit reached. Try again in an hour.');
    if (recent.length >= hourly) throw refuse(429, 'The faucet is busy. Try again later.');

    const [balance, held] = await Promise.all([connection.getBalance(wallet), tokens(wallet)]);
    const instructions = [];
    const sent = { sol: 0, usdc: 0n };
    if (balance < lamports / 2) {
      instructions.push(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: wallet, lamports }));
      sent.sol = lamports;
    }
    if (held < SUPPLY_UNIT) {
      const mint = MintLayout.decode((await connection.getAccountInfo(USDC)).data);
      const canMint = mint.mintAuthorityOption === 1 && mint.mintAuthority.equals(payer.publicKey);
      if (!canMint && await tokens(payer.publicKey) < usdc) throw refuse(503, 'The faucet is out of test USDC.');
      instructions.push(ensureAta(payer.publicKey, wallet), canMint
        ? createMintToInstruction(USDC, ata(wallet), payer.publicKey, usdc)
        : createTransferInstruction(ata(payer.publicKey), ata(wallet), payer.publicKey, usdc));
      sent.usdc = usdc;
    }
    if (!instructions.length) throw refuse(409, 'This wallet already has test funds.');
    const signature = await send(connection, payer, ...instructions);
    recent.push({ time, wallet: owner, address });
    return { signature, ...sent };
  }

  return {
    offer: { usdc, sol: lamports },
    // One request at a time, so two clicks cannot both pass the balance check.
    drip(wallet, address) {
      const result = line.then(() => drip(wallet, address));
      line = result.catch(() => {});
      return result;
    }
  };
}
