import { Buffer } from 'buffer';
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token';

export const USDC = new PublicKey('4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU');
export const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
export const SIZE = Object.freeze({ pool: 192, position: 560, price: 122, claim: 121, stake: 97 });
export const NO_CLAIM = (1n << 64n) - 1n;
export const SUPPLY_UNIT = 1_000_000n;
export const PRICE_UNIT = 10_000_000_000;
export const LIQUIDITY_MIN = 100_000;
export const MAX_EXPOSURE = 1000n * SUPPLY_UNIT;
export const CASH_BUFFER = SUPPLY_UNIT;
export const REWARD_SCALE = 1_000_000_000_000n;
export const MARGIN_MIN = SUPPLY_UNIT;
export const MARGIN_MAX = 100n * SUPPLY_UNIT;
export const PROFIT_SHARE = 0.9;
export const QUOTE_WINDOW = 120;
export const MIN_HOLD_SECONDS = 900;
export const MAX_LEVERAGE = 1000;
export const STANDARD_LEVERAGE = 10;
export const HIGH_LEVERAGE_QUOTE_SKEW = 15;
export const LEVERAGE_OPTIONS = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000];
export const MAJORS_INDEX = [
  { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', weight: 5000 },
  { id: 'ethereum', symbol: 'ETH', name: 'Ethereum', weight: 5000 }
];
export const HIGH_LEVERAGE_ASSETS = ['bitcoin', 'ethereum', 'solana'];
export const eligibleLeverage = (leverage, legs) => leverage <= STANDARD_LEVERAGE
  || legs.every(leg => HIGH_LEVERAGE_ASSETS.includes(leg.id));
export const profitMove = leverage => Math.max(1 / leverage, 0.1);
export const lossMove = leverage => (leverage > STANDARD_LEVERAGE ? 0.5 : 1) / leverage;

export const PRESET = [
  { id: 'hyperliquid', symbol: 'HYPE', name: 'Hyperliquid', weight: 2000 },
  { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', weight: 3000 },
  { id: 'nvidia-xstock', symbol: 'NVDAX', name: 'NVIDIA xStock', weight: 2000 },
  { id: 'spacex-xstocks', symbol: 'SPCXX', name: 'SpaceX xStock', weight: 1500 },
  { id: 'sp500-xstock', symbol: 'SPYX', name: 'S&P 500 ETF xStock', weight: 1500 }
];

export const coinIdValid = id => typeof id === 'string' && /^[a-z0-9_.-]{1,64}$/.test(id);
export const quoteDeadline = (round, interval) => round + Math.min(interval - 1, QUOTE_WINDOW);
export const nextRound = (now, interval) => (Math.floor(now / interval) + 1) * interval;
export const firstExitRound = (now, interval, activatedAt = 0) =>
  nextRound(Math.max(now, activatedAt ? activatedAt + MIN_HOLD_SECONDS - 1 : now), interval);
export const maxProfit = (margin, leverage = 1) => {
  const collateral = BigInt(margin);
  const tenPercentOfSize = collateral * BigInt(leverage) / 10n;
  return (tenPercentOfSize > collateral ? tenPercentOfSize : collateral) * 9n / 10n;
};
export const maxOrderMargin = (balance, leverage, cash, owed, commitment) => {
  const headroom = MAX_EXPOSURE + BigInt(cash) - BigInt(owed) - BigInt(commitment);
  if (headroom < 0n) return 0n;
  const limit = headroom * 100n / (9n * BigInt(Math.max(10, leverage)));
  return [BigInt(balance), MARGIN_MAX, limit].reduce((a, b) => a < b ? a : b);
};
const pda = (program, ...seeds) => PublicKey.findProgramAddressSync(seeds, program)[0];
const bytes = n => Buffer.from([Number(n)]);
function u16(n) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
}
function u64(n) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
}
function fixedCoin(id) {
  if (!coinIdValid(id)) throw Error('CoinGecko ID is invalid.');
  const out = Buffer.alloc(64);
  out.write(id, 'ascii');
  return out;
}
const sys = SystemProgram.programId;
const token = TOKEN_PROGRAM_ID;
const ro = pubkey => ({ pubkey, isSigner: false, isWritable: false });
const rw = pubkey => ({ pubkey, isSigner: false, isWritable: true });
const signer = (pubkey, isWritable = false) => ({ pubkey, isSigner: true, isWritable });
export const poolKey = (program, authority) => pda(program, Buffer.from('pool'), authority.toBuffer());
export const rewardKey = (program, pool) => pda(program, Buffer.from('reward'), pool.toBuffer());
export const positionKey = (program, pool, owner, nonce) => pda(program, Buffer.from('position'), pool.toBuffer(), owner.toBuffer(), u64(nonce));
export const claimKey = (program, pool, sequence) => pda(program, Buffer.from('claim'), pool.toBuffer(), u64(sequence));
export const stakeKey = (program, pool, owner) => pda(program, Buffer.from('stake'), pool.toBuffer(), owner.toBuffer());
export const distributionKey = (program, pool) => pda(program, Buffer.from('distribution'), pool.toBuffer());
export const ata = (owner, mint = USDC) => getAssociatedTokenAddressSync(mint, owner, true);
export const ensureAta = (payer, owner, mint = USDC) => createAssociatedTokenAccountIdempotentInstruction(payer, ata(owner, mint), owner, mint);

export async function quoteKey(program, pool, id, round) {
  const digest = Buffer.from(await crypto.subtle.digest('SHA-256', fixedCoin(id)));
  return pda(program, Buffer.from('price'), pool.toBuffer(), digest, u64(round));
}
export const quoteKeys = (program, pool, ids, round) => Promise.all(ids.map(id => quoteKey(program, pool, id, round)));

function instruction(programId, index, keys, ...fields) {
  return new TransactionInstruction({ programId, keys, data: Buffer.concat([bytes(index), ...fields]) });
}

export function initializeIx(program, authority, oracle, interval) {
  const pool = poolKey(program, authority);
  return instruction(program, 0, [signer(authority, true), ro(oracle), ro(USDC), rw(pool),
    rw(rewardKey(program, pool)), ro(token), ro(sys)], u16(interval));
}
export function openIx(program, pool, user, { nonce, margin, leverage, long, legs }) {
  if (legs.length < 2 || legs.length > 5 || new Set(legs.map(x => x.id)).size !== legs.length
      || legs.some(x => !Number.isInteger(x.weight) || x.weight <= 0)
      || legs.reduce((total, x) => total + x.weight, 0) !== 10000) {
    throw Error('Select 2–5 distinct assets with weights totaling 100%.');
  }
  if (!Number.isInteger(leverage) || leverage < 1 || leverage > MAX_LEVERAGE) throw Error('Use leverage between 1× and 1,000×.');
  if (!eligibleLeverage(leverage, legs)) throw Error('Above 10×, use a basket of BTC, ETH and SOL.');
  const position = positionKey(program, pool, user, nonce);
  const ids = Buffer.concat([...legs.map(leg => fixedCoin(leg.id)), Buffer.alloc((5 - legs.length) * 64)]);
  const weights = Buffer.concat([...legs.map(leg => u16(leg.weight)), Buffer.alloc((5 - legs.length) * 2)]);
  return instruction(program, 13, [signer(user, true), rw(pool), rw(position), rw(ata(user)),
    rw(ata(position)), ro(ata(pool)), ro(token), ro(sys)],
    u64(nonce), u64(margin), u16(leverage), bytes(long), bytes(legs.length), ids, weights);
}
export async function publishIx(program, pool, oracle, id, round, price, updated, liquid) {
  return instruction(program, 2, [signer(oracle, true), ro(pool), rw(await quoteKey(program, pool, id, round)), ro(sys)],
    fixedCoin(id), u64(round), u64(price), u64(updated), bytes(liquid));
}
export const activateIx = (program, pool, position, quotes) => instruction(program, 3, [ro(pool), rw(position), ...quotes.map(ro)]);
export const closeIx = (program, pool, user, position) => instruction(program, 4, [signer(user), ro(pool), rw(position)]);
export function settleIx(program, pool, payer, position, user, sequence, quotes, mark = false) {
  const mint = rewardKey(program, pool);
  return instruction(program, mark ? 14 : 5, [signer(payer, true), rw(pool), rw(position), rw(ata(position)),
    rw(ata(user)), rw(ata(pool)), ro(token), rw(claimKey(program, pool, sequence)), rw(mint),
    rw(ata(user, mint)), ro(sys), ...quotes.map(ro)]);
}
export const payIx = (program, pool, sequence, user) => instruction(program, 6, [rw(pool),
  rw(claimKey(program, pool, sequence)), rw(ata(pool)), rw(ata(user)), ro(token)]);
export const refundIx = (program, pool, position, owner, quotes) => instruction(program, 7, [rw(pool), rw(position),
  rw(ata(position)), rw(ata(owner)), rw(ata(pool)), ro(token), ...quotes.map(ro)]);
export const advanceIx = (program, pool, position, quotes) => instruction(program, 8, [ro(pool), rw(position), ...quotes.map(ro)]);
export function stakeIx(program, pool, user, amount, unstake = false) {
  const mint = rewardKey(program, pool);
  return instruction(program, unstake ? 10 : 9, [signer(user, true), rw(pool), rw(stakeKey(program, pool, user)),
    rw(ata(user, mint)), rw(ata(pool, mint)), ro(mint), ro(token), ro(sys)], u64(amount));
}
export const distributeIx = (program, pool) => instruction(program, 11, [rw(pool), rw(ata(pool)),
  rw(ata(distributionKey(program, pool))), ro(token)]);
export const claimRewardsIx = (program, pool, user) => instruction(program, 12, [
  signer(user), ro(pool), rw(stakeKey(program, pool, user)), ro(distributionKey(program, pool)),
  rw(ata(distributionKey(program, pool))), rw(ata(user)), ro(token)
]);

class Reader {
  constructor(data, tag, size) {
    this.data = Buffer.from(data);
    if (this.data.length !== size || this.data[0] !== tag) throw Error('Unexpected game account.');
    this.at = 1;
  }
  next(size) {
    const data = this.data.subarray(this.at, this.at + size);
    this.at += size;
    return data;
  }
  byte() { return this.next(1)[0]; }
  u16() { return this.next(2).readUInt16LE(0); }
  u64() { return this.next(8).readBigUInt64LE(0); }
  u128() { return this.u64() + (this.u64() << 64n); }
  key() { return new PublicKey(this.next(32)); }
  coin() { return this.next(64).toString('ascii').replace(/\0+$/, ''); }
  many(fn) { return Array.from({length: 5}, () => fn.call(this)); }
}
export function readPool(data) {
  const r = new Reader(data, 1, SIZE.pool);
  return { authority: r.key(), oracle: r.key(), interval: r.u16(), tail: r.u64(), head: r.u64(),
    owed: r.u64(), commitment: r.u64(), rewardBudget: r.u64(), totalStake: r.u64(), rewardPerUnit: r.u128() };
}
export function readPosition(data) {
  const r = new Reader(data, 2, SIZE.position);
  const base = { status: r.byte(), owner: r.key(), pool: r.key(), nonce: r.u64(),
    openRound: Number(r.u64()), closeRound: Number(r.u64()), margin: r.u64(),
    leverage: r.byte(), long: Boolean(r.byte()), count: r.byte() };
  const assets = r.many(r.coin).slice(0, base.count);
  const weights = r.many(r.u16).slice(0, base.count);
  const entry = r.many(r.u64).slice(0, base.count);
  const exit = r.many(r.u64).slice(0, base.count);
  const returned = r.u64(), profit = r.u64(), claim = r.u64(), reward = r.u64();
  const high = r.byte();
  return { ...base, leverage: base.leverage | ((high & 0x7f) << 8), extended: Boolean(high & 0x80),
    assets, weights, entry, exit, returned, profit, claim, reward,
    activatedAt: Number(r.u64()), markedRound: Number(r.u64()) };
}
export function readClaim(data) {
  const r = new Reader(data, 3, SIZE.claim);
  return { pool: r.key(), owner: r.key(), position: r.key(), sequence: r.u64(), remaining: r.u64(), paid: r.u64() };
}
export function readQuote(data) {
  const r = new Reader(data, 5, SIZE.price);
  return { pool: r.key(), coin: r.coin(), round: Number(r.u64()), updated: Number(r.u64()), price: r.u64(), liquid: !!r.byte() };
}
export function readStake(data) {
  const r = new Reader(data, 6, SIZE.stake);
  return { pool: r.key(), owner: r.key(), amount: r.u64(), checkpoint: r.u128(), accrued: r.u64() };
}
// Mirrors `pnl` in program/src/lib.rs term for term (same order of operations, same truncation),
// so an estimate made from published prices equals what the program settles.
export function settlePnl({ entry, exit, weights, margin, leverage, long, extended = true }) {
  const clamp = (value, limit) => value > limit ? limit : value < -limit ? -limit : value;
  let weighted = 0n;
  for (let i = 0; i < weights.length; i++) {
    const start = BigInt(entry[i]);
    weighted += (BigInt(exit[i]) - start) * 1_000_000_000n * BigInt(weights[i]) / start;
  }
  const scale = 10_000_000_000_000n;
  const collateral = BigInt(margin);
  const raw = collateral * BigInt(leverage) * (long ? 1n : -1n) * clamp(weighted, scale) / scale;
  if (raw <= 0n) {
    if (extended && leverage > STANDARD_LEVERAGE && raw * 2n <= -collateral) return -collateral;
    return raw < -collateral ? -collateral : raw;
  }
  const cap = maxProfit(collateral, extended ? leverage : 1);
  const adjusted = raw * 9n / 10n;
  return adjusted > cap ? cap : adjusted;
}
export function rawPrice(quote) {
  if (!Number.isFinite(quote) || quote <= 0 || quote > 100_000_000) return 0n;
  return BigInt(Math.round(quote * PRICE_UNIT));
}
export function fixedUnits(value) {
  if (!/^\d{1,9}(\.\d{1,6})?$/.test(value)) throw Error('Use up to six decimal places.');
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * SUPPLY_UNIT + BigInt(fraction.padEnd(6, '0'));
}
